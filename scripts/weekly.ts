// Uso: tsx scripts/weekly.ts <template|review>
// Imprime la plantilla del lunes o el repaso del viernes. Solo lee la base de datos.

import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { buildWeekReview, buildWeekTemplate } from '../src/server/weekly';

const kind = process.argv[2];
if (kind !== 'template' && kind !== 'review') {
  console.error('Uso: tsx scripts/weekly.ts <template|review>');
  process.exit(2);
}
const ctx = createContext(loadConfig());
console.log(kind === 'template' ? buildWeekTemplate(ctx) : buildWeekReview(ctx));
