import { Hono } from 'hono';
import { toTimeStr } from '@shared/time';
import { aviso } from './telegram/voz';
import type { EnviarTelegram } from './telegram/silencio';
import type { ArticleFetcher } from './integrations/article';
import type { XRunner } from './integrations/x';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { AppContext } from './context';
import { ApiError } from './http';
import { csrfGuard, hostGuard, hostMatcher, isLocalHost, securityHeaders } from './security';
import { AuthService, authGuard, authRoutes } from './auth';
import { resourceRoutes } from './routes/resources';
import { featureRoutes } from './routes/features';
import { dailyRoutes } from './routes/daily';
import { moodRoutes } from './routes/mood';
import { cuerpoRoutes } from './routes/cuerpo';
import { organizerRoutes } from './routes/organizer';
import { conclusionRoutes } from './conclusion';
import type { CalendarWriter } from './organizer';
import { iosDeviceRoutes, iosTokenRoutes } from './routes/ios';
import { notasRoutes } from './routes/notas';
import { vaultRoutes } from './routes/vault';
import { atlasRoutes } from './routes/atlas';
import { atlasChatRoutes } from './routes/atlas-chat';
import { AtlasEngine, type AtlasMotor } from './engine/engine';
import { AtlasOpenRouterEngine } from './atlas-motor/motor-openrouter';
import { montarOpenRouter, type PiezasOpenRouter } from './openrouter/montaje';
import { atlasVoiceRoutes } from './routes/atlas-voice';
import { sistemaRoutes } from './routes/sistema';
import { oficinaRoutes } from './routes/oficina';
import { oficinaTareasRoutes } from './routes/oficina-tareas';
import { Office } from './oficina/office';
import { OfficeNotifier, avisarTareas } from './oficina/avisos';
import { recuperarTareas } from './oficina/tareas/recuperacion';
import { registroPlantas } from './oficina/plantas/registro';
import type { FuenteActividad } from './oficina/office';
import { FuenteEstudio } from './oficina/plantas/estudio-video';
import { LocalVoice, type VoiceBackend } from './voice/voice';
import { terminalesRoutes } from './routes/terminales';
import type { TerminalManager } from './terminales/gestor';
import { crearGestorTerminales } from './terminales/tiempo';
import { crearTerminalesLink } from './terminales/atlasLink';
import { TerminalNotifier } from './terminales/avisos';
import { RedStore } from './terminales/redes';
import { EquipoService } from './terminales/equipo';
import { EquipoStore } from './terminales/equipos';
import { equipoMcpRoutes } from './terminales/equipoMcp';
import { guardarAviso } from './oficina/avisos';
import { createAiProvider, type AiProvider } from './ai/provider';
import { appsRoutes } from './routes/apps';
import { businessRoutes } from './routes/business';

