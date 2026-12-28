// Encargar al equipo desde el chat del piso, modo automático, personitas ocupadas, porcentajes y archivador.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { FloorActivity, OfficeAgent, OfficeTask, OfficeWorker } from '@shared/oficina';
import { centroDeControl } from '../src/client/pages/oficina/interfaz';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import type { EngineQuery, QueryFn } from '../src/server/engine/engine';
import { ActividadEquipo } from '../src/server/oficina/actividad-equipo';
import { listarInformes } from '../src/server/oficina/archivo';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';
import { coordinadorOcupado } from '../src/server/oficina/ocupado';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => boolean, ms = 2000) {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición');
    await tick();
  }
}

type Herramienta = { handler: (args: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> };
const herramienta = (options: Options, nombre: string): Herramienta | undefined =>
  (options.mcpServers?.oficina as unknown as { instance: { _registeredTools: Record<string, Herramienta> } } | undefined)?.instance._registeredTools[nombre];

/** Claude simulado: guarda opciones y prompts; si se le da una herramienta, pide permiso antes de responder. */
function claudeFalso(toolCalls: { name: string; input: Record<string, unknown> }[] = [], alRecibir?: (options: Options, texto: string) => Promise<void>) {
  const llamadas: Options[] = [];
  const prompts: string[] = [];
  const fn: QueryFn = ({ prompt, options }) => {
    llamadas.push(options);
    const iter = (async function* (): AsyncGenerator<SDKMessage> {
      yield { type: 'system', subtype: 'init', session_id: 's1', model: options.model ?? 'claude-haiku-5-5' } as unknown as SDKMessage;
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
        const texto = m.message.content as string;
        prompts.push(texto);
        const extra: string[] = [];
        for (const t of toolCalls) {
          const r = await options.canUseTool!(t.name, t.input, { signal: new AbortController().signal, toolUseID: `tu-${t.name}` } as never);
          extra.push(r?.behavior ?? '');
        }
        if (alRecibir) await alRecibir(options, texto);
        const reply = `ok (${extra.join(',')})`;
        yield { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: reply }] } } as unknown as SDKMessage;
        yield { type: 'result', subtype: 'success', result: reply, session_id: 's1', total_cost_usd: 0 } as unknown as SDKMessage;
      }
    })();
    const q: EngineQuery = { [Symbol.asyncIterator]: () => iter, interrupt: async () => undefined, close: () => void iter.return(undefined) };
    return q;
  };
  return { fn, llamadas, prompts };
}

