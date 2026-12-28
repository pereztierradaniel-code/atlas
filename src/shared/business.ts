// Tipos de la API de businessOS (los usa también la interfaz).
import type { WorkerStatus } from './oficina';

/** Dashboard de negocios (otro proyecto, `Codigo\Dashboard-negocios`): se abre en la ventana de cristal. */
export const DASHBOARD_NEGOCIOS_URL = 'http://127.0.0.1:4320';

export interface BusinessDashboard {
  encendido: boolean;
  url: string;
}

export type EstadoNegocio = 'activo' | 'en-construccion';
export type MetricaId = 'visualizaciones' | 'seguidores' | 'ingresos' | 'publicaciones' | 'horas';

/** Canal de vídeos «Canal demo»: un negocio más, aunque sus datos no salgan del Dashboard de negocios. */
export const NEGOCIO_CANAL = { id: 'canal-demo', nombre: 'Canal demo' };

/** `serie[i]` es el día `BusinessResumen.dias[i]`; la de `anterior` va alineada para dibujarlas juntas. */
export interface MetricaSerie {
  serie: number[];
  /**
   * Cifra principal; null = nadie la ha apuntado (nunca un cero inventado). Visualizaciones: de siempre.
   * Seguidores: último dato. Ingresos: mes natural. Publicaciones: últimos 7 días. Horas: 30 días.
   */
  total: number | null;
  /** Lo comparable con `anterior.total`: los 30 días de la serie (o el mes, o el último dato). */
  periodo: number;
  anterior: { serie: number[]; total: number };
}

export interface BusinessNegocio {
  id: string;
  nombre: string;
  estado: EstadoNegocio;
  /** Los ingresos van como en el Dashboard de negocios: el importe del mes en su día 1, y `anterior` es el mes anterior. */
  metricas: Record<MetricaId, MetricaSerie>;
}

export interface BusinessResumen {
  /** false = no se han podido leer los datos del Dashboard de negocios (ver `aviso`). */
  disponible: boolean;
  aviso: string | null;
  /** El Dashboard está con datos de ejemplo. */
  demo: boolean;
  /** Los 30 días de las series (AAAA-MM-DD), el último es hoy. */
  dias: string[];
  negocios: BusinessNegocio[];
}

export interface BusinessAgente {
  id: string;
  nombre: string;
  puesto: string;
  estado: WorkerStatus;
  tarea: string | null;
  negocio: string | null;
}

export interface BusinessInvestigacion {
  /** null = investigación lanzada en el chat del piso (sin tarea). */
  tareaId: string | null;
  titulo: string;
  porcentaje: number;
  negocio: string | null;
}

export interface BusinessSemanaInformes {
  /** Lunes de la semana. */
  desde: string;
  total: number;
  /** Solo los informes cuya tarea tenía negocio. */
  porNegocio: Record<string, number>;
}

export interface BusinessOficina {
  id: string;
  numero: number;
  nombre: string;
  /** Reproduciendo la demostración: los agentes no están trabajando de verdad. */
  demo: boolean;
  agentes: BusinessAgente[];
  investigaciones: BusinessInvestigacion[];
  /** Últimas 4 semanas, la actual al final. */
  informes: BusinessSemanaInformes[];
  /** Solo el estudio de vídeo: no entrega informes, lleva las redes. Uno por negocio que las tenga. */
  canales?: BusinessCanal[];
}

/** Cifras de las redes de un negocio. null = aún no se sabe (nunca un cero inventado). */
export interface BusinessCanal {
  negocio: string;
  /** Cómo se llama lo que publica: el canal, vídeos; los demás negocios, publicaciones. */
  contenido: 'videos' | 'publicaciones';
  vistas: number | null;
  redes: { red: string; nombre: string; vistas: number | null }[];
  seguidores: number | null;
  /** En los últimos 7 días si hay seguidores apuntados; si no, los que las redes atribuyen a los vídeos. */
  seguidoresGanados: number | null;
  publicados: number | null;
  /** Subidos en los últimos 7 días (un vídeo en tres redes cuenta una vez). */
  subidosSemana: number | null;
  /** Los últimos publicados, el más nuevo primero. */
  videos: { id: string; titulo: string; fecha: string; vistas: number | null }[];
  proximos: { id: string; titulo: string; fecha: string; hora: string; estado: 'programado' | 'por-aprobar' }[];
}

interface AvisoBase {
  id: string;
  piso: string;
  texto: string;
  /** Fecha u hora ISO. */
  at: string;
  negocio: string | null;
}

export type BusinessAviso =
  /** `abre`: sección de Vídeos del Dashboard donde se resuelve, si no es en la app Oficina. */
  | (AvisoBase & { tipo: 'aprobacion'; abre?: 'aprobar' | 'publicados' })
  | (AvisoBase & { tipo: 'informe'; informeId: string; nota: string | null; web: string | null; documento: string | null });

export interface BusinessOficinas {
  oficinas: BusinessOficina[];
  /** «Requiere tu atención»: primero las aprobaciones. */
  avisos: BusinessAviso[];
}

/** `GET /api/business/atencion`: solo los avisos (los mismos que `BusinessOficinas.avisos`). */
export interface BusinessAtencion {
  avisos: BusinessAviso[];
}
