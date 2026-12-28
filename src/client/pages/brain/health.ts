// Salud del cerebro: indicadores calculados con los datos que ya da el servidor (notas con tamaño, enlaces
// y enlaces rotos) y con el registro de la araña. Se recalcula al llegar cada evento.

import type { GraphNote } from './graph';
import type { SpiderEvent } from './useSpiderActivity';
import { colorOfKey, groupNotes, type RGB } from './world';

export const HEAVY_BYTES = 15 * 1024;
const OLD_MS = 30 * 24 * 3600 * 1000;

export interface Coverage {
  key: string;
  name: string;
  color: RGB;
  total: number;
  read: number;
  today: number;
}

export interface BrainHealth {
  heavy: GraphNote[];
  biggest: GraphNote[];
  orphans: GraphNote[];
  brokenLinks: number;
  withBroken: GraphNote[];
  oldRead: GraphNote[];
  mostRead: { path: string; count: number } | null;
  status: { healthy: number; orphan: number; heavy: number; broken: number };
  coverage: Coverage[];
  /** Estructura de cada nota (para repartir los indicadores por colores). */
  keyOf: Map<string, string>;
}

export function brainHealth(notes: GraphNote[], events: SpiderEvent[], now = Date.now()): BrainHealth {
  const inbound = new Set<string>();
  for (const n of notes) for (const l of n.links) inbound.add(l);
  const heavy = notes.filter((n) => (n.size ?? 0) > HEAVY_BYTES);
  const biggest = [...notes].filter((n) => n.size !== undefined).sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const orphans = notes.filter((n) => !n.links.length && !inbound.has(n.path));
  const withBroken = notes.filter((n) => n.broken?.length);
  const brokenLinks = withBroken.reduce((s, n) => s + n.broken!.length, 0);

  const byPath = new Map(notes.map((n) => [n.path.toLowerCase(), n]));
  const reads = new Map<string, number>();
  const readToday = new Set<string>();
  const day = new Date(now).toDateString();
  for (const e of events) {
    if (e.kind !== 'read') continue;
    const n = byPath.get(e.path.toLowerCase());
    if (!n) continue;
    reads.set(n.path, (reads.get(n.path) ?? 0) + 1);
    if (new Date(e.ts).toDateString() === day) readToday.add(n.path);
  }
  let mostRead: BrainHealth['mostRead'] = null;
  for (const [path, count] of reads) if (!mostRead || count > mostRead.count) mostRead = { path, count };
  const oldRead = notes.filter((n) => reads.has(n.path) && now - Date.parse(n.mtime) > OLD_MS);

  // Cada nota cuenta una sola vez: rotos > pesada > huérfana > sana.
  const status = { healthy: 0, orphan: 0, heavy: 0, broken: 0 };
  const heavySet = new Set(heavy);
  const orphanSet = new Set(orphans);
  for (const n of notes) {
    if (n.broken?.length) status.broken++;
    else if (heavySet.has(n)) status.heavy++;
    else if (orphanSet.has(n)) status.orphan++;
    else status.healthy++;
  }

  const keyOf = new Map<string, string>();
  const coverage = groupNotes(notes).map((g) => {
    for (const n of g.notes) keyOf.set(n.path, g.key);
    return {
      key: g.key,
      name: g.name,
      color: colorOfKey(g.key),
      total: g.notes.length,
      read: g.notes.filter((n) => reads.has(n.path)).length,
      today: g.notes.filter((n) => readToday.has(n.path)).length,
    };
  });

  return { heavy, biggest, orphans, brokenLinks, withBroken, oldRead, mostRead, status, coverage, keyOf };
}
