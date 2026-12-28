// Cascaron de escritorio de Atlas: ventana a pantalla completa en la tele, bandeja, atajos,
// modo juego, reconexion de pantallas, inicio automatico y lanzador de apps.
// Carga la pantalla /atlas del servidor de Personal OS (puerto 4310, que ya arranca solo).

import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, session, shell, Tray } from 'electron';
import { execFile } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconFor, listApps, resolve, search } from './launcher.mjs';
import { centerOnDisplay, detectGame, normalizeSettings, noteUrlPath, officeUrl, pickDisplay, previewBoundsFor, previewUrl, terminalsUrl } from './logic.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Extrae logos con electron/iconos.ps1 (el mismo icono que pinta el Explorador). Las rutas van en un JSON temporal,
 * nunca en la línea de comandos. Devuelve { ruta: base64 | null }.
 */
function runIconScript(paths) {
  const list = join(app.getPath('temp'), `atlas-iconos-${process.pid}-${Date.now()}.json`);
  writeFileSync(list, JSON.stringify(paths), 'utf8');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'iconos.ps1'), '-Lista', list],
      { windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        try {
          unlinkSync(list);
        } catch {
          /* ya borrado */
        }
        try {
          resolve(err ? {} : JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim() || '{}'));
        } catch {
          resolve({});
        }
      },
    );
  });
}
const URL_ATLAS = process.env.ATLAS_URL ?? 'http://127.0.0.1:4310/atlas';
const ORIGIN = new URL(URL_ATLAS).origin;
const GAME_POLL_MS = 15_000;
const SHORTCUT_TOGGLE = 'Control+Alt+A';
const SHORTCUT_QUIT = 'Control+Alt+Shift+Q';

let win = null;
let tray = null;
let settings = normalizeSettings(null);
let hiddenByUser = false;
let hiddenByGame = null; // nombre del proceso que ocultó Atlas
let relayout = null;

const settingsFile = () => join(app.getPath('userData'), 'atlas-settings.json');
function loadSettings() {
  try {
    settings = normalizeSettings(JSON.parse(readFileSync(settingsFile(), 'utf8')));
  } catch {
    settings = normalizeSettings(null);
  }
}
function saveSettings() {
  try {
    writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('[atlas] no se pudieron guardar los ajustes:', e.message);
  }
}

// ---- Icono de Atlas (ventanas y bandeja) ----
const ICONO = join(HERE, 'atlas.png');
const trayIcon = () => nativeImage.createFromPath(ICONO).resize({ width: 32, height: 32, quality: 'best' });

const offlinePage = (msg) =>
  'data:text/html;charset=utf-8,' +
  encodeURIComponent(`<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0a1224;color:#e6f0ff;font:2.4vh system-ui;text-align:center">
<div><div style="font-size:6vh;letter-spacing:.3em;color:#38bdf8">ATLAS</div><p>${msg}</p><p style="opacity:.6">Reintentando solo…</p></div>`);

// ---- Ventana ----
function targetDisplay() {
  return pickDisplay(screen.getAllDisplays(), settings.displayId, screen.getPrimaryDisplay().id);
}

function placeWindow() {
  if (!win || win.isDestroyed()) return;
  const d = targetDisplay();
  if (!d) return;
  win.setFullScreen(false);
  win.setBounds(d.bounds);
  win.setFullScreen(true);
}

// ---- Personal OS a pantalla completa (se abre al pulsar el dashboard de Atlas) ----
let osWin = null;
function openPersonalOS(path = '/') {
  if (osWin && !osWin.isDestroyed()) {
    if (path !== '/') osWin.loadURL(ORIGIN + path).catch(() => undefined);
    osWin.show();
    osWin.focus();
    return;
  }
  const d = targetDisplay();
  osWin = new BrowserWindow({
    icon: ICONO,
    ...(d ? d.bounds : {}),
    show: false,
    fullscreen: true,
    backgroundColor: '#0a1224',
    autoHideMenuBar: true,
    title: 'Personal OS',
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });
  osWin.once('ready-to-show', () => osWin?.show());
  osWin.on('closed', () => { osWin = null; });
  osWin.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== ORIGIN) e.preventDefault();
  });
  osWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  osWin.loadURL(ORIGIN + path).catch(() => undefined);
}

