// Series por grupo muscular para el cuerpo humano del Gimnasio (rediseño 2026-12, DISENO §5.5).
// `muscle_group` se normaliza sin tildes ni mayúsculas; lo no reconocido va a «sin asignar», nunca se inventa.

export const GRUPOS = [
  'pecho', 'hombro', 'biceps', 'triceps', 'antebrazo', 'trapecio', 'espalda-alta', 'dorsal', 'lumbar',
  'abdomen', 'oblicuo', 'gluteo', 'cuadriceps', 'isquio', 'aductor', 'gemelo', 'tibial',
] as const;
export type Grupo = (typeof GRUPOS)[number];

export const NOMBRE_GRUPO: Record<Grupo, string> = {
  pecho: 'Pecho', hombro: 'Hombro', biceps: 'Bíceps', triceps: 'Tríceps', antebrazo: 'Antebrazo', trapecio: 'Trapecio',
  'espalda-alta': 'Espalda alta', dorsal: 'Dorsal', lumbar: 'Lumbar', abdomen: 'Abdomen', oblicuo: 'Oblicuo', gluteo: 'Glúteo',
  cuadriceps: 'Cuádriceps', isquio: 'Isquiotibiales', aductor: 'Aductores', gemelo: 'Gemelos', tibial: 'Tibial',
};

export const NIVELES = ['Sin trabajo', 'Muy suave', 'Suave', 'Medio', 'Alto', 'Muy alto'] as const;

const PIERNA: Grupo[] = ['cuadriceps', 'isquio', 'gluteo'];
const SINONIMOS: Record<string, Grupo | Grupo[]> = {
  pecho: 'pecho', pectoral: 'pecho', pectorales: 'pecho',
  hombro: 'hombro', hombros: 'hombro', deltoides: 'hombro', deltoide: 'hombro',
  biceps: 'biceps', triceps: 'triceps', antebrazo: 'antebrazo', antebrazos: 'antebrazo',
  trapecio: 'trapecio', trapecios: 'trapecio',
  'espalda alta': 'espalda-alta', 'espalda-alta': 'espalda-alta', romboides: 'espalda-alta', redondo: 'espalda-alta', redondos: 'espalda-alta',
  dorsal: 'dorsal', dorsales: 'dorsal', espalda: 'dorsal',
  lumbar: 'lumbar', lumbares: 'lumbar',
  abdomen: 'abdomen', abdominales: 'abdomen', abdominal: 'abdomen', core: 'abdomen', abs: 'abdomen',
  oblicuo: 'oblicuo', oblicuos: 'oblicuo',
  gluteo: 'gluteo', gluteos: 'gluteo',
  cuadriceps: 'cuadriceps', isquio: 'isquio', isquios: 'isquio', isquiotibiales: 'isquio', femoral: 'isquio', femorales: 'isquio',
  aductor: 'aductor', aductores: 'aductor',
  gemelo: 'gemelo', gemelos: 'gemelo', soleo: 'gemelo', pantorrilla: 'gemelo', pantorrillas: 'gemelo',
  tibial: 'tibial',
  pierna: PIERNA, piernas: PIERNA,
};

const limpiar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');

/** Peso de cada serie por grupo: «Cuádriceps, Isquios:0.5» → cuádriceps 1, isquio 0,5. */
function pesosGrupo(raw: string | null | undefined): Map<Grupo, number> {
  const out = new Map<Grupo, number>();
  if (!raw) return out;
  // La coma decimal («0,5») se pasa a punto antes de separar por comas.
  for (const parte of limpiar(raw).replace(/:\s*(\d+),(\d+)/g, ':$1.$2').split(/\s*(?:,|\/|\+|;|\sy\s)\s*/)) {
    const [nombre = '', peso] = parte.split(/\s*:\s*/);
    const g = SINONIMOS[nombre];
    if (!g) continue;
    const n = Number(peso ?? 1);
    for (const x of Array.isArray(g) ? g : [g]) if (!out.has(x)) out.set(x, n > 0 && n <= 1 ? n : 1);
  }
  return out;
}

/** Grupos a los que va un `muscle_group` («Pecho, tríceps» → dos). Vacío si no se reconoce. */
export const normalizarGrupo = (raw: string | null | undefined): Grupo[] => [...pesosGrupo(raw).keys()];

/** Nivel de color por series: 0, 1-3, 4-7, 8-11, 12-15, 16 o más (propuesta de DISENO, ajustable). */
export const nivelSeries = (s: number) => (s <= 0 ? 0 : s < 4 ? 1 : s < 8 ? 2 : s < 12 ? 3 : s < 16 ? 4 : 5);

export interface SeriesMusculo {
  series: Record<Grupo, number>;
  sinAsignar: { grupo: string; ejercicios: string[]; series: number }[];
}

/** Series hechas por grupo. «Pierna» reparte cada serie a partes iguales entre cuádriceps, isquios y glúteo. */
export function seriesPorMusculo(
  sets: { exerciseId: string; completed: boolean }[],
  exercises: Map<string, { name: string; muscleGroup: string | null }>,
): SeriesMusculo {
  const series = Object.fromEntries(GRUPOS.map((g) => [g, 0])) as Record<Grupo, number>;
  const sin = new Map<string, { grupo: string; ejercicios: string[]; series: number }>();
  for (const s of sets) {
    if (!s.completed) continue;
    const ex = exercises.get(s.exerciseId);
    if (!ex) continue;
    const grupos = pesosGrupo(ex.muscleGroup);
    const raw = limpiar(ex.muscleGroup ?? '');
    const reparte = raw === 'pierna' || raw === 'piernas';
    if (!grupos.size) {
      const k = ex.muscleGroup?.trim() || 'Sin grupo';
      const v = sin.get(k) ?? { grupo: k, ejercicios: [], series: 0 };
      if (!v.ejercicios.includes(ex.name)) v.ejercicios.push(ex.name);
      v.series++;
      sin.set(k, v);
      continue;
    }
    for (const [g, peso] of grupos) series[g] += reparte ? 1 / grupos.size : peso;
  }
  for (const g of GRUPOS) series[g] = Math.round(series[g] * 10) / 10;
  return { series, sinAsignar: [...sin.values()] };
}