export function createApp(
  ctx: AppContext,
  opts: {
    ai?: AiProvider | null;
    /** Escritura en Google Calendar del organizador (por defecto, ninguna). */
    calendarWriter?: CalendarWriter;
    fetchArticle?: ArticleFetcher;
    xRunner?: XRunner;
    engine?: AtlasMotor;
    /** Piezas de OpenRouter (pruebas). null = sin OpenRouter (Atlas con Claude). Por defecto, desde .env. */
    openrouter?: PiezasOpenRouter | null;
    voice?: VoiceBackend;
    office?: Office;
    telegram?: EnviarTelegram | null;
    terminales?: TerminalManager;
    /** Canales de entrada a Atlas (p. ej. la puerta de Telegram); reciben el motor ya montado. */
    canales?: (engine: AtlasMotor, office: Office) => boolean | void;
  } = {},
): Hono {
  const app = new Hono();
  let terminalesListas: TerminalManager | null = null;

  const allowed = hostMatcher([...ctx.config.allowedHosts, ...(isLocalHost(ctx.config.host) || ctx.config.host === '0.0.0.0' ? [] : [ctx.config.host])]);
  const auth = new AuthService(ctx);

  app.use('*', securityHeaders());
  app.use('*', hostGuard(allowed));
  app.use('/api/*', csrfGuard(allowed));
  app.use('/api/*', authGuard(auth));
  app.use('/api/*', bodyLimit({ maxSize: 9 * 1024 * 1024, onError: (c) => c.json({ error: 'Cuerpo demasiado grande' }, 413) }));

  // Un solo proveedor para todo: por defecto la sesión de Claude Code (suscripción), sin API de pago.
  const ai = opts.ai === undefined ? createAiProvider(ctx) : opts.ai;

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.route('/api/auth', authRoutes(auth));
  app.route('/api', featureRoutes(ctx, ai, opts.fetchArticle, opts.xRunner));
  app.route('/api', vaultRoutes(ctx));
  app.route('/api', notasRoutes(ctx));
  app.route('/api', dailyRoutes(ctx));
  app.route('/api', moodRoutes(ctx));
  app.route('/api', cuerpoRoutes(ctx));
  app.route('/api', organizerRoutes(ctx, ai, opts.calendarWriter));
  app.route('/api', conclusionRoutes(ctx, ai));
  app.route('/api', iosTokenRoutes(ctx));
  app.route('/api', appsRoutes());
  app.route('/ios', iosDeviceRoutes(ctx, ai));
  // OpenRouter (paso 12): un cliente, catálogo y rotador para Atlas y los subagentes gratuitos.
  // No toca la red hasta el primer mensaje; sin clave no hay modelos y Atlas lo dice claro.
  const telegram = opts.telegram ?? null;
  const or =
    opts.openrouter === undefined
      ? montarOpenRouter(ctx.db, {
          // El aviso para Atlas ya lo guarda el motor (avisarCuota); aquí solo va a Telegram.
          alAvisar: (a) => {
            const vuelve = toTimeStr(new Date(a.hasta), ctx.timeZone());
            telegram?.(`⛽ Jefe, cuota gratis agotada. Vuelve hacia las ${vuelve}.`).catch((err) => console.error('[openrouter] no se pudo avisar por Telegram:', (err as Error).message));
          },
        })
      : opts.openrouter;
  // Oficina conectada a Atlas: Atlas ve a sus trabajadores, le manda encargos y recibe sus avisos.
  // `office.bus` es el único bus de tareas: ya está conectado a las personitas (no se crea otro).
  // El estudio de vídeo trabaja por su cuenta: el piso lee sus archivos (no en las pruebas, que van en memoria).
  const estudio = registroPlantas().find((p) => p.id === 'estudio-video')?.cwd;
  const fuentes: Record<string, FuenteActividad> = estudio && !opts.office && ctx.config.databasePath !== ':memory:' ? { 'estudio-video': new FuenteEstudio(estudio).empezar() } : {};
  const office = opts.office ?? new Office(ctx, { fuentes, openrouter: or?.activo ? { chat: or.chat, rotador: or.rotador } : null });
  // Motor de Atlas: OpenRouter (modelos :free) por defecto; Claude (AtlasEngine) solo atiende como
  // reserva cuando ATLAS_RESERVA_CLAUDE=1 (se lee en cada turno) y contesta siempre las notas de voz. Sin OpenRouter montado, Claude directo.
  const engine: AtlasMotor =
    opts.engine ?? (or ? new AtlasOpenRouterEngine(ctx, { rotador: or.rotador, chat: or.chat, contextoDe: or.contextoDe, reserva: new AtlasEngine(ctx, { model: process.env.ATLAS_MODELO_VOZ?.trim() || process.env.ATLAS_MODEL?.trim() || 'opus' }) }) : new AtlasEngine(ctx));
  engine.linkOffice(office);
  if (engine instanceof AtlasOpenRouterEngine) engine.linkTareas(office.bus);
  // Ayuda y progreso de los pisos: panel y voz de Atlas; por Telegram, solo las peticiones de ayuda.
  let permisosConBotones = false;
  new OfficeNotifier(ctx, office, telegram, () => permisosConBotones);
  const plantas = registroPlantas();
  const nombrePlanta = (id: string) => plantas.find((p) => p.id === id)?.nombre ?? id;
  avisarTareas(ctx, office.bus, telegram, nombrePlanta);
  // Recuperación al arrancar: lo que estaba a medias queda «interrumpida» con «Reanudar»
  // (los avisos ya escuchan, así que Atlas se entera). Las plantas con reanudarAuto se reanudan solas.
  const rec = recuperarTareas(office.bus, plantas);
  if (rec.interrumpidas.length) console.log(`[oficina] ${rec.interrumpidas.length} tarea(s) interrumpida(s) al reiniciar`);
  for (const id of rec.reanudarAuto) office.reanudarTarea(id);
  // Las terminales se montan más abajo: la ruta las pide al construir cada foto (cerebro rojo si alguna falla).
  app.route('/api', atlasRoutes(ctx, undefined, office, () => terminalesListas));
  app.route('/api', atlasChatRoutes(engine));
  app.route('/api', atlasVoiceRoutes(opts.voice ?? new LocalVoice()));
  app.route('/api', sistemaRoutes());
  app.route('/api', oficinaTareasRoutes({
    bus: office.bus,
    reanudarTarea: (id) => office.reanudarTarea(id),
    cancelarTarea: (id) => office.cancelarTarea(id),
    carpetaPlanta: (id) => office.carpetaPlanta(id),
  }));
  app.route('/api', oficinaRoutes(office));
  app.route('/api', businessRoutes(ctx, office));
  // App de terminales (fase 7): procesos reales en carpetas de proyecto; la salida solo vive en memoria.
  const terminales = opts.terminales ?? crearGestorTerminales(ctx);
  terminalesListas = terminales;
  const tarea = (id: string) => ctx.repos.tasks.get(id);
  const redes = new RedStore(ctx.db);
  // Equipo (paso 8): MCP local «equipo» en /mcp/equipo con una clave por terminal (solo en memoria).
  const equipo = new EquipoService({
    gestor: terminales,
    redes,
    store: new EquipoStore(ctx.db),
    tareaExiste: (id) => !!tarea(id),
    avisar: (a) => {
      guardarAviso(ctx, a);
      opts.telegram?.(aviso('✅', 'hecho', a.texto)).catch((err) => console.error('[equipo] no se pudo avisar por Telegram:', (err as Error).message));
    },
  });
  const urlEquipo = `http://127.0.0.1:${ctx.config.port}/mcp/equipo`;
  terminales.usarEquipo((sesionId) => ({ url: urlEquipo, clave: equipo.nuevaClave(sesionId) }));
  app.use('/mcp/*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'Cuerpo demasiado grande' }, 413) }));
  app.route('/', equipoMcpRoutes(equipo));
  app.route('/api', terminalesRoutes(terminales, ctx.config.terminalesRaices, undefined, undefined, redes, (id) => !!tarea(id), equipo));
  // Avisos de las terminales para Atlas (pide permiso, terminado, error); por Telegram solo el final.
  new TerminalNotifier(ctx, terminales, opts.telegram ?? null, (id) => tarea(id)?.title ?? null);
  engine.linkTerminales(
    crearTerminalesLink({ gestor: terminales, raices: ctx.config.terminalesRaices, tituloTarea: (id) => tarea(id)?.title ?? null, tareaExiste: (id) => !!tarea(id) }),
  );
  // true = el canal manda los permisos de la Oficina con botones.
  permisosConBotones = opts.canales?.(engine, office) === true;
  app.route('/api', resourceRoutes(ctx));
  app.all('/api/*', (c) => c.json({ error: 'Ruta no encontrada' }, 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ error: err.message, details: err.details ?? null }, err.status);
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    const msg = (err as Error).message ?? '';
    if (/UNIQUE constraint failed/.test(msg)) return c.json({ error: 'Ya existe un elemento igual (duplicado)' }, 409);
    if (/FOREIGN KEY constraint failed/.test(msg)) return c.json({ error: 'Referencia a un elemento que no existe' }, 400);
    // Se registra el error sin cuerpo de la peticion ni datos personales.
    console.error(`[error] ${c.req.method} ${c.req.path}: ${msg}`);
    return c.json({ error: 'Error interno del servidor' }, 500);
  });

  return app;
}
