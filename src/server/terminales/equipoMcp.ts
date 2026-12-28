// Servidor MCP «equipo» por HTTP (fase 7, paso 8), en POST /mcp/equipo, fuera de /api.
// Transporte «Streamable HTTP» mínimo: cada POST es un mensaje JSON-RPC (o una lista) y la respuesta va en JSON;
// no hay flujo SSE ni sesiones de transporte (no hacen falta: el servidor no manda nada por su cuenta).
// Seguridad: cada terminal lleva su propia clave aleatoria (Authorization: Bearer, por variable de entorno);
// sin clave válida no hay nada. Se rechazan las peticiones con cabecera Origin (las CLIs no la mandan; un
// navegador sí) y, si se conoce, las que no vienen de este mismo PC.

import { Hono, type Context } from 'hono';
import { ErrorEquipo, type EquipoService } from './equipo';

const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_CUERPO = 64 * 1024;

export const HERRAMIENTAS_EQUIPO = [
  {
    name: 'estado',
    description: 'Tu equipo de terminales: la tarea en curso, tu papel, a quién puedes escribir y cuántos mensajes tienes sin leer. Llámala primero.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'enviar_mensaje',
    description: 'Manda un mensaje a otra terminal del equipo. Solo puedes escribir a las que salen en «puedesEscribirA» de estado.',
    inputSchema: {
      type: 'object',
      properties: {
        para: { type: 'string', description: 'Id o nombre de la terminal destino.' },
        texto: { type: 'string', description: 'El mensaje (máximo 8000 caracteres).' },
      },
      required: ['para', 'texto'],
      additionalProperties: false,
    },
  },
  {
    name: 'leer_mensajes',
    description: 'Lee los mensajes nuevos que te han mandado otras terminales del equipo (se marcan como leídos).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'entregar_resultado',
    description: 'Solo la última capa: entrega el resultado final de la tarea del equipo.',
    inputSchema: {
      type: 'object',
      properties: { texto: { type: 'string', description: 'El resultado final (máximo 16000 caracteres).' } },
      required: ['texto'],
      additionalProperties: false,
    },
  },
] as const;

interface Peticion {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const error = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const ok = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const texto = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** Responde a un mensaje JSON-RPC. null = era una notificación (sin respuesta). */
export function responderMcp(servicio: EquipoService, sesionId: string, p: Peticion): object | null {
  const esNotificacion = p.id === undefined;
  if (p.jsonrpc !== '2.0' || typeof p.method !== 'string') return esNotificacion ? null : error(p.id, -32600, 'Petición no válida');
  if (esNotificacion) return null; // notifications/initialized, cancelled…
  const params = (p.params && typeof p.params === 'object' ? p.params : {}) as Record<string, unknown>;
  switch (p.method) {
    case 'initialize': {
      const pedida = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok(p.id, {
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'equipo', version: '1.0.0' },
        instructions: 'Comunicación con el equipo de terminales de PersonalOS. Empieza llamando a «estado».',
      });
    }
    case 'ping':
      return ok(p.id, {});
    case 'tools/list':
      return ok(p.id, { tools: HERRAMIENTAS_EQUIPO });
    case 'tools/call': {
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      try {
        switch (params.name) {
          case 'estado':
            return ok(p.id, texto(servicio.herramientaEstado(sesionId)));
          case 'enviar_mensaje':
            return ok(p.id, texto(servicio.herramientaEnviar(sesionId, args.para, args.texto)));
          case 'leer_mensajes':
            return ok(p.id, texto(servicio.herramientaLeer(sesionId)));
          case 'entregar_resultado':
            return ok(p.id, texto(servicio.herramientaEntregar(sesionId, args.texto)));
          default:
            return error(p.id, -32602, 'Herramienta desconocida');
        }
      } catch (e) {
        if (e instanceof ErrorEquipo) return ok(p.id, texto(e.message, true));
        console.error('[equipo] error en una herramienta:', (e as Error).message);
        return ok(p.id, texto('Error interno del equipo.', true));
      }
    }
    case 'resources/list':
      return ok(p.id, { resources: [] });
    case 'prompts/list':
      return ok(p.id, { prompts: [] });
    default:
      return error(p.id, -32601, 'Método no disponible');
  }
}

function direccion(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

const LOCALES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function equipoMcpRoutes(servicio: EquipoService): Hono {
  const app = new Hono();
  app.all('/mcp/equipo', async (c) => {
    if (c.req.header('origin')) return c.json({ error: 'No permitido' }, 403);
    const ip = direccion(c);
    if (ip !== undefined && !LOCALES.has(ip)) return c.json({ error: 'No permitido' }, 403);
    const auth = c.req.header('authorization') ?? '';
    const sesionId = servicio.sesionDeClave(auth.startsWith('Bearer ') ? auth.slice(7).trim() : null);
    if (!sesionId) return c.json({ error: 'Clave no válida' }, 401);
    if (c.req.method === 'GET') return c.body(null, 405, { Allow: 'POST' });
    if (c.req.method === 'DELETE') return c.body(null, 200);
    if (c.req.method !== 'POST') return c.body(null, 405, { Allow: 'POST' });
    const crudo = await c.req.text();
    if (crudo.length > MAX_CUERPO) return c.json(error(null, -32600, 'Mensaje demasiado grande'), 413);
    let cuerpo: unknown;
    try {
      cuerpo = JSON.parse(crudo);
    } catch {
      return c.json(error(null, -32700, 'JSON no válido'), 400);
    }
    const lista = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
    if (lista.length === 0 || lista.length > 20) return c.json(error(null, -32600, 'Petición no válida'), 400);
    const respuestas = lista.map((m) => responderMcp(servicio, sesionId, (m && typeof m === 'object' ? m : {}) as Peticion)).filter((r): r is object => r !== null);
    if (respuestas.length === 0) return c.body(null, 202);
    return c.json(Array.isArray(cuerpo) ? respuestas : respuestas[0]);
  });
  return app;
}
