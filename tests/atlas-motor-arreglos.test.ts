// Arreglos del motor de Atlas (hilo/a-motor): delegación directa, abrir_app, tiempo y tarjetas con «para qué».

import { afterEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { esEncargo, resolverPlanta } from '../src/server/atlas-motor/delegacion';
import { FRASES_DELEGACION } from '../src/server/atlas-motor/motor-openrouter';
import { appsPermitidas, consultarTiempo, herramientasAtlas, type EntornoHerramientas } from '../src/server/atlas-motor/herramientas';
import { describeTool } from '../src/server/engine/permissions';
import { atlasChatRoutes } from '../src/server/routes/atlas-chat';
import type { AtlasMotor } from '../src/server/engine/engine';
import { esperarTarjeta, montar, reservaFalsa, type Montaje } from './motor-openrouter-falso';

let m: Montaje | null = null;
afterEach(() => {
  m?.motor.dispose();
  m = null;
});

/** Un prompt largo como los que Dani pega (más de 2000 caracteres, con saltos de línea). */
const PROMPT_LARGO = `Dile al piso 1 que haga esto:\n${'Analiza el mercado de las patatas en Galicia, con precios y competidores. '.repeat(60)}\nFin del encargo.`;

describe('esEncargo: criterio determinista para delegar sin pasar por el modelo', () => {
  it('con verbo de encargo es un encargo, aunque lleve signos de pregunta', () => {
    for (const t of [
      'Dile al piso de investigación que investigue las patatas',
      'Pásale al piso 2 que ordene mis descargas',
      'mándalo a tareas automatizadas',
      'Encárgale a investigación un informe de bares',
      'delega en el piso 1 el estudio de mercado',
      '¿Le puedes decir al piso 1 que mire los precios?',
      'Que la planta de investigación revise esto',
      'Piso 1: resume el mercado de bares',
      'piso 2, haz esto',
    ]) {
      expect(esEncargo(t), t).toBe(true);
    }
  });

  it('las preguntas que solo mencionan la planta no son encargos', () => {
    for (const t of ['Nota: el piso 1 va lento', 'hola atlas: investigación ha terminado', '¿qué hace el piso 1?','¿Está ocupada la planta de investigación?', 'qué tal va investigación', 'cómo va el piso 1', '¿Piso 1: sigue trabajando?']) {
      expect(esEncargo(t), t).toBe(false);
    }
  });

  it('un mensaje largo (prompt pegado) es un encargo aunque no tenga verbo', () => {
    const largo = `Investigación ${'x '.repeat(200)}`;
    expect(largo.length).toBeGreaterThan(280);
    expect(esEncargo(largo)).toBe(true);
  });
});

describe('delegación directa en AtlasOpenRouterEngine', () => {
  it('un prompt largo que nombra la planta crea la tarea con SU TEXTO COMPLETO sin llamar al modelo', async () => {
    m = montar(() => {
      throw new Error('no debe llamar al modelo');
    });
    const turno = m.motor.send(PROMPT_LARGO);
    const tarjeta = await esperarTarjeta(m.motor);
    expect(tarjeta.tool).toBe('delegar_a_planta');
    expect(tarjeta.summary).toMatch(/^Crear una tarea en Investigación \(piso 1\)/);
    expect(tarjeta.summary).toContain('para que');
    expect(tarjeta.summary.length).toBeLessThanOrEqual(320);
    expect(tarjeta.summary).not.toMatch(/\n/);
    m.motor.answer(tarjeta.id, true);
    const r = await turno;
    expect(r).toBe(FRASES_DELEGACION.creada('Investigación'));
    expect(m.peticiones).toHaveLength(0);
    expect(m.encargos).toHaveLength(1);
    expect(m.encargos[0]!.instruccion).toBe(PROMPT_LARGO.trim());
    expect(m.encargos[0]!.instruccion.length).toBeGreaterThan(4000);
    expect(m.encargos[0]!.textoOriginal).toBe(PROMPT_LARGO.trim());
    expect(m.motor.state().messages.at(-1)).toMatchObject({ from: 'atlas', text: r });
    // El mensaje de Dani se guarda entero en el historial.
    expect(m.motor.state().messages.find((x) => x.from === 'user')!.text).toBe(PROMPT_LARGO.trim());
  });

  it('si Dani deniega, responde la frase fija y no crea la tarea', async () => {
    m = montar(() => {
      throw new Error('no debe llamar al modelo');
    });
    const turno = m.motor.send('Dile al piso 1 que investigue los bares de Monforte');
    m.motor.answer((await esperarTarjeta(m.motor)).id, false);
    expect(await turno).toBe(FRASES_DELEGACION.denegada);
    expect(m.encargos).toHaveLength(0);
    expect(m.peticiones).toHaveLength(0);
  });

  it('un encargo a una planta no operativa responde su frase sin llamar al modelo', async () => {
    m = montar(() => {
      throw new Error('no debe llamar al modelo');
    });
    const r = await m.motor.send('Pásale al piso 2 que ordene mis descargas');
    expect(r).toBe(resolverPlanta('piso 2')!.mensaje);
    expect(m.encargos).toHaveLength(0);
  });

  it('una pregunta sobre la planta va al modelo y no saca tarjeta', async () => {
    m = montar(() => ({ texto: 'El piso 1 investiga mercados.' }));
    expect(await m.motor.send('¿qué hace el piso 1?')).toBe('El piso 1 investiga mercados.');
    expect(m.peticiones).toHaveLength(1);
    expect(m.encargos).toHaveLength(0);
  });

  it('si la oficina no está conectada lo dice con una frase fija', async () => {
    m = montar(() => {
      throw new Error('no debe llamar al modelo');
    });
    m.motor.linkOffice(null);
    expect(await m.motor.send('Dile al piso 1 que investigue los bares')).toBe(FRASES_DELEGACION.sinOficina);
  });
});

describe('límite del chat de Atlas: 20 000 caracteres', () => {
  const motorFalso = (): AtlasMotor & { enviados: string[] } => {
    const r = reservaFalsa();
    return Object.assign(r.motor, { enviados: r.enviados });
  };
  const post = (app: Hono, text: string) => app.request('/atlas/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });

  it('la ruta acepta 20 000 caracteres y rechaza más', async () => {
    const motor = motorFalso();
    const app = atlasChatRoutes(motor);
    expect((await post(app, 'a'.repeat(20_000))).status).toBe(202);
    expect(motor.enviados[0]!.length).toBe(20_000);
    expect((await post(app, 'a'.repeat(20_001))).status).not.toBe(202);
  });
});

describe('describeTool: qué hace y para qué', () => {
  it('añade el «para qué» de input.description en una sola línea', () => {
    expect(describeTool('PowerShell', { command: 'npm test', description: 'Comprobar que\n las pruebas pasan' })).toBe('Ejecutar: npm test — para: Comprobar que las pruebas pasan');
    expect(describeTool('Write', { file_path: 'a.md', description: 'guardar el resumen' })).toBe('Crear o sobrescribir a.md — para: guardar el resumen');
  });

  it('sin description queda como antes', () => {
    expect(describeTool('Bash', { command: 'npm test' })).toBe('Ejecutar: npm test');
  });

  it('las herramientas del motor OpenRouter pasan su «motivo» a la tarjeta', async () => {
    m = montar((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'ejecutar_comando', args: { comando: 'echo hola', motivo: 'ver si la consola responde' } }] } : { texto: 'Vale.' }));
    const turno = m.motor.send('Prueba la consola');
    const t = await esperarTarjeta(m.motor);
    expect(t.summary).toBe('Ejecutar: echo hola — para: ver si la consola responde');
    m.motor.answer(t.id, false);
    await turno;
  });
});

