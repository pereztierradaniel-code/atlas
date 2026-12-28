// Rutas de la app de terminales. Todas pasan por el inicio de sesión y la protección anti-CSRF del dashboard.
// Canal (decidido en el paso 1): SSE por sesión para la salida, con número de secuencia para reconectar sin
// perder trozos, y POST para la entrada, el tamaño y las acciones.

import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { QUICK_BUTTONS, PROVIDERS, MAX_SESIONES, PLANTILLAS_PERFIL, PLANTILLA_POR_DEFECTO, type InventarioCarga, type NuevaTerminal } from '@shared/terminales';
import { ApiError } from '../http';
import { validarCarpeta } from '../terminales/carpetas';
import type { TerminalManager } from '../terminales/gestor';
import { fuentesReales, leerInventario } from '../terminales/perfiles';
import { disponibilidad, ejecutablesPorDefecto, type Ejecutables } from '../terminales/proveedores';
import type { RedStore } from '../terminales/redes';
import { RedNoValida, normalizarRed } from '@shared/redes';
import { ESFUERZOS } from '@shared/terminales';
import { mismaForma } from '@shared/equipo';
import { liveStateHandler } from './live-state';
import { ErrorEquipo, type EquipoService } from '../terminales/equipo';
import { listarRoles } from '../terminales/roles';
import { leerUsoPlan, rutaLimitePorDefecto } from '../terminales/tokens';

const crearSchema = z.object({
  botonId: z.string().min(1).max(40),
  carpeta: z.string().min(1).max(400),
  esfuerzo: z.enum(ESFUERZOS.map((e) => e.id)).nullable().optional(),
  nombre: z.string().max(200).optional(),
  aceptarAvisos: z.boolean().optional(),
  modo: z.enum(['independiente', 'equipo']).optional(),
  // Id de plantilla o perfil personalizado: lo valida normalizarPerfil (solo nombres del inventario).
  perfil: z.union([z.string().max(40), z.record(z.string(), z.unknown())]).optional(),
  taskId: z.string().max(64).nullable().optional(),
  // El gestor comprueba que la ficha exista en la carpeta.
  rol: z.string().max(60).nullable().optional(),
  cols: z.number().int().min(20).max(500).optional(),
  rows: z.number().int().min(5).max(200).optional(),
});
const entradaSchema = z.object({ datos: z.string().min(1).max(64 * 1024) });
// Filas desde 3: el cliente manda las que de verdad caben (más filas que las visibles esconden la caja de escritura).
const medidasSchema = z.object({ cols: z.number().int().min(20).max(500), rows: z.number().int().min(3).max(200) });
const nombreSchema = z.object({ nombre: z.string().max(200) });
const tareaSchema = z.object({ taskId: z.string().min(1).max(64).nullable() });
const carpetaSchema = z.object({ carpeta: z.string().max(400) });
const nuevaRedSchema = z.object({
  nombre: z.string().max(200).optional(),
  capas: z.array(z.number().int().min(1).max(12)).min(1).max(6).optional(),
  plantillaId: z.string().max(64).optional(),
});
// La forma fina (ids, capas, líneas) la valida normalizarRed; aquí solo se acota el tamaño.
const redSchema = z.object({
  nombre: z.string().max(200).optional(),
  nodos: z.array(z.record(z.string(), z.unknown())).max(12),
  lineas: z.array(z.record(z.string(), z.unknown())).max(144),
});
const equipoSchema = z.object({ tarea: z.string().min(1).max(4000), taskId: z.string().max(64).nullable().optional() });
const plantillaRedSchema = z.object({ nombre: z.string().max(200).optional(), redId: z.string().min(1).max(64) });

/** Los errores de validación de una red se devuelven como 400 con su mensaje. */
function conRed<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RedNoValida) throw new ApiError(400, e.message);
    throw e;
  }
}

async function body<T>(raw: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await raw.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, 'Datos no válidos');
  return parsed.data;
}

