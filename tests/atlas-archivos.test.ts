// Tareas fáciles de Atlas: buscar, abrir y enviar archivos sin delegar en la oficina y sin pedir permiso
// salvo en lo arriesgado. Todo con una carpeta temporal y sin red.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Duplex } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buscarArchivos, esSecreto, resolverArchivo } from '../src/server/atlas-motor/archivos';
import { esPeticionDeArchivo } from '../src/server/atlas-motor/delegacion';
import { herramientasAtlas, type EntornoHerramientas } from '../src/server/atlas-motor/herramientas';
import { enviarCorreo } from '../src/server/correo';
import { classifyTool, describeTool } from '../src/server/engine/permissions';
import { montar, esperarTarjeta } from './motor-openrouter-falso';

let raiz: string;
let fuera: string;
const CERT = '2026-04 Monitor de Ocio y Tiempo Libre (Nebrija).pdf';
let cert: string;

beforeAll(() => {
  raiz = mkdtempSync(join(tmpdir(), 'atlas-arch-'));
  fuera = mkdtempSync(join(tmpdir(), 'atlas-fuera-'));
  mkdirSync(join(raiz, 'Profesional', 'Certificados'), { recursive: true });
  mkdirSync(join(raiz, '.oculta'), { recursive: true });
  mkdirSync(join(raiz, 'node_modules'), { recursive: true });
  cert = join(raiz, 'Profesional', 'Certificados', CERT);
  writeFileSync(cert, 'pdf');
  writeFileSync(join(raiz, 'informe.pdf'), 'a');
  writeFileSync(join(raiz, 'informe viejo.pdf'), 'b');
  writeFileSync(join(raiz, 'instalar.bat'), 'echo');
  writeFileSync(join(raiz, '.env'), 'X=1');
  writeFileSync(join(raiz, 'contraseñas.txt'), 'x');
  writeFileSync(join(raiz, 'apunte.txt'), `bot 123456789:${'A'.repeat(35)}`);
  writeFileSync(join(raiz, '.oculta', 'informe oculto.pdf'), 'x');
  writeFileSync(join(raiz, 'node_modules', 'informe modulo.pdf'), 'x');
  writeFileSync(join(fuera, 'ajeno.pdf'), 'x');
});

afterAll(() => {
  rmSync(raiz, { recursive: true, force: true });
  rmSync(fuera, { recursive: true, force: true });
});

describe('buscarArchivos', () => {
  it('encuentra por palabras sueltas del nombre y la carpeta, sin tildes ni mayúsculas', async () => {
    const r = await buscarArchivos('mi título de monitor de ocio y tiempo libre', [raiz]);
    expect(r.rutas[0]).toBe(cert);
  });

  it('el nombre exacto va primero y no salen ocultos, node_modules ni secretos', async () => {
    const r = await buscarArchivos('informe', [raiz]);
    expect(r.rutas[0]).toBe(join(raiz, 'informe.pdf'));
    expect(r.rutas).toHaveLength(2);
    expect((await buscarArchivos('contraseñas', [raiz])).rutas).toEqual([]);
    expect((await buscarArchivos('env', [raiz])).rutas).toEqual([]);
  });

  it('esSecreto cubre claves y bases de datos', () => {
    for (const p of ['C:\\a\\.env', 'C:\\a\\.ssh\\id_rsa', 'C:\\a\\personal-os.db', 'C:\\a\\Contraseñas.xlsx', 'C:\\a\\client_secret_1.json']) expect(esSecreto(p)).toBe(true);
    expect(esSecreto('C:\\a\\informe.pdf')).toBe(false);
  });

  it('resolverArchivo: uno claro, varios a elegir y nada fuera de las carpetas permitidas', async () => {
    expect(await resolverArchivo('informe.pdf', [raiz])).toEqual({ tipo: 'uno', ruta: join(raiz, 'informe.pdf') });
    expect(await resolverArchivo('inform', [raiz])).toMatchObject({ tipo: 'varios' });
    expect(await resolverArchivo(join(fuera, 'ajeno.pdf'), [raiz])).toMatchObject({ tipo: 'ninguno' });
    expect(await resolverArchivo(join(raiz, '.env'), [raiz])).toMatchObject({ tipo: 'ninguno' });
    expect(await resolverArchivo(join(raiz, '..', 'nada.pdf'), [raiz])).toMatchObject({ tipo: 'ninguno' });
  });
});

