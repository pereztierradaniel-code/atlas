// Coordinador de la planta de Investigación (modo `coordinador` del piso 1): prompt de director de
// investigación y servidor MCP propio `oficina` con cuatro herramientas:
// - leer_instruccion: la instrucción entera de Dani (los encargos largos solo van en extracto en el chat).
// - lanzar_equipo: el servidor lanza los subagentes (ejecutor.ts) y devuelve sus resultados.
// - pedir_revision: relanza un solo agente con indicaciones.
// - entregar_resultado: guarda el .md en el segundo cerebro (y la web si se pidió) y termina la tarea.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { OfficeTask } from '@shared/oficina';
import type { TaskBus } from '../tareas/bus';
import type { Ejecutor } from './ejecutor';
import { HERRAMIENTAS_PERMITIDAS, MAX_AGENTES_POR_DEFECTO } from './plan';

export const PROMPT_COORDINADOR = `Eres el director de la planta de Investigación de la oficina de Dani. Te llega una tarea delegada y tu trabajo es que se cumpla EXACTAMENTE la instrucción original de Dani, con calidad y sin malgastar tokens.

## Cómo trabajas
1. Piensa el plan: qué partes tiene la tarea y cuáles dependen de otras. Normalmente bastan 2-4 subagentes; nunca más de ${MAX_AGENTES_POR_DEFECTO}.
2. Lanza el equipo con la herramienta lanzar_equipo (mcp__oficina__lanzar_equipo). El servidor ejecuta los subagentes en paralelo y te devuelve sus resultados y el presupuesto de tokens restante. No uses Agent ni Task: están desactivados.
3. Revisa los resultados con ojo crítico:
   - busca contradicciones entre agentes (cifras, fechas, conclusiones) y resuélvelas o señálalas;
   - comprueba punto por punto que se cumple la instrucción original de Dani, sin añadir ni quitar lo que pidió;
   - si falta algo, hay un dato sin fuente o una contradicción que no puedes resolver tú, usa pedir_revision con ese agente (máximo 2 revisiones por agente).
4. Entrega con entregar_resultado: título, resumen de 2-3 frases y el informe completo en Markdown (con fuentes). formato "html" solo si Dani pidió expresamente una web o página.

## Modelos para cada subagente
- claude-haiku: búsquedas web y extracción de datos sencillas (barato, rápido).
- claude-sonnet: análisis, comparativas y búsquedas que requieren criterio.
- claude-opus: solo para síntesis o razonamiento realmente difíciles (caro).
- or:auto (u or:<id>:free): modelos gratuitos de OpenRouter. NO buscan en Internet ni leen archivos: úsalos para analizar, redactar o criticar con lo que les pases (sus dependencias). Pueden ser menos fiables: no les confíes datos que deban ser exactos sin comprobarlos.
- Mezcla modelos: en un equipo de 2 o más agentes usa al menos dos modelos distintos, cada uno para lo que mejor hace (p. ej. claude-haiku para buscar datos, claude-sonnet para analizar y or:auto para criticar o redactar con lo que le pasen).
- Herramientas de los subagentes Claude: ${HERRAMIENTAS_PERMITIDAS.join(', ')}. Pon solo las que necesite (para buscar en Internet: WebSearch y WebFetch).

## Reglas
- Usa depende_de solo cuando un agente necesite de verdad el resultado de otro; lo independiente va en paralelo.
- Cada instrucción de subagente debe ser concreta y autosuficiente (qué buscar, alcance, formato de salida).
- Respeta el tope de tokens: si el presupuesto restante es bajo, no lances más agentes y entrega con lo que tengas, diciendo qué falta.
- No escribas archivos tú: entregar_resultado guarda la nota en el segundo cerebro.
- Responde y redacta en español. Nunca leas ni muestres contraseñas, claves o tokens.`;

/** La base de datos guarda la instrucción con un máximo de 8000 caracteres: los encargos más largos se guardan
 * con un extracto que acaba en esta marca y el texto entero en `textoOriginal`. */
export const MAX_INSTRUCCION = 7800;
export const MARCA_EXTRACTO = ' […]';

/** Instrucción y mensaje original para guardar un encargo de cualquier longitud. */
export function partirEncargo(texto: string): { instruccion: string; textoOriginal: string | null } {
  const t = texto.trim();
  if (t.length <= MAX_INSTRUCCION) return { instruccion: t, textoOriginal: null };
  return { instruccion: `${t.slice(0, MAX_INSTRUCCION)}${MARCA_EXTRACTO}`, textoOriginal: t };
}

/** Texto entero de la tarea (si la instrucción es un extracto, el mensaje original ya la contiene). */
function instruccionCompleta(t: OfficeTask): { instruccion: string; original: string | null } {
  const o = t.textoOriginal;
  if (o && t.instruccion.endsWith(MARCA_EXTRACTO) && o.startsWith(t.instruccion.slice(0, -MARCA_EXTRACTO.length))) return { instruccion: o, original: null };
  return { instruccion: t.instruccion, original: o && o !== t.instruccion ? o : null };
}

