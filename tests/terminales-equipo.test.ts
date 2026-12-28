import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { openDatabase, type DB } from '../src/server/db/db';
import { RedStore } from '../src/server/terminales/redes';
import { EquipoStore } from '../src/server/terminales/equipos';
import { AVISO_MENSAJE, AVISO_SEGUIR, AVISO_TAREA, EquipoService, type GestorEquipo } from '../src/server/terminales/equipo';
import { equipoMcpRoutes } from '../src/server/terminales/equipoMcp';
import { construirArranque, VAR_CLAVE_EQUIPO, type Ejecutables } from '../src/server/terminales/proveedores';
import { destinosDe, puedeEscribir, quienesEntregan, rolDe } from '../src/shared/equipo';
import type { RedTerminales } from '../src/shared/redes';
import type { TerminalEvent, TerminalSession, TerminalStatus } from '../src/shared/terminales';

class GestorFalso implements GestorEquipo {
  oyentes = new Set<(ev: TerminalEvent) => void>();
  escrito: { id: string; datos: string }[] = [];
  estados = new Map<string, TerminalStatus>();
  proveedores = new Map<string, TerminalSession['proveedor']>();
  on(fn: (ev: TerminalEvent) => void) {
    this.oyentes.add(fn);
    return () => this.oyentes.delete(fn);
  }
  obtener(id: string): TerminalSession {
    return { id, nombre: id.toUpperCase(), estado: this.estados.get(id) ?? 'esperando', proveedor: this.proveedores.get(id) ?? 'claude' } as TerminalSession;
  }
  estaViva(id: string) {
    return this.estados.has(id);
  }
  vistaDe?: (id: string) => string[];
  escribir(id: string, datos: string) {
    this.escrito.push({ id, datos });
  }
  cambiar(id: string, estado: TerminalStatus) {
    this.estados.set(id, estado);
    for (const fn of this.oyentes) fn({ tipo: 'estado', sesionId: id, estado });
  }
}

const esperarYa = () => Promise.resolve();
const tic = () => new Promise((r) => setTimeout(r, 0));

/** Red 1-2-1: a → b, a → c, b → d, c → d (sesiones a, b, c, d). */
function prepararRed(db: DB): { redes: RedStore; red: RedTerminales } {
  const redes = new RedStore(db);
  const vacia = redes.crear({ capas: [1, 2, 1], nombre: 'Prueba' });
  const ids = ['a', 'b', 'c', 'd'];
  const nodos = vacia.nodos.map((n, i) => ({ ...n, sesionId: ids[i]! }));
  const red = redes.guardar(vacia.id, { nodos, lineas: vacia.lineas }, new Set(ids))!;
  return { redes, red };
}

describe('lógica del equipo', () => {
  let red: RedTerminales;
  beforeEach(() => {
    red = prepararRed(openDatabase(':memory:')).red;
  });

  it('solo deja escribir siguiendo las líneas', () => {
    expect(puedeEscribir(red, 'a', 'b')).toBe(true);
    expect(puedeEscribir(red, 'b', 'a')).toBe(false);
    expect(puedeEscribir(red, 'a', 'd')).toBe(false);
    expect(puedeEscribir(red, 'b', 'd')).toBe(true);
    expect(destinosDe(red, red.nodos.find((n) => n.sesionId === 'a')!.id).sort()).toEqual(['b', 'c']);
  });

  it('con doble sentido se puede contestar', () => {
    const lineas = red.lineas.map((l) => ({ ...l, doble: true }));
    expect(puedeEscribir({ ...red, lineas }, 'b', 'a')).toBe(true);
  });

  it('roles y quién entrega', () => {
    const rol = (s: string) => rolDe(red, red.nodos.find((n) => n.sesionId === s)!);
    expect([rol('a'), rol('b'), rol('d')]).toEqual(['coordinador', 'miembro', 'entrega']);
    expect(quienesEntregan(red)).toEqual(['d']);
  });
});

