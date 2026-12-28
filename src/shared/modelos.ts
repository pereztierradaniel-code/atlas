// Nombre legible de un modelo para las pantallas.

/** «claude-opus-5-6[1m]» → «Claude Opus 5.6»; «nvidia/nemotron-3:free» → «nemotron-3:free». */
export function nombreModelo(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/.exec(id);
  if (m) return `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  return id.split('/').pop() || id;
}