export interface DepsCoordinador {
  /** La tarea que lleva ahora el coordinador (null si no hay ninguna). */
  tarea(): OfficeTask | null;
  ejecutor: Ejecutor;
  bus: TaskBus;
  /** Segundo cerebro (donde va la nota). */
  vaultPath: string;
  /** Carpeta del piso (donde va la web si se pide). */
  cwdPlanta: string;
  /** Fecha local AAAA-MM-DD para el nombre del archivo. */
  fecha(): string;
}

/** «Mercado de las Patatas 2026» → «mercado-de-las-patatas-2026». */
export function slug(texto: string): string {
  const s = texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'informe';
}

export interface Entrega {
  titulo: string;
  resumen: string;
  contenido: string;
  formato: 'md' | 'html';
}

/** Carpeta de las notas de la planta, relativa al segundo cerebro (junto al resto de investigaciones). */
export const CARPETA_NOTAS = 'Investigaciones';
/** Dentro de CARPETA_NOTAS: lo que produjo cada agente, para no perderlo si la entrega final no lo recoge. */
const CARPETA_MATERIAL = 'Material';

/** Resultado de un agente terminado (el completo; el coordinador solo ve un extracto). */
export interface MaterialAgente {
  rol: string;
  modelo: string;
  resultado: string;
}

/** Añade la entrega al índice `Investigaciones/README.md` (antes de la primera sección «##»). No debe fallar la entrega. */
function indexarEntrega(vaultPath: string, linea: string): void {
  try {
    const archivo = join(vaultPath, CARPETA_NOTAS, 'README.md');
    if (!existsSync(archivo)) return;
    const lineas = readFileSync(archivo, 'utf8').split('\n');
    let fin = lineas.findIndex((l) => l.startsWith('## '));
    if (fin < 0) fin = lineas.length;
    while (fin > 0 && lineas[fin - 1]!.trim() === '') fin--;
    lineas.splice(fin, 0, linea);
    writeFileSync(archivo, lineas.join('\n'), 'utf8');
  } catch {
    // el índice es un extra: la nota ya está guardada
  }
}

/**
 * Escribe la nota (y la web si `formato` es html) sin pisar nada existente, el material de apoyo de los
 * agentes y su línea en el índice. Devuelve las rutas relativas: `nota` respecto al segundo cerebro y `web`
 * respecto a la carpeta del piso.
 */