describe('esPeticionDeArchivo', () => {
  it('reconoce buscar, abrir y mandar archivos', () => {
    for (const t of [
      'mandame un correo con mi titulo de monitor de ocio y tiempo libre que está en el segundo cerebro',
      'está dentro de segundo cerebro en profesional y titulos, mandamelo por telegram mejor',
      'busca el archivo presupuesto en el ordenador',
      'Ábreme el PDF de la factura',
      'envíame el documento de rutinas',
    ]) expect(esPeticionDeArchivo(t), t).toBe(true);
  });

  it('no atrapa encargos a una planta ni investigaciones', () => {
    for (const t of ['dile a investigación que busque un archivo histórico', 'delega en el piso 1: busca documentos', 'busca ideas de negocio de cafeterías', 'que la planta de rutinas mande el documento']) {
      expect(esPeticionDeArchivo(t), t).toBe(false);
    }
  });
});

interface Enviado {
  canal: string;
  ruta: string;
  para?: string;
}

function entorno(textos: string[], extra: Partial<EntornoHerramientas> = {}) {
  const abiertos: string[] = [];
  const enviados: Enviado[] = [];
  const e = {
    office: null,
    terminales: null,
    tareas: null,
    env: { ATLAS_CORREO_USUARIO: 'yo@ejemplo.com' },
    carpetas: [raiz],
    textosDani: () => textos,
    abrirRuta: async (r: string) => void abiertos.push(r),
    telegramDocumento: async (ruta: string) => void enviados.push({ canal: 'telegram', ruta }),
    correo: async (ruta: string, para: string) => void enviados.push({ canal: 'correo', ruta, para }),
    ...extra,
  } as unknown as EntornoHerramientas;
  return { e, abiertos, enviados };
}

const herramienta = (nombre: string) => herramientasAtlas({ office: null, terminales: null, tareas: null }).find((h) => h.nombre === nombre)!;

