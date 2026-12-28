// Arranca Personal OS en segundo plano (sin ventana) en modo produccion.
// Lo usa el inicio automatico con Windows; tambien se puede ejecutar a mano:
//   node scripts/start-hidden.mjs
// - Si el servidor ya esta escuchando, no hace nada.
// - Recompila la interfaz solo si el codigo es mas reciente que la ultima compilacion.
// - La salida va a data/logs/server.log (se rota al superar 5 MB).
// - Despues arranca God's Eye View (..\gods-eye-view, puerto 4173) si no esta en marcha;
//   si falla, Personal OS sigue funcionando igual. Su salida va a su gev-server.log.

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const PORT = Number(process.env.PORT ?? readEnvPort() ?? 4310);
const logDir = join(root, 'data', 'logs');
const logFile = join(logDir, 'server.log');
mkdirSync(logDir, { recursive: true });

function readEnvPort() {
  try {
    const m = /^PORT=(\d+)/m.exec(readFileSync(join(root, '.env'), 'utf8'));
    return m ? m[1] : undefined;
  } catch {
    return undefined;
  }
}

const log = (msg) => appendFileSync(logFile, `[${new Date().toISOString()}] [arranque] ${msg}\n`);

const GEV_DIR = join(root, '..', 'gods-eye-view');
const GEV_PORT = 4173;

function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = connect({ host, port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.setTimeout(1500, () => (s.destroy(), resolve(false)));
  });
}

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const name of readdirSync(path)) max = Math.max(max, newestMtime(join(path, name)));
  return max;
}

function needsBuild() {
  const built = join(root, 'dist', 'client', 'index.html');
  if (!existsSync(built)) return true;
  const sources = ['src/client', 'src/shared', 'public', 'index.html', 'vite.config.ts', 'package.json'].map((p) => newestMtime(join(root, p)));
  return Math.max(...sources) > statSync(built).mtimeMs;
}

// Rotacion sencilla del registro.
if (existsSync(logFile) && statSync(logFile).size > 5 * 1024 * 1024) renameSync(logFile, join(logDir, 'server.old.log'));

// God's Eye View (Vite) escucha en "localhost", que en Windows suele ser solo [::1].
async function startGodsEyeView() {
  try {
    if ((await portInUse(GEV_PORT)) || (await portInUse(GEV_PORT, '::1'))) {
      log(`God's Eye View ya esta en marcha (puerto ${GEV_PORT}).`);
      return;
    }
    if (!existsSync(join(GEV_DIR, 'package.json'))) {
      log(`No se encuentra God's Eye View en ${GEV_DIR}: no se arranca.`);
      return;
    }
    // Rota su registro igual que el de Personal OS.
    const gevLog = join(GEV_DIR, 'gev-server.log');
    if (existsSync(gevLog) && statSync(gevLog).size > 5 * 1024 * 1024) renameSync(gevLog, join(GEV_DIR, 'gev-server.old.log'));
    const gevOut = openSync(gevLog, 'a');
    // --strictPort: si el 4173 ya esta ocupado, una segunda instancia termina en vez de irse al 4174.
    const gev = spawn('cmd.exe', ['/d', '/s', '/c', 'npm.cmd run dev -- --strictPort'], {
      cwd: GEV_DIR,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', gevOut, gevOut],
    });
    gev.once('error', (e) => log(`No se ha podido arrancar God's Eye View: ${e.message}`));
    gev.unref();
    log(`God's Eye View lanzado (PID ${gev.pid}, puerto ${GEV_PORT}).`);
  } catch (e) {
    log(`No se ha podido arrancar God's Eye View: ${e.message}`);
  }
}

if (await portInUse(PORT)) {
  log(`El puerto ${PORT} ya esta en uso: Personal OS ya esta en marcha.`);
  await startGodsEyeView();
  process.exit(0);
}

const out = openSync(logFile, 'a');

if (needsBuild()) {
  log('Compilando la interfaz...');
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd run build'], { cwd: root, windowsHide: true, stdio: ['ignore', out, out] });
  if (r.status !== 0) {
    log(`La compilacion ha fallado (codigo ${r.status}). No se arranca el servidor.`);
    process.exit(1);
  }
}

log('Arrancando el servidor en segundo plano...');
const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
  cwd: root,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', out, out],
  env: { ...process.env, NODE_ENV: 'production' },
});
child.unref();
log(`Servidor lanzado (PID ${child.pid}).`);

await startGodsEyeView();
