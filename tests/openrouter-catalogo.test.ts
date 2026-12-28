import { describe, expect, it } from 'vitest';
import { AlmacenMemoria } from '../src/server/openrouter/almacen';
import { Catalogo, esGratuito, listaDeEntorno } from '../src/server/openrouter/catalogo';
import { ClienteOpenRouter, clasificarError, leerLimites, type ModeloApi } from '../src/server/openrouter/cliente';
import { ordenar, puntuar, tamanoB } from '../src/server/openrouter/puntuacion';

const m = (id: string, extra: Partial<ModeloApi> = {}): ModeloApi => ({
  id,
  context_length: 32_000,
  pricing: { prompt: '0', completion: '0' },
  supported_parameters: ['tools'],
  created: 1_760_000_000,
  ...extra,
});

function fuente(lista: () => ModeloApi[]) {
  return { modelos: async () => lista() };
}

describe('openrouter-catalogo', () => {
  it('solo entran los gratuitos con herramientas', async () => {
    const api = [
      m('a/gratis:free'),
      m('b/precio-cero'),
      m('c/de-pago', { pricing: { prompt: '0.000001', completion: '0.000002' } }),
      m('d/sin-tools:free', { supported_parameters: ['temperature'] }),
    ];
    const cat = new Catalogo(fuente(() => api), new AlmacenMemoria());
    await cat.cargar();
    expect(cat.listar().map((x) => x.id)).toEqual(['a/gratis:free', 'b/precio-cero']);
    expect(cat.listar(false).map((x) => x.id)).toContain('d/sin-tools:free');
    expect(esGratuito(api[2]!)).toBe(false);
  });

  it('los excluidos quedan fuera y los favoritos primero', async () => {
    const api = [m('a/uno:free'), m('b/dos:free'), m('c/tres:free')];
    const cat = new Catalogo(fuente(() => api), new AlmacenMemoria(), {
      filtro: { favoritos: ['c/tres'], excluidos: ['a/uno:free'] },
    });
    await cat.cargar();
    expect(cat.listar().map((x) => x.id)).toEqual(['c/tres:free', 'b/dos:free']);
  });

  it('la lista cambia si cambia la respuesta de la API y se refresca cada 6 h', async () => {
    let api = [m('a/uno:free')];
    let ahora = 1_000_000;
    let llamadas = 0;
    const cat = new Catalogo({ modelos: async () => (llamadas++, api) }, new AlmacenMemoria(), { ahora: () => ahora });
    await cat.cargar();
    api = [m('z/nuevo:free')];
    await cat.cargar();
    expect(llamadas).toBe(1);
    expect(cat.listar().map((x) => x.id)).toEqual(['a/uno:free']);
    ahora += 6 * 3600_000 + 1;
    await cat.cargar();
    expect(llamadas).toBe(2);
    expect(cat.listar().map((x) => x.id)).toEqual(['z/nuevo:free']);
  });

  it('arranca sin red con lo guardado en kv', async () => {
    const almacen = new AlmacenMemoria();
    const primero = new Catalogo(fuente(() => [m('a/uno:free')]), almacen);
    await primero.cargar();
    const sinRed = new Catalogo(
      { modelos: async () => { throw new Error('sin red'); } },
      almacen,
      { ahora: () => Date.now() + 7 * 3600_000 },
    );
    await sinRed.cargar();
    expect(sinRed.listar().map((x) => x.id)).toEqual(['a/uno:free']);
    await expect(new Catalogo({ modelos: async () => { throw new Error('sin red'); } }, new AlmacenMemoria()).cargar()).rejects.toThrow('sin red');
  });

  it('lee favoritos y excluidos de una lista separada por comas', () => {
    expect(listaDeEntorno(' a/x , b/y,, ')).toEqual(['a/x', 'b/y']);
    expect(listaDeEntorno(undefined)).toEqual([]);
  });
});

describe('openrouter-puntuacion', () => {
  const filtro = { favoritos: [], excluidos: [] };
  const base = { id: 'x', nombre: 'x', contexto: 32_000, herramientas: true, razonamiento: false, creado: 0 };

  it('más contexto, razonamiento y buen historial puntúan más; las cuotas restan', () => {
    const t = 1_800_000_000_000;
    const normal = puntuar(base, undefined, filtro, t);
    expect(puntuar({ ...base, contexto: 128_000 }, undefined, filtro, t)).toBeGreaterThan(normal);
    expect(puntuar({ ...base, razonamiento: true }, undefined, filtro, t)).toBeGreaterThan(normal);
    const bueno = { modelo: 'x', exitos: 20, fallos: 0, cuotas: 0, latenciaTotalMs: 20 * 2000 };
    const malo = { modelo: 'x', exitos: 2, fallos: 10, cuotas: 5, latenciaTotalMs: 2 * 20_000 };
    expect(puntuar(base, bueno, filtro, t)).toBeGreaterThan(puntuar(base, malo, filtro, t));
  });

  it('el tamaño cuenta: un modelo de 1,7B no queda por delante de uno de 550B con lo demás igual o mejor', () => {
    const t = 1_800_000_000_000;
    expect(tamanoB({ id: 'liquid/lfm-3-1.7b:free', nombre: '' })).toBe(1.7);
    expect(tamanoB({ id: 'nvidia/nemotron-3-ultra-550b-a55b:free', nombre: '' })).toBe(550);
    expect(tamanoB({ id: 'inclusionai/ling-3.2-flash:free', nombre: 'Ling 3.2 Flash' })).toBeNull();
    const peque = { ...base, id: 'liquid/lfm-3-1.7b:free', contexto: 262_144, razonamiento: true, creado: t };
    const grande = { ...base, id: 'nvidia/nemotron-3-ultra-550b-a55b:free', contexto: 1_000_000, razonamiento: true, creado: t - 90 * 86_400_000 };
    expect(puntuar(grande, undefined, filtro, t)).toBeGreaterThan(puntuar(peque, undefined, filtro, t));
  });

  it('los repartidores openrouter/* no cuentan como modelo gratuito', () => {
    expect(esGratuito(m('openrouter/free'))).toBe(false);
    expect(esGratuito(m('google/gemma-4-31b-it:free'))).toBe(true);
  });

  it('ordena con los favoritos al principio y sin excluidos', () => {
    const lista = [
      { ...base, id: 'a', contexto: 128_000, razonamiento: true },
      { ...base, id: 'b' },
      { ...base, id: 'c' },
    ];
    const r = ordenar(lista, [], { favoritos: ['b'], excluidos: ['c'] }, 1_800_000_000_000);
    expect(r.map((x) => x.modelo.id)).toEqual(['b', 'a']);
  });
});

