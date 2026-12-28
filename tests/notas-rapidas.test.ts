import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { nombreDeTitulo, CARPETA_NOTAS } from '../src/server/routes/notas';

let root: string;
let app: Hono;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pos-notas-'));
  mkdirSync(join(root, 'Personal'));
  const ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: root, vaultExclude: ['Copias'], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  app = createApp(ctx, { ai: null });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('nombre de archivo desde el título', () => {
  it('quita lo que Windows no admite y evita nombres reservados', () => {
    expect(nombreDeTitulo('Idea: ¿qué hago?')).toBe('Idea qué hago');
    expect(nombreDeTitulo('  a/b\\c  ')).toBe('a b c');
    expect(nombreDeTitulo('CON')).toBe('Nota CON');
    expect(nombreDeTitulo('...')).toBe('Nota');
    expect(nombreDeTitulo('x'.repeat(300))).toHaveLength(100);
  });
});

describe('notas rápidas en la bóveda', () => {
  it('crea, lista, lee, edita (renombrando) y manda a la papelera', async () => {
    const c = await call('POST', '/api/vault/quick-notes', { title: 'Compra', body: 'leche' });
    expect(c.status).toBe(201);
    expect(c.body.path).toBe(`${CARPETA_NOTAS}/Compra.md`);
    expect(readFileSync(join(root, 'Personal', 'Notas rápidas', 'Compra.md'), 'utf8')).toBe('leche');
    // Mismo título: no pisa
    expect((await call('POST', '/api/vault/quick-notes', { title: 'Compra', body: 'x' })).body.path).toBe(`${CARPETA_NOTAS}/Compra 2.md`);
    const l = await call('GET', '/api/vault/quick-notes');
    expect(l.body.map((n: { title: string }) => n.title).sort()).toEqual(['Compra', 'Compra 2']);
    const r = await call('GET', `/api/vault/quick-note?path=${encodeURIComponent(c.body.path)}`);
    expect(r.body).toMatchObject({ title: 'Compra', body: 'leche' });
    const u = await call('PUT', '/api/vault/quick-notes', { path: c.body.path, title: 'Compra súper', body: 'leche y pan', expectedMtime: r.body.mtime });
    expect(u.status).toBe(200);
    expect(u.body.path).toBe(`${CARPETA_NOTAS}/Compra súper.md`);
    expect(existsSync(join(root, 'Personal', 'Notas rápidas', 'Compra.md'))).toBe(false);
    const d = await call('DELETE', `/api/vault/quick-notes?path=${encodeURIComponent(u.body.path)}`);
    expect(d.status).toBe(200);
    expect(d.body.trash).toBe('Papelera/Notas rápidas/Compra súper.md');
  });

  it('renombrar exige la versión leída y no pisa cambios de Obsidian', async () => {
    const c = await call('POST', '/api/vault/quick-notes', { title: 'R', body: '1' });
    expect((await call('PUT', '/api/vault/quick-notes', { path: c.body.path, title: 'R nuevo', body: '2' })).status).toBe(409);
    expect((await call('PUT', '/api/vault/quick-notes', { path: c.body.path, title: 'R nuevo', body: '2', expectedMtime: null })).status).toBe(409);
    expect(readFileSync(join(root, 'Personal', 'Notas rápidas', 'R.md'), 'utf8')).toBe('1');
  });

  it('409 si la nota cambió en Obsidian', async () => {
    const c = await call('POST', '/api/vault/quick-notes', { title: 'A', body: '1' });
    const f = join(root, 'Personal', 'Notas rápidas', 'A.md');
    writeFileSync(f, 'desde Obsidian');
    const t = new Date(Date.parse(c.body.mtime) + 4000);
    utimesSync(f, t, t);
    expect((await call('PUT', '/api/vault/quick-notes', { path: c.body.path, title: 'A', body: '2', expectedMtime: c.body.mtime })).status).toBe(409);
    expect(readFileSync(f, 'utf8')).toBe('desde Obsidian');
  });

  it('solo toca la carpeta de notas rápidas y rechaza rutas maliciosas', async () => {
    writeFileSync(join(root, 'Personal', 'Otra.md'), 'x');
    expect((await call('PUT', '/api/vault/quick-notes', { path: 'Personal/Otra.md', title: 'Otra', body: 'y' })).status).toBe(400);
    expect((await call('DELETE', '/api/vault/quick-notes?path=Personal%2FOtra.md')).status).toBe(400);
    expect((await call('GET', '/api/vault/quick-note?path=..%2F..%2Fx.md')).status).toBe(400);
  });

  it('PUT /vault/note edita cualquier nota con control de cambios', async () => {
    writeFileSync(join(root, 'Personal', 'B.md'), 'uno');
    const n = await call('GET', '/api/vault/note?path=Personal%2FB.md');
    const ok = await call('PUT', '/api/vault/note', { path: 'Personal/B.md', content: 'dos', expectedMtime: n.body.mtime });
    expect(ok.status).toBe(200);
    expect(readFileSync(join(root, 'Personal', 'B.md'), 'utf8')).toBe('dos');
    expect((await call('PUT', '/api/vault/note', { path: 'Personal/B.md', content: 'tres', expectedMtime: n.body.mtime })).status).toBe(409);
    expect((await call('PUT', '/api/vault/note', { path: '../x.md', content: 'x', expectedMtime: null })).status).toBe(400);
    expect((await call('PUT', '/api/vault/note', { path: 'Copias/x.md', content: 'x', expectedMtime: null })).status).toBe(400);
  });
});
