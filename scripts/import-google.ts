// Importa en la base de datos local los datos de Gmail o Google Calendar leidos
// por los conectores de Claude. Uso:
//   npx tsx scripts/import-google.ts <archivo.json> [--delete-after]
// El JSON lleva "kind": "gmail" o "calendar" (ver src/server/integrations/google-import.ts).
// Acepta tal cual las listas que devuelven los conectores (search_threads y list_events):
// los campos sobrantes se ignoran.
// Con --delete-after borra el archivo al terminar bien (contiene datos personales).
// Funciona aunque la app este en marcha (SQLite en modo WAL).

import { readFileSync, rmSync } from 'node:fs';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { calendarImportSchema, gmailImportSchema, importCalendar, importGmail } from '../src/server/integrations/google-import';

const file = process.argv[2];
const deleteAfter = process.argv.includes('--delete-after');
if (!file) {
  console.error('Uso: npx tsx scripts/import-google.ts <archivo.json>');
  process.exit(1);
}

const raw = JSON.parse(readFileSync(file, 'utf8')) as { kind?: string };
const ctx = createContext(loadConfig());

if (raw.kind === 'gmail') {
  const r = importGmail(ctx, gmailImportSchema.parse(raw));
  console.log(`Gmail: ${r.added} nuevos, ${r.updated} actualizados${r.skipped ? `, ${r.skipped} hilos sin fecha (omitidos)` : ''}.`);
} else if (raw.kind === 'calendar') {
  const r = importCalendar(ctx, calendarImportSchema.parse(raw));
  console.log(`Calendar: ${r.added} nuevos, ${r.updated} actualizados, ${r.removed} eliminados.`);
} else {
  console.error('El JSON debe tener "kind": "gmail" o "calendar".');
  process.exit(1);
}
ctx.db.close();
if (deleteAfter) rmSync(file, { force: true });
