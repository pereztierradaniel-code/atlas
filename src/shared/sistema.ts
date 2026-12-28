// Rendimiento del portátil para el panel «02 Portátil» de Atlas: tipos y cómo se enseña cada dato.

export interface SistemaEstado {
  /** Uso del procesador, 0-100. */
  cpu: number | null;
  /** Bytes. */
  memoria: { usada: number; total: number } | null;
  /** Uso (0-100) y temperatura (°C) de la tarjeta NVIDIA. */
  grafica: { uso: number; temp: number } | null;
  /** Bytes del disco C:. */
  disco: { libre: number; total: number } | null;
  bateria: { pct: number; enchufado: boolean } | null;
  /** Programa que más memoria ocupa (sumados todos sus procesos). */
  pesado: { nombre: string; bytes: number } | null;
}

export type NivelSistema = 'ok' | 'aviso' | 'mal';

export interface FilaSistema {
  id: 'cpu' | 'memoria' | 'grafica' | 'disco' | 'bateria' | 'pesado';
  nombre: string;
  valor: string;
  /** Relleno de la barra (0-100); null = sin barra. */
  pct: number | null;
  nivel: NivelSistema;
}

const GB = 1024 ** 3;
const gb = (bytes: number, dec = 0) => (bytes / GB).toFixed(dec).replace('.', ',');
/** Nivel cuando lo malo es subir. */
const sube = (v: number, aviso: number, mal: number): NivelSistema => (v >= mal ? 'mal' : v >= aviso ? 'aviso' : 'ok');
/** Nivel cuando lo malo es bajar. */
const baja = (v: number, aviso: number, mal: number): NivelSistema => (v < mal ? 'mal' : v < aviso ? 'aviso' : 'ok');

export function filasSistema(s: SistemaEstado | null): FilaSistema[] {
  const fila = (id: FilaSistema['id'], nombre: string, dato?: { valor: string; pct?: number; nivel?: NivelSistema } | null | false): FilaSistema => ({
    id,
    nombre,
    valor: dato ? dato.valor : '—',
    pct: dato && dato.pct !== undefined ? Math.min(100, Math.max(0, dato.pct)) : null,
    nivel: (dato && dato.nivel) || 'ok',
  });
  const { cpu = null, memoria: m = null, grafica: g = null, disco: d = null, bateria: b = null, pesado: p = null } = s ?? {};
  const pctMemoria = m && m.total > 0 ? (m.usada / m.total) * 100 : 0;
  return [
    fila('cpu', 'Procesador', cpu !== null && { valor: `${Math.round(cpu)}%`, pct: cpu, nivel: sube(cpu, 80, 95) }),
    fila('memoria', 'Memoria', m && { valor: `${gb(m.usada, 1)} / ${gb(m.total)} GB`, pct: pctMemoria, nivel: sube(pctMemoria, 85, 95) }),
    // Una gráfica al 100 % es normal jugando: lo que avisa es la temperatura.
    fila('grafica', 'Gráfica', g && { valor: `${g.uso}% · ${g.temp} °C`, pct: g.uso, nivel: sube(g.temp, 80, 88) }),
    fila('disco', 'Disco C:', d && { valor: `${gb(d.libre)} GB libres`, pct: d.total > 0 ? (1 - d.libre / d.total) * 100 : 0, nivel: baja(d.libre / GB, 30, 10) }),
    fila('bateria', 'Batería', b && { valor: `${b.pct}% · ${b.enchufado ? 'enchufado' : 'sin enchufar'}`, pct: b.pct, nivel: b.enchufado ? 'ok' : baja(b.pct, 25, 10) }),
    fila('pesado', 'Más memoria', p && { valor: `${p.nombre} · ${gb(p.bytes, 1)} GB` }),
  ];
}
