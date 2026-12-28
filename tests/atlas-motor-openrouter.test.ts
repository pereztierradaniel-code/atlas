import { afterEach, describe, expect, it } from 'vitest';
import { avisosPendientes } from '../src/server/oficina/avisos';
import { mensajeEntrega, PROMPT_OPENROUTER, recortarAlContexto } from '../src/server/atlas-motor/motor-openrouter';
import { SYSTEM_PROMPT } from '../src/server/engine/engine';
import { ErrorOpenRouter } from '../src/server/openrouter/cliente';
import { esperarTarjeta, montar, reservaFalsa, type Montaje } from './motor-openrouter-falso';

const CUOTA = /^Se ha agotado la cuota diaria gratuita de OpenRouter de tu cuenta; vuelve a estar disponible hacia las \d\d:\d\d\.$/;

let m: Montaje | null = null;
afterEach(() => {
  m?.motor.dispose();
  m = null;
});

describe('AtlasOpenRouterEngine', () => {
  it('mantiene la personalidad del motor Claude y añade las reglas nuevas', () => {
    const personalidad = SYSTEM_PROMPT.split('## Reglas de esta pantalla')[0]!.trim();
    expect(PROMPT_OPENROUTER.startsWith(personalidad)).toBe(true);
    expect(PROMPT_OPENROUTER).toContain('delegar_a_planta');
    expect(PROMPT_OPENROUTER).toContain('El destino nunca lo eliges tú');
    expect(PROMPT_OPENROUTER).toContain('sin añadir ni cambiar nada');
  });

  it('la personalidad es la del mercenario bocazas y llama «Jefe» a Dani en los dos motores', () => {
    for (const p of [SYSTEM_PROMPT, PROMPT_OPENROUTER]) {
      expect(p).toContain('al estilo Deadpool');
      expect(p).toContain('le llamas «Jefe»');
      expect(p).toContain('Lo útil va primero');
    }
  });

  it('una pregunta sencilla se resuelve sin crear tareas y el estado muestra el modelo', async () => {
    m = montar((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'hoy', args: {} }] } : { texto: 'Hoy tienes el día libre, milagro.' }));
    const r = await m.motor.send('¿qué tengo hoy?');
    expect(r).toBe('Hoy tienes el día libre, milagro.');
    expect(m.encargos).toHaveLength(0);
    expect(m.bus.store.tareas()).toHaveLength(0);
    const st = m.motor.state();
    expect(st.status).toBe('idle');
    expect(st.modelo?.id).toBe('a/modelo-a:free');
    expect(st.cuota).toEqual({ agotada: false, reinicio: null });
    // El resultado de «hoy» volvió al modelo como mensaje de herramienta.
    expect(m.peticiones[1]!.messages.some((x) => x.role === 'tool')).toBe(true);
  });

  it('conserva todo el historial al cambiar de modelo a mitad de un turno', async () => {
    m = montar((p, n) => {
      if (n === 0) return { herramientas: [{ nombre: 'buscar_conversaciones', args: { consulta: 'patatas' } }] };
      if (p.model.startsWith('a/')) return { error: new ErrorOpenRouter('cuota-modelo', 'rate-limited upstream', 429) };
      return { texto: 'Listo, desde el modelo B.' };
    });
    const r = await m.motor.send('¿Hablamos de patatas?');
    expect(r).toBe('Listo, desde el modelo B.');
    const ultimaA = m.peticiones.filter((p) => p.model.startsWith('a/')).at(-1)!;
    const deB = m.peticiones.find((p) => p.model.startsWith('b/'))!;
    // B recibe exactamente lo mismo que el último intento de A: sistema, Dani, llamada y resultado.
    expect(deB.messages).toEqual(ultimaA.messages);
    expect(deB.messages.map((x) => x.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(m.motor.state().modelo?.id).toBe('b/modelo-b:free');
    expect(m.almacenOR.cambios()[0]).toMatchObject({ de: 'a/modelo-a:free', a: 'b/modelo-b:free' });
  });

  it('sin reserva y con la cuota diaria agotada sale el mensaje claro, en el chat y como aviso de error', async () => {
    m = montar(() => ({ error: new ErrorOpenRouter('cuota-diaria-cuenta', 'free-models-per-day', 429) }));
    const r = await m.motor.send('Hola');
    expect(r).toMatch(CUOTA);
    const st = m.motor.state();
    expect(st.messages.at(-1)).toMatchObject({ from: 'atlas', text: r });
    expect(st.cuota?.agotada).toBe(true);
    expect(st.cuota?.reinicio).toBeTruthy();
    const avisos = avisosPendientes(m.ctx);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tipo: 'error', texto: r });
    // Un segundo mensaje con la cuenta en pausa no repite el aviso ni llama al modelo.
    const llamadas = m.peticiones.length;
    expect(await m.motor.send('¿Sigues?')).toMatch(CUOTA);
    expect(m.peticiones.length).toBe(llamadas);
    expect(avisosPendientes(m.ctx)).toHaveLength(1);
  });

  it('sin reserva y con todos los modelos agotados termina con un error claro y sin bucle', async () => {
    m = montar(() => ({ error: new ErrorOpenRouter('cuota-modelo', 'rate-limited upstream', 429) }));
    await expect(m.motor.send('Hola')).rejects.toThrow('No hay ningún modelo gratuito disponible');
    expect(m.peticiones.length).toBeLessThanOrEqual(5);
    expect(m.motor.state().status).toBe('error');
  });

  it('con ATLAS_RESERVA_CLAUDE=1 el turno lo atiende el motor Claude', async () => {
    const reserva = reservaFalsa();
    m = montar(() => ({ error: new ErrorOpenRouter('cuota-diaria-cuenta', 'free-models-per-day', 429) }), { reserva: reserva.motor, reservaActiva: true });
    const r = await m.motor.send('¿Qué hora es en Tokio?');
    expect(r).toBe('Te contesto yo, Claude, de reserva.');
    expect(reserva.enviados).toHaveLength(1);
    expect(reserva.enviados[0]).toContain('¿Qué hora es en Tokio?');
    expect(m.motor.state().messages.at(-1)).toMatchObject({ from: 'atlas', text: r });
    expect(m.motor.state().error).toBeNull();
  });

  it('la reserva por defecto se activa solo con ATLAS_RESERVA_CLAUDE=1', async () => {
    const reserva = reservaFalsa();
    const antes = process.env.ATLAS_RESERVA_CLAUDE;
    try {
      process.env.ATLAS_RESERVA_CLAUDE = '0';
      m = montar(() => ({ error: new ErrorOpenRouter('cuota-modelo', 'x', 429) }), { reserva: reserva.motor });
      // `montar` fija reservaActiva; aquí se comprueba el valor por defecto creando el motor sin ella.
      const { AtlasOpenRouterEngine } = await import('../src/server/atlas-motor/motor-openrouter');
      const { Rotador } = await import('../src/server/openrouter/rotador');
      const { AlmacenMemoria } = await import('../src/server/openrouter/almacen');
      const motor = new AtlasOpenRouterEngine(m.ctx, {
        rotador: new Rotador(() => ['a:free'], new AlmacenMemoria()),
        chat: async () => {
          throw new ErrorOpenRouter('cuota-modelo', 'x', 429);
        },
        reserva: reserva.motor,
      });
      await expect(motor.send('uno')).rejects.toThrow();
      expect(reserva.enviados).toHaveLength(0);
      process.env.ATLAS_RESERVA_CLAUDE = '1';
      await motor.send('dos');
      expect(reserva.enviados).toHaveLength(1);
      motor.dispose();
    } finally {
      if (antes === undefined) delete process.env.ATLAS_RESERVA_CLAUDE;
      else process.env.ATLAS_RESERVA_CLAUDE = antes;
    }
  });

  it('escribir un .env se bloquea sin preguntar; ejecutar un comando saca tarjeta', async () => {
    m = montar((_p, n) => {
      if (n === 0) return { herramientas: [{ nombre: 'escribir_archivo', args: { ruta: '.env', contenido: 'X=1' } }] };
      if (n === 1) return { herramientas: [{ nombre: 'ejecutar_comando', args: { comando: 'echo hola' } }] };
      return { texto: 'Vale.' };
    });
    const turno = m.motor.send('Haz cosas');
    const tarjeta = await esperarTarjeta(m.motor);
    expect(tarjeta.summary).toBe('Ejecutar: echo hola');
    m.motor.answer(tarjeta.id, false);
    expect(await turno).toBe('Vale.');
    const lineas = m.motor.state().messages.filter((x) => x.from === 'tool').map((x) => x.text);
    expect(lineas[0]).toMatch(/^Bloqueado: /);
    expect(lineas[1]).toBe('Denegado: Ejecutar: echo hola');
  });

  it('detener corta el turno y deniega la tarjeta pendiente', async () => {
    m = montar((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'ejecutar_comando', args: { comando: 'echo hola' } }] } : { texto: 'no debería llegar' }));
    const turno = m.motor.send('Ejecuta algo');
    await esperarTarjeta(m.motor);
    await m.motor.stop();
    await expect(turno).rejects.toThrow('Detenido');
    expect(m.motor.busy).toBe(false);
    expect(m.motor.state().pending).toHaveLength(0);
  });

  it('usa el mismo historial (kv atlasChat) y reset lo borra', async () => {
    m = montar(() => ({ texto: 'Hola, Dani.' }));
    await m.motor.send('Hola');
    expect(m.ctx.kv.get<unknown[]>('atlasChat')).toHaveLength(2);
    m.motor.reset();
    expect(m.ctx.kv.get<unknown[]>('atlasChat')).toEqual([]);
  });
});

