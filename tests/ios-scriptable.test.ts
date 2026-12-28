import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { origenCargador, scriptCargador } from '../src/client/lib/iphoneWidget';

const CODIGO = readFileSync(new URL('../ios/scriptable/personalos.js', import.meta.url), 'utf8');
const ORIGEN = 'https://pc.tail1234.ts.net';

function cargarApp() {
  const module = { exports: {} as any };
  vm.runInNewContext(CODIGO, { module, console });
  return module.exports;
}

type Respuesta = { estado: number; json?: unknown } | 'sin-red';
/** Dobles de Scriptable: archivos en memoria, llavero, Request con respuestas programadas y Alert con guion. */
function entorno(opts: { responder: (metodo: string, url: string, cuerpo: any) => Respuesta; alertas?: { boton: number; textos?: string[] }[]; widget?: boolean; args?: any; ahora?: () => Date }) {
  const archivos = new Map<string, string>();
  const llavero = new Map<string, string>([['pos.token', 'T'.repeat(43)], ['pos.pin', '1234']]);
  const peticiones: { metodo: string; url: string; cuerpo: any; headers: any }[] = [];
  const alertasVistas: { title: string; message: string }[] = [];
  const guion = [...(opts.alertas ?? [])];
  class Request {
    method = 'GET';
    headers: any = {};
    body?: string;
    timeoutInterval = 60;
    onRedirect: unknown;
    response: any = null;
    constructor(public url: string) {}
    async loadString() {
      const cuerpo = this.body ? JSON.parse(this.body) : undefined;
      peticiones.push({ metodo: this.method, url: this.url, cuerpo, headers: this.headers });
      const r = opts.responder(this.method, this.url, cuerpo);
      if (r === 'sin-red') throw new Error('The request timed out.');
      this.response = { statusCode: r.estado, headers: {} };
      return r.json === undefined ? '' : JSON.stringify(r.json);
    }
  }
  class Alert {
    title = '';
    message = '';
    textos: string[] = [];
    acciones: string[] = [];
    addAction(a: string) {
      this.acciones.push(a);
    }
    addCancelAction() {}
    addTextField() {
      return { setDecimalPadKeyboard() {} };
    }
    addSecureTextField() {
      return { setNumberPadKeyboard() {} };
    }
    textFieldValue(i: number) {
      return this.textos[i] ?? '';
    }
    async presentAlert() {
      alertasVistas.push({ title: this.title, message: this.message });
      const paso = guion.shift() ?? { boton: 0 };
      this.textos = paso.textos ?? [];
      return paso.boton;
    }
  }
  const fm = {
    documentsDirectory: () => '/local',
    joinPath: (a: string, b: string) => `${a}/${b}`,
    fileExists: (p: string) => archivos.has(p),
    readString: (p: string) => archivos.get(p)!,
    writeString: (p: string, s: string) => void archivos.set(p, s),
    remove: (p: string) => void archivos.delete(p),
    move: (a: string, b: string) => {
      if (archivos.has(b)) throw new Error('existe');
      archivos.set(b, archivos.get(a)!);
      archivos.delete(a);
    },
  };
  /** Widget falso: guarda todos los textos (también los de las pilas) y las URL de cada zona. */
  class Contenedor {
    textos: string[] = [];
    urls: string[] = [];
    url = '';
    setPadding() {}
    layoutHorizontally() {}
    layoutVertically() {}
    addSpacer() {}
    addText(t: string) {
      this.textos.push(t);
      return {};
    }
    addImage() {
      return {};
    }
    centerAlignContent() {}
    addStack() {
      const hijo = new Contenedor();
      const padre = this;
      return new Proxy(hijo, {
        get(o: any, k) {
          if (k === 'addText') return (t: string) => (padre.textos.push(t), o.addText(t));
          if (k === 'addStack') return () => padre.addStack();
          return o[k];
        },
        set(o: any, k, v) {
          if (k === 'url') padre.urls.push(v);
          o[k] = v;
          return true;
        },
      });
    }
  }
  let widgetPuesto: unknown = null;
  let salida: unknown = null;
  const E = {
    ORIGEN,
    Request,
    Alert,
    Keychain: { contains: (k: string) => llavero.has(k), get: (k: string) => llavero.get(k), set: (k: string, v: string) => void llavero.set(k, v), remove: (k: string) => void llavero.delete(k) },
    FileManager: { local: () => fm, iCloud: () => { throw new Error('nunca iCloud'); } },
    UUID: { string: () => randomUUID().toUpperCase() },
    ListWidget: Contenedor,
    Script: { setWidget: (w: unknown) => void (widgetPuesto = w), setShortcutOutput: (s: unknown) => void (salida = s) },
    config: { runsInWidget: !!opts.widget, runsInApp: !opts.widget },
    ahora: opts.ahora,
    args: opts.args ?? {},
  };
  const cola = () => JSON.parse(archivos.get('/local/pos-cola.json') ?? '[]');
  const rechazados = () => JSON.parse(archivos.get('/local/pos-rechazados.json') ?? '[]');
  return { E, archivos, llavero, peticiones, alertasVistas, cola, rechazados, widget: () => widgetPuesto as any, salida: () => salida };
}

