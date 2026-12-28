// Prueba real del gestor de terminales (paso 3), con procesos de verdad y el canal SSE + POST por HTTP.
// No escribe nada a los modelos (no gasta tokens): solo arranca, mira la pantalla, mide y cierra.
// Usa una base de datos temporal y una raíz de proyectos temporal; no toca la base de datos de Personal OS.
// Uso: npx tsx scripts/terminales-smoke.ts [powershell] [claude] [codex] [opencode]   (sin nada = todas)

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { TerminalManager } from '../src/server/terminales/gestor';
import { TerminalStore } from '../src/server/terminales/sesiones';
import type { TerminalResumen } from '../src/shared/terminales';

const PUERTO = 4331;
const URL_BASE = `http://127.0.0.1:${PUERTO}/api`;
const H = { 'content-type': 'application/json', 'x-personal-os': '1' };
const pedidas = process.argv.slice(2);
const toca = (p: string) => pedidas.length === 0 || pedidas.includes(p);

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'terminales-smoke-')));
const raiz = join(base, 'Proyectos');
mkdirSync(join(raiz, 'prueba'), { recursive: true });
const ctx = createContext(loadConfig({ databasePath: join(base, 'smoke.db'), terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 0 } }));
const gestor = new TerminalManager({ store: new TerminalStore(ctx.db), raices: [raiz] });
const servidor = serve({ fetch: createApp(ctx, { ai: null, terminales: gestor }).fetch, port: PUERTO, hostname: '127.0.0.1' });

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = (ruta: string, cuerpo?: unknown) => fetch(URL_BASE + ruta, { method: 'POST', headers: H, body: JSON.stringify(cuerpo ?? {}) });

async function crear(botonId: string): Promise<TerminalResumen> {
  const r = await post('/terminales', { botonId, carpeta: join(raiz, 'prueba'), cols: 120, rows: 30 });
  if (r.status !== 201) throw new Error(`crear ${botonId}: ${r.status} ${await r.text()}`);
  return (await r.json()) as TerminalResumen;
}

/** Lee la salida por SSE y avisa de cada trozo. */
function escuchar(id: string, alTrozo: (datos: string, t: number) => void): () => void {
  const ctrl = new AbortController();
  (async () => {
    const r = await fetch(`${URL_BASE}/terminales/${id}/salida`, { headers: H, signal: ctrl.signal });
    const lector = r.body!.getReader();
    const dec = new TextDecoder();
    let resto = '';
    for (;;) {
      const { value, done } = await lector.read();
      if (done) return;
      resto += dec.decode(value, { stream: true });
      let fin;
      while ((fin = resto.indexOf('\n\n')) !== -1) {
        const bloque = resto.slice(0, fin);
        resto = resto.slice(fin + 2);
        if (!/^event: salida/m.test(bloque)) continue;
        const data = /^data: (.*)$/m.exec(bloque)?.[1];
        if (data) alTrozo(JSON.parse(data) as string, performance.now());
      }
    }
  })().catch(() => undefined);
  return () => ctrl.abort();
}

const estadoDe = (id: string) => gestor.state().sesiones.find((s) => s.id === id)!;

async function esperarEstado(id: string, quiero: string[], ms: number): Promise<string> {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    const e = estadoDe(id).estado;
    if (quiero.includes(e)) return e;
    await espera(200);
  }
  return estadoDe(id).estado;
}

/** Procesos descendientes de un pid (para comprobar que no quedan huérfanos). */
function descendientes(pid: number): number[] {
  const salida = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { encoding: 'utf8' });
  const hijos = new Map<number, number[]>();
  for (const l of salida.split(/\r?\n/)) {
    const [p, padre] = l.trim().split(' ').map(Number);
    if (!p || padre === undefined) continue;
    hijos.set(padre, [...(hijos.get(padre) ?? []), p]);
  }
  const out: number[] = [];
  const cola = [pid];
  while (cola.length) for (const h of hijos.get(cola.shift()!) ?? []) out.push(h), cola.push(h);
  return out;
}
const vivo = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidDe = (id: string) => (gestor as unknown as { vivas: Map<string, { pty: { pid: number } }> }).vivas.get(id)?.pty.pid;

async function terminarYComprobar(id: string, nombre: string) {
  const pid = pidDe(id);
  const hijos = pid ? [pid, ...descendientes(pid)] : [];
  const r = await post(`/terminales/${id}/terminar`);
  const s = (await r.json()) as TerminalResumen;
  await espera(800);
  const quedan = hijos.filter(vivo);
  console.log(`  ${nombre}: terminar → ${s.estado}; procesos del árbol: ${hijos.length}, siguen vivos: ${quedan.length}${quedan.length ? ` (${quedan.join(', ')})` : ''}`);
}

async function powershell() {
  console.log('\n· PowerShell: latencia por tecla (POST → eco por SSE)');
  const s = await crear('powershell');
  let ultimo = 0;
  let texto = '';
  const off = escuchar(s.id, (d, t) => {
    texto += d;
    ultimo = t;
  });
  await esperarEstado(s.id, ['esperando'], 15_000);
  const tiempos: number[] = [];
  for (let i = 0; i < 20; i++) {
    const antes = performance.now();
    ultimo = 0;
    await post(`/terminales/${s.id}/entrada`, { datos: 'a' });
    const fin = Date.now() + 2000;
    while (!ultimo && Date.now() < fin) await espera(1);
    if (ultimo) tiempos.push(ultimo - antes);
    await espera(30);
  }
  await post(`/terminales/${s.id}/entrada`, { datos: '\x15echo listo-smoke\r' });
  await espera(1500);
  tiempos.sort((a, b) => a - b);
  const med = tiempos[Math.floor(tiempos.length / 2)] ?? NaN;
  const p95 = tiempos[Math.floor(tiempos.length * 0.95)] ?? NaN;
  console.log(`  ${tiempos.length}/20 ecos · mediana ${med.toFixed(1)} ms · p95 ${p95.toFixed(1)} ms · eco de orden: ${texto.includes('listo-smoke') ? 'sí' : 'NO'}`);
  console.log(`  estado: ${estadoDe(s.id).estado} · vista: ${JSON.stringify(estadoDe(s.id).vista)}`);
  off();
  await terminarYComprobar(s.id, 'PowerShell');
}

async function agente(botonId: string, nombre: string, quiero: string[]) {
  console.log(`\n· ${nombre}: arranque en carpeta nueva (sin escribir nada al modelo)`);
  const s = await crear(botonId);
  const off = escuchar(s.id, () => undefined);
  await esperarEstado(s.id, quiero, 40_000);
  for (let i = 0; i < 150 && estadoDe(s.id).vista.length < 3; i++) await espera(200);
  await espera(1500);
  const e = estadoDe(s.id).estado;
  const r = estadoDe(s.id);
  console.log(`  estado: ${e} · cliSessionId: ${r.cliSessionId ?? '—'} · vista:`);
  for (const l of r.vista) console.log(`    | ${l}`);
  off();
  await terminarYComprobar(s.id, nombre);
}

try {
  if (toca('powershell')) await powershell();
  if (toca('claude')) await agente('claude-haiku', 'Claude Code', ['permiso']);
  if (toca('codex')) await agente('codex', 'Codex', ['permiso']);
  if (toca('opencode')) await agente('oc-deepseek', 'OpenCode', ['esperando', 'permiso', 'fallida', 'completada']);
} catch (e) {
  console.error('Fallo:', (e as Error).message);
} finally {
  gestor.cerrarTodo();
  servidor.close();
  ctx.db.close();
  await espera(500);
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(0);
}
