import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { moveToTrash, safeVaultPath, writeNote } from '../src/server/vault-write';

let root: string;
let fuera: string;
const EXCL = ['Copias'];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pos-boveda-'));
  fuera = mkdtempSync(join(tmpdir(), 'pos-fuera-'));
  mkdirSync(join(root, 'Personal', 'Notas rápidas'), { recursive: true });
  mkdirSync(join(root, 'Copias'));
  mkdirSync(join(root, '.obsidian'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(fuera, { recursive: true, force: true });
});

const rechaza = async (p: string) => {
  await expect(safeVaultPath(root, p, EXCL)).rejects.toMatchObject({ status: 400 });
};

describe('safeVaultPath: rutas maliciosas', () => {
  it('rechaza subir de carpeta', async () => {
    await rechaza('../fuera.md');
    await rechaza('Personal/../../fuera.md');
    await rechaza('Personal\\..\\..\\fuera.md');
  });
  it('rechaza rutas absolutas, unidades, UNC y \\\\?\\', async () => {
    await rechaza('/etc/x.md');
    await rechaza('C:/Windows/x.md');
    await rechaza('C:x.md');
    await rechaza('\\\\servidor\\recurso\\x.md');
    await rechaza('//servidor/recurso/x.md');
    await rechaza('\\\\?\\C:\\x.md');
    await rechaza(join(fuera, 'x.md'));
  });
  it('rechaza lo que no es .md', async () => {
    await rechaza('Personal/x.txt');
    await rechaza('Personal/x.md.exe');
    await rechaza('Personal/x');
  });
  it('rechaza carpetas excluidas u ocultas', async () => {
    await rechaza('Copias/x.md');
    await rechaza('copias/x.md');
    await rechaza('.obsidian/x.md');
    await rechaza('Personal/.oculta.md');
  });
  it('rechaza bytes nulos, caracteres prohibidos y nombres reservados de Windows', async () => {
    await rechaza('Personal/x\0.md');
    await rechaza('Personal/a<b.md');
    await rechaza('Personal/a:b.md');
    await rechaza('Personal/a|b.md');
    await rechaza('Personal/a?.md');
    await rechaza('Personal/CON.md');
    await rechaza('Personal/nul.md');
    await rechaza('Personal/com1.md');
    await rechaza('LPT9/x.md');
    await rechaza('Personal/acaba en punto./x.md');
    await rechaza('Personal/x.md ');
    await rechaza('');
    await rechaza('a/'.repeat(200) + 'x.md');
  });
  it('rechaza un enlace (junction) que sale de la bóveda', async () => {
    let creado = true;
    try {
      symlinkSync(fuera, join(root, 'Personal', 'escape'), 'junction');
    } catch {
      creado = false;
    }
    if (!creado) return; // sin permiso para crear enlaces: no se puede probar aquí
    await rechaza('Personal/escape/x.md');
    await rechaza('Personal/escape/nueva/x.md');
  });
  it('acepta rutas normales, también con tildes y carpetas que no existen', async () => {
    const r = await safeVaultPath(root, 'Personal/Notas rápidas/Idea del día.md', EXCL);
    expect(r.path).toBe('Personal/Notas rápidas/Idea del día.md');
    expect((await safeVaultPath(root, 'Personal\\Nueva\\Sub\\x.md', EXCL)).path).toBe('Personal/Nueva/Sub/x.md');
  });
});

describe('writeNote', () => {
  it('escribe de forma atómica y no deja temporales', async () => {
    const r = await writeNote(root, 'Personal/Notas rápidas/A.md', 'hola', EXCL);
    expect(readFileSync(join(root, 'Personal', 'Notas rápidas', 'A.md'), 'utf8')).toBe('hola');
    expect(readdirSync(join(root, 'Personal', 'Notas rápidas'))).toEqual(['A.md']);
    expect(r.mtime).toBe(statSync(join(root, 'Personal', 'Notas rápidas', 'A.md')).mtime.toISOString());
  });
  it('crea las carpetas que falten dentro de la bóveda', async () => {
    await writeNote(root, 'Personal/Nueva/B.md', 'x', EXCL);
    expect(existsSync(join(root, 'Personal', 'Nueva', 'B.md'))).toBe(true);
  });
  it('409 si la nota cambió desde que se leyó (editada en Obsidian)', async () => {
    const a = await writeNote(root, 'Personal/C.md', 'uno', EXCL);
    writeFileSync(join(root, 'Personal', 'C.md'), 'cambiado en Obsidian');
    const t = new Date(Date.parse(a.mtime) + 5000);
    (await import('node:fs')).utimesSync(join(root, 'Personal', 'C.md'), t, t);
    await expect(writeNote(root, 'Personal/C.md', 'dos', EXCL, { expectedMtime: a.mtime })).rejects.toMatchObject({ status: 409 });
    expect(readFileSync(join(root, 'Personal', 'C.md'), 'utf8')).toBe('cambiado en Obsidian');
  });
  it('409 al crear si ya existe y se pidió que fuera nueva', async () => {
    await writeNote(root, 'Personal/D.md', 'x', EXCL);
    await expect(writeNote(root, 'Personal/D.md', 'y', EXCL, { create: true })).rejects.toMatchObject({ status: 409 });
  });
  it('limita el tamaño', async () => {
    await expect(writeNote(root, 'Personal/E.md', 'x'.repeat(1_000_001), EXCL)).rejects.toMatchObject({ status: 400 });
  });
  it('borrar mueve a la Papelera de la bóveda, sin pisar', async () => {
    await writeNote(root, 'Personal/Notas rápidas/F.md', 'x', EXCL);
    const p1 = await moveToTrash(root, 'Personal/Notas rápidas/F.md', EXCL);
    await writeNote(root, 'Personal/Notas rápidas/F.md', 'y', EXCL);
    const p2 = await moveToTrash(root, 'Personal/Notas rápidas/F.md', EXCL);
    expect(p1).toBe('Papelera/Notas rápidas/F.md');
    expect(p2).not.toBe(p1);
    expect(existsSync(join(root, 'Personal', 'Notas rápidas', 'F.md'))).toBe(false);
    expect(readFileSync(join(root, ...p2.split('/')), 'utf8')).toBe('y');
  });
});