const resumen = { version: '1.0.0', fecha: '2026-12-07', cuentas: [{ id: 'c1', nombre: 'BBVA', tipo: 'corriente' }] };
/** PC que acepta todo lo que se le envía. */
const pcEncendido = (m: string, url: string, cuerpo: any): Respuesta =>
  url.endsWith('/ios/enviar') ? { estado: 200, json: { resultados: cuerpo.items.map((i: any) => ({ id: i.id, estado: 'ok' })) } } : { estado: 200, json: resumen };

describe('app de Scriptable', () => {
  it('rechaza una dirección que no sea https', () => {
    const app = cargarApp();
    const { E } = entorno({ responder: pcEncendido });
    expect(() => app.crear({ ...E, ORIGEN: 'http://pc.ts.net' })).toThrow();
  });

  it('elige la acción por widget, atajo o enlace, y solo entre las permitidas', () => {
    const app = cargarApp();
    expect(app.elegirAccion({ config: { runsInWidget: true }, args: {} })).toBe('widget');
    expect(app.elegirAccion({ config: {}, args: { shortcutParameter: 'movimiento' } })).toBe('movimiento');
    expect(app.elegirAccion({ config: {}, args: { plainTexts: [' Movimiento '] } })).toBe('movimiento');
    expect(app.elegirAccion({ config: {}, args: { images: [{}] } })).toBe('foto');
    expect(app.elegirAccion({ config: {}, args: { queryParameters: { accion: 'sincronizar' } } })).toBe('sincronizar');
    expect(app.elegirAccion({ config: {}, args: { queryParameters: { accion: 'borrarTodo' } } })).toBe('menu');
  });

  it('un movimiento con el PC encendido se envía y no queda en la cola', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pcEncendido, alertas: [{ boton: 0 }, { boton: 0, textos: ['12,50', 'Café', ''] }, { boton: 0 }], args: { shortcutParameter: 'movimiento' } });
    expect(await app.ejecutar(t.E)).toBe('enviado');
    const envio = t.peticiones.find((p) => p.url.endsWith('/ios/enviar'))!;
    expect(envio.cuerpo.items[0]).toMatchObject({ tipo: 'movimiento', datos: { cuenta: 'c1', tipo: 'gasto', importe: 12.5, concepto: 'Café' } });
    expect(envio.cuerpo.items[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(envio.headers.Authorization).toBe('Bearer ' + 'T'.repeat(43));
    expect(t.cola()).toEqual([]);
    expect([...t.archivos.keys()].every((k) => k.startsWith('/local/'))).toBe(true);
  });

  it('sin red se queda en la cola y se reenvía con el mismo id y fecha', async () => {
    const app = cargarApp();
    let encendido = false;
    const t = entorno({
      responder: (m, u, c) => (encendido ? pcEncendido(m, u, c) : 'sin-red'),
      alertas: [{ boton: 0 }, { boton: 0, textos: ['5', 'Pan', ''] }, { boton: 0 }],
      args: { shortcutParameter: 'movimiento' },
    });
    // Sin red no hay resumen: se usa la copia guardada.
    t.archivos.set('/local/pos-resumen.json', JSON.stringify(resumen));
    expect(await app.ejecutar(t.E)).toBe('en cola');
    expect(t.alertasVistas.at(-1)!.message).toContain('se enviará');
    const [pendiente] = t.cola();
    encendido = true;
    const n = app.crear(t.E);
    const r = await n.vaciar();
    expect(r).toMatchObject({ enviados: 1, pendientes: 0 });
    const reenvio = t.peticiones.filter((p) => p.url.endsWith('/ios/enviar')).at(-1)!;
    expect(reenvio.cuerpo.items[0]).toEqual(pendiente);
  });

  it('con ok o duplicado sale de la cola; rechazado pasa a rechazados; 5xx y 401 se quedan', async () => {
    const app = cargarApp();
    let modo: 'mixto' | '500' | '401' = '500';
    const t = entorno({
      responder: (m, u, c) => {
        if (modo === '500') return { estado: 500, json: { error: 'x' } };
        if (modo === '401') return { estado: 401, json: { error: 'Código no válido' } };
        return { estado: 200, json: { resultados: c.items.map((i: any, k: number) => ({ id: i.id, estado: ['ok', 'duplicado', 'rechazado'][k], error: k === 2 ? 'La cuenta no existe' : undefined })) } };
      },
    });
    const n = app.crear(t.E);
    n.encolar('movimiento', { a: 1 });
    n.encolar('movimiento', { a: 2 });
    n.encolar('movimiento', { a: 3 });
    expect((await n.vaciar()).pendientes).toBe(3);
    modo = '401';
    expect((await n.vaciar()).pendientes).toBe(3);
    modo = 'mixto';
    expect((await n.vaciar()).pendientes).toBe(0);
    expect(t.rechazados()).toHaveLength(1);
    expect(t.rechazados()[0]).toMatchObject({ datos: { a: 3 }, error: 'La cuenta no existe' });
  });

  it('lo encolado mientras se envía no se pierde', async () => {
    const app = cargarApp();
    let n: any;
    const t = entorno({
      responder: (m, u, c) => {
        if (u.endsWith('/ios/enviar') && c.items.length === 1 && c.items[0].datos.a === 1) n.encolar('movimiento', { a: 2 });
        return pcEncendido(m, u, c);
      },
    });
    n = app.crear(t.E);
    n.encolar('movimiento', { a: 1 });
    await n.vaciar();
    expect(t.cola().map((x: any) => x.datos.a)).toEqual([2]);
  });

  it('el widget nunca muestra el saldo y marca lo pendiente', async () => {
    const app = cargarApp();
    const t = entorno({ responder: () => 'sin-red', widget: true });
    app.crear(t.E).encolar('movimiento', { a: 1 });
    await app.ejecutar(t.E);
    expect(t.widget().textos.join(' ')).toContain('1 en cola');
    expect(t.alertasVistas).toHaveLength(0);
  });

  it('sincronizar devuelve texto a Atajos sin ventanas', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pcEncendido, args: { shortcutParameter: 'sincronizar' } });
    await app.ejecutar(t.E);
    expect(String(t.salida())).toContain('Sincronizado');
    expect(t.alertasVistas).toHaveLength(0);
  });
});