const PING_MS = 15_000;
const MAX_FLUJOS_SALIDA = 16;
/** Trozos pendientes por flujo antes de mandar un reinicio al cliente lento. */
const MAX_COLA = 2000;
/** Terminales que caben en un mismo flujo de salida (el panel enseña 3; margen para la red del paso 6). */
const MAX_SALIDAS_JUNTAS = 6;

export function terminalesRoutes(
  gestor: TerminalManager,
  raices: readonly string[],
  ejecutables: Ejecutables = ejecutablesPorDefecto(),
  inventario: (carpeta?: string) => InventarioCarga = (carpeta) => leerInventario(fuentesReales(), carpeta),
  redes?: RedStore,
  /** Comprueba que una tarea del dashboard existe antes de vincularla (paso 7). Sin ella no se comprueba. */
  tareaExiste?: (taskId: string) => boolean,
  /** Equipo de terminales (paso 8): lanzar una tarea en una red, terminarla y su estado. */
  equipo?: EquipoService,
  /** Archivo con el uso del plan de Claude que deja el puente de Telegram (barra de tokens). */
  rutaLimite: string = rutaLimitePorDefecto(),
): Hono {
  const app = new Hono();
  const comprobarTarea = (taskId: string | null | undefined) => {
    if (taskId && tareaExiste && !tareaExiste(taskId)) throw new ApiError(400, 'Esa tarea del dashboard no existe');
  };
  let flujosSalida = 0;

  // ---- Redes de terminales (paso 6): capas, líneas y plantillas. Solo el dibujo; la comunicación es del paso 8. ----
  if (redes) {
    const sesionesExistentes = () => new Set(gestor.state().sesiones.map((s) => s.id));
    // Si se quita una terminal de la lista, su nodo vuelve a ser un hueco.
    gestor.on((ev) => {
      if (ev.tipo === 'cerrada') redes.soltarSesion(ev.sesionId);
    });
    app.get('/terminales/redes', (c) => c.json({ redes: redes.listar(), plantillas: redes.plantillas() }));
    app.post('/terminales/redes', async (c) => {
      const datos = await body(c.req.raw, nuevaRedSchema);
      return c.json(conRed(() => redes.crear(datos)), 201);
    });
    app.put('/terminales/redes/:id', async (c) => {
      const datos = await body(c.req.raw, redSchema);
      const id = c.req.param('id');
      // Paso 8: con un equipo en curso no se cambian nodos, terminales ni líneas (son sus permisos).
      const actual = equipo?.enCurso(id) ? redes.obtener(id) : null;
      if (actual && !mismaForma(actual, conRed(() => normalizarRed(datos, sesionesExistentes())))) {
        throw new ApiError(409, 'Esta red tiene un equipo trabajando: termina el equipo para cambiar sus terminales o sus líneas.');
      }
      const red = conRed(() => redes.guardar(id, datos, sesionesExistentes()));
      if (!red) throw new ApiError(404, 'Esa red ya no existe');
      return c.json(red);
    });
    app.delete('/terminales/redes/:id', (c) => {
      // Borrar la red borraría en cascada su equipo en curso y sus mensajes.
      if (equipo?.enCurso(c.req.param('id'))) throw new ApiError(409, 'Esta red tiene un equipo trabajando: termina el equipo antes de borrarla.');
      if (!redes.borrar(c.req.param('id'))) throw new ApiError(404, 'Esa red ya no existe');
      return c.body(null, 204);
    });
    app.post('/terminales/plantillas-red', async (c) => {
      const datos = await body(c.req.raw, plantillaRedSchema);
      const plantilla = conRed(() => redes.guardarPlantilla(datos));
      if (!plantilla) throw new ApiError(404, 'Esa red ya no existe');
      return c.json(plantilla, 201);
    });
    app.delete('/terminales/plantillas-red/:id', (c) => {
      if (!redes.borrarPlantilla(c.req.param('id'))) throw new ApiError(404, 'Esa plantilla no existe o es fija');
      return c.body(null, 204);
    });
  }

  // ---- Equipo (paso 8): la tarea de una red y su estado; los mensajes van por el MCP /mcp/equipo. ----
  if (equipo) {
    const conEquipo = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (e) {
        if (e instanceof ErrorEquipo) throw new ApiError(400, e.message);
        throw e;
      }
    };
    app.get('/terminales/equipos', (c) => c.json(equipo.state()));
    app.post('/terminales/redes/:id/equipo', async (c) => {
      const datos = await body(c.req.raw, equipoSchema);
      return c.json(conEquipo(() => equipo.lanzar(c.req.param('id'), datos.tarea, datos.taskId ?? null)), 201);
    });
    app.post('/terminales/redes/:id/equipo/terminar', (c) => {
      const run = equipo.terminar(c.req.param('id'));
      if (!run) throw new ApiError(404, 'Esta red no tiene ningún equipo en curso');
      return c.json(run);
    });
  }

  // Barra de tokens (compartida con la oficina): solo porcentajes y horas de reinicio del plan de 5 h y 7 días.
  app.get('/terminales/tokens', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(leerUsoPlan(rutaLimite));
  });

  app.get('/terminales', (c) =>
    c.json({
      ...gestor.state(),
      proveedores: PROVIDERS,
      disponibles: disponibilidad(ejecutables),
      botones: QUICK_BUTTONS,
      plantillas: PLANTILLAS_PERFIL,
      plantillaPorDefecto: PLANTILLA_POR_DEFECTO,
      inventario: inventario(),
      raices,
      max: MAX_SESIONES,
    }),
  );
  // Un solo flujo para la lista y el equipo (Chromium solo abre 6 conexiones por servidor).
  app.get(
    '/terminales/stream',
    liveStateHandler(
      equipo
        ? {
            subscribe: (fn) => {
              const a = gestor.subscribe(fn);
              const b = equipo.subscribe(fn);
              return () => {
                a();
                b();
              };
            },
            state: () => ({ ...gestor.state(), equipo: equipo.state() }),
          }
        : gestor,
    ),
  );

  // Inventario de una carpeta concreta (incluye sus MCP y plugins de proyecto) para el perfil personalizado.
  app.get('/terminales/inventario', (c) => {
    const v = validarCarpeta(c.req.query('carpeta') ?? '', raices);
    if (!v.ok || !v.ruta) throw new ApiError(400, v.errores[0] ?? 'Carpeta no válida');
    return c.json(inventario(v.ruta));
  });

  // Roles (fichas de .claude/agents) que se pueden dar a una terminal de Claude en esa carpeta.
  app.get('/terminales/roles', (c) => {
    const v = validarCarpeta(c.req.query('carpeta') ?? '', raices);
    if (!v.ok || !v.ruta) throw new ApiError(400, v.errores[0] ?? 'Carpeta no válida');
    return c.json({ roles: listarRoles(v.ruta) });
  });

  // Carpetas de proyecto (primer nivel de cada raíz) para elegir dónde arrancar.
  app.get('/terminales/carpetas', (c) => {
    const carpetas: { nombre: string; ruta: string }[] = [];
    for (const raiz of raices) {
      try {
        for (const d of readdirSync(raiz, { withFileTypes: true })) {
          const ruta = join(raiz, d.name);
          // Una raíz que cuelga de otra (Proyectos dentro de Documents) no es un proyecto: no se ofrece.
          const esRaiz = raices.some((r) => resolve(r).toLowerCase() === resolve(ruta).toLowerCase());
          if (d.isDirectory() && !d.name.startsWith('.') && !esRaiz) carpetas.push({ nombre: d.name, ruta });
        }
      } catch {
        /* raíz que no existe: se omite */
      }
    }
    return c.json({ carpetas: carpetas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).slice(0, 500) });
  });

  app.post('/terminales/validar', async (c) => {
    const { carpeta } = await body(c.req.raw, carpetaSchema);
    return c.json(validarCarpeta(carpeta, raices));
  });

  app.post('/terminales', async (c) => {
    const datos = await body(c.req.raw, crearSchema);
    comprobarTarea(datos.taskId);
    // El perfil llega sin forma fija: gestor.crear lo valida con normalizarPerfil.
    const sesion = await gestor.crear(datos as NuevaTerminal);
    return c.json(gestor.resumen(sesion), 201);
  });

  app.post('/terminales/:id/entrada', async (c) => {
    const { datos } = await body(c.req.raw, entradaSchema);
    gestor.escribir(c.req.param('id'), datos);
    return c.body(null, 204);
  });

  app.post('/terminales/:id/medidas', async (c) => {
    const { cols, rows } = await body(c.req.raw, medidasSchema);
    gestor.redimensionar(c.req.param('id'), cols, rows);
    return c.body(null, 204);
  });

  app.post('/terminales/:id/nombre', async (c) => {
    const { nombre } = await body(c.req.raw, nombreSchema);
    return c.json(gestor.resumen(gestor.renombrar(c.req.param('id'), nombre)));
  });

  app.post('/terminales/:id/tarea', async (c) => {
    const { taskId } = await body(c.req.raw, tareaSchema);
    comprobarTarea(taskId);
    return c.json(gestor.resumen(gestor.vincularTarea(c.req.param('id'), taskId)));
  });

  app.post('/terminales/:id/detener', (c) => {
    gestor.detener(c.req.param('id'));
    return c.body(null, 204);
  });

  app.post('/terminales/:id/terminar', async (c) => c.json(gestor.resumen(await gestor.terminar(c.req.param('id')))));
  app.post('/terminales/:id/reanudar', async (c) => c.json(gestor.resumen(await gestor.reanudar(c.req.param('id')))));

  app.delete('/terminales/:id', (c) => {
    // Quitarla liberaría su nodo y cambiaría quién puede escribir a quién y quién entrega.
    if (equipo?.sesionEnEquipo(c.req.param('id'))) throw new ApiError(409, 'Esta terminal está en un equipo trabajando: termina el equipo antes de quitarla.');
    gestor.borrar(c.req.param('id'));
    return c.body(null, 204);
  });

  // Salida de VARIAS terminales por un solo SSE (lo usa la interfaz). Chromium abre solo 6 conexiones por
  // servidor y en Electron las comparten todas las ventanas: con un SSE por terminal, los POST de las teclas
  // se quedaban en cola. Cada terminal se pide como `s=<id>:<último seq que ya tiene>` (0 = todo).
  // Eventos (datos en JSON, siempre con `s` = id): salida {seq, d}, reinicio, listo {seq, viva}, fin, reanudada
  // y cerrada (no existe o se quitó). Sin Last-Event-ID: al reconectar, el cliente descarta los seq repetidos.
  app.get('/terminales/salidas', (c) => {
    const pedidos = c.req.queries('s') ?? [];
    if (pedidos.length === 0 || pedidos.length > MAX_SALIDAS_JUNTAS) throw new ApiError(400, `Pide entre 1 y ${MAX_SALIDAS_JUNTAS} terminales`);
    const desdePorId = new Map<string, number>();
    for (const p of pedidos) {
      const m = /^([A-Za-z0-9-]{1,64}):(\d{1,15})$/.exec(p);
      if (!m) throw new ApiError(400, 'Terminal pedida no válida');
      desdePorId.set(m[1]!, Number(m[2]));
    }
    if (flujosSalida >= MAX_FLUJOS_SALIDA) return c.json({ error: 'Demasiadas conexiones abiertas' }, 429);
    flujosSalida++;
    let liberado = false;
    const liberar = () => {
      if (!liberado) flujosSalida--;
      liberado = true;
    };
    const signal = c.req.raw.signal;

    return streamSSE(
      c,
      async (stream) => {
        const colas = new Map<string, { seq: number; datos: string }[]>();
        const ultimo = new Map<string, number>();
        const viva = new Map<string, boolean>();
        const desbordadas = new Set<string>();
        const cerradas = new Set<string>();
        for (const id of desdePorId.keys()) colas.set(id, []);
        let despertar: (() => void) | null = null;
        const off = gestor.on((ev) => {
          if (ev.tipo === 'salida') {
            const cola = colas.get(ev.sesionId);
            if (!cola) return;
            if (cola.length >= MAX_COLA) desbordadas.add(ev.sesionId);
            else cola.push({ seq: ev.seq, datos: ev.datos });
          } else if (ev.tipo === 'cerrada') {
            if (!colas.has(ev.sesionId)) return;
            cerradas.add(ev.sesionId);
          } else if (ev.tipo !== 'estado' || !colas.has(ev.sesionId)) return;
          despertar?.();
        });
        const enviar = (event: string, data: object) => stream.writeSSE({ event, data: JSON.stringify(data) });
        const enviarBufer = async (id: string, pedido: number) => {
          let lectura = gestor.leerSalida(id, pedido);
          let hasta = pedido;
          if (lectura.recortado || pedido > lectura.ultimoSeq) {
            await enviar('reinicio', { s: id });
            lectura = gestor.leerSalida(id, 0);
            hasta = 0;
          }
          for (const t of lectura.trozos) {
            if (t.seq <= hasta) continue;
            await enviar('salida', { s: id, seq: t.seq, d: t.datos });
            hasta = t.seq;
          }
          ultimo.set(id, hasta);
        };
        const existe = (id: string) => {
          try {
            gestor.obtener(id);
            return true;
          } catch {
            return false;
          }
        };
        try {
          for (const [id, desde] of desdePorId) {
            if (!existe(id)) {
              colas.delete(id);
              await enviar('cerrada', { s: id });
              continue;
            }
            await enviarBufer(id, desde);
            viva.set(id, gestor.estaViva(id));
            await enviar('listo', { s: id, seq: ultimo.get(id) ?? 0, viva: viva.get(id) });
          }
          signal.addEventListener('abort', () => despertar?.(), { once: true });
          while (!signal.aborted && !stream.aborted && colas.size > 0) {
            let pendiente = false;
            for (const [id, cola] of colas) {
              if (cerradas.has(id)) {
                colas.delete(id);
                await enviar('cerrada', { s: id });
                continue;
              }
              if (desbordadas.has(id)) {
                desbordadas.delete(id);
                cola.length = 0;
                await enviarBufer(id, 0); // manda «reinicio» y lo que queda en el búfer
              }
              while (cola.length) {
                const t = cola.shift()!;
                if (t.seq <= (ultimo.get(id) ?? 0)) continue;
                ultimo.set(id, t.seq);
                await enviar('salida', { s: id, seq: t.seq, d: t.datos });
              }
              const ahora = gestor.estaViva(id);
              if (ahora !== viva.get(id)) {
                viva.set(id, ahora);
                await enviar(ahora ? 'reanudada' : 'fin', { s: id });
              }
              if (cola.length || desbordadas.has(id)) pendiente = true;
            }
            if (pendiente) continue;
            let ping = false;
            let reloj: ReturnType<typeof setTimeout> | undefined;
            await new Promise<void>((r) => {
              despertar = r;
              reloj = setTimeout(() => {
                ping = true;
                r();
              }, PING_MS);
              reloj.unref?.();
            });
            clearTimeout(reloj);
            despertar = null;
            if (ping) await stream.writeSSE({ event: 'ping', data: '' });
          }
        } finally {
          off();
          liberar();
        }
      },
      async () => liberar(),
    );
  });

  // Salida en vivo. Primero se reenvía lo que haya desde `desde` (o desde Last-Event-ID al reconectar);
  // si eso ya se descartó del búfer, llega un «reinicio» y la salida entera que queda.
  app.get('/terminales/:id/salida', (c) => {
    const id = c.req.param('id');
    gestor.obtener(id); // 404 si no existe
    if (flujosSalida >= MAX_FLUJOS_SALIDA) return c.json({ error: 'Demasiadas conexiones abiertas' }, 429);
    const pedido = Number(c.req.header('last-event-id') ?? c.req.query('desde') ?? 0);
    const desde = Number.isSafeInteger(pedido) && pedido > 0 ? pedido : 0;
    flujosSalida++;
    let liberado = false;
    const liberar = () => {
      if (!liberado) flujosSalida--;
      liberado = true;
    };
    const signal = c.req.raw.signal;

    return streamSSE(
      c,
      async (stream) => {
        const cola: { seq: number; datos: string }[] = [];
        let fin = false;
        let despertar: (() => void) | null = null;
        let desbordada = false;
        const off = gestor.on((ev) => {
          if (ev.tipo === 'salida' && ev.sesionId === id) {
            // Cliente lento: en vez de acumular sin tope, se le manda un reinicio y se relee del búfer.
            if (cola.length >= MAX_COLA) desbordada = true;
            else cola.push({ seq: ev.seq, datos: ev.datos });
          }
          else if (ev.tipo === 'cerrada' && ev.sesionId === id) fin = true;
          else if (ev.tipo !== 'estado' || ev.sesionId !== id) return;
          despertar?.();
        });
        try {
          let ultimo = 0;
          const enviarBufer = async (pedido: number) => {
            let lectura = gestor.leerSalida(id, pedido);
            ultimo = pedido;
            // Número de antes de reiniciar el servidor (el búfer vuelve a empezar en 1) o ya descartado:
            // el cliente limpia la pantalla y recibe todo lo que queda.
            if (lectura.recortado || pedido > lectura.ultimoSeq) {
              await stream.writeSSE({ event: 'reinicio', data: '' });
              lectura = gestor.leerSalida(id, 0);
              ultimo = 0;
            }
            for (const t of lectura.trozos) {
              if (t.seq <= ultimo) continue;
              await stream.writeSSE({ event: 'salida', id: String(t.seq), data: JSON.stringify(t.datos) });
              ultimo = t.seq;
            }
          };
          await enviarBufer(desde);
          let viva = gestor.estaViva(id);
          await stream.writeSSE({ event: 'listo', data: JSON.stringify({ seq: ultimo, viva }) });
          signal.addEventListener('abort', () => despertar?.(), { once: true });
          while (!signal.aborted && !stream.aborted && !fin) {
            if (desbordada) {
              desbordada = false;
              cola.length = 0;
              await stream.writeSSE({ event: 'reinicio', data: '' });
              await enviarBufer(0); // desde 0 = todo lo que queda en el búfer
            }
            while (cola.length) {
              const t = cola.shift()!;
              if (t.seq <= ultimo) continue;
              ultimo = t.seq;
              await stream.writeSSE({ event: 'salida', id: String(t.seq), data: JSON.stringify(t.datos) });
            }
            // El flujo sigue abierto aunque el proceso acabe: si se reanuda, la salida nueva llega por aquí.
            const ahoraViva = gestor.estaViva(id);
            if (ahoraViva !== viva) {
              viva = ahoraViva;
              await stream.writeSSE({ event: viva ? 'reanudada' : 'fin', data: '' });
            }
            // Lo que llegó mientras se escribía se manda ya, sin esperar al siguiente aviso o ping.
            if (cola.length || desbordada) continue;
            let ping = false;
            let reloj: ReturnType<typeof setTimeout> | undefined;
            await new Promise<void>((r) => {
              despertar = r;
              reloj = setTimeout(() => {
                ping = true;
                r();
              }, PING_MS);
              reloj.unref?.();
            });
            clearTimeout(reloj);
            despertar = null;
            if (ping && !cola.length) await stream.writeSSE({ event: 'ping', data: '' });
          }
        } finally {
          off();
          liberar();
        }
      },
      async () => liberar(),
    );
  });

  return app;
}
