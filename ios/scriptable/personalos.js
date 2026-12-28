// Personal OS para iPhone · app de Scriptable. La descarga el cargador desde el PC
// (GET /ios/app.js) y la guarda en el almacenamiento local del iPhone (nunca en iCloud).
// No contiene secretos: el código va en el llavero (Keychain) y lo pone el cargador.
// Lo de Scriptable entra por `E` (entorno) o, si no viene, por los globales de Scriptable;
// así se puede probar en Node con dobles.

const VERSION = '1.3.0';

const ACCIONES = ['menu', 'movimiento', 'sincronizar', 'diagnostico', 'rechazados', 'widget', 'daily', 'sueno', 'comida', 'foto', 'saldo', 'gym', 'serie', 'fin_entreno'];
const COLA = 'pos-cola.json';
const RECHAZADOS = 'pos-rechazados.json';
const RESUMEN = 'pos-resumen.json';
const PREFS = 'pos-prefs.json';
const FOTOS = 'pos-fotos.json';
const IMPORTE_MAXIMO = 3000;
const MAX_FOTOS = 10;
const PIN_FALLOS = 5;
const PIN_BLOQUEO_MS = 5 * 60 * 1000;

function crear(E) {
  // Lo de Scriptable que no venga en E se busca en el ámbito global (el cargador antiguo no lo pasaba todo).
  const G = (n) => {
    if (E[n] !== undefined) return E[n];
    if (!/^[A-Za-z]+$/.test(n)) return undefined;
    try {
      return (0, eval)('typeof ' + n + ' !== "undefined" ? ' + n + ' : undefined');
    } catch (e) {
      return undefined;
    }
  };
  const ORIGEN = String(E.ORIGEN || '');
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(ORIGEN)) throw new Error('Dirección del PC no válida (debe ser https)');
  const fm = E.FileManager.local();
  const dir = fm.documentsDirectory();
  const ruta = (n) => fm.joinPath(dir, n);
  const config = E.config || {};
  const args = E.args || {};
  const ahora = () => (E.ahora ? E.ahora() : new Date());

  // ---------- archivos locales (escritura atómica: temporal y renombrar) ----------
  function leerJson(n, def) {
    for (const p of [ruta(n), ruta(n) + '.tmp']) {
      try {
        if (fm.fileExists(p)) return JSON.parse(fm.readString(p));
      } catch (e) {
        /* archivo roto: se prueba el siguiente */
      }
    }
    return def;
  }
  function escribirJson(n, v) {
    const p = ruta(n);
    const tmp = p + '.tmp';
    fm.writeString(tmp, JSON.stringify(v));
    if (fm.fileExists(p)) fm.remove(p);
    fm.move(tmp, p);
  }
  function borrar(n) {
    const p = ruta(n);
    if (fm.fileExists(p)) fm.remove(p);
  }

  const llave = (k) => (E.Keychain.contains(k) ? E.Keychain.get(k) : '');
  const token = () => llave('pos.token');

  // ---------- red: solo el PC fijado, sin redirecciones, plazo corto ----------
  async function api(metodo, camino, cuerpo, plazo) {
    const r = new E.Request(ORIGEN + camino);
    r.method = metodo;
    r.timeoutInterval = plazo || 4;
    r.headers = { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' };
    if (cuerpo !== undefined) r.body = JSON.stringify(cuerpo);
    r.onRedirect = () => null;
    let txt;
    try {
      txt = await r.loadString();
    } catch (e) {
      return { red: false, estado: 0, json: null };
    }
    const estado = (r.response && r.response.statusCode) || 0;
    let json = null;
    try {
      json = txt ? JSON.parse(txt) : null;
    } catch (e) {
      json = null;
    }
    return { red: estado > 0, estado, json };
  }

  // ---------- fechas locales del iPhone ----------
  const dos = (n) => String(n).padStart(2, '0');
  const diaLocal = (d) => d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate());
  const horaLocal = (d) => dos(d.getHours()) + ':' + dos(d.getMinutes());
  const duracion = (min) => Math.floor(min / 60) + ' h ' + dos(Math.round(min % 60));

  // ---------- cola sin PC ----------
  function encolar(tipo, datos, creadoEn) {
    const it = { id: String(E.UUID.string()).toLowerCase(), tipo, creadoEn: creadoEn || ahora().toISOString(), datos };
    const c = leerJson(COLA, []);
    c.push(it);
    escribirJson(COLA, c);
    return it;
  }

  /** Envía la cola. Sale de ella lo que el PC acepta, lo duplicado y lo rechazado (que pasa a rechazados). */
  async function vaciar() {
    const inicial = leerJson(COLA, []);
    if (!inicial.length) return { enviados: 0, pendientes: 0, enLinea: null, rechazados: [] };
    const quitar = new Set();
    const nuevosRechazados = [];
    let enLinea = true;
    for (let i = 0; i < inicial.length; i += 50) {
      const lote = inicial.slice(i, i + 50);
      const r = await api('POST', '/ios/enviar', { items: lote }, 6);
      if (!r.red || r.estado >= 500) {
        enLinea = false;
        break;
      }
      if (r.estado === 200 && r.json && Array.isArray(r.json.resultados)) {
        for (const res of r.json.resultados) {
          const it = lote.find((x) => x.id === res.id);
          if (!it) continue;
          quitar.add(it.id);
          if (res.estado === 'rechazado') nuevosRechazados.push({ ...it, error: res.error || 'Rechazado', rechazadoEn: ahora().toISOString() });
        }
      } else if (r.estado === 400 || r.estado === 413) {
        for (const it of lote) {
          quitar.add(it.id);
          nuevosRechazados.push({ ...it, error: (r.json && r.json.error) || 'Datos no válidos', rechazadoEn: ahora().toISOString() });
        }
      } else {
        // 401, 403, 429…: problema del código o del límite; se reintenta más tarde sin perder nada.
        enLinea = false;
        break;
      }
    }
    // Se relee la cola: lo añadido mientras tanto (otra acción, un widget) no se pierde.
    const resto = leerJson(COLA, []).filter((x) => !quitar.has(x.id));
    escribirJson(COLA, resto);
    if (nuevosRechazados.length) escribirJson(RECHAZADOS, leerJson(RECHAZADOS, []).concat(nuevosRechazados).slice(-50));
    return { enviados: quitar.size, pendientes: resto.length, enLinea, rechazados: nuevosRechazados };
  }

  /** Vacía la cola y trae el resumen; sin PC usa la última copia. */
  async function refrescar() {
    const v = await vaciar();
    const r = await api('GET', '/ios/resumen');
    if (r.estado === 200 && r.json) {
      const datos = { ...r.json, guardado: ahora().toISOString() };
      escribirJson(RESUMEN, datos);
      return { datos, enLinea: true, estado: 200, cola: v };
    }
    return { datos: leerJson(RESUMEN, null), enLinea: false, estado: r.estado, cola: v };
  }

  /** Envía lo recién encolado y dice cómo ha ido con ese envío concreto. */
  async function enviarUno(it) {
    const v = await vaciar();
    const rech = (v.rechazados || []).find((x) => x.id === it.id);
    if (rech) return { estado: 'rechazado', texto: 'Rechazado: ' + rech.error };
    if (leerJson(COLA, []).some((x) => x.id === it.id)) return { estado: 'en cola', texto: 'Guardado: se enviará al encender el PC.' };
    return { estado: 'enviado', texto: 'Enviado ✓' };
  }

  // ---------- ventanas ----------
  async function aviso(titulo, mensaje) {
    const a = new E.Alert();
    a.title = titulo;
    a.message = mensaje || '';
    a.addAction('OK');
    await a.presentAlert();
  }
  async function elegir(titulo, opciones, mensaje, cancelar) {
    const a = new E.Alert();
    a.title = titulo;
    if (mensaje) a.message = mensaje;
    for (const o of opciones) a.addAction(o);
    a.addCancelAction(cancelar || 'Cancelar');
    const i = await a.presentAlert();
    return i >= 0 && i < opciones.length ? i : -1;
  }

  const prefs = () => leerJson(PREFS, {});
  const guardarPrefs = (p) => escribirJson(PREFS, { ...prefs(), ...p });

  // ---------- PIN (tapa el saldo; se guarda en el llavero) ----------
  async function asegurarPin() {
    if (E.Keychain.contains('pos.pin')) return true;
    for (let intento = 0; intento < 3; intento++) {
      const a = new E.Alert();
      a.title = 'Crea un PIN';
      a.message = 'De 4 a 6 cifras. Tapa el saldo a quien coja el móvil (se guarda en el llavero).';
      const f1 = a.addSecureTextField('PIN', '');
      const f2 = a.addSecureTextField('Repite el PIN', '');
      if (f1 && f1.setNumberPadKeyboard) f1.setNumberPadKeyboard();
      if (f2 && f2.setNumberPadKeyboard) f2.setNumberPadKeyboard();
      a.addAction('Guardar');
      a.addCancelAction('Más tarde');
      if ((await a.presentAlert()) !== 0) return false;
      const p1 = a.textFieldValue(0);
      const p2 = a.textFieldValue(1);
      if (/^\d{4,6}$/.test(p1) && p1 === p2) {
        E.Keychain.set('pos.pin', p1);
        return true;
      }
      await aviso('PIN no válido', 'Tienen que ser de 4 a 6 cifras y coincidir.');
    }
    return false;
  }

  function estadoPin() {
    try {
      return JSON.parse(llave('pos.pinBloqueo') || '{}');
    } catch (e) {
      return {};
    }
  }

  /** Pide el PIN. Tras 5 fallos seguidos se bloquea 5 minutos. */
  async function verificarPin() {
    if (!E.Keychain.contains('pos.pin') && !(await asegurarPin())) return false;
    const est = estadoPin();
    if (est.hasta && ahora().getTime() < est.hasta) {
      await aviso('PIN bloqueado', 'Demasiados intentos. Prueba dentro de ' + Math.ceil((est.hasta - ahora().getTime()) / 60000) + ' min.');
      return false;
    }
    const a = new E.Alert();
    a.title = 'PIN';
    const f = a.addSecureTextField('PIN', '');
    if (f && f.setNumberPadKeyboard) f.setNumberPadKeyboard();
    a.addAction('Ver');
    a.addCancelAction('Cancelar');
    if ((await a.presentAlert()) !== 0) return false;
    if (a.textFieldValue(0) === E.Keychain.get('pos.pin')) {
      E.Keychain.set('pos.pinBloqueo', JSON.stringify({ fallos: 0 }));
      return true;
    }
    const fallos = (est.hasta && ahora().getTime() >= est.hasta ? 0 : est.fallos || 0) + 1;
    const nuevo = fallos >= PIN_FALLOS ? { fallos: 0, hasta: ahora().getTime() + PIN_BLOQUEO_MS } : { fallos };
    E.Keychain.set('pos.pinBloqueo', JSON.stringify(nuevo));
    await aviso('PIN incorrecto', nuevo.hasta ? 'Bloqueado 5 minutos.' : 'Te quedan ' + (PIN_FALLOS - fallos) + ' intentos.');
    return false;
  }

  const euros = (n, moneda) => {
    const s = Math.abs(n).toFixed(2).split('.');
    const miles = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (n < 0 ? '-' : '') + miles + ',' + s[1] + ' ' + (moneda === 'EUR' || !moneda ? '€' : moneda);
  };

  // ---------- acciones ----------
  async function accionMovimiento() {
    const { datos, enLinea } = await refrescar();
    const cuentas = (datos && datos.cuentas) || [];
    if (!cuentas.length) {
      await aviso('Sin cuentas', enLinea ? 'Este código no tiene permiso de movimientos o no hay cuentas reales.' : 'Abre esto una vez con el PC encendido para traer tus cuentas.');
      return 'sin cuentas';
    }
    const t = await elegir('Movimiento', ['Gasto', 'Ingreso']);
    if (t < 0) return 'cancelado';
    const tipo = t === 0 ? 'gasto' : 'ingreso';
    let cuenta = cuentas[0];
    if (cuentas.length > 1) {
      const ultima = prefs().cuenta;
      const orden = cuentas.slice().sort((a, b) => (b.id === ultima) - (a.id === ultima));
      const i = await elegir('¿Qué cuenta?', orden.map((c) => c.nombre));
      if (i < 0) return 'cancelado';
      cuenta = orden[i];
    }
    for (let intento = 0; intento < 3; intento++) {
      const a = new E.Alert();
      a.title = tipo === 'gasto' ? 'Gasto · ' + cuenta.nombre : 'Ingreso · ' + cuenta.nombre;
      const fi = a.addTextField('Importe (€)', '');
      if (fi && fi.setDecimalPadKeyboard) fi.setDecimalPadKeyboard();
      a.addTextField('Concepto', '');
      a.addTextField('Categoría (opcional)', '');
      a.addAction('Guardar');
      a.addCancelAction('Cancelar');
      if ((await a.presentAlert()) !== 0) return 'cancelado';
      const importe = Math.round(Number(String(a.textFieldValue(0) || '').replace(',', '.').trim()) * 100) / 100;
      const concepto = String(a.textFieldValue(1) || '').trim().slice(0, 80);
      const categoria = String(a.textFieldValue(2) || '').trim().slice(0, 40);
      if (!(importe > 0) || importe > IMPORTE_MAXIMO || !concepto) {
        await aviso('Revisa los datos', 'El importe va de 0,01 a ' + IMPORTE_MAXIMO + ' € y el concepto no puede quedar vacío.');
        continue;
      }
      const datosMov = { cuenta: cuenta.id, tipo, importe, concepto };
      if (categoria) datosMov.categoria = categoria;
      const it = encolar('movimiento', datosMov);
      guardarPrefs({ cuenta: cuenta.id });
      const r = await enviarUno(it);
      await aviso(r.estado === 'rechazado' ? 'No se guardó' : 'Movimiento', r.texto);
      return r.estado;
    }
    return 'cancelado';
  }

  async function accionDaily() {
    const { datos } = await refrescar();
    const lista = datos && datos.daily;
    if (!lista) {
      await aviso('Daily', 'Sin datos: abre esto una vez con el PC encendido (o revisa el permiso «Marcar daily»).');
      return 'sin datos';
    }
    const fecha = (datos && datos.fecha) || diaLocal(ahora());
    let cambios = 0;
    for (let vuelta = 0; vuelta < 40; vuelta++) {
      const hechas = lista.filter((t) => t.hecho).length;
      const i = await elegir('Daily · ' + hechas + '/' + lista.length, lista.map((t) => (t.hecho ? '✓ ' : '○ ') + t.titulo + (t.auto ? ' (auto)' : '')), 'Toca una para cambiarla', 'Listo');
      if (i < 0) break;
      const t = lista[i];
      t.hecho = !t.hecho;
      t.auto = false;
      encolar('daily', { taskId: t.id, fecha, hecho: t.hecho });
      cambios++;
      escribirJson(RESUMEN, { ...leerJson(RESUMEN, {}), daily: lista });
    }
    if (cambios) await vaciar();
    return cambios + ' cambios';
  }

  /** Convierte «23:40» y «07:30» en fechas: levantarse hoy (o ayer si aún no ha llegado) y acostarse antes. */
  function horasSueno(textoAcostarse, textoLevantarse) {
    const m1 = /^(\d{1,2})[:.](\d{2})$/.exec(String(textoAcostarse).trim());
    const m2 = /^(\d{1,2})[:.](\d{2})$/.exec(String(textoLevantarse).trim());
    if (!m1 || !m2 || +m1[1] > 23 || +m2[1] > 23 || +m1[2] > 59 || +m2[2] > 59) return null;
    const n = ahora();
    const fin = new Date(n.getFullYear(), n.getMonth(), n.getDate(), +m2[1], +m2[2]);
    if (fin.getTime() > n.getTime() + 5 * 60000) fin.setDate(fin.getDate() - 1);
    const ini = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate(), +m1[1], +m1[2]);
    if (ini.getTime() >= fin.getTime()) ini.setDate(ini.getDate() - 1);
    return { acostarse: ini, levantarse: fin, minutos: (fin - ini) / 60000 };
  }

  async function accionSueno() {
    const { datos } = await refrescar();
    const ultimo = datos && datos.sueno;
    const a = new E.Alert();
    a.title = 'Sueño';
    a.message = ultimo ? 'Último: ' + duracion(ultimo.minutos) + ' (' + ultimo.fecha + ')' : 'Formato 23:40';
    a.addTextField('Me acosté (23:40)', ultimo ? horaLocal(new Date(ultimo.acostarse)) : '23:30');
    a.addTextField('Me levanté (07:30)', horaLocal(ahora()));
    a.addAction('Guardar');
    a.addCancelAction('Cancelar');
    if ((await a.presentAlert()) !== 0) return 'cancelado';
    const h = horasSueno(a.textFieldValue(0), a.textFieldValue(1));
    if (!h || h.minutos < 60 || h.minutos > 16 * 60) {
      await aviso('Revisa las horas', 'Usa el formato 23:40. El sueño tiene que durar entre 1 y 16 horas.');
      return 'no válido';
    }
    const it = encolar('sueno', { acostarse: h.acostarse.toISOString(), levantarse: h.levantarse.toISOString() });
    const r = await enviarUno(it);
    await aviso(r.estado === 'rechazado' ? 'No se guardó' : 'Sueño · ' + duracion(h.minutos), r.texto);
    return r.estado;
  }

  // ---------- comida con foto ----------
  function franjaDe(d) {
    const m = d.getHours() * 60 + d.getMinutes();
    if (m < 11 * 60) return 'desayuno';
    if (m < 16 * 60 + 30) return 'comida';
    if (m < 19 * 60 + 30) return 'snack';
    return 'cena';
  }

  /** Reduce la foto a 1024 px como máximo y la devuelve como data URL JPEG. */
  function fotoADataUrl(img) {
    const DrawContext = G('DrawContext');
    const Size = G('Size');
    const Rect = G('Rect');
    const Data = G('Data');
    let imagen = img;
    if (DrawContext && Size && Rect && img.size) {
      const lado = Math.max(img.size.width, img.size.height);
      const k = lado > 1024 ? 1024 / lado : 1;
      const w = Math.round(img.size.width * k);
      const h = Math.round(img.size.height * k);
      const dc = new DrawContext();
      dc.size = new Size(w, h);
      dc.respectScreenScale = false;
      dc.opaque = true;
      dc.drawImageInRect(img, new Rect(0, 0, w, h));
      imagen = dc.getImage();
    }
    return 'data:image/jpeg;base64,' + Data.fromJPEG(imagen).toBase64String();
  }

  async function analizarYRegistrar(dataUrl, creadoEn, franja) {
    const r = await api('POST', '/ios/foto', { imagen: dataUrl }, 60);
    if (!r.red) return { estado: 'sin red' };
    if (r.estado !== 200 || !r.json) return { estado: 'error', texto: (r.json && r.json.error) || 'Error ' + r.estado };
    const items = (r.json.items || []).filter((x) => x.grams > 0);
    if (!items.length) {
      await aviso('Comida', 'No he visto comida en la foto.');
      return { estado: 'descartada' };
    }
    const kcal = items.reduce((s, x) => s + (x.kcalPer100 * x.grams) / 100, 0);
    const prot = items.reduce((s, x) => s + (x.proteinPer100 * x.grams) / 100, 0);
    const detalle = items.map((x) => x.name + ' · ' + Math.round(x.grams) + ' g · ' + Math.round((x.kcalPer100 * x.grams) / 100) + ' kcal').join('\n');
    const i = await elegir(
      'Comida · ' + Math.round(kcal) + ' kcal',
      ['Registrar (' + franja + ')', 'Más tarde'],
      detalle + '\n\nProteína ' + Math.round(prot) + ' g · Estimación orientativa',
      'Descartar',
    );
    if (i === 1) return { estado: 'más tarde' };
    if (i !== 0) return { estado: 'descartada' };
    const it = encolar('comida', { franja, items }, creadoEn);
    const e = await enviarUno(it);
    await aviso('Comida', e.estado === 'enviado' ? 'Registrada ✓' : e.texto);
    return { estado: e.estado === 'rechazado' ? 'rechazada' : 'registrada' };
  }

  function guardarFotoPendiente(dataUrl, creadoEn, franja) {
    const lista = leerJson(FOTOS, []);
    if (lista.length >= MAX_FOTOS) return false;
    const id = String(E.UUID.string()).toLowerCase();
    fm.writeString(ruta('pos-foto-' + id + '.txt'), dataUrl);
    lista.push({ id, creadoEn, franja });
    escribirJson(FOTOS, lista);
    return true;
  }

  function quitarFotoPendiente(id) {
    borrar('pos-foto-' + id + '.txt');
    escribirJson(FOTOS, leerJson(FOTOS, []).filter((f) => f.id !== id));
  }

  async function revisarPendientes() {
    const lista = leerJson(FOTOS, []);
    if (!lista.length) return;
    const viejas = lista.filter((f) => ahora().getTime() - Date.parse(f.creadoEn) > 7 * 86400000).length;
    const i = await elegir('Fotos pendientes', ['Analizar ahora'], 'Tienes ' + lista.length + ' foto(s) sin analizar.' + (viejas ? ' ' + viejas + ' tienen más de 7 días.' : ''), 'Más tarde');
    if (i !== 0) return;
    for (const f of lista) {
      const p = ruta('pos-foto-' + f.id + '.txt');
      if (!fm.fileExists(p)) {
        quitarFotoPendiente(f.id);
        continue;
      }
      const r = await analizarYRegistrar(fm.readString(p), f.creadoEn, f.franja);
      if (r.estado === 'sin red' || r.estado === 'error') {
        if (r.texto) await aviso('Comida', r.texto);
        return;
      }
      if (r.estado !== 'más tarde') quitarFotoPendiente(f.id);
    }
  }

  /** Registrar comida sin foto: tus frecuentes (como en el dashboard) o una comida nueva. Funciona sin PC. */
  async function accionComida() {
    const { datos, enLinea } = await refrescar();
    if (enLinea && leerJson(FOTOS, []).length) await revisarPendientes();
    const frec = (datos && datos.frecuentes) || [];
    const franja = franjaDe(ahora());
    const opciones = frec.map((f) => f.nombre + ' · ' + cantidadTexto(f, f.cantidad));
    opciones.push('Comida nueva…');
    const i = await elegir('Registrar comida', opciones, 'Se guardará en: ' + franja + (frec.length ? '' : '\nAún no hay frecuentes: aparecerán los que más registres.'));
    if (i < 0) return 'cancelado';
    if (i === frec.length) return comidaNueva(franja);
    return comidaFrecuente(frec[i], franja);
  }

  const cantidadTexto = (f, n) => (f.unidad === 'unidad' ? n + ' ' + (f.unidadNombre || 'ud.') : n + ' ' + f.unidad);
  const numero = (t) => Number(String(t || '').replace(',', '.').trim());

  async function elegirFranja(actual) {
    const fr = ['desayuno', 'comida', 'snack', 'cena'];
    const i = await elegir('¿En qué comida?', fr.map((x) => (x === actual ? '• ' + x : x)));
    return i < 0 ? null : fr[i];
  }

  async function comidaFrecuente(f, franjaInicial) {
    let franja = franjaInicial;
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      const a = new E.Alert();
      a.title = f.nombre;
      a.message = (f.unidad === 'unidad' ? 'Unidades (' + (f.unidadNombre || 'ud.') + ')' : 'Cantidad en ' + f.unidad) + ' · ' + franja;
      const c = a.addTextField('Cantidad', String(f.cantidad));
      if (c && c.setDecimalPadKeyboard) c.setDecimalPadKeyboard();
      a.addAction('Guardar');
      a.addAction('Cambiar comida (' + franja + ')');
      a.addCancelAction('Cancelar');
      const b = await a.presentAlert();
      if (b === 1) {
        franja = (await elegirFranja(franja)) || franja;
        continue;
      }
      if (b !== 0) return 'cancelado';
      const cantidad = Math.round(numero(a.textFieldValue(0)) * 100) / 100;
      if (!(cantidad > 0) || cantidad > 5000) {
        await aviso('Revisa la cantidad', 'Tiene que ser mayor que 0.');
        continue;
      }
      const it = encolar('comida_rapida', { foodId: f.id, cantidad, unidad: f.unidad, franja });
      const r = await enviarUno(it);
      const kcal = f.unidad === 'unidad' && f.unidadGramos ? (f.kcalPer100 * f.unidadGramos * cantidad) / 100 : (f.kcalPer100 * cantidad) / 100;
      await aviso(f.nombre, r.estado === 'enviado' ? 'Registrado ✓ · ' + Math.round(kcal) + ' kcal' : r.texto);
      return r.estado;
    }
    return 'cancelado';
  }

  async function comidaNueva(franjaInicial) {
    let franja = franjaInicial;
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      const a = new E.Alert();
      a.title = 'Comida nueva';
      a.message = 'Valores por 100 g (mira la etiqueta) · ' + franja;
      a.addTextField('Nombre', '');
      const campos = ['Cantidad comida (g)', 'Kcal por 100 g', 'Proteína por 100 g', 'Carbohidratos por 100 g', 'Grasa por 100 g'].map((p) => a.addTextField(p, ''));
      for (const c of campos) if (c && c.setDecimalPadKeyboard) c.setDecimalPadKeyboard();
      a.addAction('Guardar');
      a.addAction('Cambiar comida (' + franja + ')');
      a.addCancelAction('Cancelar');
      const b = await a.presentAlert();
      if (b === 1) {
        franja = (await elegirFranja(franja)) || franja;
        continue;
      }
      if (b !== 0) return 'cancelado';
      const nombre = String(a.textFieldValue(0) || '').trim().slice(0, 80);
      const [cantidad, kcal, prot, carb, grasa] = [1, 2, 3, 4, 5].map((k) => Math.round(numero(a.textFieldValue(k)) * 10) / 10);
      const ok = nombre && cantidad > 0 && cantidad <= 5000 && kcal >= 0 && kcal <= 900 && [prot, carb, grasa].every((x) => x >= 0 && x <= 100);
      if (!ok) {
        await aviso('Revisa los datos', 'Pon nombre y cantidad. Kcal de 0 a 900 y macros de 0 a 100 por cada 100 g (vacío = 0).');
        continue;
      }
      const it = encolar('comida_nueva', { nombre, base: 'g', cantidad, kcalPer100: kcal, proteinPer100: prot, carbsPer100: carb, fatPer100: grasa, franja });
      const r = await enviarUno(it);
      await aviso(nombre, r.estado === 'enviado' ? 'Registrado ✓ · ' + Math.round((kcal * cantidad) / 100) + ' kcal' : r.texto);
      return r.estado;
    }
    return 'cancelado';
  }

  /** Comida con foto (centro de control): con el PC la analiza la IA; sin PC la guarda para después. */
  async function accionFoto() {
    const online = (await api('GET', '/ios/resumen')).estado === 200;
    if (online) await revisarPendientes();
    let img = args.images && args.images[0];
    // Atajos también puede mandar la foto como archivo («File Input»).
    if (!img && args.fileURLs && args.fileURLs[0] && G('Image')) {
      try {
        img = G('Image').fromFile(args.fileURLs[0]);
      } catch (e) {
        img = null;
      }
    }
    if (!img && config.runsInApp && G('Photo')) {
      try {
        img = await G('Photo').fromCamera();
      } catch (e) {
        img = null;
      }
    }
    if (!img) {
      await aviso('Comida', config.runsInApp ? 'No se pudo abrir la cámara (o la cerraste sin hacer la foto).' : 'No ha llegado ninguna foto.');
      return 'sin foto';
    }
    const creado = ahora();
    const franja = franjaDe(creado);
    let dataUrl;
    try {
      dataUrl = fotoADataUrl(img);
    } catch (e) {
      await aviso('Comida', 'No se pudo preparar la foto: ' + (e && e.message ? e.message : e));
      return 'error';
    }
    if (online) {
      const r = await analizarYRegistrar(dataUrl, creado.toISOString(), franja);
      if (r.estado === 'más tarde') guardarFotoPendiente(dataUrl, creado.toISOString(), franja);
      if (r.estado === 'error') await aviso('Comida', r.texto);
      if (r.estado !== 'sin red') return r.estado;
    }
    const ok = guardarFotoPendiente(dataUrl, creado.toISOString(), franja);
    await aviso('Comida', ok ? 'Foto guardada en el iPhone. La analizo cuando el PC esté encendido (no se registra nada sin que lo confirmes).' : 'Ya hay ' + MAX_FOTOS + ' fotos pendientes. Analízalas antes con el PC encendido.');
    return ok ? 'pendiente' : 'lleno';
  }

  // ---------- saldo (solo tras el PIN; nunca en el widget) ----------
  async function accionSaldo() {
    if (!(await verificarPin())) return 'sin PIN';
    const r = await api('GET', '/ios/saldo');
    let s = null;
    let nota = '';
    if (r.estado === 200 && r.json) {
      s = { ...r.json, consultado: ahora().toISOString() };
      E.Keychain.set('pos.saldo', JSON.stringify(s));
    } else {
      try {
        s = JSON.parse(llave('pos.saldo') || 'null');
      } catch (e) {
        s = null;
      }
      if (s) nota = '\n\nSin PC: dato de ' + horaLocal(new Date(s.consultado)) + ' del ' + diaLocal(new Date(s.consultado));
      else if (r.estado === 403) nota = 'Este código no tiene permiso para ver el saldo.';
    }
    if (!s) {
      await aviso('Saldo', nota || 'Sin datos: hace falta el PC encendido la primera vez.');
      return 'sin datos';
    }
    const lineas = (s.cuentas || []).map((c) => c.nombre + ': ' + euros(c.saldo, s.moneda));
    await aviso('Saldo · ' + euros(s.total, s.moneda), lineas.join('\n') + nota);
    return 'visto';
  }

  // ---------- gimnasio ----------
  function siguienteSerie(ej) {
    const hechas = new Set(ej.hechas.map((h) => h.n));
    const plan = ej.plan.find((p) => !hechas.has(p.n));
    const n = plan ? plan.n : Math.max(0, ...ej.hechas.map((h) => h.n), ...ej.plan.map((p) => p.n)) + 1;
    const ref = plan || ej.hechas[ej.hechas.length - 1] || ej.plan[ej.plan.length - 1] || { reps: 10, peso: 0 };
    return { n, reps: ref.reps, peso: ref.peso === null || ref.peso === undefined ? 0 : ref.peso };
  }

  async function apuntarSeries(gym, ej) {
    let guardadas = 0;
    for (let vuelta = 0; vuelta < 20; vuelta++) {
      const sig = siguienteSerie(ej);
      const a = new E.Alert();
      a.title = ej.nombre + ' · serie ' + sig.n + (ej.plan.length ? '/' + ej.plan.length : '');
      a.message = ej.hechas.length ? 'Hechas: ' + ej.hechas.map((h) => h.reps + '×' + h.peso).join(', ') : '';
      const fr = a.addTextField('Repeticiones', String(sig.reps));
      const fp = a.addTextField('Peso (kg)', String(sig.peso));
      if (fr && fr.setNumberPadKeyboard) fr.setNumberPadKeyboard();
      if (fp && fp.setDecimalPadKeyboard) fp.setDecimalPadKeyboard();
      a.addAction('Guardar');
      a.addAction('Guardar y terminar entreno');
      a.addCancelAction('Cerrar');
      const i = await a.presentAlert();
      if (i !== 0 && i !== 1) break;
      const reps = Math.round(Number(String(a.textFieldValue(0)).replace(',', '.')));
      const peso = Math.round(Number(String(a.textFieldValue(1)).replace(',', '.')) * 100) / 100;
      if (!(reps >= 0 && reps <= 200) || !(peso >= 0 && peso <= 500)) {
        await aviso('Revisa los datos', 'Repeticiones de 0 a 200 y peso de 0 a 500 kg.');
        continue;
      }
      encolar('serie', { rutinaId: gym.rutinaId, exerciseId: ej.exerciseId, n: sig.n, reps, peso });
      ej.hechas.push({ n: sig.n, reps, peso });
      guardadas++;
      escribirJson(RESUMEN, { ...leerJson(RESUMEN, {}), gimnasio: gym });
      if (i === 1) {
        encolar('fin_entreno', { rutinaId: gym.rutinaId });
        gym.terminado = true;
        escribirJson(RESUMEN, { ...leerJson(RESUMEN, {}), gimnasio: gym });
        break;
      }
    }
    if (guardadas) await vaciar();
    return guardadas;
  }

  async function accionGym(ejId) {
    const { datos } = await refrescar();
    const gym = datos && datos.gimnasio;
    if (!gym) {
      await aviso('Gimnasio', datos && datos.permisos && datos.permisos.gimnasio === false ? 'Este código no tiene permiso de gimnasio.' : 'Hoy no toca rutina.');
      return 'sin rutina';
    }
    if (ejId) {
      const ej = gym.ejercicios.find((e) => e.exerciseId === ejId);
      if (ej) return (await apuntarSeries(gym, ej)) + ' series';
    }
    const opciones = gym.ejercicios.map((e) => e.nombre + ' · ' + e.hechas.length + '/' + e.plan.length);
    opciones.push('Terminar entreno');
    const i = await elegir(gym.nombre, opciones, gym.terminado ? 'Entreno terminado' : '', 'Cerrar');
    if (i < 0) return 'cerrado';
    if (i === gym.ejercicios.length) return accionFinEntreno(gym);
    return (await apuntarSeries(gym, gym.ejercicios[i])) + ' series';
  }

  async function accionFinEntreno(gymDado) {
    const gym = gymDado || (await refrescar()).datos?.gimnasio;
    if (!gym) return 'sin rutina';
    const it = encolar('fin_entreno', { rutinaId: gym.rutinaId });
    const r = await enviarUno(it);
    await aviso('Entreno', r.estado === 'enviado' ? 'Terminado ✓' : r.texto);
    return r.estado;
  }

  async function accionSincronizar() {
    const r = await refrescar();
    const texto = r.enLinea ? 'Sincronizado. ' + r.cola.enviados + ' enviados.' : 'Sin PC: ' + leerJson(COLA, []).length + ' en cola.';
    if (E.Script && E.Script.setShortcutOutput) E.Script.setShortcutOutput(texto);
    return texto;
  }

  async function accionDiagnostico() {
    const lineas = [];
    lineas.push('Versión ' + VERSION);
    lineas.push('PC: ' + ORIGEN);
    lineas.push('Código en el llavero: ' + (token() ? 'sí' : 'NO'));
    lineas.push('PIN creado: ' + (E.Keychain.contains('pos.pin') ? 'sí' : 'no'));
    lineas.push('Dentro de la app: ' + (config.runsInApp ? 'sí' : 'no'));
    lineas.push('Fotos recibidas de Atajos: ' + ((args.images && args.images.length) || 0));
    const r = await api('GET', '/ios/resumen');
    lineas.push('Conexión con el PC: ' + (r.estado === 200 ? 'bien' : r.red ? 'error ' + r.estado : 'sin red o PC apagado'));
    lineas.push('En cola: ' + leerJson(COLA, []).length + ' · Rechazados: ' + leerJson(RECHAZADOS, []).length + ' · Fotos pendientes: ' + leerJson(FOTOS, []).length);
    lineas.push('Almacenamiento: local del iPhone');
    const texto = lineas.join('\n');
    await aviso('Diagnóstico', texto);
    if (E.Script && E.Script.setShortcutOutput) E.Script.setShortcutOutput(texto);
    return texto;
  }

  async function accionRechazados() {
    const l = leerJson(RECHAZADOS, []);
    if (!l.length) {
      await aviso('Rechazados', 'No hay nada rechazado.');
      return 'vacío';
    }
    const texto = l
      .slice(-10)
      .map((x) => x.tipo + ' · ' + ((x.datos && x.datos.concepto) || '') + ': ' + x.error)
      .join('\n');
    const i = await elegir('Rechazados por el PC', ['Vaciar la lista'], texto);
    if (i === 0) escribirJson(RECHAZADOS, []);
    return texto;
  }

  async function accionMenu() {
    await asegurarPin();
    const cola = leerJson(COLA, []).length;
    const opciones = ['Movimiento', 'Daily', 'Sueño', 'Comida', 'Comida con foto', 'Gimnasio', 'Saldo', 'Sincronizar', 'Rechazados', 'Diagnóstico'];
    const i = await elegir('Personal OS', opciones, cola ? '⏳ ' + cola + ' en cola' : 'v' + VERSION);
    const destino = [accionMovimiento, accionDaily, accionSueno, accionComida, accionFoto, () => accionGym(), accionSaldo, null, accionRechazados, accionDiagnostico][i];
    if (i === 7) {
      const t = await accionSincronizar();
      await aviso('Personal OS', t);
      return t;
    }
    return destino ? destino() : 'cancelado';
  }

  // ---------- widgets ----------
  // Paleta: negro ~60 %, blanco ~30 %, amarillo fosforito ~10 % (solo acentos).
  const URL_RUN = 'scriptable:///run/PersonalOS?accion=';
  const NEGRO = '#0A0A0A';
  const BLANCO = '#FFFFFF';
  const GRIS = '#8C8C8C';
  const AMARILLO = '#E4FF1A';

  const color = (hex, alfa) => {
    const Color = G('Color');
    return Color ? new Color(hex, alfa === undefined ? 1 : alfa) : null;
  };

  function nuevoWidget() {
    const w = new E.ListWidget();
    w.setPadding(14, 14, 14, 14);
    const c = color(NEGRO);
    if (c) w.backgroundColor = c;
    return w;
  }
  function texto(cont, t, size, col, negrita, opciones) {
    const x = cont.addText(String(t));
    const Font = G('Font');
    if (Font) x.font = negrita ? Font.boldRoundedSystemFont ? Font.boldRoundedSystemFont(size || 13) : Font.boldSystemFont(size || 13) : Font.mediumSystemFont(size || 13);
    const c = color(col || BLANCO);
    if (c) x.textColor = c;
    if (x.lineLimit !== undefined) x.lineLimit = (opciones && opciones.lineas) || 1;
    if (x.minimumScaleFactor !== undefined) x.minimumScaleFactor = 0.6;
    return x;
  }
  function etiqueta(cont, t) {
    const x = texto(cont, String(t).toUpperCase(), 10, GRIS, true);
    return x;
  }
  function pila(cont, horizontal) {
    const s = cont.addStack();
    if (horizontal && s.layoutHorizontally) s.layoutHorizontally();
    if (!horizontal && s.layoutVertically) s.layoutVertically();
    return s;
  }
  function boton(cont, t, url) {
    const b = pila(cont, true);
    const c = color(AMARILLO);
    if (c) b.backgroundColor = c;
    b.cornerRadius = 9;
    if (b.setPadding) b.setPadding(4, 10, 4, 10);
    if (url) b.url = url;
    texto(b, t, 11, NEGRO, true);
    return b;
  }
  function imagen(cont, img, lado) {
    if (!img || !cont.addImage) return null;
    const x = cont.addImage(img);
    const Size = G('Size');
    if (Size && lado) x.imageSize = new Size(lado, lado);
    return x;
  }
  function pie(w, r) {
    const cola = leerJson(COLA, []).length;
    const partes = [];
    if (cola) partes.push('⏳ ' + cola + ' en cola');
    if (!r.enLinea) partes.push('sin PC' + (r.datos && r.datos.guardado ? ' · ' + horaLocal(new Date(r.datos.guardado)) : ''));
    if (partes.length) texto(w, partes.join(' · '), 9, GRIS);
  }

  /** Anillo de progreso dibujado (Scriptable no tiene arcos: se aproxima con segmentos). */
  function donut(pct, centro, sub) {
    const DC = G('DrawContext');
    const Size = G('Size');
    const Rect = G('Rect');
    const Point = G('Point');
    const Path = G('Path');
    const Font = G('Font');
    if (!DC || !Size || !Rect || !Point || !Path || !Font) return null;
    const S = 200;
    const dc = new DC();
    dc.size = new Size(S, S);
    dc.opaque = false;
    dc.respectScreenScale = true;
    const c = S / 2;
    const r = S / 2 - 16;
    const arco = (desde, hasta, col, grosor) => {
      if (hasta <= desde) return;
      const pasos = Math.max(2, Math.ceil((hasta - desde) * 160));
      const pts = [];
      for (let i = 0; i <= pasos; i++) {
        const a = -Math.PI / 2 + 2 * Math.PI * (desde + ((hasta - desde) * i) / pasos);
        pts.push(new Point(c + r * Math.cos(a), c + r * Math.sin(a)));
      }
      const p = new Path();
      p.addLines(pts);
      dc.addPath(p);
      dc.setStrokeColor(col);
      dc.setLineWidth(grosor);
      dc.strokePath();
    };
    arco(0, 1, color(BLANCO, 0.12), 20);
    const v = Math.max(0, Math.min(1, pct || 0));
    arco(0, v, color(AMARILLO), 20);
    if (pct > 1) arco(0, Math.min(1, pct - 1), color(BLANCO), 8);
    dc.setTextAlignedCenter();
    dc.setFont(Font.boldSystemFont(46));
    dc.setTextColor(color(BLANCO));
    dc.drawTextInRect(String(centro), new Rect(0, c - (sub ? 36 : 28), S, 56));
    if (sub) {
      dc.setFont(Font.mediumSystemFont(22));
      dc.setTextColor(color(GRIS));
      dc.drawTextInRect(String(sub), new Rect(0, c + 18, S, 30));
    }
    return dc.getImage();
  }

  /** Fondo del saldo: negro con la línea de los últimos 30 días (solo la forma, sin cifras). */
  function fondoGrafica(puntos, sube) {
    const DC = G('DrawContext');
    const Size = G('Size');
    const Rect = G('Rect');
    const Point = G('Point');
    const Path = G('Path');
    if (!DC || !Size || !Rect || !Point || !Path || !puntos || puntos.length < 2) return null;
    const W = 340;
    const H = 340;
    const dc = new DC();
    dc.size = new Size(W, H);
    dc.opaque = true;
    dc.respectScreenScale = false;
    dc.setFillColor(color(NEGRO));
    dc.fillRect(new Rect(0, 0, W, H));
    const arriba = H * 0.5;
    const abajo = H * 0.9;
    const pts = puntos.map((v, i) => new Point((i / (puntos.length - 1)) * W, abajo - v * (abajo - arriba)));
    const area = new Path();
    area.addLines(pts.concat([new Point(W, H), new Point(0, H)]));
    area.closeSubpath();
    dc.addPath(area);
    dc.setFillColor(color(AMARILLO, sube ? 0.14 : 0.07));
    dc.fillPath();
    const linea = new Path();
    linea.addLines(pts);
    dc.addPath(linea);
    dc.setStrokeColor(color(sube ? AMARILLO : BLANCO, sube ? 1 : 0.7));
    dc.setLineWidth(5);
    dc.strokePath();
    const ult = pts[pts.length - 1];
    dc.setFillColor(color(AMARILLO));
    dc.fillEllipse(new Rect(ult.x - 9, ult.y - 9, 18, 18));
    return dc.getImage();
  }

  function widgetDaily(w, r) {
    const d = (r.datos && r.datos.daily) || null;
    w.url = URL_RUN + 'daily';
    const cab = pila(w, true);
    etiqueta(cab, 'Daily');
    cab.addSpacer();
    if (!d) {
      w.addSpacer();
      texto(w, 'Sin datos', 16, BLANCO, true);
      w.addSpacer();
      return;
    }
    const hechas = d.filter((t) => t.hecho).length;
    texto(cab, hechas + '/' + d.length, 13, AMARILLO, true);
    w.addSpacer(6);
    // La letra crece cuanto menos tareas haya, para llenar siempre el cuadrado.
    const n = Math.max(1, d.length);
    const familia = config.widgetFamily || 'small';
    const alto = familia === 'large' ? 300 : 112;
    const tam = Math.max(9, Math.min(familia === 'large' ? 22 : 18, Math.floor(alto / n / 1.3)));
    const max = familia === 'large' ? 16 : 10;
    for (const t of d.slice(0, max)) {
      const fila = pila(w, true);
      texto(fila, t.hecho ? '●' : '○', tam, t.hecho ? AMARILLO : BLANCO, true);
      fila.addSpacer(5);
      texto(fila, t.titulo, tam, t.hecho ? GRIS : BLANCO, !t.hecho);
      fila.addSpacer();
      if (n <= 6) w.addSpacer();
    }
    if (d.length > max) texto(w, '+' + (d.length - max) + ' más', 9, GRIS);
    if (n > 6) w.addSpacer();
    pie(w, r);
  }

  function widgetSaldo(w, r) {
    // Nunca se pinta una cifra del saldo: el fondo es solo la forma de la línea (sin escala).
    const t = r.datos && r.datos.saldoTendencia;
    w.url = URL_RUN + 'saldo';
    const fondo = t ? fondoGrafica(t.puntos, t.sube) : null;
    if (fondo) w.backgroundImage = fondo;
    const cab = pila(w, true);
    etiqueta(cab, 'Saldo');
    cab.addSpacer();
    if (t) texto(cab, t.sube ? '▲' : '▼', 12, t.sube ? AMARILLO : BLANCO, true);
    w.addSpacer(4);
    texto(w, '•••• €', 28, BLANCO, true);
    texto(w, t ? (t.sube ? 'Subiendo · 30 días' : 'Bajando · 30 días') : 'Toca para verlo', 10, GRIS);
    w.addSpacer();
    boton(w, 'Ver con PIN', URL_RUN + 'saldo');
  }

  function mitadNutri(fila, r) {
    const c = (r.datos && r.datos.calorias) || null;
    const izq = pila(fila, true);
    izq.url = URL_RUN + 'comida';
    if (izq.centerAlignContent) izq.centerAlignContent();
    const pct = c && c.objetivo ? c.kcal / c.objetivo : 0;
    imagen(izq, donut(pct, c && c.objetivo ? Math.round(pct * 100) + '%' : '—', 'kcal'), 64);
    izq.addSpacer(8);
    const col = pila(izq, false);
    etiqueta(col, 'Calorías');
    texto(col, c ? miles(c.kcal) : '—', 20, BLANCO, true);
    texto(col, c && c.objetivo ? 'de ' + miles(c.objetivo) : 'sin objetivo', 10, GRIS);
    texto(col, 'Prot. ' + (c ? c.proteina : '—') + (c && c.objetivoProteina ? '/' + c.objetivoProteina : '') + ' g', 10, BLANCO);
    col.addSpacer(4);
    boton(col, '🍽 Registrar', URL_RUN + 'comida');
  }

  function mitadSueno(fila, r) {
    const s = (r.datos && r.datos.sueno) || null;
    const der = pila(fila, true);
    der.url = URL_RUN + 'sueno';
    if (der.centerAlignContent) der.centerAlignContent();
    // Con calidad (0-100) se mide la calidad; sin ella, las horas frente a 8 h.
    const pct = s ? (typeof s.calidad === 'number' ? s.calidad / 100 : s.minutos / 480) : 0;
    imagen(der, donut(pct, s ? Math.round(pct * 100) + '%' : '—', typeof (s && s.calidad) === 'number' ? 'calidad' : 'de 8 h'), 64);
    der.addSpacer(8);
    const col = pila(der, false);
    etiqueta(col, 'Sueño');
    texto(col, s ? duracion(s.minutos) : '—', 20, BLANCO, true);
    texto(col, s ? horaLocal(new Date(s.acostarse)) + ' → ' + horaLocal(new Date(s.levantarse)) : 'sin apuntar', 10, GRIS);
    texto(col, s ? (s.origen === 'device' ? 'Salud' : 'Manual') : ' ', 10, BLANCO);
    col.addSpacer(4);
    boton(col, '✎ Sueño', URL_RUN + 'sueno');
  }

  function widgetNutri(w, r) {
    const fila = pila(w, true);
    mitadNutri(fila, r);
    fila.addSpacer();
    mitadSueno(fila, r);
    w.addSpacer();
    pie(w, r);
  }

  function widgetGym(w, r) {
    const g = r.datos ? r.datos.gimnasio : undefined;
    w.url = URL_RUN + 'gym';
    const cab = pila(w, true);
    if (cab.centerAlignContent) cab.centerAlignContent();
    const tit = pila(cab, false);
    etiqueta(tit, 'Gimnasio · hoy');
    if (!g) {
      texto(tit, g === null ? 'Descanso' : 'Sin datos', 26, BLANCO, true);
      w.addSpacer();
      texto(w, g === null ? 'Hoy no toca rutina. Recupera.' : 'Abre PersonalOS con el PC encendido.', 13, GRIS, false, { lineas: 2 });
      w.addSpacer();
      pie(w, r);
      return;
    }
    texto(tit, g.nombre, 22, BLANCO, true);
    const total = g.ejercicios.reduce((s, e) => s + e.plan.length, 0);
    const hechas = g.ejercicios.reduce((s, e) => s + Math.min(e.hechas.length, Math.max(e.plan.length, e.hechas.length)), 0);
    const volumen = g.ejercicios.reduce((s, e) => s + e.hechas.reduce((v, h) => v + h.reps * h.peso, 0), 0);
    texto(tit, hechas + '/' + total + ' series · ' + miles(Math.round(volumen)) + ' kg' + (g.terminado ? ' · terminado ✓' : ''), 11, GRIS);
    cab.addSpacer();
    imagen(cab, donut(total ? hechas / total : 0, total ? Math.round((hechas / total) * 100) + '%' : '0%'), 58);
    w.addSpacer(10);
    const lista = g.ejercicios.slice(0, 7);
    const grande = lista.length <= 4;
    for (const e of lista) {
      const fila = pila(w, true);
      if (fila.centerAlignContent) fila.centerAlignContent();
      const fondo = color(BLANCO, 0.06);
      if (fondo) fila.backgroundColor = fondo;
      fila.cornerRadius = 12;
      if (fila.setPadding) fila.setPadding(grande ? 10 : 6, 12, grande ? 10 : 6, 12);
      fila.url = URL_RUN + 'serie&ej=' + encodeURIComponent(e.exerciseId);
      const col = pila(fila, false);
      const completo = e.plan.length && e.hechas.length >= e.plan.length;
      texto(col, e.nombre, grande ? 16 : 13, completo ? GRIS : BLANCO, true);
      const sig = siguienteSerie(e);
      texto(col, completo ? 'Hecho' : 'Siguiente: ' + sig.reps + ' × ' + sig.peso + ' kg', grande ? 12 : 10, completo ? AMARILLO : GRIS);
      fila.addSpacer();
      const puntos = e.plan.map((p) => (e.hechas.some((h) => h.n === p.n) ? '●' : '○')).join(' ');
      texto(fila, puntos || '—', grande ? 14 : 11, completo ? AMARILLO : BLANCO, true);
      w.addSpacer(grande ? 8 : 5);
    }
    if (g.ejercicios.length > 7) texto(w, '+' + (g.ejercicios.length - 7) + ' ejercicios más', 10, GRIS);
    w.addSpacer();
    const pieFila = pila(w, true);
    if (pieFila.centerAlignContent) pieFila.centerAlignContent();
    const cola = leerJson(COLA, []).length;
    texto(pieFila, cola ? '⏳ ' + cola + ' en cola' : r.enLinea ? 'Toca un ejercicio para apuntar' : 'sin PC', 10, GRIS);
    pieFila.addSpacer();
    if (!g.terminado) boton(pieFila, '■ Terminar', URL_RUN + 'fin_entreno');
  }

  const miles = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  async function widget() {
    const r = await refrescar();
    const w = nuevoWidget();
    const tipo = String(args.widgetParameter || '').trim().toLowerCase();
    if (tipo === 'daily') widgetDaily(w, r);
    else if (tipo === 'saldo') widgetSaldo(w, r);
    else if (tipo === 'nutri') widgetNutri(w, r);
    else if (tipo === 'gym') widgetGym(w, r);
    else {
      w.url = URL_RUN + 'menu';
      etiqueta(w, 'Personal OS');
      w.addSpacer();
      texto(w, r.enLinea ? 'Conectado' : 'Sin PC', 18, BLANCO, true);
      texto(w, 'Parámetro: daily, saldo, nutri o gym', 10, GRIS, false, { lineas: 2 });
      pie(w, r);
    }
    w.refreshAfterDate = new Date(ahora().getTime() + 15 * 60 * 1000);
    if (E.Script && E.Script.setWidget) E.Script.setWidget(w);
    return w;
  }

  return {
    api, encolar, vaciar, refrescar, leerJson, escribirJson, horasSueno, verificarPin, siguienteSerie, franjaDe,
    accionMovimiento, accionSincronizar, accionDiagnostico, accionRechazados, accionMenu, accionDaily, accionSueno,
    accionComida, accionFoto, accionSaldo, accionGym, accionFinEntreno, widget,
  };
}