describe('herramientas de archivos', () => {
  it('buscar_archivo no pide permiso y devuelve rutas completas', async () => {
    const h = herramienta('buscar_archivo');
    expect(h.permiso).toBeUndefined();
    expect(await h.ejecutar({ nombre: 'monitor ocio' }, entorno([]).e)).toContain(cert);
  });

  it('abrir_archivo abre un documento sin preguntar', async () => {
    const h = herramienta('abrir_archivo');
    const { e, abiertos } = entorno(['ábreme el informe']);
    expect(h.permiso!({ archivo: 'informe.pdf' }, e)).toBeNull();
    await h.ejecutar({ archivo: 'informe.pdf' }, e);
    expect(abiertos).toEqual([join(raiz, 'informe.pdf')]);
  });

  it('un ejecutable no se abre por nombre y por ruta completa pide permiso', async () => {
    const h = herramienta('abrir_archivo');
    const { e, abiertos } = entorno(['abre instalar']);
    expect(await h.ejecutar({ archivo: 'instalar.bat' }, e)).toMatch(/ruta completa/);
    expect(abiertos).toEqual([]);
    const ruta = join(raiz, 'instalar.bat');
    expect(h.permiso!({ archivo: ruta }, e)).toMatchObject({ level: 'ask' });
  });

  it('enviar a Dani (Telegram o su correo) no pide permiso', async () => {
    const h = herramienta('enviar_archivo');
    const { e, enviados } = entorno(['mándame el informe']);
    expect(h.permiso!({ archivo: 'informe.pdf', canal: 'telegram' }, e)).toBeNull();
    expect(h.permiso!({ archivo: 'informe.pdf', canal: 'correo' }, e)).toBeNull();
    expect(h.permiso!({ archivo: 'informe.pdf', canal: 'correo', para: 'YO@ejemplo.com' }, e)).toBeNull();
    await h.ejecutar({ archivo: 'informe.pdf', canal: 'telegram' }, e);
    await h.ejecutar({ archivo: 'informe.pdf', canal: 'correo' }, e);
    expect(enviados).toEqual([
      { canal: 'telegram', ruta: join(raiz, 'informe.pdf') },
      { canal: 'correo', ruta: join(raiz, 'informe.pdf'), para: 'yo@ejemplo.com' },
    ]);
  });

  it('si Dani no ha pedido enviar nada, pide permiso', () => {
    const { e } = entorno(['¿qué tengo hoy?']);
    expect(herramienta('enviar_archivo').permiso!({ archivo: 'informe.pdf', canal: 'telegram' }, e)).toMatchObject({ level: 'ask' });
  });

  it('pide permiso si el canal no es el que dijo Dani o si la petición ya es antigua', () => {
    const h = herramienta('enviar_archivo');
    const args = { archivo: 'informe.pdf', canal: 'correo' };
    expect(h.permiso!(args, entorno(['mándame el informe por telegram']).e)).toMatchObject({ level: 'ask' });
    expect(h.permiso!(args, entorno(['mándalo por telegram', 'mejor por correo']).e)).toBeNull();
    expect(h.permiso!(args, entorno(['mándame el informe', '¿qué tengo hoy?', 'gracias']).e)).toMatchObject({ level: 'ask' });
    expect(h.permiso!(args, entorno(['¿cómo va la demanda?']).e)).toMatchObject({ level: 'ask' });
  });

  it('en la reserva de Claude solo cuenta el mensaje de Dani, no el contexto que se le antepone', () => {
    const texto = 'Contexto reciente del chat:\nDani: mándame eso\n\nMensaje de Dani: ¿qué hora es?';
    expect(herramienta('enviar_archivo').permiso!({ archivo: 'a.pdf', canal: 'telegram' }, entorno([texto]).e)).toMatchObject({ level: 'ask' });
  });

  it('tampoco envía archivos de configuración con contraseñas asignadas', async () => {
    writeFileSync(join(raiz, 'ajustes.ini'), 'api_key = abcdEFGH1234abcdEFGH');
    const { e, enviados } = entorno(['mándame los ajustes']);
    expect(await herramienta('enviar_archivo').ejecutar({ archivo: 'ajustes.ini', canal: 'telegram' }, e)).toMatch(/clave/);
    expect(enviados).toEqual([]);
  });

  it('a otra persona siempre pide permiso, con la ruta y el destinatario, y exige ruta completa', async () => {
    const h = herramienta('enviar_archivo');
    const { e, enviados } = entorno(['manda el informe a otro@ejemplo.com']);
    const ruta = join(raiz, 'informe.pdf');
    const p = h.permiso!({ archivo: ruta, canal: 'correo', para: 'otro@ejemplo.com' }, e);
    expect(p).toMatchObject({ level: 'ask' });
    expect(p!.resumen).toContain(ruta);
    expect(p!.resumen).toContain('otro@ejemplo.com');
    expect(await h.ejecutar({ archivo: 'informe.pdf', canal: 'correo', para: 'otro@ejemplo.com' }, e)).toMatch(/ruta completa/);
    expect(enviados).toEqual([]);
  });

  it('nunca envía secretos ni archivos con claves dentro, ni elige entre varios', async () => {
    const h = herramienta('enviar_archivo');
    const { e, enviados } = entorno(['mándame eso']);
    await h.ejecutar({ archivo: join(raiz, '.env'), canal: 'telegram' }, e);
    expect(await h.ejecutar({ archivo: 'apunte.txt', canal: 'telegram' }, e)).toMatch(/clave/);
    expect(await h.ejecutar({ archivo: 'inform', canal: 'telegram' }, e)).toMatch(/varios/i);
    expect(enviados).toEqual([]);
  });

  it('sin correo configurado lo dice claro', async () => {
    const { e } = entorno(['mándame el informe por correo'], { env: {} });
    expect(await herramienta('enviar_archivo').ejecutar({ archivo: 'informe.pdf', canal: 'correo' }, e)).toMatch(/ATLAS_CORREO_USUARIO/);
  });
});

describe('permisos del motor de Claude', () => {
  it('buscar es lectura; abrir y enviar pasan por canUseTool', () => {
    expect(classifyTool('mcp__atlas__buscar_archivo', {}).level).toBe('allow');
    expect(classifyTool('mcp__atlas__abrir_archivo', {}).level).toBe('ask');
    expect(classifyTool('mcp__atlas__enviar_archivo', {}).level).toBe('ask');
    expect(describeTool('mcp__atlas__enviar_archivo', { archivo: 'C:\\x\\a.pdf', canal: 'correo', para: 'o@e.com' })).toBe('Enviar C:\\x\\a.pdf por correo a o@e.com');
  });
});

