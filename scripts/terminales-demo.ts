// API aislada para ver y revisar la interfaz de terminales (paso 5) sin tocar la BD real: BD y raíz temporales,
// puerto 4332. Uso: npx tsx scripts/terminales-demo.ts y, aparte, la vista previa «terminales-demo» (Vite en 5176).
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { TerminalManager } from '../src/server/terminales/gestor';
import { TerminalStore } from '../src/server/terminales/sesiones';

// DEMO_BASE=<carpeta> reutiliza la BD y la raíz de una ejecución anterior (para probar el reinicio y la recuperación).
const reutilizar = process.env.DEMO_BASE && existsSync(join(process.env.DEMO_BASE, 'demo.db'));
const base = realpathSync.native(process.env.DEMO_BASE ?? mkdtempSync(join(tmpdir(), 'terminales-demo-')));
const raiz = join(base, 'Proyectos');
for (const p of ['Web Demo', 'Api Pagos', 'Notas']) mkdirSync(join(raiz, p), { recursive: true });
// Solo si no existe: con DEMO_BASE la carpeta podría tener uno propio.
if (!existsSync(join(raiz, 'Api Pagos', '.env'))) writeFileSync(join(raiz, 'Api Pagos', '.env'), 'X=1');
const ctx = createContext(loadConfig({ port: 4332, databasePath: join(base, 'demo.db'), terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 0 } }));
// Tareas de ejemplo para vincular a las terminales (paso 7).
if (!reutilizar) {
  for (const [title, dueDate] of [['Arreglar el login', '2026-11-20'], ['Revisar pagos con Codex', '2026-11-22'], ['Ordenar notas', null]] as const) {
    ctx.repos.tasks.insert({ title, notes: null, dueDate, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null } as never);
  }
}
const gestor = new TerminalManager({ store: new TerminalStore(ctx.db), raices: [raiz] });
serve({ fetch: createApp(ctx, { ai: null, terminales: gestor }).fetch, port: 4332, hostname: '127.0.0.1' });
console.log('API demo en 4332, raíz', raiz);
const cerrar = () => {
  gestor.cerrarTodo();
  process.exit(0);
};
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);