describe('EquipoService', () => {
  let db: DB;
  let redes: RedStore;
  let red: RedTerminales;
  let g: GestorFalso;
  let eq: EquipoService;
  let avisos: string[];

  beforeEach(() => {
    db = openDatabase(':memory:');
    ({ redes, red } = prepararRed(db));
    g = new GestorFalso();
    for (const s of ['a', 'b', 'c', 'd']) g.estados.set(s, 'activa');
    avisos = [];
    eq = new EquipoService({ gestor: g, redes, store: new EquipoStore(db), esperar: esperarYa, avisar: (a) => avisos.push(a.texto) });
  });

  it('lanzar avisa a la capa 1 cuando queda esperando, y no antes', async () => {
    eq.lanzar(red.id, 'Haz una web', null);
    await tic();
    expect(g.escrito).toEqual([]);
    expect(eq.pendiente('a')).toBe('tarea');
    g.cambiar('a', 'esperando');
    await tic();
    await tic();
    expect(g.escrito).toEqual([
      { id: 'a', datos: AVISO_TAREA },
      { id: 'a', datos: '\r' },
    ]);
    expect(eq.pendiente('a')).toBeUndefined();
  });

  it('no deja lanzar dos equipos a la vez ni sin tarea', () => {
    expect(() => eq.lanzar(red.id, '  ', null)).toThrow(/tarea/);
    eq.lanzar(red.id, 'Uno', null);
    expect(() => eq.lanzar(red.id, 'Dos', null)).toThrow(/en curso/);
  });

  it('nunca teclea si la terminal pide permiso', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    g.cambiar('a', 'permiso');
    await tic();
    expect(g.escrito).toEqual([]);
  });

  it('no pulsa Enter si entre el texto y el Enter empieza a pedir permiso', async () => {
    let paso = 0;
    eq = new EquipoService({
      gestor: g,
      redes,
      store: new EquipoStore(db),
      esperar: async () => {
        paso++;
        if (paso === 2) g.estados.set('a', 'permiso');
      },
    });
    g.estados.set('a', 'esperando');
    eq.lanzar(red.id, 'Tarea', null);
    await tic();
    await tic();
    expect(g.escrito).toEqual([{ id: 'a', datos: AVISO_TAREA }]);
    // Cuando deja de pedir permiso y vuelve a esperar, solo falta el Enter: el texto no se teclea dos veces.
    g.cambiar('a', 'esperando');
    await tic();
    await tic();
    expect(g.escrito).toEqual([
      { id: 'a', datos: AVISO_TAREA },
      { id: 'a', datos: '\r' },
    ]);
    expect(eq.pendiente('a')).toBeUndefined();
  });

  it('pulsa Enter aunque el eco del texto haga que la terminal parezca activa (fallo visto con Claude)', async () => {
    // En la terminal real, teclear el aviso pinta la pantalla y el detector pasa a «activa» un momento.
    const escribir = g.escribir.bind(g);
    g.escribir = (id: string, datos: string) => {
      escribir(id, datos);
      if (datos !== '\r') g.estados.set(id, 'activa');
    };
    g.estados.set('a', 'esperando');
    eq.lanzar(red.id, 'Tarea', null);
    await tic();
    await tic();
    expect(g.escrito.map((e) => e.datos)).toEqual([AVISO_TAREA, '\r']);
    expect(eq.pendiente('a')).toBeUndefined();
  });

  it('mensajes: siguen las líneas, avisan al destino y se leen una vez', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    expect(eq.herramientaEnviar('a', 'b', 'Haz la portada')).toMatch(/enviado a B/);
    expect(() => eq.herramientaEnviar('a', 'd', 'hola')).toThrow(/solo a las terminales unidas/);
    expect(() => eq.herramientaEnviar('b', 'a', 'hola')).toThrow();
    g.cambiar('b', 'esperando');
    await tic();
    await tic();
    expect(g.escrito.filter((e) => e.id === 'b').map((e) => e.datos)).toEqual([AVISO_MENSAJE, '\r']);
    const leido = JSON.parse(eq.herramientaLeer('b'));
    expect(leido.mensajes).toHaveLength(1);
    expect(leido.mensajes[0].texto).toBe('Haz la portada');
    // Recuerda el papel aunque no haya llamado a estado (visto en real: la última capa respondía en pantalla).
    expect(leido.instrucciones).toMatch(/enviar_mensaje/);
    expect(JSON.parse(eq.herramientaLeer('d')).instrucciones).toMatch(/entregar_resultado/);
    expect(JSON.parse(eq.herramientaLeer('b')).mensajes).toHaveLength(0);
    expect(eq.state().mensajes).toHaveLength(1);
  });

  it('si ya leyó el mensaje antes de quedar esperando, no se le avisa', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    eq.herramientaEnviar('a', 'b', 'x');
    eq.herramientaLeer('b');
    g.cambiar('b', 'esperando');
    await tic();
    await tic();
    expect(g.escrito.filter((e) => e.id === 'b')).toEqual([]);
  });

  it('no teclea en PowerShell', async () => {
    g.proveedores.set('b', 'powershell');
    g.estados.set('b', 'esperando');
    eq.lanzar(red.id, 'Tarea', null);
    eq.herramientaEnviar('a', 'b', 'x');
    await tic();
    await tic();
    expect(g.escrito.filter((e) => e.id === 'b')).toEqual([]);
  });

  it('solo entrega la última capa y el equipo termina al entregar todas', () => {
    eq.lanzar(red.id, 'Tarea', null);
    expect(() => eq.herramientaEntregar('b', 'algo')).toThrow(/última capa/);
    expect(eq.herramientaEntregar('d', 'La web está lista')).toMatch(/ha terminado/);
    const { run } = eq.state().equipos[red.id]!;
    expect(run.estado).toBe('entregado');
    expect(run.entregas[0]!.texto).toBe('La web está lista');
    expect(avisos).toEqual(['El equipo «Prueba» ha entregado el resultado.']);
  });

  it('estado fuera de una red y sin tarea', () => {
    expect(eq.herramientaEstado('zzz')).toMatch(/ningún equipo/);
    const e = JSON.parse(eq.herramientaEstado('b'));
    expect(e.tarea).toBeNull();
    eq.lanzar(red.id, 'Tarea X', null);
    const e2 = JSON.parse(eq.herramientaEstado('a'));
    expect(e2.tarea).toBe('Tarea X');
    expect(e2.tu.rol).toBe('coordinadora');
    expect(e2.puedesEscribirA.map((p: { id: string }) => p.id).sort()).toEqual(['b', 'c']);
  });

  it('terminar detiene el equipo y quita los avisos pendientes', () => {
    eq.lanzar(red.id, 'Tarea', null);
    expect(eq.terminar(red.id)!.estado).toBe('detenido');
    expect(eq.pendiente('a')).toBeUndefined();
    expect(() => eq.herramientaEnviar('a', 'b', 'x')).toThrow(/ninguna tarea/);
  });

  it('sabe si una terminal está en un equipo en curso (para no dejar quitarla)', () => {
    expect(eq.sesionEnEquipo('b')).toBe(false);
    eq.lanzar(red.id, 'Tarea', null);
    expect(eq.sesionEnEquipo('b')).toBe(true);
    expect(eq.sesionEnEquipo('zzz')).toBe(false);
    eq.terminar(red.id);
    expect(eq.sesionEnEquipo('b')).toBe(false);
  });

  it('tras reiniciar o reanudar, avisa de los mensajes que siguen sin leer', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    eq.herramientaEnviar('a', 'b', 'haz slugify');
    // El servidor se reinicia: un servicio nuevo sin avisos en memoria; b se reanuda (clave nueva) y queda esperando.
    const g2 = new GestorFalso();
    g2.estados.set('b', 'iniciando');
    const eq2 = new EquipoService({ gestor: g2, redes, store: new EquipoStore(db), esperar: esperarYa });
    eq2.nuevaClave('b');
    g2.cambiar('b', 'esperando');
    await tic();
    expect(g2.escrito.map((e) => e.datos)).toEqual([AVISO_MENSAJE, '\r']);
    // Si vuelve a quedar esperando sin leerlos, no se repite el aviso (no se entra en bucle).
    g2.escrito = [];
    g2.cambiar('b', 'activa');
    g2.cambiar('b', 'esperando');
    await tic();
    expect(g2.escrito).toEqual([]);
  });

  it('tras reanudar, quien ya leyó su encargo pero no ha entregado recibe «sigue»; quien no tiene trabajo aún, nada', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    eq.herramientaEnviar('a', 'b', 'haz slugify');
    eq.herramientaLeer('b');
    eq.herramientaEnviar('b', 'd', 'slugify hecho');
    eq.herramientaLeer('d');
    const g2 = new GestorFalso();
    const eq2 = new EquipoService({ gestor: g2, redes, store: new EquipoStore(db), esperar: esperarYa });
    for (const s of ['a', 'b', 'c', 'd']) {
      g2.estados.set(s, 'iniciando');
      eq2.nuevaClave(s);
      g2.cambiar(s, 'esperando');
    }
    await tic();
    const avisados = (s: string) => g2.escrito.filter((e) => e.id === s).map((e) => e.datos);
    expect(avisados('a')).toEqual([AVISO_SEGUIR, '\r']); // coordinadora que ya repartió
    expect(avisados('b')).toEqual([AVISO_SEGUIR, '\r']);
    expect(avisados('c')).toEqual([]); // aún no le ha llegado nada: no tiene trabajo
    expect(avisados('d')).toEqual([AVISO_SEGUIR, '\r']);
  });

  it('tras reanudar espera más antes de teclear: la CLI aún carga la conversación y se comería el Enter', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    eq.herramientaEnviar('a', 'b', 'x');
    const esperas: number[] = [];
    const g2 = new GestorFalso();
    g2.estados.set('b', 'iniciando');
    const eq2 = new EquipoService({ gestor: g2, redes, store: new EquipoStore(db), esperar: async (ms) => void esperas.push(ms) });
    eq2.nuevaClave('b');
    g2.cambiar('b', 'esperando');
    await tic();
    expect(esperas[0]).toBeGreaterThanOrEqual(5000);
    expect(g2.escrito.map((e) => e.datos)).toEqual([AVISO_MENSAJE, '\r']);
  });

  it('si tras el Enter el aviso sigue en la entrada y la terminal esperando, pulsa Enter una vez más (visto al reanudar Claude)', async () => {
    const vistas = new Map<string, string[]>();
    g.vistaDe = (id: string) => vistas.get(id) ?? [];
    g.estados.set('a', 'esperando');
    vistas.set('a', ['> ' + AVISO_TAREA.slice(-40), '────']);
    eq.lanzar(red.id, 'Tarea', null);
    await tic();
    await tic();
    expect(g.escrito.map((e) => e.datos)).toEqual([AVISO_TAREA, '\r', '\r']);
  });

  it('si el Enter entró (la pantalla ya no muestra el aviso), no repite', async () => {
    g.vistaDe = () => ['● Trabajando…'];
    g.estados.set('a', 'esperando');
    eq.lanzar(red.id, 'Tarea', null);
    await tic();
    await tic();
    expect(g.escrito.map((e) => e.datos)).toEqual([AVISO_TAREA, '\r']);
  });

  it('tras reanudar la coordinadora sin haber mandado nada, se le recuerda la tarea', async () => {
    eq.lanzar(red.id, 'Tarea', null);
    const g2 = new GestorFalso();
    g2.estados.set('a', 'iniciando');
    const eq2 = new EquipoService({ gestor: g2, redes, store: new EquipoStore(db), esperar: esperarYa });
    eq2.nuevaClave('a');
    g2.cambiar('a', 'esperando');
    await tic();
    expect(g2.escrito.map((e) => e.datos)).toEqual([AVISO_TAREA, '\r']);
  });

  it('claves: una por terminal, la nueva sustituye a la anterior', () => {
    const k1 = eq.nuevaClave('a');
    expect(eq.sesionDeClave(k1)).toBe('a');
    const k2 = eq.nuevaClave('a');
    expect(eq.sesionDeClave(k1)).toBeNull();
    expect(eq.sesionDeClave(k2)).toBe('a');
    expect(eq.sesionDeClave('')).toBeNull();
    expect(eq.sesionDeClave(undefined)).toBeNull();
  });

  describe('MCP por HTTP', () => {
    let app: Hono;
    let clave: string;
    const post = (cuerpo: unknown, cab: Record<string, string> = {}) =>
      app.request('/mcp/equipo', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${clave}`, ...cab }, body: JSON.stringify(cuerpo) });

    beforeEach(() => {
      app = new Hono().route('/', equipoMcpRoutes(eq));
      clave = eq.nuevaClave('a');
    });

    it('sin clave válida o con Origin no deja pasar', async () => {
      expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer mala' })).status).toBe(401);
      expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'http://evil.test' })).status).toBe(403);
    });

    it('initialize, notificación, tools/list y tools/call', async () => {
      const ini = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })).json();
      expect(ini.result.protocolVersion).toBe('2025-03-26');
      expect(ini.result.serverInfo.name).toBe('equipo');
      expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
      const lista = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
      expect(lista.result.tools.map((t: { name: string }) => t.name)).toEqual(['estado', 'enviar_mensaje', 'leer_mensajes', 'entregar_resultado']);
      eq.lanzar(red.id, 'Tarea', null);
      const env = await (await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'enviar_mensaje', arguments: { para: 'd', texto: 'hola' } } })).json();
      expect(env.result.isError).toBe(true);
      const bien = await (await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'enviar_mensaje', arguments: { para: 'B', texto: 'hola' } } })).json();
      expect(bien.result.isError).toBeUndefined();
      expect(bien.result.content[0].text).toMatch(/enviado/);
    });

    it('GET no abre flujo y JSON roto da error', async () => {
      expect((await app.request('/mcp/equipo', { headers: { authorization: `Bearer ${clave}` } })).status).toBe(405);
      const r = await app.request('/mcp/equipo', { method: 'POST', headers: { authorization: `Bearer ${clave}` }, body: '{' });
      expect(r.status).toBe(400);
    });
  });
});

describe('arranque con el MCP equipo', () => {
  const E: Ejecutables = { claude: 'claude.exe', node: 'node.exe', codexJs: 'codex.js', opencode: 'opencode.exe', powershell: 'powershell.exe' };
  const equipo = { url: 'http://127.0.0.1:4310/mcp/equipo', clave: 'secreta' };

  it('Claude: --mcp-config con la clave por variable, nunca en los argumentos', () => {
    const a = construirArranque('claude-haiku', E, {}, { equipo });
    const i = a.args.indexOf('--mcp-config');
    const cfg = JSON.parse(a.args[i + 1]!);
    expect(cfg.mcpServers.equipo).toEqual({ type: 'http', url: equipo.url, headers: { Authorization: `Bearer \${${VAR_CLAVE_EQUIPO}}` } });
    expect(a.env[VAR_CLAVE_EQUIPO]).toBe('secreta');
    expect(a.args.join(' ')).not.toContain('secreta');
  });

  it('con el bot de Atlas: la terminal no recibe tokens de Telegram y aparta los hooks del bot antiguo', () => {
    const base = { TELEGRAM_ATLAS_BOT_TOKEN: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TELEGRAM_ATLAS_CHAT_ID: '42', TELEGRAM_BOT_TOKEN: 'x', PATH: 'p' };
    const a = construirArranque('claude-haiku', E, base, {});
    expect(a.env.PERSONALOS_PERMISOS_TELEGRAM).toBe('1');
    expect(a.env.TELEGRAM_ATLAS_BOT_TOKEN).toBeUndefined();
    expect(a.env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(a.env.PATH).toBe('p');
    expect(construirArranque('claude-haiku', E, { PATH: 'p' }, {}).env.PERSONALOS_PERMISOS_TELEGRAM).toBeUndefined();
  });

  it('Claude: las herramientas del MCP equipo van permitidas (sin pedir permiso a cada mensaje), y solo esas', async () => {
    const { HERRAMIENTAS_EQUIPO } = await import('../src/server/terminales/equipoMcp');
    const a = construirArranque('claude-haiku', E, {}, { equipo });
    const permitidas = a.args.filter((x) => x.startsWith('--allowedTools='));
    expect(permitidas).toHaveLength(1);
    expect(permitidas[0]!.slice('--allowedTools='.length).split(',').sort()).toEqual(HERRAMIENTAS_EQUIPO.map((h) => `mcp__equipo__${h.name}`).sort());
    expect(construirArranque('claude-haiku', E, {}, {}).args.some((x) => x.startsWith('--allowedTools'))).toBe(false);
  });

  it('Codex: url y bearer_token_env_var con -c', () => {
    const a = construirArranque('codex', E, {}, { equipo });
    expect(a.args).toContain(`mcp_servers.equipo.url="${equipo.url}"`);
    expect(a.args).toContain(`mcp_servers.equipo.bearer_token_env_var="${VAR_CLAVE_EQUIPO}"`);
    expect(a.args.join(' ')).not.toContain('secreta');
  });

  it('OpenCode: servidor remoto en la config por sesión', () => {
    const a = construirArranque('oc-glm', E, {}, { equipo });
    const cfg = JSON.parse(a.env.OPENCODE_CONFIG_CONTENT!);
    expect(cfg.mcp.equipo.url).toBe(equipo.url);
    expect(cfg.model).toBe('opencode/glm-5.3-flash-free');
  });

  it('PowerShell no lleva nada y una dirección rara se rechaza', () => {
    const a = construirArranque('powershell', E, {}, { equipo });
    expect(a.env[VAR_CLAVE_EQUIPO]).toBeUndefined();
    expect(() => construirArranque('claude-haiku', E, {}, { equipo: { url: 'http://evil.test/mcp/equipo', clave: 'x' } })).toThrow();
  });
});

describe('destellos de las líneas', () => {
  it('solo las líneas con un mensaje reciente', async () => {
    const { destellos } = await import('../src/client/pages/terminales/red');
    const ahora = Date.parse('2026-11-20T10:00:10Z');
    const m = (de: string, a: string, at: string) => ({ de, a, at });
    const s = destellos([m('x', 'y', '2026-11-20T10:00:09Z'), m('y', 'z', '2026-11-20T10:00:01Z'), m('q', 'r', 'roto')], ahora, 3000);
    expect([...s]).toEqual(['x>y']);
  });
});

describe('forma congelada con el equipo en curso', () => {
  it('mover o renombrar no cambia la forma; líneas, capas o terminales sí', async () => {
    const { mismaForma } = await import('../src/shared/equipo');
    const { red } = prepararRed(openDatabase(':memory:'));
    expect(mismaForma(red, { ...red, nodos: red.nodos.map((n) => ({ ...n, x: 0.5, y: 0.5 })) })).toBe(true);
    expect(mismaForma(red, { ...red, lineas: [...red.lineas].reverse() })).toBe(true);
    expect(mismaForma(red, { ...red, lineas: red.lineas.slice(1) })).toBe(false);
    expect(mismaForma(red, { ...red, lineas: red.lineas.map((l, i) => (i === 0 ? { ...l, doble: true } : l)) })).toBe(false);
    expect(mismaForma(red, { ...red, nodos: red.nodos.map((n, i) => (i === 3 ? { ...n, sesionId: null } : n)) })).toBe(false);
  });
});
