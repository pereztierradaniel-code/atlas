// Notas rápidas en la bóveda (rediseño 2026-12, entrega C): cada nota es un .md en
// «Personal/Notas rápidas/». Y edición de cualquier nota del Cerebro con control de cambios (409).
// Toda ruta pasa por safeVaultPath (vault-write.ts).

import { readdir, readFile, rename, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { VaultWatcher } from '../vault-watch';
import { z } from 'zod';
import type { AppContext } from '../context';
import { ApiError, notFound, readJson, validate } from '../http';
import { MAX_NOTA_BYTES, moveToTrash, safeVaultPath, writeNote } from '../vault-write';

export const CARPETA_NOTAS = 'Personal/Notas rápidas';
const MAX_LISTA = 300;

// eslint-disable-next-line no-control-regex
const NO_VALE = /[<>:"/\\|?*\u0000-\u001f]/g;
const RESERVADO = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** Título → nombre de archivo válido en Windows y en Obsidian (sin extensión). */
export function nombreDeTitulo(titulo: string): string {
  let n = titulo.replace(NO_VALE, ' ').replace(/[¿?¡!#^[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100).replace(/[.\s]+$/, '');
  if (!n) return 'Nota';
  if (RESERVADO.test(n)) return `Nota ${n}`;
  return n;
}

const titulo = z.string().trim().min(1, 'Escribe un título').max(120);
const cuerpo = z.string().max(MAX_NOTA_BYTES);
const crearSchema = z.object({ title: titulo, body: cuerpo.default('') });
const editarSchema = z.object({ path: z.string().min(1).max(400), title: titulo, body: cuerpo, expectedMtime: z.string().nullable().optional() });
const notaSchema = z.object({ path: z.string().min(1).max(400), content: cuerpo, expectedMtime: z.string().nullable() });

const enCarpeta = (path: string) => {
  const partes = path.split('/');
  return partes.length === 3 && `${partes[0]}/${partes[1]}` === CARPETA_NOTAS;
};

export function notasRoutes(ctx: AppContext): Hono {
  const app = new Hono();
  const root = () => ctx.config.vaultPath;
  const exclude = () => ctx.config.vaultExclude;
  const vigia = new VaultWatcher(root, exclude);
  let abiertos = 0;

  /** Valida que la ruta sea de una nota rápida (o 400) y la devuelve segura. */
  const rapida = async (path: string) => {
    const s = await safeVaultPath(root(), path, exclude());
    if (!enCarpeta(s.path)) throw new ApiError(400, 'Solo se pueden tocar notas rápidas aquí');
    return s;
  };

  /** Primer nombre libre «Título.md», «Título 2.md»… dentro de la carpeta. */
  const libre = async (base: string, salvo?: string) => {
    for (let n = 1; n < 200; n++) {
      const path = `${CARPETA_NOTAS}/${base}${n > 1 ? ` ${n}` : ''}.md`;
      if (path === salvo) return path;
      const s = await safeVaultPath(root(), path, exclude());
      try {
        await stat(s.full);
      } catch {
        return path;
      }
    }
    throw new ApiError(409, 'Demasiadas notas con ese título');
  };

  app.get('/vault/quick-notes', async (c) => {
    const dir = await safeVaultPath(root(), `${CARPETA_NOTAS}/x.md`, exclude());
    const carpeta = dir.full.slice(0, -'x.md'.length);
    let nombres: string[] = [];
    try {
      nombres = (await readdir(carpeta, { withFileTypes: true })).filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md') && !d.name.startsWith('.')).map((d) => d.name);
    } catch {
      nombres = [];
    }
    const notas = await Promise.all(
      nombres.slice(0, MAX_LISTA).map(async (n) => {
        const st = await stat(carpeta + n);
        return { path: `${CARPETA_NOTAS}/${n}`, title: n.slice(0, -3), mtime: st.mtime.toISOString() };
      }),
    );
    return c.json(notas.sort((a, b) => b.mtime.localeCompare(a.mtime)));
  });

  app.get('/vault/quick-note', async (c) => {
    const s = await rapida(c.req.query('path') ?? '');
    try {
      const [body, st] = await Promise.all([readFile(s.full, 'utf8'), stat(s.full)]);
      return c.json({ path: s.path, title: s.path.split('/').at(-1)!.slice(0, -3), body, mtime: st.mtime.toISOString() });
    } catch {
      throw notFound('Nota');
    }
  });

  app.post('/vault/quick-notes', async (c) => {
    const v = validate(crearSchema, await readJson(c.req));
    const path = await libre(nombreDeTitulo(v.title));
    const r = await writeNote(root(), path, v.body, exclude(), { create: true });
    return c.json({ ...r, title: path.split('/').at(-1)!.slice(0, -3) }, 201);
  });

  app.put('/vault/quick-notes', async (c) => {
    const v = validate(editarSchema, await readJson(c.req));
    const origen = await rapida(v.path);
    let path = origen.path;
    const actual = path.split('/').at(-1)!.slice(0, -3);
    const deseado = nombreDeTitulo(v.title);
    if (deseado !== actual && !(actual.startsWith(deseado + ' ') && /^\d+$/.test(actual.slice(deseado.length + 1)))) {
      // Antes de renombrar se comprueba que nadie la cambió en Obsidian (sin versión leída no se renombra).
      const st = await stat(origen.full).catch(() => null);
      if (!st || !v.expectedMtime || st.mtime.toISOString() !== v.expectedMtime) throw new ApiError(409, 'La nota ha cambiado en Obsidian desde que la abriste');
      const nuevo = await libre(deseado);
      const destino = await safeVaultPath(root(), nuevo, exclude());
      await rename(origen.full, destino.full);
      path = nuevo;
      // rename conserva la fecha: si alguien la tocó entre medias, writeNote da 409.
      const r = await writeNote(root(), path, v.body, exclude(), { expectedMtime: v.expectedMtime });
      return c.json({ ...r, title: path.split('/').at(-1)!.slice(0, -3) });
    }
    const r = await writeNote(root(), path, v.body, exclude(), { expectedMtime: v.expectedMtime ?? undefined });
    return c.json({ ...r, title: actual });
  });

  app.delete('/vault/quick-notes', async (c) => {
    const s = await rapida(c.req.query('path') ?? '');
    return c.json({ trash: await moveToTrash(root(), s.path, exclude()) });
  });

  app.get('/vault/info', (c) => c.json({ name: basename(root()) }));

  // Cambios de la bóveda en vivo (SSE): un aviso por grupo de cambios de 250 ms.
  app.get('/vault/events', (c) => {
    if (abiertos >= 20) return c.json({ error: 'Demasiadas conexiones abiertas' }, 503);
    abiertos++;
    return streamSSE(c, async (stream) => {
      let fin!: () => void;
      const cerrado = new Promise<void>((r) => (fin = r));
      stream.onAbort(() => fin());
      c.req.raw.signal?.addEventListener('abort', () => fin());
      const off = vigia.subscribe((e) => void stream.writeSSE({ event: 'cambio', data: JSON.stringify(e) }).catch(() => fin()));
      const ping = setInterval(() => void stream.write(': ping\n\n').catch(() => fin()), 25_000);
      try {
        await stream.writeSSE({ event: 'listo', data: '{}' });
        await cerrado;
      } finally {
        clearInterval(ping);
        off();
        abiertos--;
      }
    });
  });

  // Edición de cualquier nota (Cerebro › «Editar aquí»): 409 si cambió en Obsidian.
  app.put('/vault/note', async (c) => {
    const v = validate(notaSchema, await readJson(c.req));
    return c.json(await writeNote(root(), v.path, v.content, exclude(), { expectedMtime: v.expectedMtime }));
  });

  return app;
}