describe('recortarAlContexto', () => {
  it('guarda el sistema y lo más reciente, sin dejar resultados de herramienta huérfanos', () => {
    const largo = 'x'.repeat(4000);
    const msgs = [
      { role: 'system' as const, content: 'sistema' },
      { role: 'user' as const, content: largo },
      { role: 'assistant' as const, content: null, tool_calls: [{ id: '1', type: 'function' as const, function: { name: 'hoy', arguments: '{}' } }] },
      { role: 'tool' as const, tool_call_id: '1', content: largo },
      { role: 'user' as const, content: 'último' },
    ];
    const r = recortarAlContexto(msgs, 5000, 0);
    expect(r[0]!.role).toBe('system');
    expect(r.at(-1)!.content).toBe('último');
    expect(r[1]!.role).not.toBe('tool');
    expect(recortarAlContexto(msgs, 1_000_000)).toEqual(msgs);
  });
});

describe('entrega de resultados (paso 7)', () => {
  it('una tarea terminada añade el mensaje con su adjunto sin gastar tokens, y avisa con la nota', async () => {
    m = montar(() => ({ texto: 'no se usa' }));
    const { tarea } = m.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Investiga el mercado de las patatas', mensajeId: 'm1' });
    m.bus.estadoTarea(tarea.id, 'ejecutando');
    m.bus.estadoTarea(tarea.id, 'terminada', { resumen: 'El mercado crece un 3 %.', nota: 'Oficina/Investigación/2026-11-21-mercado-de-las-patatas.md' });
    const ultimo = m.motor.state().messages.at(-1)!;
    expect(ultimo.from).toBe('atlas');
    expect(ultimo.text).toBe('Investigación ha terminado «mercado de las patatas»: El mercado crece un 3 %.');
    expect(ultimo.adjunto).toEqual({ tipo: 'nota', ruta: 'Oficina/Investigación/2026-11-21-mercado-de-las-patatas.md', titulo: 'mercado de las patatas', tareaId: tarea.id });
    expect(m.peticiones).toHaveLength(0);
    expect(m.bus.store.tarea(tarea.id)!.atlasAvisado).toBe(true);
    expect(avisosPendientes(m.ctx).at(-1)).toMatchObject({ tipo: 'terminado', tareaId: tarea.id, nota: 'Oficina/Investigación/2026-11-21-mercado-de-las-patatas.md' });
    // Otro cambio de estado no lo repite.
    m.bus.estadoTarea(tarea.id, 'terminada');
    expect(m.motor.state().messages.filter((x) => x.adjunto)).toHaveLength(1);
  });

  it('los fallos y las interrupciones llegan igual, con su estado', () => {
    m = montar(() => ({ texto: 'no se usa' }));
    const a = m.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Tarea que falla', mensajeId: 'm1' }).tarea;
    const b = m.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Tarea interrumpida', mensajeId: 'm2' }).tarea;
    m.bus.estadoTarea(a.id, 'fallida', { error: 'Claude Opus 5.5 no está disponible en tu suscripción' });
    m.bus.estadoTarea(b.id, 'interrumpida');
    const textos = m.motor.state().messages.map((x) => x.text);
    expect(textos).toContain('Investigación no ha podido terminar «Tarea que falla»: Claude Opus 5.5 no está disponible en tu suscripción');
    expect(textos).toContain('Investigación ha quedado interrumpida en «Tarea interrumpida». Puedes reanudarla desde la oficina.');
    expect(avisosPendientes(m.ctx).map((x) => x.tipo)).toEqual(['error', 'ayuda']);
  });

  it('las tareas que acabaron con el chat cerrado se entregan al conectar el bus, y el resultado sobrevive', async () => {
    m = montar(() => ({ texto: 'no se usa' }));
    m.motor.linkTareas(null);
    const t = m.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Informe breve', mensajeId: 'm9' }).tarea;
    m.bus.estadoTarea(t.id, 'terminada', { resumen: 'Hecho.' });
    expect(m.motor.state().messages).toHaveLength(0);
    m.motor.linkTareas(m.bus);
    expect(m.motor.state().messages.at(-1)!.text).toBe('Investigación ha terminado «Informe breve»: Hecho.');
    m.motor.linkTareas(m.bus);
    expect(m.motor.state().messages).toHaveLength(1);
  });

  it('listar_tareas_oficina y resultado_tarea consultan la base de datos', async () => {
    m = montar(() => ({ texto: 'no se usa' }));
    const t = m.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Informe de patatas', mensajeId: 'm1' }).tarea;
    m.bus.estadoTarea(t.id, 'terminada', { resumen: 'Resumen guardado.' });
    const bus = m.bus;
    m.motor.dispose();
    m = montar((p, n) => {
      if (n === 0) return { herramientas: [{ nombre: 'listar_tareas_oficina', args: {} }] };
      if (n === 1) return { herramientas: [{ nombre: 'resultado_tarea', args: { id: t.id } }] };
      return { texto: 'Aquí lo tienes.' };
    });
    m.motor.linkTareas(bus);
    await m.motor.send('¿Cómo fue lo de las patatas?');
    const tools = m.peticiones.at(-1)!.messages.filter((x) => x.role === 'tool').map((x) => x.content ?? '');
    expect(tools[0]).toContain(t.id);
    expect(JSON.parse(tools[1]!)).toMatchObject({ id: t.id, estado: 'terminada', resumen: 'Resumen guardado.' });
  });

  it('mensajeEntrega con documento web lleva adjunto web', () => {
    const r = mensajeEntrega({
      id: 't1', planta: 'startup', origen: 'atlas', instruccion: 'Web de patatas', textoOriginal: null, idemKey: 'k', estado: 'terminada', modeloCoordinador: null,
      tokens: 0, topeTokens: null, resumen: 'ok', nota: null, web: 'informes/patatas/index.html', error: null, checkpoint: null, atlasAvisado: false,
      createdAt: '', startedAt: null, endedAt: null,
    });
    expect(r.adjunto).toMatchObject({ tipo: 'web', tareaId: 't1' });
  });
});

