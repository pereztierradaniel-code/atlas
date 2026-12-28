// Restaura una copia de seguridad de la base de datos. Uso (con el servidor PARADO):
//   npx tsx scripts/restore-backup.ts <ruta-de-la-copia.db>
// Antes de sustituir nada guarda la base de datos actual en
// data/antes-de-restaurar-<fecha>/, por si hay que deshacerlo.

import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { loadConfig } from '../src/server/config';
import { restoreBackup } from '../src/server/restore';

const source = process.argv[2];
if (!source || !existsSync(source)) {
  console.error('Uso: npx tsx scripts/restore-backup.ts <ruta-de-la-copia.db>');
  process.exit(1);
}

const config = loadConfig();

const running = await new Promise<boolean>((resolve) => {
  const s = connect({ host: '127.0.0.1', port: config.port });
  s.once('connect', () => (s.destroy(), resolve(true)));
  s.once('error', () => resolve(false));
});
if (running) {
  console.error(`Personal OS está en marcha (puerto ${config.port}). Detenlo primero con Detener.cmd.`);
  process.exit(1);
}

// Junto a la base de datos (mismo disco), para que apartarla sea un simple renombrado.
const safety = join(dirname(config.databasePath), `antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}`);
try {
  // Verifica la copia antes de tocar nada; si algo falla, la base actual queda como estaba.
  restoreBackup({ source, dbPath: config.databasePath, safetyDir: safety });
} catch (err) {
  console.error(`No se restaura: ${(err as Error).message}`);
  process.exit(1);
}
console.log(`Restaurada ${basename(source)}.`);
console.log(`La base de datos anterior se ha guardado en ${safety}.`);
console.log('Ya puedes volver a arrancar Personal OS.');