// ---- Oficina de subagentes: ventana aparte, en la pantalla elegida en la bandeja ----
let officeWin = null;
function officeDisplay() {
  const displays = screen.getAllDisplays();
  const saved = settings.officeDisplayId !== null ? displays.find((d) => d.id === settings.officeDisplayId) : null;
  return saved ?? targetDisplay();
}

function placeOffice() {
  if (!officeWin || officeWin.isDestroyed()) return;
  const d = officeDisplay();
  if (!d) return;
  officeWin.setFullScreen(false);
  officeWin.setBounds(d.bounds);
  officeWin.setFullScreen(true);
}

function openOffice(piso) {
  const url = officeUrl(ORIGIN, piso);
  if (officeWin && !officeWin.isDestroyed()) {
    // Ya abierta: solo cambia de piso si se pidio uno.
    if (piso !== undefined && piso !== null) officeWin.loadURL(url).catch(() => undefined);
    officeWin.show();
    officeWin.focus();
    return;
  }
  const d = officeDisplay();
  officeWin = new BrowserWindow({
    icon: join(HERE, 'oficina.png'),
    ...(d ? d.bounds : {}),
    show: false,
    frame: false,
    backgroundColor: '#0a1224',
    autoHideMenuBar: true,
    title: 'Oficina',
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });
  // Botón e icono propios en la barra de tareas (si no, se agrupa bajo el de Atlas).
  officeWin.setAppDetails?.({ appId: 'Atlas.Oficina' });
  officeWin.once('ready-to-show', () => {
    placeOffice();
    officeWin?.show();
  });
  officeWin.on('closed', () => {
    officeWin = null;
    officeHiddenByGame = false;
    buildTrayMenu();
  });
  officeWin.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin !== ORIGIN) e.preventDefault();
  });
  officeWin.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  officeWin.loadURL(url).catch(() => undefined);
  buildTrayMenu();
}

// ---- App de terminales (fase 7): ventana aparte, en la misma pantalla que la oficina ----
// Cerrar la ventana no para nada: los procesos viven en el servidor y siguen en marcha.
let terminalsWin = null;
function placeTerminals() {
  if (!terminalsWin || terminalsWin.isDestroyed()) return;
  const d = officeDisplay();
  if (!d) return;
  terminalsWin.setFullScreen(false);
  terminalsWin.setBounds(d.bounds);
  terminalsWin.setFullScreen(true);
}

function openTerminals() {
  if (terminalsWin && !terminalsWin.isDestroyed()) {
    terminalsWin.show();
    terminalsWin.focus();
    return;
  }
  const d = officeDisplay();
  terminalsWin = new BrowserWindow({
    icon: join(HERE, 'terminales.png'),
    ...(d ? d.bounds : {}),
    show: false,
    frame: false,
    backgroundColor: '#14110E',
    autoHideMenuBar: true,
    title: 'Terminales',
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });
  // Botón e icono propios en la barra de tareas (si no, se agrupa bajo el de Atlas).
  terminalsWin.setAppDetails?.({ appId: 'Atlas.Terminales' });
  terminalsWin.once('ready-to-show', () => {
    placeTerminals();
    terminalsWin?.show();
  });
  terminalsWin.on('closed', () => {
    terminalsWin = null;
    terminalsHiddenByGame = false;
    buildTrayMenu();
  });
  // Ni navegar ni redirigir fuera del servidor propio (la salida de una CLI puede traer enlaces).
  for (const ev of ['will-navigate', 'will-redirect']) {
    terminalsWin.webContents.on(ev, (e, target) => {
      if (new URL(target).origin !== ORIGIN) e.preventDefault();
    });
  }
  terminalsWin.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  terminalsWin.loadURL(terminalsUrl(ORIGIN)).catch(() => undefined);
  buildTrayMenu();
}