let dir: string;
let inv: string;
let vault: string;
let ctx: AppContext;
const headers = { host: '127.0.0.1:4310', 'content-type': 'application/json', 'X-Personal-OS': '1' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'encargo-'));
  inv = join(dir, 'inv');
  vault = join(dir, 'vault');
  mkdirSync(inv);
  mkdirSync(vault);
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: vault }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function montar(fn: QueryFn) {
  const office = new Office(ctx, { queryFn: fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: inv }), recordDir: null });
  const app = createApp(ctx, { ai: null, office });
  const post = (ruta: string, body: unknown) => app.request(`/api/oficina/${ruta}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { office, app, post };
}

describe('Encargar al equipo desde el chat del piso', () => {
  it('convierte un texto largo (15 000 caracteres) en una tarea del bus en modo coordinador', async () => {
    let leida = '';
    const claude = claudeFalso([], async (options) => {
      const h = herramienta(options, 'leer_instruccion');
      if (h) leida = (await h.handler({}, {})).content[0]!.text;
    });
    const { office, post } = montar(claude.fn);
    const largo = `Investiga esto con calma. ${'dato '.repeat(3000)}FIN-DEL-ENCARGO`;
    expect(largo.length).toBeGreaterThan(15_000);
    const res = await post('startup/encargar', { text: largo });
    expect(res.status).toBe(202);
    const j = (await res.json()) as { tareaId: string; estado: string };
    const t = office.bus.store.tarea(j.tareaId)!;
    expect(t).toMatchObject({ origen: 'chat', planta: 'startup' });
    // La base de datos limita la instrucción a 8000: el texto entero va en el mensaje original.
    expect(t.instruccion.length).toBeLessThanOrEqual(8000);
    expect(t.textoOriginal).toBe(largo.trim());
    await hasta(() => claude.prompts.length === 1);
    // El prompt cabe en el chat (4000) y el coordinador lee la instrucción entera con su herramienta.
    expect(claude.prompts[0]!.length).toBeLessThanOrEqual(4000);
    expect(claude.prompts[0]).toContain('leer_instruccion');
    expect(claude.llamadas[0]!.allowedTools).toContain('mcp__oficina__leer_instruccion');
    await hasta(() => leida.length > 0);
    expect(leida).toContain('FIN-DEL-ENCARGO');
    expect(leida.length).toBeLessThan(largo.length + 500); // sin repetir el texto dos veces
  });

  it('rechaza textos vacíos o de más de 20 000 caracteres y los pisos en obras', async () => {
    const { post } = montar(claudeFalso().fn);
    expect((await post('startup/encargar', { text: '   ' })).status).toBe(400);
    expect((await post('startup/encargar', { text: 'x'.repeat(20_001) })).status).toBe(400);
    expect((await post('piso-2/encargar', { text: 'hola' })).status).toBe(404);
  });

  it('el chat normal sigue en modo ligero', async () => {
    const claude = claudeFalso();
    const { office, post } = montar(claude.fn);
    expect((await post('startup/chat', { text: '¿qué tal?' })).status).toBe(202);
    await hasta(() => claude.prompts.length === 1);
    expect(office.state().floors[0]!.mode).toBe('ligero');
    expect(office.bus.store.tareas({ limite: 10 })).toHaveLength(0);
  });
});

describe('nivel «todo» por piso', () => {
  it('aprueba solo lo que pediría tarjeta; lo bloqueado sigue bloqueado; se guarda', async () => {
    const claude = claudeFalso([
      { name: 'Bash', input: { command: 'python rellenar.py' } },
      { name: 'Read', input: { file_path: join(inv, '.env') } },
    ]);
    const { office, post } = montar(claude.fn);
    expect(office.state().floors[0]!.nivel).toBe('preguntar');
    expect((await post('startup/nivel', { nivel: 'todo' })).status).toBe(200);
    expect(office.state().floors[0]!.nivel).toBe('todo');
    await expect(office.floor('startup')!.send('hazlo')).resolves.toBe('ok (allow,deny)');
    // Otra oficina con la misma base de datos recuerda el interruptor.
    const otra = new Office(ctx, { queryFn: claude.fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: inv }), recordDir: null });
    expect(otra.state().floors[0]!.nivel).toBe('todo');
  });

  it('al encenderlo aprueba también las tarjetas que ya estaban pendientes', async () => {
    const claude = claudeFalso([{ name: 'Bash', input: { command: 'python rellenar.py' } }]);
    const { office, post } = montar(claude.fn);
    const respuesta = office.floor('startup')!.send('hazlo');
    await hasta(() => (office.state().floors[0]!.chat?.pending.length ?? 0) === 1);
    expect(office.state().floors[0]!.chat!.pending[0]!.summary).toBeTruthy();
    await post('startup/nivel', { nivel: 'todo' });
    await expect(respuesta).resolves.toBe('ok (allow)');
  });
});

const worker = (id: string, extra: Partial<OfficeWorker> = {}): OfficeWorker => ({
  id,
  nombre: id,
  puesto: id,
  sala: 'fumadores',
  estado: 'descansando',
  actividad: 'Descansa',
  paso: null,
  desde: '2026-11-24T10:00:00.000Z',
  acciones: [],
  alerta: false,
  temporal: false,
  aspecto: { piel: '#fff', pelo: 'corto', colorPelo: '#000', ropa: 'camisa', colorRopa: '#000', accesorio: 'ninguno' },
  ...extra,
});
const base = (workers: OfficeWorker[], extra: Partial<FloorActivity> = {}): FloorActivity => ({ tarea: null, fase: 'Piso apagado', progreso: 0, demo: false, workers, ...extra });

describe('personitas ocupadas en modo ligero o completo', () => {
  it('con el coordinador pensando, deja de descansar y enseña su última acción', () => {
    const a = base([worker('coordinador', { acciones: ['Lee informes/2026.md'] }), worker('buscador')]);
    const r = coordinadorOcupado(a, 'thinking', 'ligero');
    const c = r.workers.find((w) => w.id === 'coordinador')!;
    expect(c).toMatchObject({ estado: 'trabajando', actividad: 'Lee informes/2026.md' });
    expect(c.sala).not.toBe('fumadores');
    expect(r.workers.find((w) => w.id === 'buscador')!.estado).toBe('descansando');
    expect(a.workers[0]!.estado).toBe('descansando'); // no modifica la base
  });

  it('en reposo o con la máquina ya moviéndolo, no toca nada', () => {
    const a = base([worker('coordinador')]);
    expect(coordinadorOcupado(a, 'idle', 'ligero')).toBe(a);
    const ocupado = base([worker('coordinador', { estado: 'trabajando', sala: 'principal', actividad: 'Prepara el encargo' })]);
    expect(coordinadorOcupado(ocupado, 'thinking', 'completo').workers[0]!.actividad).toBe('Prepara el encargo');
  });

  it('esperando un permiso sale en «ayuda»', () => {
    const a = base([worker('coordinador', { estado: 'ayuda', alerta: true })]);
    expect(coordinadorOcupado(a, 'waiting', 'ligero').workers[0]!.estado).toBe('ayuda');
  });

  it('la oficina lo aplica mientras el piso responde en modo ligero', async () => {
    let soltar: () => void = () => undefined;
    const claude = claudeFalso([], () => new Promise<void>((r) => (soltar = r)));
    const { office } = montar(claude.fn);
    const respuesta = office.floor('startup')!.send('hola');
    await hasta(() => claude.prompts.length === 1);
    const c = office.state().floors[0]!.actividad!.workers.find((w) => w.id === 'coordinador')!;
    expect(c.estado).toBe('trabajando');
    soltar();
    await respuesta;
    expect(office.state().floors[0]!.actividad!.workers.find((w) => w.id === 'coordinador')!.estado).toBe('descansando');
  });
});

const tarea = (extra: Partial<OfficeTask> = {}): OfficeTask => ({
  id: 't1',
  planta: 'startup',
  origen: 'chat',
  instruccion: 'Investiga',
  textoOriginal: null,
  idemKey: 'k',
  estado: 'ejecutando',
  modeloCoordinador: null,
  tokens: 0,
  topeTokens: null,
  resumen: null,
  nota: null,
  web: null,
  error: null,
  checkpoint: null,
  atlasAvisado: false,
  createdAt: '2026-11-24T10:00:00.000Z',
  startedAt: null,
  endedAt: null,
  ...extra,
});
const agente = (id: string, estado: OfficeAgent['estado']): OfficeAgent => ({
  id,
  tareaId: 't1',
  rol: id,
  puesto: null,
  modelo: 'claude-haiku',
  skill: null,
  estado,
  dependeDe: [],
  instruccion: 'x',
  resultado: null,
  tokensIn: 0,
  tokensOut: 0,
  coste: 0,
  revisiones: 0,
  error: null,
  createdAt: '2026-11-24T10:00:00.000Z',
  startedAt: null,
  endedAt: null,
});

describe('porcentaje de cada agente en el centro de control', () => {
  it('terminado = 100; trabajando sube con los pasos; esperando = 0; el coordinador lleva el de la tarea', () => {
    const eq = new ActividadEquipo({ fijos: ['buscador', 'clientes', 'viabilidad'] });
    eq.tarea(tarea());
    eq.agente(agente('t1:a', 'terminado'));
    eq.agente(agente('t1:b', 'ejecutando'));
    eq.herramienta('t1:b', { id: 'u1', name: 'WebSearch', input: {} });
    eq.herramienta('t1:b', { id: 'u2', name: 'WebFetch', input: {} });
    eq.agente(agente('t1:c', 'esperando'));
    const r = eq.aplicar(base([worker('coordinador'), worker('buscador'), worker('clientes'), worker('viabilidad')]));
    const p = (id: string) => r.workers.find((w) => w.id === id)!.progreso;
    expect(p('buscador')).toBe(100);
    expect(p('clientes')).toBeGreaterThan(10);
    expect(p('clientes')).toBeLessThan(100);
    expect(p('viabilidad')).toBe(0);
    expect(p('coordinador')).toBe(r.progreso);
    expect(r.progreso).toBe(10 + Math.round(80 / 3));
  });

  it('centroDeControl pasa el porcentaje a cada fila', () => {
    const filas = centroDeControl({
      floors: [{ id: 'startup', numero: 1, nombre: 'Inv', enObras: false, mode: 'coordinador', chat: null, actividad: base([worker('coordinador', { progreso: 42, estado: 'trabajando' }), worker('buscador')]) }],
    });
    expect(filas[0]!.trabajadores.find((w) => w.id === 'coordinador')!.progreso).toBe(42);
    expect(filas[0]!.trabajadores.find((w) => w.id === 'buscador')!.progreso).toBeNull();
  });
});

function escribe(file: string, text: string) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

describe('archivador con las notas del segundo cerebro', () => {
  const nota = (titulo: string, tareaId: string) => `---\ntitulo: ${JSON.stringify(titulo)}\nfecha: 2026-11-20\nplanta: Investigación\ntarea: ${tareaId}\n---\n\n# ${titulo}\n`;

  it('lista las notas AAAA-MM-DD-slug.md de Investigaciones con su título, nota y documento web', () => {
    escribe(join(vault, 'Investigaciones', '2026-11-20-mercado-patatas.md'), nota('Mercado de las patatas', 'tarea-1'));
    escribe(join(vault, 'Investigaciones', '2026-11-21-sin-tarea.md'), '# Sin cabecera\n');
    escribe(join(vault, 'Investigaciones', 'suelta.md'), 'no es un informe');
    escribe(join(inv, 'informes', 'mercado-patatas', 'index.html'), '<h1>web</h1>');
    const lista = listarInformes(inv, vault, 60, { notasCerebro: true, webDeTarea: (id) => (id === 'tarea-1' ? 'informes/mercado-patatas/index.html' : null), floorId: 'startup' });
    expect(lista.map((i) => i.id)).toEqual(['2026-11-21-sin-tarea', '2026-11-20-mercado-patatas']);
    expect(lista[1]).toMatchObject({
      fecha: '2026-11-20',
      ambito: 'Mercado de las patatas',
      nota: 'Investigaciones/2026-11-20-mercado-patatas.md',
      documento: '/api/oficina/startup/informes/html/mercado-patatas',
    });
    expect(lista[0]).toMatchObject({ ambito: 'Sin tarea', documento: null });
  });

  it('las webs sueltas de informes/<carpeta>/index.html también salen', () => {
    escribe(join(inv, 'informes', 'huerto-urbano', 'index.html'), '<h1>web</h1>');
    const lista = listarInformes(inv, vault, 60, { notasCerebro: true, floorId: 'startup' });
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ ambito: 'Huerto urbano', documento: '/api/oficina/startup/informes/html/huerto-urbano', nota: null });
  });

  it('todo informe que entrega el piso 1 aparece en su archivador y su web se sirve con CSP', async () => {
    const claude = claudeFalso([], async (options) => {
      const h = herramienta(options, 'entregar_resultado');
      if (h) await h.handler({ titulo: 'Bicis en Lugo', resumen: 'Hay hueco.', contenido: '<h1>Bicis</h1>', formato: 'html' }, {});
    });
    const { office, post, app } = montar(claude.fn);
    await post('startup/encargar', { text: 'Investiga las bicis en Lugo y hazme una web' });
    await hasta(() => office.bus.store.tareas({ estados: ['terminada'], limite: 5 }).length === 1);
    const res = await app.request('/api/oficina/startup/informes', { headers });
    const { informes } = (await res.json()) as { informes: { ambito: string; nota: string; documento: string }[] };
    const i = informes.find((x) => x.ambito === 'Bicis en Lugo')!;
    expect(i.nota).toMatch(/^Investigaciones\/\d{4}-\d{2}-\d{2}-bicis-en-lugo\.md$/);
    expect(i.documento).toBe('/api/oficina/startup/informes/html/bicis-en-lugo');
    expect(informes.filter((x) => x.documento === i.documento)).toHaveLength(1); // la web no sale repetida
    const web = await app.request(i.documento, { headers });
    expect(web.status).toBe(200);
    // La CSP de la app (security.ts) se pone encima de la del documento: en ambos casos, sin scripts en línea.
    expect(web.headers.get('content-security-policy')).toMatch(/default-src '(none|self)'/);
    expect(web.headers.get('content-security-policy')).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(await web.text()).toContain('Bicis');
    expect((await app.request('/api/oficina/startup/informes/html/..%2F..%2Fsecreto', { headers })).status).toBe(400);
    expect((await app.request('/api/oficina/startup/informes/html/no-existe', { headers })).status).toBe(404);
  });
});
