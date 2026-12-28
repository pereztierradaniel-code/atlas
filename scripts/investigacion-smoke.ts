// Prueba real de punta a punta (paso 13): Atlas recibe «dile a la planta de investigación que…», saca la
// tarjeta, se aprueba, la oficina crea la tarea, el coordinador lanza subagentes (personitas) y la nota
// queda en el segundo cerebro. Base de datos en memoria; la nota sí se escribe en el cerebro real.
// Necesita OPENROUTER_API_KEY en .env y la sesión de Claude Code (coordinador Opus).
// Uso: npx.cmd tsx scripts/investigacion-smoke.ts "Realiza una investigación breve de X y realiza un informe"

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { AtlasOpenRouterEngine } from '../src/server/atlas-motor/motor-openrouter';
import { montarOpenRouter } from '../src/server/openrouter/montaje';
import { Office } from '../src/server/oficina/office';
import { avisarTareas, avisosPendientes } from '../src/server/oficina/avisos';
import type { OfficeAgent, OfficeTask } from '../src/shared/oficina';

const encargo = process.argv.slice(2).join(' ').trim() || 'Realiza una investigación breve del mercado actual de las patatas y realiza un informe';
const MAX_MS = 25 * 60_000;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fallos: string[] = [];
const comprobar = (ok: boolean, texto: string) => {
  console.log(`${ok ? 'OK ' : 'MAL'}  ${texto}`);
  if (!ok) fallos.push(texto);
};

const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
const or = montarOpenRouter(ctx.db);
if (!or.activo) {
  console.error('Falta OPENROUTER_API_KEY en .env.');
  process.exit(1);
}
const office = new Office(ctx, { openrouter: { chat: or.chat, rotador: or.rotador } });
const motor = new AtlasOpenRouterEngine(ctx, { rotador: or.rotador, chat: or.chat, contextoDe: or.contextoDe, reserva: null });
motor.linkOffice(office);
motor.linkTareas(office.bus);
avisarTareas(ctx, office.bus, null, () => 'Investigación');

// Personitas: cuántas trabajan a la vez (máximo observado) mientras dura la tarea.
let maxTrabajando = 0;
const estadosVistos = new Set<string>();
office.subscribe(() => {
  const f = office.state().floors.find((x) => x.id === 'startup');
  const workers = f?.actividad?.workers ?? [];
  for (const w of workers) estadosVistos.add(String(w.estado));
  maxTrabajando = Math.max(maxTrabajando, workers.filter((w) => w.estado === 'trabajando').length);
});

const texto = `Dile a la planta de investigación que ${encargo.charAt(0).toLowerCase()}${encargo.slice(1)}`;
console.log('Atlas recibe:', texto);
const t0 = Date.now();
const respuesta = motor.send(texto, 'atlas');

// 1) Tarjeta con la instrucción, y aprobarla.
let tarjeta = null as ReturnType<typeof motor.state>['pending'][number] | null;
for (let i = 0; i < 600 && !tarjeta; i++) {
  tarjeta = motor.state().pending[0] ?? null;
  if (!tarjeta) await espera(200);
}
comprobar(!!tarjeta, 'aparece la tarjeta de delegación');
if (!tarjeta) {
  console.log('Respuesta de Atlas:', await respuesta.catch((e) => (e as Error).message));
  process.exit(1);
}
console.log('Tarjeta:', JSON.stringify(tarjeta).slice(0, 400));
motor.answer(tarjeta.id, true);
console.log('Atlas responde:', (await respuesta.catch((e) => `(error) ${(e as Error).message}`)).slice(0, 300));

// 2) La tarea existe y termina.
let tarea: OfficeTask | null = null;
for (;;) {
  tarea = office.bus.store.tareas({ limite: 5 })[0] ?? null;
  if (tarea && ['terminada', 'fallida', 'cancelada', 'interrumpida'].includes(tarea.estado)) break;
  if (Date.now() - t0 > MAX_MS) break;
  await espera(3000);
}
comprobar(!!tarea, 'se crea la tarea');
if (!tarea) process.exit(1);
console.log(`Tarea ${tarea.id}: ${tarea.estado} en ${Math.round((Date.now() - t0) / 1000)} s · coordinador ${tarea.modeloCoordinador ?? '—'}`);
comprobar(tarea.estado === 'terminada', `la tarea termina (estado ${tarea.estado}${tarea.error ? `: ${tarea.error}` : ''})`);

// 3) Agentes: 2-4, modelos distintos, al menos dos solapados.
const agentes: OfficeAgent[] = office.bus.store.agentesDeTarea(tarea.id);
for (const a of agentes) console.log(`  agente ${a.rol} · ${a.modelo} · ${a.estado} · ${a.startedAt ?? '-'} → ${a.endedAt ?? '-'} · ${a.tokensIn + a.tokensOut} tokens`);
comprobar(agentes.length >= 2 && agentes.length <= 4, `el coordinador lanza de 2 a 4 agentes (${agentes.length})`);
comprobar(new Set(agentes.map((a) => a.modelo)).size >= 2, 'con modelos distintos');
const solapan = agentes.some((a, i) =>
  agentes.some((b, j) => j > i && a.startedAt && b.startedAt && Date.parse(a.startedAt) < Date.parse(b.endedAt ?? new Date().toISOString()) && Date.parse(b.startedAt) < Date.parse(a.endedAt ?? new Date().toISOString())),
);
comprobar(solapan, 'al menos dos agentes se solapan en el tiempo');
console.log(`Personitas: máximo ${maxTrabajando} trabajando a la vez; estados vistos: ${[...estadosVistos].join(', ')}`);

// 4) Nota en el segundo cerebro, aviso y tokens.
const nota = tarea.nota ? (isAbsolute(tarea.nota) ? tarea.nota : join(ctx.config.vaultPath, tarea.nota)) : null;
comprobar(!!nota && existsSync(nota), `la nota existe en el segundo cerebro (${tarea.nota ?? 'sin ruta'})`);
comprobar(avisosPendientes(ctx).some((a) => a.tipo === 'terminado' && a.tareaId === tarea!.id), 'aparece el aviso «terminado» para Atlas');
comprobar(tarea.topeTokens == null || tarea.tokens <= tarea.topeTokens, `tokens por debajo del tope (${tarea.tokens} / ${tarea.topeTokens ?? '∞'})`);
const ultimo = motor.state().messages.at(-1);
console.log('Último mensaje del chat:', ultimo ? `${ultimo.from}: ${ultimo.text.slice(0, 200)}` : '(ninguno)');

motor.dispose();
office.shutdown();
console.log(fallos.length ? `\n${fallos.length} comprobación(es) fallida(s).` : '\nTodo correcto.');
process.exit(fallos.length ? 1 : 0);