/** «Volver a Atlas»: cierra la ventana que lo pide (oficina o terminales) y enseña Atlas. */
function backToAtlas(from) {
  if (from && !from.isDestroyed()) from.close();
  hiddenByUser = false;
  applyVisibility();
}

// ---- Vista previa de Terminales: ventana flotante con marco (se mueve y cambia de tamaño a mano) ----
let previewWin = null;
let previewSave;

/** Pantalla de la vista previa: la guardada; si no, la de las terminales; si no, la principal. */
function previewDisplay() {
  const saved = screen.getAllDisplays().find((d) => d.id === settings.previewDisplayId);
  if (saved) return saved;
  if (terminalsWin && !terminalsWin.isDestroyed()) return screen.getDisplayMatching(terminalsWin.getBounds());
  return screen.getPrimaryDisplay();
}

/** Guarda sitio, tamaño y pantalla (con espera: «moved» y «resized» llegan muchas veces seguidas). */
function rememberPreview() {
  clearTimeout(previewSave);
  previewSave = setTimeout(() => {
    if (!previewWin || previewWin.isDestroyed() || previewWin.isMinimized() || previewWin.isMaximized()) return;
    const b = previewWin.getBounds();
    settings.previewBounds = b;
    settings.previewDisplayId = screen.getDisplayMatching(b).id;
    saveSettings();
  }, 400);
}

function openPreview(url) {
  const target = previewUrl(ORIGIN, url);
  if (!target) return false;
  if (previewWin && !previewWin.isDestroyed()) {
    previewWin.loadURL(target).catch(() => undefined);
    previewWin.show();
    previewWin.focus();
    return true;
  }
  previewWin = new BrowserWindow({
    icon: join(HERE, 'terminales.png'),
    ...previewBoundsFor(settings.previewBounds, previewDisplay()),
    minWidth: 360,
    minHeight: 300,
    show: false,
    alwaysOnTop: settings.previewOnTop,
    backgroundColor: '#14110E',
    autoHideMenuBar: true,
    title: 'Vista previa',
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });
  previewWin.setAppDetails?.({ appId: 'Atlas.VistaPrevia' });
  previewWin.once('ready-to-show', () => previewWin?.show());
  for (const ev of ['moved', 'resized']) previewWin.on(ev, rememberPreview);
  previewWin.on('closed', () => {
    clearTimeout(previewSave);
    previewWin = null;
  });
  // La página de la ventana es del propio servidor; la web se ve dentro de un iframe aislado. Nada navega fuera.
  for (const ev of ['will-navigate', 'will-redirect']) {
    previewWin.webContents.on(ev, (e, to) => {
      if (new URL(to).origin !== ORIGIN) e.preventDefault();
    });
  }
  // Ni ventanas nuevas ni enlaces al navegador: la web local no tiene `allow-popups` y la ventana no abre nada fuera.
  previewWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  previewWin.loadURL(target).catch(() => undefined);
  return true;
}

const fromPreview = (e) => !!previewWin && !previewWin.isDestroyed() && e.sender === previewWin.webContents;

function setOfficeDisplay(id) {
  settings.officeDisplayId = id;
  saveSettings();
  placeOffice();
  placeTerminals();
  buildTrayMenu();
}

