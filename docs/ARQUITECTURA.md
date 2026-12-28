# Arquitectura de Personal OS

## Decisiones

| Decisión | Motivo |
|---|---|
| **React 19 + TypeScript + Vite** (SPA) | Interfaz muy interactiva, sin necesidad de SEO ni de renderizado en servidor. Vite da un desarrollo rápido y un build ligero. Next.js habría añadido complejidad sin beneficio para una app personal y local. |
| **Servidor Hono sobre Node** | API pequeña y tipada, con middlewares de seguridad sencillos. Mantiene los secretos (IA, futuros OAuth) fuera del navegador. |
| **SQLite con `node:sqlite`** (integrado en Node ≥ 22) | Persistencia real entre reinicios sin dependencias nativas que compilar ni servicios externos. Un único archivo fácil de copiar o respaldar. |
| **zod** | Mismos esquemas de validación en servidor (obligatorios) y cliente (formularios). |
| **TanStack Query** | Caché, invalidación y estados de carga/error sin reinventarlos. |
| **Recharts** | Gráficos SVG para React. Se carga solo en Estadísticas (carga diferida). |
| **Componentes propios** sobre elementos nativos (`<dialog>`, roles ARIA en pestañas y casillas) | Evitan una librería de componentes pesada. La accesibilidad se resuelve con semántica nativa. |
| **lucide-react** | Iconos coherentes con un único trazo. |
| **Inicio de sesión propio de un solo usuario** | Contraseña con hash scrypt y sesiones en cookie HttpOnly guardadas como hash. Sin contraseña solo se accede desde el propio equipo. El acceso móvil se hace por Tailscale (red privada con HTTPS), sin exponer nada a Internet. |
| **PWA** (manifiesto + service worker) | Instalable en Android e iPhone sin tiendas de apps. El service worker nunca guarda en caché la API. |

## Capas

```
src/
├── shared/            Lógica de negocio pura y tipos (sin E/S). Probada con Vitest.
│   ├── types.ts       Modelo de dominio
│   ├── schemas.ts     Validación (zod)
│   ├── time.ts        Fechas y zonas horarias (Intl)
│   └── logic/         nutrición, intervalos, proyectos, finanzas, gimnasio, noticias
├── server/
│   ├── config.ts      Variables de entorno (los secretos no salen de aquí)
│   ├── security.ts    Host guard, CSRF, cabeceras de seguridad
│   ├── db/            Migraciones versionadas, repositorio genérico y tablas
│   ├── routes/        CRUD genérico validado + rutas específicas
│   ├── integrations/  Registro de integraciones, RSS (noticias y YouTube)
│   ├── ai/            Proveedor de IA desacoplado y asistente local
│   └── demo/seed.ts   Datos de demostración (todos con is_demo = 1)
└── client/
    ├── styles/        tokens.css (sistema de diseño) y app.css
    ├── lib/           API, datos, preferencias y cálculos derivados
    ├── components/    UI compartida, layout, gráficos y diálogos
    └── pages/         Inicio, Actualidad, Salud (3 pestañas), Organización (4 pestañas), Estadísticas
```

## Modelo de datos

Todas las tablas de datos del usuario tienen `id`, `is_demo`, `created_at` y `updated_at`.

- **Preferencias:** `kv.settings` guarda nombre, moneda, idioma, zona horaria (null = la del navegador, indicado en la interfaz), ubicación opcional y proyecto activo.
- **Nutrición:** `foods` (por 100 g/ml y tamaño de unidad), `meal_entries` (fecha local, comida, cantidad y unidad, origen manual o estimación) y `nutrition_goals` (vigencia por `valid_from`, sin objetivos impuestos).
- **Gimnasio:** `exercises`; `routines` (días ISO y ejercicios en JSON); `workout_sessions`; `set_logs` (series registradas, `completed`).
- **Sueño:** `sleep_logs` (instantes UTC de acostarse y despertar, calidad 0-100, origen manual o dispositivo).
- **Organización:** `projects`; `tasks` (prioridad, estado, peso, `completed_at`); `events` (`source` + `external_id` únicos); `time_entries` (intervalos de trabajo/ocio/otro con proyecto, tarea, dispositivo y app).
- **Finanzas:** `accounts` (origen del saldo, incluir en total, `mirror_of_account_id`); `transactions` (ingreso, gasto o transferencia; confirmada o pendiente; `transfer_group_id`; `external_id` único por cuenta); `scheduled_operations` (solo previsiones explícitas).
- **Actualidad:** `news_items`, `social_posts`, `videos`, `news_briefings` (hechos, interpretaciones y consecuencias por separado), `emails` y `email_drafts`.
- **Integraciones:** `sync_runs` (historial) y `ai_usage` (llamadas por día).

