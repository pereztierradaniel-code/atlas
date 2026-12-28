// Uso: tsx scripts/telegram-alerts.ts [--dry-run]
// Lo lanza el Programador de tareas de Windows cada 10 minutos, todos los dias.

import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { dueAlerts } from '../src/server/telegram/alerts';
import { arranque } from '../src/server/telegram/voz';
import { resolveAvisos, sendTelegram } from '../src/server/telegram/send';

const dryRun = process.argv.includes('--dry-run');
const ctx = createContext(loadConfig());

const fresh = dueAlerts(ctx).filter((a) => !ctx.kv.get(`telegram:alert:${a.key}`));
if (!fresh.length) process.exit(0);

const texto = [`🗣️ ${arranque('agenda', fresh[0]!.key)}`, ...fresh.map((a) => a.text)].join('\n');

if (dryRun) {
  console.log(texto);
  process.exit(0);
}

// Bot de Atlas (TELEGRAM_ATLAS_*) y, si no esta configurado, el antiguo como reserva.
const target = resolveAvisos();
if (!target) {
  console.error('Falta el bot de destino (TELEGRAM_ATLAS_BOT_TOKEN / TELEGRAM_ATLAS_CHAT_ID, o el bot antiguo como reserva).');
  process.exit(1);
}
try {
  await sendTelegram(texto, target);
  const at = new Date().toISOString();
  for (const a of fresh) ctx.kv.set(`telegram:alert:${a.key}`, at);
  console.log(`Enviados ${fresh.length} avisos.`);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