// --- Herramientas nuevas ---

const entorno = (extra: Partial<EntornoHerramientas> = {}): EntornoHerramientas =>
  ({ ctx: {} as EntornoHerramientas['ctx'], office: null, terminales: null, tareas: null, historial: () => [], ...extra }) as EntornoHerramientas;
const herramienta = (nombre: string) => herramientasAtlas({ office: null, terminales: null, tareas: null }).find((h) => h.nombre === nombre)!;

describe('abrir_app', () => {
  it('lista blanca: por defecto en Windows y ampliable con ATLAS_APPS (sin shell)', () => {
    const apps = appsPermitidas({ ATLAS_APPS: 'Spotify=C:\\Apps\\Spotify.exe;web=explorer.exe|https://example.com' }, 'win32');
    expect(apps.get('bloc de notas')).toEqual({ nombre: 'bloc de notas', exe: 'notepad.exe', args: [] });
    expect(apps.get('spotify')).toEqual({ nombre: 'spotify', exe: 'C:\\Apps\\Spotify.exe', args: [] });
    expect(apps.get('web')).toEqual({ nombre: 'web', exe: 'explorer.exe', args: ['https://example.com'] });
    expect(appsPermitidas({}, 'linux').size).toBe(0);
  });

  it('una app de la lista se abre sin preguntar; una de fuera se deniega', () => {
    const h = herramienta('abrir_app');
    expect(h.def.function.name).toBe('abrir_app');
    expect(h.permiso!({ app: 'Calculadora' }, entorno())).toBeNull();
    expect(h.permiso!({ app: 'powershell' }, entorno())).toMatchObject({ level: 'deny' });
  });

  it('lanza el ejecutable de la lista sin shell y explica los errores', async () => {
    const h = herramienta('abrir_app');
    const lanzados: { exe: string; args: string[] }[] = [];
    const lanzarApp = async (exe: string, args: string[]) => {
      lanzados.push({ exe, args });
    };
    expect(await h.ejecutar({ app: 'calculadora' }, entorno({ lanzarApp }))).toContain('calculadora');
    expect(lanzados).toEqual([{ exe: 'calc.exe', args: [] }]);
    expect(await h.ejecutar({ app: 'no-existe' }, entorno({ lanzarApp }))).toMatch(/no está en la lista/);
    const falla = async () => {
      throw new Error('ENOENT');
    };
    expect(await h.ejecutar({ app: 'calculadora' }, entorno({ lanzarApp: falla }))).toMatch(/No he podido abrir calculadora: ENOENT/);
  });
});

