// Cifras del canal «Canal demo» para la barra derecha de businessOS. Solo lectura de los archivos de videos-redes:
// canal.json (vídeos y seguidores apuntados) y estadisticas.json (una foto diaria por vídeo y red, con el total acumulado).
// Lo que no se sabe es null, nunca cero.
import { NEGOCIO_CANAL, type BusinessCanal } from '@shared/business';
import { addDays, toDateStr } from '@shared/time';
import { balanceSeguidores, repartir, sumaSabida as suma, type DatosRedes } from '../../business/redes';
import { lista, obj, REDES, type Obj } from './estudio-datos';

const DIAS = 7;
const MAX = 6;
const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const cadena = (x: unknown) => (typeof x === 'string' ? x : '');
const redes = Object.keys(REDES);
const diaDe = (iso: unknown, tz: string) => {
  const d = new Date(cadena(iso));
  return Number.isNaN(d.getTime()) ? null : toDateStr(d, tz);
};
/** Día en que salió la pieza (la primera red que la publicó), o null si aún no ha salido. */
const salida = (pieza: Obj, tz: string): string | null =>
  Object.values(obj(pieza.publicacion)).map(obj).filter((r) => r.estado === 'publicado').map((r) => diaDe(r.fecha, tz)).filter((d) => d !== null).sort()[0] ?? null;
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Las mismas cifras, día a día. Lo nuevo es la diferencia entre fotos, y los días sin foto (portátil apagado) se
 * reparten a partes iguales, como en las gráficas del Dashboard (`Dashboard-negocios/src/videos/estadisticas.ts`).
 */
export function redesCanal(canal: unknown, estadisticas: unknown, tz: string): DatosRedes {
  const c = obj(canal);
  const videos = obj(obj(estadisticas).videos);
  const r: DatosRedes = { vistas: [], seguidores: [], publicaciones: [] };
  for (const p of lista(c.piezas)) {
    const sale = salida(p, tz);
    if (!cadena(p.id) || !sale) continue;
    r.publicaciones.push(sale);
    for (const red of redes) {
      let dia = addDays(diaDe(obj(obj(p.publicacion)[red]).fecha, tz) ?? sale, -1);
      let valor = 0;
      for (const f of lista(obj(videos[cadena(p.id)])[red])) {
        const v = num(f.vistas);
        const hasta = cadena(f.dia);
        if (v === null || !ES_DIA.test(hasta)) continue;
        // Nunca negativo: si una red corrige a la baja, manda la última foto en el total y el día queda a cero.
        r.vistas.push(...repartir(Math.max(0, v - valor), hasta, Math.max(1, diasEntre(dia, hasta))));
        dia = hasta;
        valor = Math.max(valor, v);
      }
    }
  }
  for (const n of lista(c.seguidores)) {
    const fecha = cadena(n.fecha);
    for (const red of redes) if (ES_DIA.test(fecha) && num(n[red]) !== null) r.seguidores.push({ red, fecha, v: num(n[red])! });
  }
  return r;
}

export function resumenCanal(canal: unknown, estadisticas: unknown, hoy: string, tz: string): BusinessCanal {
  const c = obj(canal);
  const est = obj(estadisticas);
  const fotos = obj(est.videos);
  const hace7 = addDays(hoy, -DIAS);
  /** Último valor de una métrica en las fotos de un vídeo en una red. */
  const ultimo = (id: string, red: string, metrica: string) => num(lista(obj(fotos[id])[red]).filter((f) => num(f[metrica]) !== null).at(-1)?.[metrica]);

  const publicados: BusinessCanal['videos'] = [];
  const proximos: BusinessCanal['proximos'] = [];
  for (const p of lista(c.piezas)) {
    const id = cadena(p.id);
    if (!id) continue;
    const titulo = cadena(p.titulo).slice(0, 80) || id;
    const sale = salida(p, tz);
    if (sale) {
      publicados.push({ id, titulo, fecha: sale, vistas: suma(redes.map((r) => ultimo(id, r, 'vistas'))) });
      continue;
    }
    const estado = p.estado === 'video_listo' ? 'por-aprobar' : p.estado === 'video_aprobado' || p.estado === 'programado' ? 'programado' : null;
    const cuando = estado === 'programado' ? obj(obj(p.aprobacion).publicar) : p;
    const fecha = cadena(cuando.fecha);
    if (estado && fecha >= hoy) proximos.push({ id, titulo, fecha, hora: cadena(cuando.hora), estado });
  }
  publicados.sort((a, b) => b.fecha.localeCompare(a.fecha));
  proximos.sort((a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`));

  const { ahora, ganados } = balanceSeguidores(redesCanal(canal, null, tz).seguidores, hoy);
  const ids = publicados.map((v) => v.id);

  return {
    negocio: NEGOCIO_CANAL.id,
    contenido: 'videos',
    vistas: suma(publicados.map((v) => v.vistas)),
    redes: redes.map((red) => ({ red, nombre: REDES[red]!, vistas: suma(ids.map((id) => ultimo(id, red, 'vistas'))) })),
    seguidores: ahora,
    // Sin seguidores apuntados quedan los que cada red atribuye a los propios vídeos.
    seguidoresGanados: ahora !== null ? ganados : suma(ids.flatMap((id) => redes.map((r) => ultimo(id, r, 'seguidores')))),
    publicados: publicados.length,
    subidosSemana: publicados.filter((v) => v.fecha > hace7).length,
    videos: publicados.slice(0, MAX),
    proximos: proximos.slice(0, MAX),
  };
}
