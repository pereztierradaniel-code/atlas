import { createServer } from 'node:net';

/** ¿Hay ya algo escuchando ahí? Se prueba abriendo el puerto y soltándolo. */
export function puertoOcupado(puerto: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'EADDRINUSE'));
    s.listen(puerto, host, () => s.close(() => resolve(false)));
  });
}
