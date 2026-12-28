// Uso: tsx scripts/telegram-brief.ts <morning|evening> [--dry-run] [--force]
// Lo lanza el Programador de tareas de Windows (todos los días, 09:45 y 18:00). --dry-run solo imprime.

import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { toDateStr, toTimeStr } from '../src/shared/time';
import { syncNews } from '../src/server/integrations/registry';
import { buildEveningBrief, buildMorningBrief } from '../src/server/telegram/briefs';
import { resolveAvisos, sendTelegram } from '../src/server/telegram/send';

const kind = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const force = process.argv.includes('--force');

// Hora objetivo y retraso maximo admitido (si el PC estaba apagado, no se manda un "buenos dias" a las 16:00).
const PLAN = {
  morning: { at: '09:45', build: buildMorningBrief, maxLateMin: 180 },
  evening: { at: '18:00', build: buildEveningBrief, maxLateMin: 180 },
} as const;

if (kind !== 'morning' && kind !== 'evening') {
  console.error('Uso: tsx scripts/telegram-brief.ts <morning|evening> [--dry-run] [--force]');
  process.exit(2);
}

const ctx = createContext(loadConfig());
const tz = ctx.timeZone();
const now = ctx.now();
const today = toDateStr(now, tz);
const plan = PLAN[kind];
const sentKey = `telegram:sent:${kind}:${today}`;

if (!force) {
  if (ctx.kv.get(sentKey)) {
    console.log('Ya enviado hoy.');
    process.exit(0);
  }
  const [h, m] = plan.at.split(':').map(Number) as [number, number];
  const [nh, nm] = toTimeStr(now, tz).split(':').map(Number) as [number, number];
  if (nh * 60 + nm - (h * 60 + m) > plan.maxLateMin) {
    console.log('Demasiado tarde para este mensaje: se omite.');
    process.exit(0);
  }
}

// Las noticias solo se descargan al pulsar «sincronizar» en el dashboard: aqui se hace lo mismo
// (mismos feeds y misma puntuacion) para que la noticia del resumen sea de hoy.
if (kind === 'morning') {
  try {
    await syncNews(ctx);
  } catch (err) {
    console.error('Noticias no actualizadas: ' + (err as Error).message);
  }
}

const text = plan.build(ctx, now);
if (dryRun) {
  console.log(text);
  process.exit(0);
}

// Bot de Atlas (TELEGRAM_ATLAS_*) y, si no esta configurado, el antiguo como reserva.
const target = resolveAvisos();
if (!target) {
  console.error('Falta el bot de destino (TELEGRAM_ATLAS_BOT_TOKEN / TELEGRAM_ATLAS_CHAT_ID, o el bot antiguo como reserva).');
  process.exit(1);
}
try {
  await sendTelegram(text, target);
  ctx.kv.set(sentKey, new Date().toISOString());
  console.log('Enviado.');
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