function createWindow() {
  const d = targetDisplay();
  win = new BrowserWindow({
    icon: ICONO,
    ...(d ? d.bounds : {}),
    show: false,
    frame: false,
    backgroundColor: '#0a1224',
    autoHideMenuBar: true,
    title: 'ATLAS',
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged },
  });
  win.once('ready-to-show', () => {
    placeWindow();
    if (!hiddenByUser && !hiddenByGame) win.show();
  });

  const load = () => win && !win.isDestroyed() && win.loadURL(URL_ATLAS).catch(() => undefined);
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (!isMain || code === -3) return;
    win.loadURL(offlinePage(`No encuentro el servidor de Personal OS (${desc}).`)).catch(() => undefined);
    setTimeout(load, 4000);
  });
  // Solo se navega dentro del propio servidor; los enlaces externos van al navegador.
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('data:') || new URL(url).origin === ORIGIN) return;
    e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  load();

  // El microfono solo se concede a la propia pantalla de Atlas.
  win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && wc.getURL().startsWith(ORIGIN)));

  // Prueba automatica (ATLAS_SMOKE=1): comprueba el puente y la carga, informa y sale.
  if (process.env.ATLAS_SMOKE) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 2500));
      const info = await win.webContents.executeJavaScript(
        `(async () => ({ shell: !!window.atlasShell?.isShell, canvas: !!document.querySelector('canvas'), title: document.title, apps: window.atlasShell ? (await window.atlasShell.apps()).length : 0 }))()`,
      );
      console.log('[atlas-smoke]', JSON.stringify({ ...info, bounds: win.getBounds(), fullscreen: win.isFullScreen() }));
      app.exit(0);
    });
  }
}

// La oficina tambien se aparta mientras hay un juego abierto y vuelve al cerrarlo.
let officeHiddenByGame = false;
function applyOfficeVisibility() {
  if (!officeWin || officeWin.isDestroyed()) return;
  if (hiddenByGame && officeWin.isVisible()) {
    officeHiddenByGame = true;
    officeWin.hide();
  } else if (!hiddenByGame && officeHiddenByGame) {
    officeHiddenByGame = false;
    placeOffice();
    officeWin.show();
  }
}

// Igual con las terminales.
let terminalsHiddenByGame = false;
function applyTerminalsVisibility() {
  if (!terminalsWin || terminalsWin.isDestroyed()) return;
  if (hiddenByGame && terminalsWin.isVisible()) {
    terminalsHiddenByGame = true;
    terminalsWin.hide();
  } else if (!hiddenByGame && terminalsHiddenByGame) {
    terminalsHiddenByGame = false;
    placeTerminals();
    terminalsWin.show();
  }
}

function applyVisibility() {
  applyOfficeVisibility();
  applyTerminalsVisibility();
  if (!win || win.isDestroyed()) return;
  const shouldHide = hiddenByUser || hiddenByGame;
  if (shouldHide && win.isVisible()) win.hide();
  if (!shouldHide && !win.isVisible()) {
    placeWindow();
    win.show();
    win.focus();
  }
  buildTrayMenu();
}

function toggleUserHidden() {
  hiddenByUser = !hiddenByUser;
  if (!hiddenByUser) hiddenByGame = null;
  applyVisibility();
}

// ---- Modo juego: oculta Atlas (y deja de dibujar) mientras hay un juego abierto ----
function listProcesses() {
  return new Promise((done) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process | Where-Object { $_.Path } | Select-Object Name,Path | ConvertTo-Json -Compress'],
      { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
      (err, out) => {
        if (err) return done([]);
        try {
          const j = JSON.parse(out);
          done(Array.isArray(j) ? j : [j]);
        } catch {
          done([]);
        }
      },
    );
  });
}

let polling = false;
async function pollGame() {
  if (polling || !settings.gameMode) return;
  polling = true;
  try {
    const game = detectGame(await listProcesses(), settings.extraGames);
    if (game && !hiddenByGame && !hiddenByUser) {
      hiddenByGame = game;
      applyVisibility();
    } else if (!game && hiddenByGame) {
      hiddenByGame = null;
      applyVisibility();
    }
  } finally {
    polling = false;
  }
}

