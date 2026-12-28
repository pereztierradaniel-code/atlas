// Restauracion de una copia de seguridad sobre la base de datos (con el servidor PARADO).
// - La copia se verifica antes de tocar nada; si falla, la base actual queda intacta.
// - Se lee con VACUUM INTO desde el origen, asi entran tambien los cambios que solo
//   estan en su -wal (p. ej. una base copiada mientras estaba abierta).
// - El resultado se prepara junto a la base (<db>.restoring-*) y se verifica; solo
//   entonces se aparta la base actual (con -wal y -shm) a `safetyDir` y se renombra.

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { verify } from './backup';

export interface RestoreOptions {
  /** Copia que se quiere restaurar. */
  source: string;
  /** Base de datos que se sustituye. */
  dbPath: string;
  /** Carpeta donde se guarda la base actual antes de sustituirla. */
  safetyDir: string;
}

const SUFFIXES = ['', '-wal', '-shm'];

export function restoreBackup({ source, dbPath, safetyDir }: RestoreOptions): void {
  if (!existsSync(source)) throw new Error(`No existe la copia ${source}.`);
  verify(source);

  const staging = `${dbPath}.restoring-${Date.now()}`;
  try {
    const src = new DatabaseSync(source, { readOnly: true });
    try {
      src.exec(`VACUUM INTO '${staging.replace(/'/g, "''")}'`);
    } finally {
      src.close();
    }
    verify(staging);
  } catch (err) {
    rmSync(staging, { force: true });
    throw err;
  }

  mkdirSync(safetyDir, { recursive: true });
  const moved: string[] = [];
  try {
    for (const suffix of SUFFIXES) {
      if (!existsSync(dbPath + suffix)) continue;
      renameSync(dbPath + suffix, join(safetyDir, basename(dbPath) + suffix));
      moved.push(suffix);
    }
    renameSync(staging, dbPath);
  } catch (err) {
    // Deshace lo apartado para que la base actual siga en su sitio.
    for (const suffix of moved) {
      try {
        renameSync(join(safetyDir, basename(dbPath) + suffix), dbPath + suffix);
      } catch {
        // Si tampoco se puede devolver, sigue a salvo en safetyDir.
      }
    }
    rmSync(staging, { force: true });
    throw err;
  }
}
