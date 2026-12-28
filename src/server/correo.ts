// Envío de un correo con adjunto por SMTP sobre TLS, sin dependencias. La clave (contraseña de
// aplicación) se lee del entorno y nunca aparece en errores ni registros.

import type { Duplex } from 'node:stream';
import { connect } from 'node:tls';
import { randomUUID } from 'node:crypto';

export interface CuentaCorreo {
  usuario: string;
  clave: string;
  host: string;
  puerto: number;
}

export interface Correo {
  para: string;
  asunto: string;
  texto: string;
  adjunto: { nombre: string; datos: Buffer };
}

const DIRECCION = /^[^\s<>(),;:"@]+@[^\s<>(),;:"@]+\.[^\s<>(),;:"@]+$/;
export const esDireccion = (s: string) => DIRECCION.test(s);

/** Cuenta de envío (ATLAS_CORREO_USUARIO y ATLAS_CORREO_CLAVE); null si falta algo. */
export function cuentaCorreo(env: Record<string, string | undefined> = process.env): CuentaCorreo | null {
  const usuario = env.ATLAS_CORREO_USUARIO?.trim();
  const clave = env.ATLAS_CORREO_CLAVE?.replace(/\s+/g, '');
  if (!usuario || !clave || !esDireccion(usuario)) return null;
  return { usuario, clave, host: env.ATLAS_SMTP_HOST?.trim() || 'smtp.gmail.com', puerto: Number(env.ATLAS_SMTP_PUERTO) || 465 };
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const lineas = (s: string) => s.replace(/.{1,76}/g, '$&\r\n');
const cabecera = (s: string) => `=?UTF-8?B?${b64(s.replace(/[\r\n"]+/g, ' ').slice(0, 150))}?=`;

function mensaje(de: string, c: Correo): string {
  const limite = `atlas-${randomUUID()}`;
  const nombre = cabecera(c.adjunto.nombre);
  return [
    `From: <${de}>`,
    `To: <${c.para}>`,
    `Subject: ${cabecera(c.asunto)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@atlas.local>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${limite}"`,
    '',
    `--${limite}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    lineas(b64(c.texto)),
    `--${limite}`,
    `Content-Type: application/octet-stream; name="${nombre}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${nombre}"`,
    '',
    lineas(c.adjunto.datos.toString('base64')),
    `--${limite}--`,
    '',
  ].join('\r\n');
}

export type Conectar = (host: string, puerto: number) => Duplex;
const conectarTls: Conectar = (host, port) => connect({ host, port, servername: host });

export async function enviarCorreo(cuenta: CuentaCorreo, c: Correo, conectar: Conectar = conectarTls, timeoutMs = 60_000): Promise<void> {
  if (!esDireccion(c.para)) throw new Error('La dirección de correo no es válida.');
  const socket = conectar(cuenta.host, cuenta.puerto);
  let buffer = '';
  let fallo: Error | null = null;
  let avisar: (() => void) | null = null;
  socket.on('data', (d) => {
    buffer += String(d);
    avisar?.();
  });
  const romper = (texto: string) => {
    fallo ??= new Error(texto);
    avisar?.();
  };
  socket.on('error', (e: Error) => romper(`No se pudo contactar con el servidor de correo: ${e.message}`));
  socket.on('close', () => romper('El servidor de correo cerró la conexión.'));
  const reloj = setTimeout(() => romper('El servidor de correo no responde.'), timeoutMs);

  /** Espera la línea final de la respuesta («250 texto») y comprueba el código. */
  const esperar = async (codigo: string, paso: string) => {
    for (;;) {
      const m = /^(\d{3}) .*\r?\n/m.exec(buffer);
      if (m) {
        buffer = buffer.slice(m.index + m[0].length);
        if (m[1] !== codigo) throw new Error(`El correo falló en ${paso} (código ${m[1]}).`);
        return;
      }
      if (fallo) throw fallo;
      await new Promise<void>((r) => (avisar = r));
      avisar = null;
    }
  };
  const mandar = async (linea: string, codigo: string, paso: string) => {
    socket.write(`${linea}\r\n`);
    await esperar(codigo, paso);
  };

  try {
    await esperar('220', 'la conexión');
    await mandar('EHLO atlas.local', '250', 'el saludo');
    await mandar(`AUTH PLAIN ${b64(`\0${cuenta.usuario}\0${cuenta.clave}`)}`, '235', 'el inicio de sesión');
    await mandar(`MAIL FROM:<${cuenta.usuario}>`, '250', 'el remitente');
    await mandar(`RCPT TO:<${c.para}>`, '250', 'el destinatario');
    await mandar('DATA', '354', 'el envío');
    // Todo el cuerpo va en base64 o son cabeceras fijas: ninguna línea empieza por punto.
    await mandar(`${mensaje(cuenta.usuario, c)}\r\n.`, '250', 'la entrega');
    socket.write('QUIT\r\n');
  } finally {
    clearTimeout(reloj);
    socket.end();
  }
}