// ---- Bandeja ----
function buildTrayMenu() {
  if (!tray) return;
  const login = app.getLoginItemSettings().openAtLogin;
  const displays = screen.getAllDisplays();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: win?.isVisible() ? 'Ocultar Atlas' : 'Mostrar Atlas', accelerator: SHORTCUT_TOGGLE, click: toggleUserHidden },
      { label: hiddenByGame ? `En pausa: jugando (${hiddenByGame})` : 'Atlas activo', enabled: false },
      { type: 'separator' },
      {
        label: 'Pantalla de Atlas',
        submenu: [
          { label: 'Automática (la tele)', type: 'radio', checked: settings.displayId === null, click: () => setDisplay(null) },
          ...displays.map((d, i) => ({
            label: `Pantalla ${i + 1} · ${d.bounds.width}×${d.bounds.height}${d.id === screen.getPrimaryDisplay().id ? ' (principal)' : ''}`,
            type: 'radio',
            checked: settings.displayId === d.id,
            click: () => setDisplay(d.id),
          })),
        ],
      },
      {
        label: 'Pantalla de la oficina y las terminales',
        submenu: [
          { label: 'La misma que Atlas', type: 'radio', checked: settings.officeDisplayId === null, click: () => setOfficeDisplay(null) },
          ...displays.map((d, i) => ({
            label: `Pantalla ${i + 1} · ${d.bounds.width}×${d.bounds.height}${d.id === screen.getPrimaryDisplay().id ? ' (principal)' : ''}`,
            type: 'radio',
            checked: settings.officeDisplayId === d.id,
            click: () => setOfficeDisplay(d.id),
          })),
        ],
      },
      { label: officeWin ? 'Ir a la oficina' : 'Abrir la oficina', click: () => openOffice() },
      { label: terminalsWin ? 'Ir a las terminales' : 'Abrir las terminales', click: () => openTerminals() },
      { label: 'Modo juego (ocultar al jugar)', type: 'checkbox', checked: settings.gameMode, click: (m) => { settings.gameMode = m.checked; saveSettings(); if (!m.checked && hiddenByGame) { hiddenByGame = null; applyVisibility(); } } },
      { label: 'Iniciar con Windows', type: 'checkbox', checked: login, click: (m) => setAutostart(m.checked) },
      { type: 'separator' },
      { label: 'Recargar', click: () => win?.webContents.reloadIgnoringCache() },
      { label: `Salir (${SHORTCUT_QUIT.replace('Control', 'Ctrl')})`, click: () => app.quit() },
    ]),
  );
}

function setDisplay(id) {
  settings.displayId = id;
  saveSettings();
  placeWindow();
  buildTrayMenu();
}

function setAutostart(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });
  buildTrayMenu();
}