describe('openrouter-cliente', () => {
  it('clasifica los errores', () => {
    expect(clasificarError({ status: 429, cuerpo: 'Provider returned error: rate-limited upstream' })).toBe('cuota-modelo');
    expect(clasificarError({ status: 429, cuerpo: 'Rate limit exceeded: free-models-per-day' })).toBe('cuota-diaria-cuenta');
    expect(clasificarError({ status: 429, limites: { restante: 0 } })).toBe('cuota-diaria-cuenta');
    expect(clasificarError({ status: 402 })).toBe('sin-credito');
    expect(clasificarError({ status: 400, cuerpo: 'maximum context length is 8192 tokens' })).toBe('contexto');
    expect(clasificarError({ status: 400, cuerpo: 'bad request' })).toBe('generacion');
    expect(clasificarError({ status: 503 })).toBe('red');
    expect(clasificarError({ error: new Error('timeout') })).toBe('red');
  });

  it('lee las cabeceras X-RateLimit-* (reinicio en ms o en segundos)', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(leerLimites(h({ 'x-ratelimit-limit': '20', 'x-ratelimit-remaining': '3', 'x-ratelimit-reset': '1800000000000' }))).toEqual({
      limite: 20,
      restante: 3,
      reinicioMs: 1_800_000_000_000,
    });
    expect(leerLimites(h({ 'x-ratelimit-reset': '1800000000' })).reinicioMs).toBe(1_800_000_000_000);
    expect(leerLimites(h({}))).toEqual({ limite: undefined, restante: undefined, reinicioMs: undefined });
  });

  it('chat, modelos y clave con fetch falso; los fallos salen clasificados', async () => {
    const visto: { url: string; auth: string | null }[] = [];
    const resp = (status: number, cuerpo: unknown, cab: Record<string, string> = {}) =>
      new Response(JSON.stringify(cuerpo), { status, headers: cab });
    let siguiente: () => Response = () => resp(200, {});
    const cliente = new ClienteOpenRouter({
      apiKey: 'clave-falsa',
      fetch: async (url, init) => {
        visto.push({ url, auth: new Headers(init?.headers).get('authorization') });
        return siguiente();
      },
    });

    siguiente = () => resp(200, { model: 'a/uno:free', choices: [{ message: { role: 'assistant', content: 'hola' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }, { 'x-ratelimit-remaining': '9' });
    const r = await cliente.chat({ model: 'a/uno:free', messages: [{ role: 'user', content: 'hi' }] });
    expect(r.mensaje.content).toBe('hola');
    expect(r.limites.restante).toBe(9);
    expect(visto[0]).toEqual({ url: 'https://openrouter.ai/api/v1/chat/completions', auth: 'Bearer clave-falsa' });

    siguiente = () => resp(200, { data: [m('a/uno:free')] });
    expect((await cliente.modelos()).map((x) => x.id)).toEqual(['a/uno:free']);

    siguiente = () => resp(200, { data: { label: 'k', usage: 0.5, limit: null, is_free_tier: true } });
    expect(await cliente.clave()).toMatchObject({ etiqueta: 'k', gratuita: true, limite: null });

    siguiente = () => resp(429, { error: { message: 'Provider returned error', metadata: { raw: 'rate-limited upstream' } } });
    await expect(cliente.chat({ model: 'x', messages: [] })).rejects.toMatchObject({ tipo: 'cuota-modelo', status: 429 });
    siguiente = () => resp(200, { error: { code: 429, message: 'free-models-per-day exceeded' } });
    await expect(cliente.chat({ model: 'x', messages: [] })).rejects.toMatchObject({ tipo: 'cuota-diaria-cuenta' });
    siguiente = () => resp(402, { error: { message: 'Insufficient credits' } });
    await expect(cliente.chat({ model: 'x', messages: [] })).rejects.toMatchObject({ tipo: 'sin-credito' });
  });

  it('un fallo de fetch es un error de red', async () => {
    const cliente = new ClienteOpenRouter({ apiKey: 'k', fetch: async () => { throw new Error('ECONNRESET'); } });
    await expect(cliente.modelos()).rejects.toMatchObject({ tipo: 'red' });
  });
});