describe('tiempo (Open-Meteo)', () => {
  const respuesta = {
    current: { temperature_2m: 11.4, weather_code: 61, wind_speed_10m: 9 },
    daily: { time: ['2026-11-24', '2026-11-25'], weather_code: [61, 1], temperature_2m_max: [13.2, 15], temperature_2m_min: [6.1, 4], precipitation_probability_max: [80, 10] },
  };

  it('por defecto consulta Monforte de Lemos sin clave y responde en español', async () => {
    const urls: string[] = [];
    const fetchFalso = (async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify(respuesta), { status: 200 });
    }) as unknown as typeof fetch;
    const t = await consultarTiempo({ env: {}, fetch: fetchFalso });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
    expect(urls[0]).toContain('latitude=42.52');
    expect(urls[0]).not.toMatch(/key|apikey/i);
    expect(t).toContain('Monforte de Lemos');
    expect(t).toContain('11 °C');
    expect(t).toContain('lluvia');
    expect(t).toContain('máx. 13 °C');
    expect(t).toContain('80 %');
  });

  it('ubicación por variable de entorno: coordenadas o nombre (con geocodificación)', async () => {
    const urls: string[] = [];
    const fetchFalso = (async (u: string) => {
      urls.push(String(u));
      if (String(u).includes('geocoding')) return new Response(JSON.stringify({ results: [{ name: 'Lugo', latitude: 43.01, longitude: -7.55 }] }), { status: 200 });
      return new Response(JSON.stringify(respuesta), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await consultarTiempo({ env: { ATLAS_TIEMPO_UBICACION: 'Lugo' }, fetch: fetchFalso })).toContain('Lugo');
    expect(urls[0]).toMatch(/geocoding-api\.open-meteo\.com.*name=Lugo/);
    expect(urls[1]).toContain('latitude=43.01');
    urls.length = 0;
    await consultarTiempo({ env: { ATLAS_TIEMPO_UBICACION: '40.4,-3.7' }, fetch: fetchFalso });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('latitude=40.4');
  });

  it('errores claros: tiempo de espera, HTTP y ubicación desconocida', async () => {
    const lento = ((_u: string, init?: RequestInit) =>
      new Promise((_ok, ko) => init?.signal?.addEventListener('abort', () => ko(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch;
    expect(await consultarTiempo({ env: {}, fetch: lento, timeoutMs: 20 })).toMatch(/^No he podido consultar el tiempo: Open-Meteo no respondió en/);
    const http = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    expect(await consultarTiempo({ env: {}, fetch: http })).toMatch(/error 503/);
    const sinSitio = (async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    expect(await consultarTiempo({ env: { ATLAS_TIEMPO_UBICACION: 'Nopueblo' }, fetch: sinSitio })).toMatch(/no encuentro la ubicación «Nopueblo»/);
  });

  it('la herramienta tiempo no pide permiso', () => {
    const h = herramienta('tiempo');
    expect(h.permiso).toBeUndefined();
  });
});