/** Decide qué hacer según cómo se ha abierto (widget, Atajos o enlace scriptable:///run). */
function elegirAccion(E) {
  const a = E.args || {};
  if (E.config && E.config.runsInWidget) return 'widget';
  // Atajos puede pasar el texto como «Parámetro» (shortcutParameter) o como entrada de tipo Texto (plainTexts).
  const desdeAtajo = typeof a.shortcutParameter === 'string' ? a.shortcutParameter : Array.isArray(a.plainTexts) && typeof a.plainTexts[0] === 'string' ? a.plainTexts[0] : '';
  // Una foto llegada de Atajos sin texto es la acción Comida.
  const conFoto = (Array.isArray(a.images) && a.images.length) || (Array.isArray(a.fileURLs) && a.fileURLs.length) ? 'foto' : '';
  const pedida = (a.queryParameters && a.queryParameters.accion) || desdeAtajo.trim().toLowerCase() || conFoto || '';
  return ACCIONES.includes(pedida) ? pedida : 'menu';
}

async function ejecutar(E) {
  const n = crear(E);
  const accion = elegirAccion(E);
  const ej = E.args && E.args.queryParameters && E.args.queryParameters.ej;
  const mapa = {
    menu: n.accionMenu,
    movimiento: n.accionMovimiento,
    sincronizar: n.accionSincronizar,
    diagnostico: n.accionDiagnostico,
    rechazados: n.accionRechazados,
    widget: n.widget,
    daily: n.accionDaily,
    sueno: n.accionSueno,
    comida: n.accionComida,
    foto: n.accionFoto,
    saldo: n.accionSaldo,
    gym: () => n.accionGym(),
    serie: () => n.accionGym(ej),
    fin_entreno: () => n.accionFinEntreno(),
  };
  try {
    return await mapa[accion]();
  } catch (e) {
    // Ningún fallo queda en silencio: en la app se enseña; en el widget, como texto.
    const msg = String((e && e.message) || e).slice(0, 200);
    if (accion === 'widget') {
      const w = new E.ListWidget();
      w.addText('Personal OS · ' + msg);
      if (E.Script && E.Script.setWidget) E.Script.setWidget(w);
      return 'error';
    }
    const a = new E.Alert();
    a.title = 'Algo ha fallado';
    a.message = msg + '\n\nSi se repite, manda una captura.';
    a.addAction('OK');
    await a.presentAlert();
    return 'error';
  }
}

module.exports = { VERSION, ejecutar, crear, elegirAccion };
