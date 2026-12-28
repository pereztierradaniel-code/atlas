import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spiderStore } from '../src/client/pages/brain/useSpiderActivity';

// Varias ventanas Cerebro comparten UNA suscripción a /api/vault/activity (contador de referencias).

class FakeSource {
  static all: FakeSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (e: { data: string }) => void>();
  constructor(public url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  emit(type: string, data: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) });
  }
  close() {
    this.closed = true;
  }
}

const g = globalThis as { EventSource?: unknown };
let saved: unknown;

beforeEach(() => {
  FakeSource.all = [];
  saved = g.EventSource;
  g.EventSource = FakeSource;
});
afterEach(() => {
  g.EventSource = saved;
});

describe('spiderStore', () => {
  it('dos suscriptores abren una sola conexión y reciben los mismos eventos', () => {
    const a = spiderStore.subscribe(() => {});
    const b = spiderStore.subscribe(() => {});
    expect(FakeSource.all).toHaveLength(1);
    expect(FakeSource.all[0]!.url).toBe('/api/vault/activity');
    FakeSource.all[0]!.onopen?.();
    FakeSource.all[0]!.emit('spider', { ts: 't1', kind: 'read', path: 'a.md' });
    const snap = spiderStore.getSnapshot();
    expect(snap.live).toBe(true);
    expect(snap.events).toHaveLength(1);
    expect(snap.latest?.path).toBe('a.md');
    a();
    b();
  });

  it('la conexión se cierra solo cuando se va el último suscriptor', () => {
    const a = spiderStore.subscribe(() => {});
    const b = spiderStore.subscribe(() => {});
    a();
    expect(FakeSource.all[0]!.closed).toBe(false);
    b();
    expect(FakeSource.all[0]!.closed).toBe(true);
  });

  it('al volver a suscribirse tras cerrar abre otra conexión limpia', () => {
    const a = spiderStore.subscribe(() => {});
    FakeSource.all[0]!.emit('spider', { ts: 't1', kind: 'write', path: 'x.md' });
    a();
    const b = spiderStore.subscribe(() => {});
    expect(FakeSource.all).toHaveLength(2);
    expect(spiderStore.getSnapshot().events).toHaveLength(0);
    expect(spiderStore.getSnapshot().latest).toBeNull();
    b();
  });

  it('el historial inicial no cuenta como último evento', () => {
    const a = spiderStore.subscribe(() => {});
    expect(spiderStore.getSnapshot().ready).toBe(false);
    FakeSource.all[0]!.emit('backlog', [{ ts: 't0', kind: 'read', path: 'b.md' }, { nada: 1 }]);
    expect(spiderStore.getSnapshot().ready).toBe(true);
    expect(spiderStore.getSnapshot().events.map((e) => e.path)).toEqual(['b.md']);
    expect(spiderStore.getSnapshot().latest).toBeNull();
    a();
  });

  it('avisa a los suscriptores en cada cambio', () => {
    let calls = 0;
    const a = spiderStore.subscribe(() => calls++);
    FakeSource.all[0]!.emit('spider', { ts: 't1', kind: 'search', path: 'Notas' });
    expect(calls).toBeGreaterThan(0);
    a();
  });
});
