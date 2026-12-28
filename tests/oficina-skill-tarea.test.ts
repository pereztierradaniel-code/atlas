import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import type { EngineQuery, QueryFn } from '../src/server/engine/engine';
import { avisoDeTarea } from '../src/server/oficina/avisos';
import { pideRespuesta } from '../src/server/oficina/skill-tarea';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => boolean) {
  const fin = Date.now() + 2000;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición');
    await tick();
  }
}

const PREGUNTA = 'No puedo lanzar `/ideas-negocio` desde este piso.\n\n**Quiero usar** `ideas-negocio` · **Para qué:** evaluar tu idea.\n\nLa parte cara es tuya.';

let dir: string;
let ctx: AppContext;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'skill-'));
  mkdirSync(join(dir, 'vault'));
  mkdirSync(join(dir, 'inv', 'informes'), { recursive: true });
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: join(dir, 'vault') }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Claude simulado que contesta, por orden, cada texto de `respuestas`. */
function montar(respuestas: (string | (() => string))[]) {
  const recibidos: string[] = [];
  const fn: QueryFn = ({ prompt }) => {
    const iter = (async function* (): AsyncGenerator<SDKMessage> {
      yield { type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku-5-5' } as unknown as SDKMessage;
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
        recibidos.push(m.message.content as string);
        const r = respuestas.shift() ?? 'Hecho.';
        const texto = typeof r === 'string' ? r : r();
        yield { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: texto }] } } as unknown as SDKMessage;
        yield { type: 'result', subtype: 'success', result: texto, session_id: 's1', total_cost_usd: 0 } as unknown as SDKMessage;
      }
    })();
    return { [Symbol.asyncIterator]: () => iter, interrupt: async () => undefined, close: () => void iter.return(undefined) } as EngineQuery;
  };
  const o = new Office(ctx, { queryFn: fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: join(dir, 'inv') }), recordDir: null });
  const encargar = (instruccion: string, mensajeId: string) => {
    const r = o.encargarTarea({ planta: '1', instruccion, origen: 'atlas', mensajeId });
    if (!r.ok) throw new Error(r.error);
    return r.tareaId;
  };
  const estado = (id: string) => o.bus.store.tarea(id)!.estado;
  return { o, encargar, estado, recibidos };
}

describe('tareas con skill', () => {
  it('si solo pregunta, la tarea queda esperando a Dani y avisa', async () => {
    const m = montar([PREGUNTA]);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) !== 'ejecutando');
    expect(m.estado(id)).toBe('esperando');
    const a = avisoDeTarea(m.o.bus.store.tarea(id)!, () => 'Investigación')!;
    expect(a.tipo).toBe('ayuda');
    expect(a.texto).toContain('espera tu respuesta');
  });

  it('al contestar en el chat del piso sigue la misma tarea y termina', async () => {
    const m = montar([PREGUNTA, 'Informe entregado.']);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) === 'esperando');
    await m.o.floor('startup')!.send('adelante');
    await hasta(() => m.estado(id) === 'terminada');
    expect(m.o.bus.store.tarea(id)!.resumen).toBe('Informe entregado.');
  });

  it('mientras espera, otra tarea queda en cola; al cancelarla, la siguiente empieza', async () => {
    const m = montar([PREGUNTA, 'Listo.']);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) === 'esperando');
    const otra = m.encargar('/ideas-negocio y', 'b');
    expect(m.estado(otra)).toBe('pendiente');
    await m.o.cancelarTarea(id);
    await hasta(() => m.estado(otra) === 'terminada');
    expect(m.estado(id)).toBe('cancelada');
  });

  it('si el piso se duerme sin respuesta, queda interrumpida y la cola avanza', async () => {
    const m = montar([PREGUNTA, 'Listo.']);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) === 'esperando');
    const otra = m.encargar('/ideas-negocio y', 'b');
    m.o.floor('startup')!.shutdown();
    expect(m.estado(id)).toBe('interrumpida');
    await hasta(() => m.estado(otra) === 'terminada');
  });

  it('al apagar la oficina no arranca lo que estaba en cola', async () => {
    const m = montar([PREGUNTA, 'Listo.']);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) === 'esperando');
    const otra = m.encargar('/ideas-negocio y', 'b');
    m.o.shutdown();
    await tick(30);
    expect(m.estado(otra)).toBe('pendiente');
  });

  it('con un informe nuevo está terminada aunque acabe con una pregunta', async () => {
    const m = montar([
      () => {
        writeFileSync(join(dir, 'inv', 'informes', '2026-12-22 Bares.md'), '# Informe');
        return 'Aquí tienes el informe. ¿Quieres que profundice?';
      },
    ]);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) !== 'ejecutando');
    expect(m.estado(id)).toBe('terminada');
  });

  it('una orden de Atlas no se toma como la respuesta de Dani', async () => {
    const m = montar([PREGUNTA, 'Listo.']);
    const id = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(id) === 'esperando');
    expect(m.o.encargar('1', 'resume mis correos')).toMatchObject({ ok: false });
    await tick(30);
    expect(m.estado(id)).toBe('esperando');
    expect(m.recibidos).toHaveLength(1);
    expect(m.o.startDemo('startup')).toBe(false);
  });

  it('la marca final de la skill manda sobre lo que parezca el texto', async () => {
    const m = montar(['Conclusiones A, B y C. ¿Quieres que lo pase a un documento?\n\n[TAREA TERMINADA]', 'Necesito la zona.\n\n[ESPERO RESPUESTA]']);
    const una = m.encargar('/ideas-negocio x', 'a');
    await hasta(() => m.estado(una) !== 'ejecutando');
    expect(m.estado(una)).toBe('terminada');
    expect(m.o.bus.store.tarea(una)!.resumen).not.toContain('[');
    const dos = m.encargar('/ideas-negocio y', 'b');
    writeFileSync(join(dir, 'inv', 'informes', 'borrador.md'), 'a medias'); // un borrador no cierra la tarea
    await hasta(() => !['ejecutando', 'pendiente'].includes(m.estado(dos)));
    expect(m.estado(dos)).toBe('esperando');
  });

  it('distingue una pregunta de un resultado', () => {
    expect(pideRespuesta('Nota: responde a la necesidad de los autónomos.')).toBe(false);
    expect(pideRespuesta('Confirma la hipótesis de que hay demanda: 8/10.')).toBe(false);
    expect(pideRespuesta(`Las reglas dicen «**Quiero usar** x». ${'Resultado. '.repeat(200)}`)).toBe(false);
    for (const t of ['Necesito saber la zona.', 'Para empezar, indícame la zona.', 'Pásame la zona y el dinero.', '¿Qué zona? Cuando me lo digas, empiezo.']) expect(pideRespuesta(t), t).toBe(true);
    expect(pideRespuesta(PREGUNTA)).toBe(true);
    expect(pideRespuesta('Antes de empezar:\n1. ¿Zona?\n2. ¿Dinero?')).toBe(true);
    expect(pideRespuesta('Me faltan datos. Dime la zona y el presupuesto.')).toBe(true);
    expect(pideRespuesta('Veredicto: la idea aguanta.\n\n¿Por qué? Porque hay demanda.\n\nPuntuación: 7/10.')).toBe(false);
    expect(pideRespuesta('Informe entregado.')).toBe(false);
  });
});
