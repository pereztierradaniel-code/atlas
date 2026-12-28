// Prueba real del modo completo del piso 1, SIN hablar con el modelo (no gasta tokens):
// arranca Claude Code con la configuración completa en la carpeta del proyecto y lista los
// comandos/skills y plugins cargados. Uso: npx tsx scripts/oficina-smoke.ts
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { defaultFloors } from '../src/server/oficina/floors';

const floor = defaultFloors()[0]!;
// Flujo de entrada que nunca envía nada: el proceso arranca pero el modelo no recibe mensajes.
async function* never(): AsyncGenerator<SDKUserMessage> {
  await new Promise(() => undefined);
}
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ANTHROPIC_API_KEY') env[k] = v;

const t0 = Date.now();
const q = query({ prompt: never(), options: { cwd: floor.cwd!, env, systemPrompt: { type: 'preset', preset: 'claude_code' } } });
try {
  const init = await q.initializationResult();
  const names = init.commands.map((c) => c.name);
  console.log(`Carpeta: ${floor.cwd} · arranque ${Date.now() - t0} ms`);
  console.log('Comandos/skills cargados:', names.length);
  for (const want of ['ideas-negocio', 'roast-room', 'founder:validate-idea', 'agent-reach', 'graphify']) {
    console.log(`  ${names.some((n) => n === want || n.endsWith(`:${want}`)) ? 'SÍ' : 'NO'}  ${want}`);
  }
  console.log('Plugins:', JSON.stringify((init as { plugins_applied?: unknown }).plugins_applied ?? 'no informado'));
} catch (e) {
  console.error('Fallo:', (e as Error).message);
} finally {
  q.close();
}
