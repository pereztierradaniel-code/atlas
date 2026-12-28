// Cola del organizador para Google Calendar (opción A, 2026-12-05): la app no tiene claves de Google;
// una tarea programada de Claude crea y borra los eventos con su conector de Calendar. Uso:
//   npx tsx scripts/calendar-cola.ts pendientes            → JSON { crear: [...], borrar: [...] }
//   npx tsx scripts/calendar-cola.ts hecho <archivo.json> [--delete-after]
// El JSON de «hecho»: { "creados": [{ "id", "externalId" }], "fallos": [{ "id", "error" }], "borrados": ["id"] }
// (id = el de la cola; externalId = el id del evento que devuelve el conector).
// Funciona aunque la app esté en marcha (SQLite en modo WAL).

import { readFileSync, rmSync } from 'node:fs';
import { z } from 'zod';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { colaCalendario, registrarCalendario } from '../src/server/organizer';

const resultado = z.object({
  creados: z.array(z.object({ id: z.string().min(1).max(64), externalId: z.string().min(1).max(1024) })).max(200).default([]),
  fallos: z.array(z.object({ id: z.string().min(1).max(64), error: z.string().max(1000) })).max(200).default([]),
  borrados: z.array(z.string().min(1).max(64)).max(200).default([]),
});

const [orden, archivo] = process.argv.slice(2);
const ctx = createContext(loadConfig());
try {
  if (orden === 'pendientes') {
    console.log(JSON.stringify(colaCalendario(ctx), null, 2));
  } else if (orden === 'hecho' && archivo) {
    const r = resultado.parse(JSON.parse(readFileSync(archivo, 'utf8')));
    registrarCalendario(ctx, r);
    console.log(`Calendar: ${r.creados.length} creados, ${r.fallos.length} fallos, ${r.borrados.length} borrados.`);
    if (process.argv.includes('--delete-after')) rmSync(archivo, { force: true });
  } else {
    console.error('Uso: npx tsx scripts/calendar-cola.ts pendientes | hecho <archivo.json> [--delete-after]');
    process.exitCode = 1;
  }
} finally {
  ctx.db.close();
}
