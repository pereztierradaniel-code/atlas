// Conclusión del día (rediseño 2026-12, DISENO §5.4): cifras puras frente a la media de 30 días.
// El servidor calcula; la IA solo redacta. Sin datos se dice qué falta y la causa nunca se inventa:
// solo se nombra si hay media con la que comparar y el factor pesa de verdad.

import { formatDuration } from '../time';

export type ClaveFactor = 'sueno' | 'proyectos' | 'daily' | 'gimnasio' | 'tareas' | 'animo';

export interface DiaMetricas {
  date: string;
  /** Minutos dormidos la noche que acaba ese día. */
  sueno: number | null;
  /** Minutos con proyecto (lo solapado cuenta una vez). */
  proyectos: number | null;
  /** Fracción de daily tasks hechas (0-1). */
  daily: number | null;
  /** 1 si hubo sesión de gimnasio terminada. */
  gimnasio: number | null;
  /** Tareas completadas ese día. */
  tareas: number | null;
  animo: number | null;
  energia: number | null;
  franjas: { slot: string; mood: number; energy: number }[];
}

export interface Factor {
  clave: ClaveFactor;
  etiqueta: string;
  hoy: number | null;
  media: number | null;
  /** Puntos que suma o resta a la cifra (de -peso a +peso). */
  aporte: number;
}

export interface Conclusion {
  date: string;
  cifra: number | null;
  factores: Factor[];
  faltan: string[];
  causa: string | null;
  franjas: DiaMetricas['franjas'];
}

export interface TextoConclusion {
  frase: string;
  bien: string[];
  probar: string[];
  origen: 'ia' | 'plantilla';
}

interface Def {
  clave: ClaveFactor;
  etiqueta: string;
  peso: number;
  escala: number;
  fmt: (v: number) => string;
  falta: string;
  probar: string;
}

const pct = (v: number) => `${Math.round(v * 100)} %`;
const num = (v: number) => (Math.round(v * 10) / 10).toLocaleString('es-ES');

export const FACTORES: Def[] = [
  { clave: 'sueno', etiqueta: 'Sueño', peso: 18, escala: 90, fmt: formatDuration, falta: 'registra la noche en Sueño (o con el iPhone)', probar: 'Prueba a acostarte 30 min antes esta noche.' },
  { clave: 'animo', etiqueta: 'Ánimo', peso: 16, escala: 1, fmt: (v) => `${num(v)}/5`, falta: 'contesta el ánimo de las 10, 15 o 21 h', probar: 'Busca un rato para algo que te recargue: un paseo o hablar con alguien.' },
  { clave: 'daily', etiqueta: 'Daily tasks', peso: 16, escala: 0.3, fmt: pct, falta: 'marca tus daily tasks', probar: 'Empieza mañana por la daily más fácil para coger ritmo.' },
  { clave: 'proyectos', etiqueta: 'Proyectos', peso: 12, escala: 60, fmt: formatDuration, falta: 'registra tiempo con proyecto', probar: 'Reserva un bloque de 60 min para proyectos en el Organizador.' },
  { clave: 'gimnasio', etiqueta: 'Gimnasio', peso: 10, escala: 0.6, fmt: (v) => (v >= 1 ? 'sí' : v <= 0 ? 'no' : pct(v)), falta: 'guarda tus sesiones de gimnasio', probar: 'Deja preparada la bolsa del gimnasio para mañana.' },
  { clave: 'tareas', etiqueta: 'Tareas', peso: 10, escala: 2, fmt: num, falta: 'completa tareas en Proyectos', probar: 'Elige 1 o 2 tareas clave por la mañana y acábalas antes de abrir otras.' },
];

const MIN_HISTORIA = 3;
const MIN_FACTORES = 2;
/** Por debajo de esto el factor no se nombra como causa. */
const UMBRAL_CAUSA = 4;

const media = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length >= MIN_HISTORIA ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Frase con las cifras reales de un factor frente a su media. */
export function describir(f: Factor): string {
  const d = FACTORES.find((x) => x.clave === f.clave)!;
  if (f.hoy === null) return `${f.etiqueta}: sin datos`;
  if (f.media === null) return `${f.etiqueta}: ${d.fmt(f.hoy)}`;
  const diff = f.hoy - f.media;
  if (f.clave === 'sueno' || f.clave === 'proyectos') {
    if (Math.abs(diff) < 1) return `${f.etiqueta}: igual que tu media (${d.fmt(f.media)})`;
    return `${f.etiqueta}: ${formatDuration(Math.abs(diff))} ${diff < 0 ? 'menos' : 'más'} que tu media de 30 días (${d.fmt(f.hoy)} frente a ${d.fmt(f.media)})`;
  }
  return `${f.etiqueta}: ${d.fmt(f.hoy)} frente a ${d.fmt(f.media)} de media`;
}

export function concluir(hoy: DiaMetricas, historia: DiaMetricas[]): Conclusion {
  const factores: Factor[] = FACTORES.map((d) => {
    const h = hoy[d.clave];
    const m = media(historia.map((x) => x[d.clave]));
    const aporte = h === null || m === null ? 0 : Math.round(Math.max(-1, Math.min(1, (h - m) / d.escala)) * d.peso);
    return { clave: d.clave, etiqueta: d.etiqueta, hoy: h, media: m === null ? null : Math.round(m * 100) / 100, aporte };
  });
  const conDato = factores.filter((f) => f.hoy !== null);
  const cifra = conDato.length >= MIN_FACTORES ? Math.max(0, Math.min(100, 50 + factores.reduce((a, f) => a + f.aporte, 0))) : null;
  const fuerte = [...factores].filter((f) => f.media !== null && f.hoy !== null && Math.abs(f.aporte) >= UMBRAL_CAUSA).sort((a, b) => Math.abs(b.aporte) - Math.abs(a.aporte))[0];
  return {
    date: hoy.date,
    cifra,
    factores,
    faltan: factores.filter((f) => f.hoy === null).map((f) => f.etiqueta),
    causa: cifra !== null && fuerte ? `Lo que más pesó: ${describir(fuerte)}.` : null,
    franjas: hoy.franjas,
  };
}

/** Texto sin IA, solo con lo calculado. */
export function plantilla(c: Conclusion): TextoConclusion {
  const faltan = FACTORES.filter((d) => c.faltan.includes(d.etiqueta));
  if (c.cifra === null) {
    return {
      frase: `Faltan datos para sacar una conclusión de este día. Falta: ${faltan.map((d) => `${d.etiqueta.toLowerCase()} (${d.falta})`).join('; ')}.`,
      bien: [],
      probar: [],
      origen: 'plantilla',
    };
  }
  const pos = c.factores.filter((f) => f.aporte > 0).sort((a, b) => b.aporte - a.aporte);
  const neg = c.factores.filter((f) => f.aporte < 0).sort((a, b) => a.aporte - b.aporte);
  return {
    frase: `${c.cifra}/100. ${c.causa ?? 'Nada se aparta mucho de tu media, o aún no hay 30 días con los que comparar.'}`,
    bien: pos.slice(0, 3).map(describir),
    probar: neg.slice(0, 2).map((f) => FACTORES.find((d) => d.clave === f.clave)!.probar),
    origen: 'plantilla',
  };
}
