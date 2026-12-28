import { serve } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { loadConfig } from './config';
import { createContext } from './context';
import { puertoOcupado } from './puerto';
import { createApp } from './app';
import { seedDemo } from './demo/seed';
import { scheduleBackups } from './backup';
import { mountClient } from './static';
import { resolveAvisos, sendTelegram } from './telegram/send';
import { crearEnvioConSilencio } from './telegram/silencio';
import { montarPuerta, type PuertaTelegram } from './telegram/puerta';
import { AtlasOpenRouterEngine } from './atlas-motor/motor-openrouter';
import { crearGestorTerminales } from './terminales/tiempo';
import { crearTimbre } from './llamadas/callmebot';
import { Llamadas } from './llamadas/servicio';
import { LocalVoice } from './voice/voice';

const config = loadConfig();

// Antes de tocar la base de datos: arrancar da por interrumpidas las tareas y terminales «en marcha».
// Si ya hay un servidor, son suyas y siguen vivas.
if (await puertoOcupado(config.port, config.host)) {
  console.error(`[personal-os] El puerto ${config.port} ya está en uso: Personal OS ya está en marcha. No se toca nada.`);
  process.exit(1);
}

const ctx = createContext(config);

// Primer arranque: se cargan datos de demostracion (etiquetados) salvo que el usuario los haya descartado.
if (!ctx.kv.get('demoSeededAt') && !ctx.kv.get('demoDismissed')) {
  seedDemo(ctx);
  console.log('[personal-os] Datos de demostración cargados (identificados como "Demo").');
}

// Copia de seguridad diaria (al arrancar si toca y despues cada hora se comprueba).
if (config.backup.auto) scheduleBackups(ctx);

// Avisos por Telegram: bot de Atlas (TELEGRAM_ATLAS_*) y, si no está configurado, el antiguo como
// reserva. Sin ninguno, solo voz y panel.
// De noche lo no urgente se guarda y sale a las 09:00 (se revisa cada 5 minutos).
const silencio = crearEnvioConSilencio(ctx, async (text: string) => {
  const target = resolveAvisos();
  if (target) await sendTelegram(text, target);
});
const telegram = silencio.enviar;
const vaciarCola = () => void silencio.vaciar().catch((err) => console.error('[telegram] no se pudo enviar lo guardado:', (err as Error).message));
vaciarCola();
setInterval(vaciarCola, 5 * 60_000).unref();
// Terminales: al cerrar el servidor se matan todos los árboles de procesos (sin huérfanos) y quedan
// «perdidas» con botón Reanudar para la próxima vez.
const terminales = crearGestorTerminales(ctx);
let cerrado = false;
const cerrarTerminales = () => {
  if (cerrado) return;
  cerrado = true;
  terminales.cerrarTodo();
};
process.on('exit', cerrarTerminales);
for (const senal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) {
  process.on(senal, () => {
    cerrarTerminales();
    process.exit(0);
  });
}

// Una sola voz local para la pantalla y las notas de Telegram: comparten turno de Whisper.
const voz = new LocalVoice();

// Puerta de Telegram: lo que Dani escribe al bot de Atlas entra en el motor (sin bot, no se monta).
let puerta: PuertaTelegram | null = null;
const app = createApp(ctx, {
  telegram,
  terminales,
  voice: voz,
  canales: (engine, office) => {
    // La Oficina y las terminales también: sus permisos llegan con botones (y fotos de sus webs).
    puerta = montarPuerta(engine, process.env, { oficina: office, terminales, animo: ctx, voz });
    const tg = puerta?.terminales;
    if (tg && engine instanceof AtlasOpenRouterEngine) engine.linkCaptura((p) => tg.capturaPedida(p));
    // «Llámame»: necesita el bot de Atlas para escribir el motivo; el timbre es opcional.
    if (puerta) {
      const llamadas = new Llamadas(ctx, { escribir: (t) => telegram(t, { urgente: true }), sonar: crearTimbre(), tareas: office.bus.store });
      engine.linkLlamadas?.(llamadas);
      llamadas.start();
    }
    if (puerta) console.log('[personal-os] Telegram de Atlas: escuchando mensajes.');
    return puerta !== null;
  },
});
process.on('exit', () => void puerta?.stop());

if (config.production) {
  if (!existsSync('dist/client/index.html')) {
    console.error('[personal-os] Falta dist/client. Ejecuta "npm run build" antes de "npm start".');
    process.exit(1);
  }
  mountClient(app, './dist/client');
}

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  const where = config.production ? `http://${config.host}:${info.port}` : 'http://127.0.0.1:5173 (Vite) -> API en el puerto ' + info.port;
  console.log(`[personal-os] Servidor listo: ${where}`);
  console.log(`[personal-os] Base de datos: ${config.databasePath}`);
  console.log(`[personal-os] IA: ${config.ai.provider === 'claude-code' ? 'activada (sesión de Claude Code)' : config.ai.provider === 'anthropic' && config.ai.apiKey ? 'activada (API de Anthropic)' : 'desactivada'}`);
});
