// Prueba real del motor de Atlas: una pregunta corta, mide tiempo y coste. Uso: npx tsx scripts/atlas-engine-smoke.ts
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { AtlasEngine } from '../src/server/engine/engine';

const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
const engine = new AtlasEngine(ctx, { permissionTimeoutMs: 1000 });
const t0 = Date.now();
try {
  const r1 = await engine.send('Di solo «listo» si me lees.');
  const t1 = Date.now();
  console.log('1ª respuesta:', r1, `(${t1 - t0} ms, coste ${engine.state().costUsd} USD)`);
  const r2 = await engine.send('Usa la herramienta hoy y dime en una frase cuántas tareas tengo.');
  console.log('2ª respuesta:', r2, `(${Date.now() - t1} ms, coste acumulado ${engine.state().costUsd} USD)`);
} catch (e) {
  console.error('Fallo:', (e as Error).message, engine.state().error);
} finally {
  engine.shutdown();
}
