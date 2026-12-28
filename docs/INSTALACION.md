# Atlas y Personal OS · Instalación y configuración

Dashboard personal integral: noticias económicas, correo, nutrición, gimnasio, sueño, calendario, proyectos, finanzas y tiempo digital, en una interfaz oscura premium (azul, violeta y cian).

> Arranca con **datos de demostración** claramente marcados como *Demo*. No hay ninguna cuenta externa conectada. Ver `docs/INTEGRACIONES.md`.

## Requisitos

- Node.js **22.13 o superior** (probado con 24.20). Usa el módulo integrado `node:sqlite`, así que no hay nada que compilar.
- npm 10 o superior.

## Puesta en marcha

```bash
npm install
npm run dev
```

Abre <http://127.0.0.1:5173>. La API escucha en `127.0.0.1:4310` y Vite le reenvía `/api`.

Si PowerShell bloquea `npm` («la ejecución de scripts está deshabilitada»), usa `npm.cmd` o haz doble clic en **`Iniciar.cmd`** (desarrollo) o en **`Iniciar-produccion.cmd`**.

Producción local (un solo proceso que sirve la app compilada):

```bash
npm run build
npm start
```

Abre <http://127.0.0.1:4310>.

Otros comandos:

| Comando | Qué hace |
|---|---|
| `npm test` | Pruebas automatizadas (Vitest): lógica de negocio y API sobre SQLite en memoria |
| `npm run typecheck` | Comprobación de tipos de todo el proyecto |

## Configuración

Copia `.env.example` a `.env` y rellena solo lo que quieras activar. Nada es obligatorio.

| Variable | Para qué |
|---|---|
| `PORT`, `HOST` | Puerto y dirección de la API (por defecto `4310` y `127.0.0.1`) |
| `DATABASE_PATH` | Ruta del archivo SQLite (por defecto `data/personal-os.db`) |
| `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_DAILY_CALL_LIMIT` | IA opcional (resúmenes, borradores, foto de comida, chat) |
| `NEWS_RSS_FEEDS` | Feeds RSS de noticias (por defecto BCE y Reserva Federal) |
| `YOUTUBE_CHANNEL_IDS` | Canales de YouTube (RSS público, sin clave) |
| `ALLOWED_HOSTS` | Nombres extra aceptados, p. ej. el de Tailscale para el móvil |
| `SESSION_DAYS` | Duración de la sesión iniciada (30 días por defecto) |
| `BACKUP_DIR`, `BACKUP_MIRROR_DIRS`, `BACKUP_KEEP` | Carpeta de copias, carpetas espejo y número de copias que se conservan |
| `OPENROUTER_API_KEY` | Atlas y los subagentes gratuitos de la oficina con modelos `:free` de OpenRouter (sin clave, Atlas avisa de que no hay modelos) |
| `OPENROUTER_FAVORITOS`, `OPENROUTER_EXCLUIDOS`, `OPENROUTER_SONDEO` | Modelos que van primero o nunca (ids separados por comas) y sondeo opcional de modelos enfriados (`1`) |
| `ATLAS_RESERVA_CLAUDE` | `1` = cuando OpenRouter no puede, el turno lo atiende Claude con tu suscripción (`ATLAS_MODEL` elige el modelo) |
| `OFICINA_INVESTIGACION_MODELO`, `OFICINA_STARTUP_DIR` | Modelo del coordinador de la planta de Investigación (por defecto `claude-opus-5-5`) y su carpeta de trabajo |
| `OFICINA_MAX_PARALELO`, `OFICINA_MAX_AGENTES_TAREA`, `OFICINA_TOPE_TOKENS_TAREA` | Límites de los subagentes: a la vez (6), por tarea (8) y tokens por tarea (300 000); no se pueden subir por encima de los topes fijos |

Detalle de Atlas, OpenRouter y la oficina en [docs/INTEGRACIONES.md](INTEGRACIONES.md#11-atlas-openrouter-y-app-oficina--operativa-con-clave).

La zona horaria, la moneda, el idioma y el nombre se configuran en **Ajustes** dentro de la app. Si no eliges zona horaria, se usa la del navegador y la cabecera lo indica.

## Las cinco páginas

1. **Inicio:** saludo con fecha y hora en tu zona horaria, resumen de 3 noticias, 3 correos importantes, anillo de calorías, rutina del día (con acceso directo a la sesión), anillo de sueño, tareas de hoy, saldo total por origen, progreso del proyecto activo y ocio del día sobre 24 h.
2. **Actualidad y correo:** resumen (hechos / interpretaciones / consecuencias), vídeo de YouTube, noticias con fuente, fecha, enlace y motivo de relevancia, publicaciones de X y bandeja (importantes / pendientes / archivados) con resumen y borrador revisable.
3. **Salud y entrenamiento:** pestañas *Nutrición* (anillos de calorías y macros, registro con cantidades y unidades, foto de comida, chat, frecuentes y objetivos), *Gimnasio* (rutina, series editables, progreso, mejoras e historial) y *Sueño* (registro, última noche y dos semanas).
4. **Organización y finanzas:** pestañas *Calendario* (día, mes, próximas tareas, eventos), *Proyectos* (progreso ponderado, tareas por prioridad, cronómetro, tiempo por proyecto y tarea), *Banco* (saldo, cuentas, movimientos con filtros, importación del Excel de BBVA o de CSV, previsiones, gastos diarios/semanales/mensuales y % sobre ingresos) y *Tiempo digital* (ordenador y móvil, por app, media semanal de ocio, ocio frente a trabajo y horas de ocio).
5. **Estadísticas:** exclusivamente cuatro gráficos (cumplimiento nutricional, progreso del gimnasio, finanzas y proyectos).

## Estructura

Ver `docs/ARQUITECTURA.md` (decisiones, capas, modelo de datos, reglas de negocio y seguridad).

## Uso desde el móvil

Contraseña + Tailscale + app instalable (PWA). Guía paso a paso en `docs/ACCESO-MOVIL.md`.

## Privacidad y seguridad

- Todo se guarda en local (`data/`, excluida de git). No hay telemetría.
- Sin contraseña, la app solo responde desde tu propio equipo. Con contraseña (Ajustes → Seguridad) se pide en todos los dispositivos.
- Para el móvil usa Tailscale (red privada). No uses `tailscale funnel` ni abras puertos del router.
- Las claves solo van en `.env`, en el servidor. La IA nunca envía correos ni ejecuta acciones sin tu confirmación.

## Importar movimientos de BBVA

1. En bbva.es entra en **cada cuenta** → *Movimientos* → descargar en Excel. La «Posición Global» no sirve: solo trae saldos.
2. En Personal OS: *Organización → Banco → Importar*, elige la cuenta y el archivo `.xlsx`, *Previsualizar* e *Importar*.
3. Se puede reimportar un periodo que se solape: no duplica movimientos. Los traspasos entre tus cuentas se enlazan solos y el saldo se actualiza con el «Disponible» más reciente del extracto.

Alternativa por línea de comandos (crea la cuenta si no existe): `npx.cmd tsx scripts/import-bbva.ts "BBVA · Gastos" archivo.xlsx [--dry-run]`.

## Arranque automático y copias de seguridad

- Con `Activar-inicio-automatico.cmd`, Personal OS arranca solo y sin ventana al iniciar sesión en Windows. Se para con `Detener.cmd`.
- Copia diaria automática y verificada de la base de datos en `data/backups/` y en el disco F: (`BACKUP_MIRROR_DIRS`), conservando las 30 más recientes.
- Guía completa y cómo restaurar: `docs/COPIAS.md`.