// ---- Arranque ----
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    hiddenByUser = false;
    hiddenByGame = null;
    applyVisibility();
  });

  app.whenReady().then(async () => {
    // Caché HTTP fuera al arrancar: Atlas siempre carga la última compilación del servidor (la página y sus archivos).
    // Los datos guardados (sesión, ajustes, tema) no se tocan.
    await session.defaultSession.clearCache().catch(() => undefined);
    loadSettings();
    createWindow();
    tray = new Tray(trayIcon());
    tray.setToolTip('ATLAS');
    tray.on('click', toggleUserHidden);
    buildTrayMenu();

    if (!globalShortcut.register(SHORTCUT_TOGGLE, toggleUserHidden)) console.error(`[atlas] no pude registrar ${SHORTCUT_TOGGLE}`);
    if (!globalShortcut.register(SHORTCUT_QUIT, () => app.quit())) console.error(`[atlas] no pude registrar ${SHORTCUT_QUIT}`);

    // La tele se apaga/enciende o cambia de resolucion: se recoloca (con espera para que Windows se asiente).
    const onDisplays = () => {
      clearTimeout(relayout);
      relayout = setTimeout(() => { placeWindow(); placeOffice(); placeTerminals(); buildTrayMenu(); }, 1500);
    };
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, onDisplays);

    setInterval(pollGame, GAME_POLL_MS);
    setTimeout(pollGame, 3000);

    ipcMain.handle('atlas:apps', () => listApps());
    ipcMain.handle('atlas:search', (_e, q) => search(q));
    ipcMain.handle('atlas:icon', (_e, id) =>
      iconFor(String(id ?? '').slice(0, 64), {
        runIconScript,
        cacheDir: join(app.getPath('userData'), 'iconos'),
        getFileIcon: (p, o) => app.getFileIcon(p, o),
        createFromPath: (p) => nativeImage.createFromPath(p),
      }),
    );
    ipcMain.handle('atlas:launch', async (_e, id) => {
      const target = resolve(id);
      if (!target) return false;
      if (target.kind === 'steam') {
        if (!/^\d+$/.test(target.target)) return false;
        await shell.openExternal(`steam://rungameid/${target.target}`);
        return true;
      }
      return (await shell.openPath(target.target)) === '';
    });
    ipcMain.handle('atlas:openOS', () => { openPersonalOS(); return true; });
ipcMain.handle('atlas:openNote', (_e, nota) => {
  const path = noteUrlPath(nota);
  if (!path) return false;
  openPersonalOS(path);
  return true;
});
    // Solo la propia ventana de Personal OS puede cerrarse con este puente.
    ipcMain.handle('atlas:closeOS', (e) => { if (osWin && !osWin.isDestroyed() && e.sender === osWin.webContents) osWin.close(); });
    ipcMain.handle('atlas:openOffice', (_e, piso) => { openOffice(piso); return true; });
    // Solo la propia ventana de la oficina puede volver a Atlas cerrandose.
    // Solo Atlas, la oficina o Personal OS pueden abrir las terminales.
    ipcMain.handle('atlas:openTerminals', (e) => {
      if (![win, officeWin, osWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents)) return false;
      openTerminals();
      return true;
    });
    // Solo la propia ventana de la oficina o de las terminales puede volver a Atlas cerrandose.
    ipcMain.handle('atlas:backToAtlas', (e) => {
      for (const w of [officeWin, terminalsWin]) if (w && !w.isDestroyed() && e.sender === w.webContents) return backToAtlas(w);
    });
    // Vista previa: la abren las terminales (o Personal OS); solo la propia ventana se mueve, se fija o se cierra.
    ipcMain.handle('atlas:openPreview', (e, url) => {
      if (![terminalsWin, osWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents)) return false;
      return openPreview(url);
    });
    ipcMain.handle('atlas:previewDisplays', (e) => {
      if (!fromPreview(e)) return [];
      const actual = screen.getDisplayMatching(previewWin.getBounds()).id;
      const principal = screen.getPrimaryDisplay().id;
      return screen.getAllDisplays().map((d, i) => ({
        id: d.id,
        nombre: `Pantalla ${i + 1} · ${d.bounds.width}×${d.bounds.height}${d.id === principal ? ' (principal)' : ''}`,
        actual: d.id === actual,
      }));
    });
    ipcMain.handle('atlas:movePreview', (e, id) => {
      if (!fromPreview(e)) return false;
      const d = screen.getAllDisplays().find((x) => x.id === id);
      if (!d) return false;
      if (previewWin.isMaximized()) previewWin.unmaximize();
      previewWin.setBounds(centerOnDisplay(previewWin.getBounds(), d));
      rememberPreview();
      return true;
    });
    ipcMain.handle('atlas:previewOnTop', (e, activo) => {
      if (!fromPreview(e)) return false;
      settings.previewOnTop = activo === true;
      previewWin.setAlwaysOnTop(settings.previewOnTop);
      saveSettings();
      return true;
    });
    ipcMain.handle('atlas:previewState', (e) => (fromPreview(e) ? { onTop: previewWin.isAlwaysOnTop() } : { onTop: false }));
    ipcMain.handle('atlas:closePreview', (e) => {
      if (fromPreview(e)) previewWin.close();
    });
    ipcMain.handle('atlas:hide', () => { hiddenByUser = true; applyVisibility(); });
    ipcMain.handle('atlas:quit', () => app.quit());
  });

  // Atlas vive en la bandeja: cerrar la ventana no cierra la app.
  app.on('window-all-closed', () => undefined);
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