## Reglas de negocio clave

- **Sin doble conteo de tiempo:** los intervalos se fusionan por categoría y se recortan al día local. Si se solapan, el trabajo tiene prioridad sobre el ocio y el ocio sobre "otro", y lo restante del día queda como *sin clasificar*. Los días con cambio de hora duran 23 o 25 horas.
- **Progreso de proyecto:** pesos de las tareas completadas ÷ pesos de las tareas vigentes (las canceladas no cuentan). El histórico se reconstruye con las fechas de creación y de finalización.
- **Saldo total:** excluye las cuentas espejo, las marcadas fuera del total y las de otra moneda, y separa lo sincronizado, lo manual y lo demo.
- **Ingresos y gastos:** las transferencias internas y las operaciones pendientes no cuentan.
- **Nutrición:** todo se calcula a partir de los alimentos registrados. Las unidades incompatibles se rechazan en el servidor.
- **Gimnasio:** las mejoras y los gráficos solo usan series completadas y guardadas.

## Datos de demostración

- Se cargan en el primer arranque, todos con `is_demo = 1`, y se muestran con la etiqueta **Demo** y un aviso global.
- *Borrar datos demo* elimina solo `is_demo = 1`. *Restablecer* los vuelve a generar.
- Un hijo de un padre demo (serie de una sesión demo, movimiento de una cuenta demo, borrador de un correo demo) hereda la marca.
- Un elemento de catálogo demo (alimento, ejercicio) que usas en un registro real pasa a ser real, para que borrar la demo no se lleve tus datos.
- Los totales que mezclan datos lo indican con la etiqueta Demo.

## Seguridad

- El servidor escucha en `127.0.0.1` y rechaza cabeceras `Host` ajenas (solo localhost y los nombres exactos de `ALLOWED_HOSTS`).
- Autenticación (`src/server/auth.ts`): con contraseña configurada, toda la API exige sesión; sin ella, solo se aceptan peticiones locales directas (las que llegan por un proxy cuentan como remotas). Tras 5 fallos, bloqueo de 15 minutos. Cambiar la contraseña revoca las demás sesiones.
- Escrituras: exigen la cabecera `X-Personal-OS: 1` y un `Origin` local si está presente.
- Cabeceras de seguridad: CSP estricta (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`, `no-referrer` y `Cache-Control: no-store` en la API.
- Validación zod en todas las entradas, límite de 9 MB por petición y SQL siempre parametrizado (los nombres de columna salen de una lista blanca).
- Los errores internos se registran sin cuerpo de la petición ni datos personales.
- Los secretos solo están en `.env` (ignorado por git). `.env.example` no contiene valores.

## Plantas 2 y 3 (preparadas, desactivadas)

- **Registro** (`src/server/oficina/plantas/registro.ts`): la planta 2 «Tareas automatizadas» y la 3 «Rutinas» tienen `preparada: true` y `operativa: false`. En el edificio se ven como «en obras», pero con su nombre. Activarlas es poner `operativa: true` y una carpeta de trabajo.
- **Contrato** (`plantas/coordinador.ts`): `CoordinadorPlanta` con `ejecutar(tarea)` y `reanudar(tarea, checkpoint)`.
- **Planta 2** (`plantas/planta2.ts`): divide la tarea en subtareas, guarda el `checkpoint` (plan y resultados hechos) en `oficina_tareas` tras cada una y, si falla, deja la tarea `interrumpida` conservando el checkpoint. `reanudarPendientes()` se llama al arrancar el servidor y continúa sin repetir lo hecho ni volver a planificar. Con `operativa() === false` devuelve `desactivada` y no toca nada.
- **Planta 3** (`plantas/rutinas.ts`): `siguienteEjecucion` calcula la próxima hora local (diaria, semanal con un día, o varios días; 0 = domingo). `PlanificadorRutinas` está desactivado salvo que `activo()` sea verdadero. Al activarse revisa cada minuto las rutinas con `activa = 1`: cada vencida llama a `encargarTarea(origen: 'rutina')` con `mensajeId = rutina:fecha`, de donde sale la `idem_key`; repetir la llamada el mismo día no crea una segunda tarea. Una ejecución perdida (más de 10 minutos tarde, p. ej. servidor apagado) se salta y se reprograma a la próxima futura, salvo que la rutina tenga `recuperar_perdidas = 1` (entonces se lanza una sola vez). Una rutina recién activada solo se programa.
- **Segundo plano:** no hace falta un servicio nuevo. Se usa el servidor oculto de siempre (`scripts/start-hidden.mjs`, el que arranca con Windows); el planificador y la reanudación viven dentro de ese proceso. La conexión con `encargarTarea` y el arranque los hace la integración en `app.ts` (T7).
