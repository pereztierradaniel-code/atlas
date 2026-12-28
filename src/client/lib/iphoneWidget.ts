// Cargador de Personal OS para la app Scriptable del iPhone (gratis). Se pega UNA vez:
// descarga la app completa del PC (GET /ios/app.js), la guarda en el almacenamiento local del
// iPhone y la ejecuta; sin PC usa la última copia. No contiene secretos: la primera vez lee el
// código del portapapeles, lo guarda en el llavero y vacía el portapapeles.

/** Devuelve el origen https normalizado o null si no vale (http, rutas, credenciales…). */
export function origenCargador(origin: string): string | null {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return `https://${u.host}`;
  } catch {
    return null;
  }
}

export function scriptCargador(origin: string): string {
  const ORIGEN = origenCargador(origin);
  if (!ORIGEN) throw new Error('El cargador solo se genera abriendo el dashboard por https (Tailscale) en el iPhone');
  return `// Personal OS · cargador (Scriptable). Pégalo una vez y llámalo PersonalOS.
// No contiene secretos. Solo habla con: ${ORIGEN}
const ORIGEN = ${JSON.stringify(ORIGEN)};

async function alerta(titulo, mensaje, botones) {
  const a = new Alert();
  a.title = titulo;
  a.message = mensaje;
  for (const b of botones || ['OK']) a.addAction(b);
  return a.presentAlert();
}

function widgetAviso(texto) {
  const w = new ListWidget();
  const t = w.addText('Personal OS · ' + texto);
  t.font = Font.mediumSystemFont(12);
  Script.setWidget(w);
}

async function principal() {
  const fm = FileManager.local();
  const dir = fm.documentsDirectory();
  const rutaApp = fm.joinPath(dir, 'PersonalOS-app.js');
  const rutaEtag = fm.joinPath(dir, 'PersonalOS-app.etag');
  const enWidget = config.runsInWidget;

  if (!Keychain.contains('pos.token')) {
    if (enWidget) return widgetAviso('abre Scriptable y ejecuta PersonalOS');
    const t = (Pasteboard.paste() || '').trim();
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(t)) {
      await alerta('Falta el código', 'En Personal OS › Ajustes › iPhone pulsa «Crear un código nuevo» › Copiar, y vuelve a ejecutar PersonalOS.');
      return;
    }
    Keychain.set('pos.token', t);
    Pasteboard.copy('');
  }

  try {
    const r = new Request(ORIGEN + '/ios/app.js');
    r.timeoutInterval = 4;
    r.onRedirect = () => null;
    r.headers = { Authorization: 'Bearer ' + Keychain.get('pos.token') };
    if (fm.fileExists(rutaApp) && fm.fileExists(rutaEtag)) r.headers['If-None-Match'] = fm.readString(rutaEtag);
    const txt = await r.loadString();
    const st = r.response.statusCode;
    const h = r.response.headers || {};
    if (st === 200 && txt.indexOf("const VERSION = '") >= 0 && txt.indexOf('module.exports') >= 0) {
      fm.writeString(rutaApp + '.tmp', txt);
      if (fm.fileExists(rutaApp)) fm.remove(rutaApp);
      fm.move(rutaApp + '.tmp', rutaApp);
      fm.writeString(rutaEtag, h.ETag || h.Etag || h.etag || '');
    } else if (st === 401 && !enWidget) {
      const i = await alerta('Código no válido', 'El PC no reconoce el código (¿lo revocaste o creaste otro?). ¿Lo borro para pegar el nuevo?', ['Borrar', 'Cancelar']);
      if (i === 0) Keychain.remove('pos.token');
      return;
    }
  } catch (e) {
    // Sin PC: se usa la última copia guardada.
  }

  if (!fm.fileExists(rutaApp)) {
    if (enWidget) return widgetAviso('enciende el PC la primera vez');
    await alerta('Sin conexión', 'La primera vez hace falta el PC encendido y Tailscale activo.');
    return;
  }
  const app = importModule(rutaApp);
  await app.ejecutar({ ORIGEN, Request, Keychain, FileManager, Alert, ListWidget, Color, Font, Script, UUID, Pasteboard, Photo, DrawContext, Size, Rect, Data, config, args });
}

await principal();
Script.complete();
`;
}