describe('app de Scriptable · fases 2 a 5', () => {
  const datos = {
    ...resumen,
    daily: [
      { id: 'd1', titulo: 'Leer', hecho: false, auto: false },
      { id: 'd2', titulo: 'Agua', hecho: true, auto: true },
    ],
    frecuentes: [{ id: 'f1', nombre: 'Huevo', cantidad: 1, unidad: 'unidad', unidadNombre: 'huevo', unidadGramos: 60, base: 'g', kcalPer100: 150, proteinPer100: 12 }],
    sueno: { fecha: '2026-12-07', minutos: 450, acostarse: '2026-12-06T23:10:00Z', levantarse: '2026-12-07T06:40:00Z', origen: 'manual' },
    calorias: { kcal: 1234, objetivo: 2000, proteina: 80, objetivoProteina: 150 },
    gimnasio: {
      rutinaId: 'r1', nombre: 'Pierna', sesionId: null, terminado: false,
      ejercicios: [{ exerciseId: 'e1', nombre: 'Sentadilla', plan: [{ n: 1, reps: 8, peso: 60 }, { n: 2, reps: 8, peso: 60 }], hechas: [{ n: 1, reps: 8, peso: 60 }] }],
    },
  };
  const pc = (saldo = { total: 12345.67, moneda: 'EUR', cuentas: [{ nombre: 'BBVA', saldo: 12345.67, fecha: 'x' }] }) => (m: string, u: string, c: any): Respuesta => {
    if (u.endsWith('/ios/enviar')) return { estado: 200, json: { resultados: c.items.map((i: any) => ({ id: i.id, estado: 'ok' })) } };
    if (u.endsWith('/ios/saldo')) return { estado: 200, json: saldo };
    return { estado: 200, json: datos };
  };

  it('el widget de saldo nunca lleva cifras y lleva a la acción con PIN', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pc(), widget: true, args: { widgetParameter: 'saldo' } });
    await app.ejecutar(t.E);
    const w = t.widget();
    expect(w.textos.join(' ')).not.toMatch(/\d{2,}/);
    expect(w.url).toContain('accion=saldo');
  });

  it('el saldo se ve tras el PIN; 5 PIN erróneos bloquean 5 minutos', async () => {
    const app = cargarApp();
    let reloj = new Date('2026-12-08T10:00:00Z').getTime();
    const malos = Array.from({ length: 5 }, () => [{ boton: 0, textos: ['0000'] }, { boton: 0 }]).flat();
    const t = entorno({ responder: pc(), args: { shortcutParameter: 'saldo' }, ahora: () => new Date(reloj), alertas: [{ boton: 0, textos: ['1234'] }, { boton: 0 }, ...malos, { boton: 0 }] });
    expect(await app.ejecutar(t.E)).toBe('visto');
    expect(t.alertasVistas.at(-1)!.title).toContain('12.345,67 €');
    for (let i = 0; i < 5; i++) expect(await app.ejecutar(t.E)).toBe('sin PIN');
    expect(t.alertasVistas.at(-1)!.message).toContain('Bloqueado');
    // Bloqueado: ni siquiera pide el PIN
    expect(await app.ejecutar(t.E)).toBe('sin PIN');
    expect(t.alertasVistas.at(-1)!.title).toBe('PIN bloqueado');
    // El saldo consultado se guarda solo en el llavero, nunca en archivos.
    expect([...t.archivos.values()].join(' ')).not.toContain('12345');
    expect(t.llavero.get('pos.saldo')).toContain('12345.67');
    void reloj;
  });

  it('el widget mediano separa comida y sueño, y el grande lleva cada ejercicio a su serie', async () => {
    const app = cargarApp();
    const n = entorno({ responder: pc(), widget: true, args: { widgetParameter: 'nutri' } });
    await app.ejecutar(n.E);
    expect(n.widget().textos.join(' ')).toContain('1.234');
    expect(n.widget().textos.join(' ')).toContain('de 2.000');
    expect(n.widget().textos.join(' ')).toContain('7 h 30');
    expect(n.widget().urls).toEqual(expect.arrayContaining([expect.stringContaining('accion=comida'), expect.stringContaining('accion=sueno')]));
    const g = entorno({ responder: pc(), widget: true, args: { widgetParameter: 'gym' } });
    await app.ejecutar(g.E);
    expect(g.widget().textos.join(' ')).toContain('Siguiente: 8 × 60 kg');
    expect(g.widget().textos.join(' ')).toContain('● ○');
    expect(g.widget().urls).toEqual(expect.arrayContaining([expect.stringContaining('accion=serie&ej=e1'), expect.stringContaining('accion=fin_entreno')]));
    const d = entorno({ responder: pc(), widget: true, args: { widgetParameter: 'daily' } });
    await app.ejecutar(d.E);
    expect(d.widget().textos.join(' ')).toContain('1/2');
    expect(d.widget().url).toContain('accion=daily');
  });

  it('marcar un daily lo envía con la fecha del resumen', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pc(), args: { queryParameters: { accion: 'daily' } }, alertas: [{ boton: 0 }, { boton: -1 }] });
    await app.ejecutar(t.E);
    const envio = t.peticiones.filter((p) => p.url.endsWith('/ios/enviar')).at(-1)!;
    expect(envio.cuerpo.items[0]).toMatchObject({ tipo: 'daily', datos: { taskId: 'd1', fecha: '2026-12-07', hecho: true } });
  });

  it('sueño: si la hora de acostarse es mayor, es la noche anterior', () => {
    const app = cargarApp();
    const t = entorno({ responder: pc(), ahora: () => new Date(2026, 11, 8, 9, 0) });
    const h = app.crear(t.E).horasSueno('23:40', '07:30');
    expect(h.minutos).toBe(470);
    expect(h.levantarse.getDate()).toBe(8);
    expect(h.acostarse.getDate()).toBe(7);
    expect(app.crear(t.E).horasSueno('25:00', '07:30')).toBeNull();
  });

  it('serie: propone la siguiente del plan y la envía; «Guardar y terminar» cierra el entreno', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pc(), args: { queryParameters: { accion: 'serie', ej: 'e1' } }, alertas: [{ boton: 1, textos: ['9', '62,5'] }] });
    await app.ejecutar(t.E);
    const envio = t.peticiones.filter((p) => p.url.endsWith('/ios/enviar')).at(-1)!;
    expect(envio.cuerpo.items.map((i: any) => i.tipo)).toEqual(['serie', 'fin_entreno']);
    expect(envio.cuerpo.items[0].datos).toEqual({ rutinaId: 'r1', exerciseId: 'e1', n: 2, reps: 9, peso: 62.5 });
  });

  it('registrar comida: un frecuente con su cantidad, o una comida nueva con sus datos', async () => {
    const app = cargarApp();
    const t = entorno({ responder: pc(), args: { queryParameters: { accion: 'comida' } }, ahora: () => new Date(2026, 11, 9, 14, 0), alertas: [{ boton: 0 }, { boton: 0, textos: ['2'] }, { boton: 0 }] });
    expect(await app.ejecutar(t.E)).toBe('enviado');
    let envio = t.peticiones.filter((p) => p.url.endsWith('/ios/enviar')).at(-1)!;
    expect(envio.cuerpo.items[0]).toMatchObject({ tipo: 'comida_rapida', datos: { foodId: 'f1', cantidad: 2, unidad: 'unidad', franja: 'comida' } });
    const n = entorno({ responder: pc(), args: { queryParameters: { accion: 'comida' } }, ahora: () => new Date(2026, 11, 9, 21, 0), alertas: [{ boton: 1 }, { boton: 0, textos: ['Lentejas', '300', '116', '9', '20', '0,4'] }, { boton: 0 }] });
    expect(await app.ejecutar(n.E)).toBe('enviado');
    envio = n.peticiones.filter((p) => p.url.endsWith('/ios/enviar')).at(-1)!;
    expect(envio.cuerpo.items[0]).toMatchObject({ tipo: 'comida_nueva', datos: { nombre: 'Lentejas', base: 'g', cantidad: 300, kcalPer100: 116, proteinPer100: 9, carbsPer100: 20, fatPer100: 0.4, franja: 'cena' } });
  });

  it('comida sin PC guarda la foto en el iPhone y no registra nada', async () => {
    const app = cargarApp();
    const img = { size: { width: 3000, height: 2000 } };
    const E2 = { Data: { fromJPEG: () => ({ toBase64String: () => 'QUJD' }) } };
    const t = entorno({ responder: () => 'sin-red', args: { images: [img] }, alertas: [{ boton: 0 }] });
    Object.assign(t.E, E2);
    t.E.args.shortcutParameter = 'foto';
    expect(await app.ejecutar(t.E)).toBe('pendiente');
    expect(JSON.parse(t.archivos.get('/local/pos-fotos.json')!)).toHaveLength(1);
    expect(t.cola()).toEqual([]);
  });
});

describe('cargador', () => {
  it('solo se genera para https y no lleva ningún código', () => {
    expect(origenCargador('http://127.0.0.1:4310')).toBeNull();
    expect(origenCargador('https://user:pw@pc.ts.net')).toBeNull();
    expect(() => scriptCargador('http://pc.ts.net')).toThrow();
    const s = scriptCargador('https://pc.tail1234.ts.net/ajustes?x=1');
    expect(s).toContain('const ORIGEN = "https://pc.tail1234.ts.net";');
    expect(s).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
    expect(s).toContain('Pasteboard.copy(\'\')');
    expect(s).toContain('r.onRedirect = () => null');
    expect(s).toContain('FileManager.local()');
    expect(s).not.toContain('iCloud');
  });

  it('es JavaScript válido', () => {
    const s = scriptCargador('https://pc.tail1234.ts.net');
    expect(() => new vm.Script(`(async () => {\n${s}\n})`)).not.toThrow();
  });
});