describe('motor OpenRouter con peticiones de archivos', () => {
  it('no ofrece delegar ni pregunta por la planta', async () => {
    const m = montar((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'delegar_a_planta', args: { instruccion: 'manda el título' } }] } : { texto: 'Lo busco yo.' }));
    const r = await m.motor.send('mandamelo por telegram, el titulo del segundo cerebro');
    expect(r).toBe('Lo busco yo.');
    expect(m.encargos).toEqual([]);
    expect(m.peticiones[0]!.tools!.map((t) => t.function.name)).not.toContain('delegar_a_planta');
    expect(m.peticiones[0]!.tools!.map((t) => t.function.name)).toEqual(expect.arrayContaining(['buscar_archivo', 'abrir_archivo', 'enviar_archivo']));
    m.motor.dispose();
  });

  it('«manda el documento de rutinas» no se delega directamente en la planta Rutinas', async () => {
    const m = montar(() => ({ texto: 'Voy.' }));
    expect(await m.motor.send('manda el documento de rutinas por telegram')).toBe('Voy.');
    expect(m.encargos).toEqual([]);
    m.motor.dispose();
  });

  it('un envío a un tercero saca tarjeta', async () => {
    const m = montar((_p, n) =>
      n === 0 ? { herramientas: [{ nombre: 'enviar_archivo', args: { archivo: 'C:\\no\\existe.pdf', canal: 'correo', para: 'otro@ejemplo.com' } }] } : { texto: 'Vale.' },
    );
    const turno = m.motor.send('manda el archivo existe.pdf a otro@ejemplo.com');
    const t = await esperarTarjeta(m.motor);
    expect(t.summary).toContain('otro@ejemplo.com');
    m.motor.answer(t.id, false);
    await turno;
    m.motor.dispose();
  });
});

describe('enviarCorreo (SMTP sin dependencias)', () => {
  function servidorFalso(rechazar = false) {
    const recibido = new PassThrough();
    let todo = '';
    let enData = false;
    const socket = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        const s = String(chunk);
        todo += s;
        recibido.write(s);
        if (enData) {
          if (todo.endsWith('\r\n.\r\n')) {
            enData = false;
            this.push('250 ok\r\n');
          }
        } else if (s.startsWith('EHLO')) this.push('250-hola\r\n250 AUTH PLAIN\r\n');
        else if (s.startsWith('AUTH')) this.push(rechazar ? '535 mala clave\r\n' : '235 ok\r\n');
        else if (s.startsWith('MAIL') || s.startsWith('RCPT')) this.push('250 ok\r\n');
        else if (s.startsWith('DATA')) {
          enData = true;
          this.push('354 sigue\r\n');
        } else this.push('221 adios\r\n');
        cb();
      },
    });
    setImmediate(() => socket.push('220 listo\r\n'));
    return { socket, texto: () => todo };
  }
  const cuenta = { usuario: 'yo@ejemplo.com', clave: 'clave-de-prueba', host: 'smtp.ejemplo.com', puerto: 465 };

  it('manda el adjunto en base64', async () => {
    const s = servidorFalso();
    await enviarCorreo(cuenta, { para: 'yo@ejemplo.com', asunto: 'Título', texto: 'Ahí va', adjunto: { nombre: 'título.pdf', datos: Buffer.from('hola') } }, () => s.socket);
    expect(s.texto()).toContain('RCPT TO:<yo@ejemplo.com>');
    expect(s.texto()).toContain(Buffer.from('hola').toString('base64'));
  });

  it('rechaza direcciones con saltos de línea y no filtra la clave en los errores', async () => {
    const base = { asunto: 'a', texto: 'b', adjunto: { nombre: 'a.txt', datos: Buffer.from('x') } };
    await expect(enviarCorreo(cuenta, { ...base, para: 'a@b.com\r\nRCPT TO:<c@d.com>' }, () => servidorFalso().socket)).rejects.toThrow(/dirección/);
    const err = await enviarCorreo(cuenta, { ...base, para: 'a@b.com' }, () => servidorFalso(true).socket).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/535/);
    expect((err as Error).message).not.toContain('clave-de-prueba');
  });
});
