import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VaultWatcher, relevante } from '../src/server/vault-watch';

let root: string;
let w: VaultWatcher;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pos-vigia-'));
  mkdirSync(join(root, 'Personal'));
  mkdirSync(join(root, '.obsidian'));
  w = new VaultWatcher(() => root, () => ['Copias'], { agruparMs: 250 });
});
afterEach(() => {
  w.close();
  rmSync(root, { recursive: true, force: true });
});

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('vigilante de la bóveda', () => {
  it('solo cuentan los .md fuera de carpetas ocultas o excluidas', () => {
    expect(relevante('Personal/a.md', ['Copias'])).toBe('Personal/a.md');
    expect(relevante(['Personal', 'b.md'].join(String.fromCharCode(92)), ['Copias'])).toBe('Personal/b.md');
    expect(relevante('.obsidian/workspace.json', ['Copias'])).toBeNull();
    expect(relevante('.obsidian/x.md', ['Copias'])).toBeNull();
    expect(relevante('copias/x.md', ['Copias'])).toBeNull();
    expect(relevante('Personal/.a.md.123.tmp', ['Copias'])).toBeNull();
    expect(relevante('Personal/foto.png', ['Copias'])).toBeNull();
  });

  it('avisa de un cambio en menos de 2 s y agrupa los seguidos en un solo aviso', async () => {
    const avisos: string[][] = [];
    const off = w.subscribe((e) => avisos.push(e.paths));
    await espera(150);
    writeFileSync(join(root, 'Personal', 'a.md'), '1');
    writeFileSync(join(root, 'Personal', 'b.md'), '2');
    writeFileSync(join(root, '.obsidian', 'c.md'), '3');
    const t0 = Date.now();
    while (!avisos.length && Date.now() - t0 < 2000) await espera(50);
    await espera(400);
    off();
    expect(avisos.length).toBe(1);
    expect(avisos[0]!.sort()).toEqual(['Personal/a.md', 'Personal/b.md']);
  });

  it('un solo vigilante para todos y se para sin suscriptores', async () => {
    const a = w.subscribe(() => undefined);
    const b = w.subscribe(() => undefined);
    expect(w.activo).toBe(true);
    a();
    expect(w.activo).toBe(true);
    b();
    expect(w.activo).toBe(false);
  });
});