describe('arreglos de la revisión de Codex', () => {
  it('escribir_archivo no escribe fuera del segundo cerebro, aunque la ruta sea absoluta', async () => {
    const { herramientasAtlas } = await import('../src/server/atlas-motor/herramientas');
    m = montar(() => ({ texto: 'no se usa' }));
    const e = { ctx: m.ctx, office: null, terminales: null, tareas: null, historial: () => [] };
    const h = herramientasAtlas(e).find((x) => x.nombre === 'escribir_archivo')!;
    const fuera = process.platform === 'win32' ? String.raw`C:\Windows\atlas-prueba.txt` : '/tmp/atlas-prueba.txt';
    expect(h.permiso!({ ruta: fuera, contenido: 'x' }, e)?.level).toBe('deny');
    expect(h.permiso!({ ruta: '../fuera.md', contenido: 'x' }, e)?.level).toBe('deny');
    expect(h.permiso!({ ruta: 'Notas/nueva.md', contenido: 'x' }, e)?.level).toBe('ask');
    expect(await h.ejecutar({ ruta: fuera, contenido: 'x' }, e)).toMatch(/no está dentro del segundo cerebro/);
  });

  it('los alias de borrado recursivo de PowerShell se bloquean', async () => {
    const { classifyTool } = await import('../src/server/engine/permissions');
    for (const c of [String.raw`ri -Recurse C:\datos`, String.raw`rd C:\datos -r`, 'Get-ChildItem | ri -Recurse', 'erase -Recurse x']) {
      expect(classifyTool('PowerShell', { command: c }).level, c).toBe('deny');
    }
    expect(classifyTool('PowerShell', { command: 'Get-ChildItem -Recurse' }).level).toBe('ask');
  });

  it('detener corta un comando en marcha', async () => {
    m = montar((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'ejecutar_comando', args: { comando: process.platform === 'win32' ? 'Start-Sleep -Seconds 30' : 'sleep 30' } }] } : { texto: 'fin' }));
    const turno = m.motor.send('Ejecuta algo largo');
    m.motor.answer((await esperarTarjeta(m.motor)).id, true);
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    await m.motor.stop();
    await expect(turno).rejects.toThrow('Detenido');
    expect(Date.now() - t0).toBeLessThan(5000);
  }, 20_000);
});