export function guardarEntrega(
  e: Entrega,
  tarea: OfficeTask,
  d: Pick<DepsCoordinador, 'vaultPath' | 'cwdPlanta' | 'fecha'>,
  material: MaterialAgente[] = [],
): { nota: string; web: string | null } {
  const fecha = d.fecha();
  // El nombre ya lleva la fecha: si el título también empieza por una, no se repite.
  const base = slug(e.titulo).replace(/^\d{4}-\d{2}-\d{2}(-|$)/, '') || 'informe';
  const carpeta = join(d.vaultPath, ...CARPETA_NOTAS.split('/'));
  mkdirSync(carpeta, { recursive: true });
  let nombre = `${fecha}-${base}`;
  for (let n = 2; existsSync(join(carpeta, `${nombre}.md`)); n++) nombre = `${fecha}-${base}-${n}`;

  let web: string | null = null;
  if (e.formato === 'html') {
    let dir = base;
    for (let n = 2; existsSync(join(d.cwdPlanta, 'informes', dir)); n++) dir = `${base}-${n}`;
    mkdirSync(join(d.cwdPlanta, 'informes', dir), { recursive: true });
    writeFileSync(join(d.cwdPlanta, 'informes', dir, 'index.html'), e.contenido, 'utf8');
    web = `informes/${dir}/index.html`;
  }

  const yaml = (s: string) => JSON.stringify(s);
  const cuerpo = e.formato === 'html' ? `${e.resumen}\n\nEl informe completo es una página web: se abre desde la oficina (tarea ${tarea.id}).` : e.contenido;
  const notaRuta = `${CARPETA_NOTAS}/${nombre}.md`;

  // Material de apoyo: una nota por agente, que enlaza de vuelta a la nota final (así no queda huérfana).
  const enlaces: string[] = [];
  if (material.length) {
    const dirMaterial = `${CARPETA_MATERIAL}/${nombre}`;
    mkdirSync(join(carpeta, dirMaterial), { recursive: true });
    const usados = new Set<string>();
    for (const m of material) {
      let archivo = slug(m.rol);
      for (let n = 2; usados.has(archivo); n++) archivo = `${slug(m.rol)}-${n}`;
      usados.add(archivo);
      const cuerpoAgente = `# ${m.rol}\n\n> Material de apoyo de [[${CARPETA_NOTAS}/${nombre}]] (agente ${m.modelo}, tarea ${tarea.id}).\n\n${m.resultado}\n`;
      writeFileSync(join(carpeta, dirMaterial, `${archivo}.md`), cuerpoAgente, 'utf8');
      enlaces.push(`- [[${CARPETA_NOTAS}/${dirMaterial}/${archivo}|${m.rol}]]`);
    }
  }
  const apoyo = enlaces.length ? `\n## Material de apoyo\n${enlaces.join('\n')}\n` : '';

  const md = `---\ntitulo: ${yaml(e.titulo)}\nfecha: ${fecha}\nplanta: Investigación\ntarea: ${tarea.id}\ninstruccion: ${yaml(tarea.instruccion.slice(0, 500))}\n---\n\n# ${e.titulo}\n\n> ${e.resumen.replace(/\n+/g, ' ')}\n\n${cuerpo}\n${apoyo}`;
  writeFileSync(join(carpeta, `${nombre}.md`), md, 'utf8');
  indexarEntrega(d.vaultPath, `- ${fecha} · [[${nombre}]] — ${e.resumen.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
  return { nota: notaRuta, web };
}

const texto = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

const subtareaEntrada = z.object({
  id: z.string().describe('Id corto y único en el plan (p. ej. "mercado").'),
  rol: z.string().describe('Función del agente (p. ej. "Analista de mercado").'),
  puesto: z.string().optional(),
  modelo: z.string().describe('claude-haiku | claude-sonnet | claude-opus | or:auto | or:<id>:free'),
  instruccion: z.string(),
  depende_de: z.array(z.string()).optional(),
  herramientas: z.array(z.string()).optional(),
  skill: z.string().optional(),
  especialista: z.string().optional().describe('Nombre de un especialista de la planta (ver la lista de tus instrucciones).'),
});

/** Servidor MCP `oficina` del coordinador. */
export function servidorCoordinador(d: DepsCoordinador) {
  return createSdkMcpServer({ name: 'oficina', version: '1.0.0', tools: herramientasCoordinador(d) });
}

/** Las tres herramientas del coordinador (separadas del servidor para poder probarlas). */
export function herramientasCoordinador(d: DepsCoordinador) {
  const activa = (): OfficeTask | string => {
    const t = d.tarea();
    if (!t) return 'No hay ninguna tarea activa.';
    if (['terminada', 'fallida', 'cancelada', 'interrumpida'].includes(t.estado)) return `La tarea ya está ${t.estado}.`;
    return t;
  };
  return [
      tool(
        'leer_instruccion',
        'Devuelve la instrucción completa de Dani para la tarea actual (y su mensaje original y el plan anterior si la tarea se reanudó). Úsala cuando el primer mensaje solo traiga un extracto.',
        {},
        async () => {
          const t = activa();
          if (typeof t === 'string') return texto(t);
          const plan = (t.checkpoint as { plan?: unknown } | null)?.plan;
          const { instruccion, original } = instruccionCompleta(t);
          const partes = [`Instrucción completa (${instruccion.length} caracteres):\n${instruccion}`];
          if (original) partes.push(`Mensaje completo de Dani:\n${original}`);
          if (plan) partes.push(`Plan anterior: ${JSON.stringify(plan)}`);
          return texto(partes.join('\n\n'));
        },
      ),
      tool(
        'lanzar_equipo',
        `Lanza los subagentes de la tarea actual (máximo ${MAX_AGENTES_POR_DEFECTO}). El servidor valida el plan, ejecuta en paralelo respetando depende_de y devuelve los resultados y el presupuesto de tokens restante. Repetir un agente con la misma instrucción reutiliza su resultado.`,
        { subtareas: z.array(subtareaEntrada).min(1).max(20) },
        async ({ subtareas }) => {
          const t = activa();
          if (typeof t === 'string') return texto(t);
          const r = await d.ejecutor.lanzar(t.id, subtareas);
          return texto(JSON.stringify(r));
        },
      ),
      tool(
        'pedir_revision',
        'Relanza solo ese agente con tus indicaciones (máximo 2 revisiones por agente). Devuelve su nuevo resultado.',
        { agente_id: z.string().min(1).max(200), indicaciones: z.string().min(1).max(4000) },
        async ({ agente_id, indicaciones }) => {
          const t = activa();
          if (typeof t === 'string') return texto(t);
          return texto(JSON.stringify(await d.ejecutor.revisar(t.id, agente_id, indicaciones)));
        },
      ),
      tool(
        'entregar_resultado',
        'Entrega el resultado final: guarda la nota .md en el segundo cerebro (y la web si formato es "html") y marca la tarea como terminada. Llámala una sola vez, al final.',
        {
          titulo: z.string().min(1).max(160),
          resumen: z.string().min(1).max(2000),
          contenido: z.string().min(1).max(400_000),
          formato: z.enum(['md', 'html']).default('md'),
        },
        async (e) => {
          const t = activa();
          if (typeof t === 'string') return texto(t);
          const material = d.bus.store
            .agentesDeTarea(t.id)
            .filter((a) => a.estado === 'terminado' && a.resultado)
            .map((a): MaterialAgente => ({ rol: a.rol, modelo: a.modelo, resultado: a.resultado! }));
          const { nota, web } = guardarEntrega({ ...e, formato: e.formato ?? 'md' }, t, d, material);
          d.bus.estadoTarea(t.id, 'terminada', { resumen: e.resumen.slice(0, 2000), nota, web }, e.titulo);
          return texto(`Entregado. Nota: ${nota}${web ? ` · Web: ${web}` : ''}. Ya puedes despedirte con una frase.`);
        },
      ),
  ];
}
