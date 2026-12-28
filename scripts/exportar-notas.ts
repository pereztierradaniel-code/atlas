// Pasa las notas de la tabla antigua `notes` a la bóveda (Personal/Notas rápidas/), una por archivo.
// Por defecto NO escribe nada: enseña lo que haría (--dry-run). Para escribir: --aplicar (solo con OK de Dani).
// La base se abre en solo lectura y la tabla `notes` no se borra ni se cambia.
//
//   npx tsx scripts/exportar-notas.ts            (en seco)
//   npx tsx scripts/exportar-notas.ts --aplicar  (escribe en la bóveda)

import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/server/config';
import { nombreDeTitulo, CARPETA_NOTAS } from '../src/server/routes/notas';
import { safeVaultPath, writeNote } from '../src/server/vault-write';
import { stat } from 'node:fs/promises';

const aplicar = process.argv.includes('--aplicar');
const config = loadConfig();
const db = new DatabaseSync(config.databasePath, { readOnly: true });
const notas = db.prepare('SELECT title, body, project_id, updated_at, is_demo FROM notes ORDER BY updated_at').all() as {
  title: string;
  body: string;
  project_id: string | null;
  updated_at: string;
  is_demo: number;
}[];
const proyectos = new Map((db.prepare('SELECT id, name FROM projects').all() as { id: string; name: string }[]).map((p) => [p.id, p.name]));
db.close();

const usados = new Set<string>();
const libre = async (base: string) => {
  for (let n = 1; n < 500; n++) {
    const path = `${CARPETA_NOTAS}/${base}${n > 1 ? ` ${n}` : ''}.md`;
    if (usados.has(path)) continue;
    const s = await safeVaultPath(config.vaultPath, path, config.vaultExclude);
    const existe = await stat(s.full).then(() => true, () => false);
    if (!existe) return (usados.add(path), path);
  }
  throw new Error(`Demasiadas notas con el título ${base}`);
};

console.log(`${aplicar ? 'ESCRIBIENDO' : 'EN SECO (no se escribe nada)'} · bóveda: ${config.vaultPath}`);
let n = 0;
for (const nota of notas) {
  if (nota.is_demo) continue;
  const path = await libre(nombreDeTitulo(nota.title));
  const proyecto = nota.project_id ? proyectos.get(nota.project_id) : null;
  const cuerpo = `${proyecto ? `Proyecto: ${proyecto}\n\n` : ''}${nota.body}`;
  console.log(`  ${aplicar ? '✓' : '→'} ${path} (${cuerpo.length} caracteres)`);
  if (aplicar) await writeNote(config.vaultPath, path, cuerpo, config.vaultExclude, { create: true });
  n++;
}
console.log(`${n} notas ${aplicar ? 'escritas' : 'se escribirían'}. Las de demostración se saltan. La tabla notes no se toca.`);
