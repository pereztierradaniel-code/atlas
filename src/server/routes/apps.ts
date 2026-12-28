// Abrir en este PC otra de las apps de Dani (hoy, el dashboard de negocios). Usa el mismo lanzador que
// el acceso directo del escritorio: si el servidor está parado lo arranca y abre la app en su ventana.
// Solo desde el propio equipo, y sin nada de la petición en el comando.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { isLocalRequest } from '../auth';
import { ApiError } from '../http';

export type Lanzador = () => void;

/** Solo lo que Windows necesita: las claves de Personal OS no pasan a la otra app. */
const HEREDADAS = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATH', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramData', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME'];

export const lanzarNegocios: Lanzador = () => {
  const script = resolve(process.cwd(), '..', 'Codigo', 'Accesos', 'abrir.vbs');
  if (process.platform !== 'win32' || !existsSync(script)) throw new ApiError(404, 'No encuentro el lanzador del dashboard de negocios');
  const entorno = Object.fromEntries(HEREDADAS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  spawn('wscript.exe', [script, 'negocios'], { detached: true, stdio: 'ignore', env: entorno }).unref();
};

export function appsRoutes(lanzar: Lanzador = lanzarNegocios): Hono {
  const app = new Hono();
  app.post('/apps/negocios/abrir', (c) => {
    if (!isLocalRequest(c)) throw new ApiError(403, 'El dashboard de negocios solo se puede abrir desde el PC');
    lanzar();
    return c.json({ ok: true }, 202);
  });
  return app;
}
