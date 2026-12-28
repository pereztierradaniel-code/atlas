# Integraciones de Personal OS

Estado a 20/10/2026. Decisión vigente de Dani: **no conectar todavía ninguna cuenta externa**.
La aplicación funciona por completo sin credenciales. Ninguna integración pendiente simula datos reales: lo que no está conectado se muestra como *Demo* o como estado vacío.

Cada integración se implementa detrás de una interfaz propia en `src/server/integrations/` (o `src/server/ai/`) y se registra en `registry.ts`, que es lo que ves en **Ajustes → Integraciones**.

## Resumen y orden recomendado

Ordenadas por viabilidad × utilidad / coste:

| # | Integración | Estado real hoy | Coste | Credenciales |
|---|---|---|---|---|
| 1 | Noticias económicas por RSS | **Funciona** (BCE y Reserva Federal por defecto) | Gratis | Ninguna |
| 2 | YouTube por RSS público | **Funciona** si indicas canales | Gratis | Ninguna |
| 3 | IA (Anthropic) | **Implementada**, desactivada hasta poner la clave | Pago por uso | `ANTHROPIC_API_KEY` |
| 4 | Gmail | **Conectado** vía conector de Claude (bajo demanda) | Gratis | Conector de Claude |
| 5 | Google Calendar | **Conectado** vía conector de Claude (bajo demanda) | Gratis | Conector de Claude |
| 6 | Banco (PSD2/AISP) | Pendiente; CSV y cuentas manuales funcionan | Gratis-bajo (ver abajo) | Consentimiento en tu banco |
| 7 | Base nutricional Open Food Facts | Pendiente | Gratis | Ninguna |
| 8 | Tiempo de uso de dispositivos | Manual + CSV; agente local pendiente | Gratis | Permisos del sistema |
| 9 | Salud y sueño (Health Connect / HealthKit) | Pendiente; registro manual funciona | Gratis | App móvil complementaria |
| 10 | X (Twitter) | Pendiente | Pago por uso | Token de X |
| 11 | Atlas con OpenRouter y App Oficina | **Implementada**; funciona al poner la clave | Gratis (modelos `:free`); 10 $ de crédito recomendados | `OPENROUTER_API_KEY` y sesión de Claude Code |

---

## 1. Noticias económicas (RSS) — operativa

- **Finalidad:** comunicados y noticias económicas con fuente, fecha, enlace y motivo de relevancia.
- **Funciona:** botón *Sincronizar RSS* en Actualidad. Descarga los feeds bajo demanda (nunca en segundo plano), limpia el HTML, solo acepta enlaces http(s), no duplica elementos (índice único por URL, o por título y feed si no hay URL) y calcula la relevancia económica por palabras clave, mostrando siempre el motivo.
- **Variables:** `NEWS_RSS_FEEDS` (lista separada por comas). Por defecto:
  - `https://www.ecb.europa.eu/rss/press.html` (BCE)
  - `https://www.federalreserve.gov/feeds/press_all.xml` (Reserva Federal)
- **Pendiente:** el resumen redactado (hechos / interpretaciones / consecuencias) necesita la IA (punto 3). Sin IA se muestran las noticias con su fuente y no se inventa ningún resumen.
- **Límites:** respeta las condiciones de cada medio. Evita feeds con muro de pago o cuyas condiciones prohíban este uso.

## 2. YouTube (RSS público) — operativa con configuración

- **Funciona:** `https://www.youtube.com/feeds/videos.xml?channel_id=UC…` devuelve los últimos vídeos (título, canal, miniatura y enlace) sin clave de API.
- **Variables:** `YOUTUBE_CHANNEL_IDS=UCxxxx,UCyyyy` (el ID del canal empieza por `UC` y tiene 24 caracteres).
- **Duración y directos (opcional):** con `YOUTUBE_API_KEY` (API de datos de YouTube v3, gratuita; cada actualización gasta 1 unidad de las 10.000 diarias) la app sabe cuánto dura cada vídeo y si está en directo.
- **Vídeo destacado:** al pulsar *Actualizar* se elige un vídeo corto (1-15 min) de las últimas 24 h con impacto económico. Lo elige la IA si está activada (como mucho una llamada cada 3 horas) o, si no, palabras clave económicas. Si ninguno es lo bastante relevante, se muestra el directo del canal; sin clave de API, el vídeo más reciente. La tarjeta explica por qué se ha elegido.
- **Limitación honesta:** la elección se basa en el título, no en el contenido del vídeo.

## 3. IA — activada con la sesión de Claude Code (02/12/2026)

- **Funciones:** resumen diario de noticias, resumen y borrador de correos, análisis orientativo de fotos de comida (con revisión obligatoria antes de guardar) y chat de nutrición con propuestas que debes confirmar.
- **Seguridad:** la clave solo existe en el proceso del servidor. El navegador nunca la recibe y no se escribe en logs. La IA no envía correos, no ejecuta operaciones financieras ni guarda nada sin tu confirmación.
- **Control de costes:** `AI_DAILY_CALL_LIMIT` (50 por defecto) limita las llamadas diarias. Al superarlo, la API responde 429.
- **Proveedor por defecto:** `claude-code`, que usa tu suscripción (la sesión de Claude Code) sin clave de API ni pago por token; consulta de un turno, sin herramientas y sin guardar sesión. Si el login caduca, la app avisa de ejecutar `claude auth login`.
- **Variables:** `AI_PROVIDER` (`claude-code` por defecto; `none` la apaga; `anthropic` usa la API de pago con `ANTHROPIC_API_KEY`), `AI_MODEL` (por defecto `claude-haiku-5-5`, o `claude-opus-5-5` con `anthropic`) y `AI_DAILY_CALL_LIMIT`.
- **Prueba real:** `npx.cmd tsx scripts/ia-smoke.ts [foto]`.
- **Costes orientativos** (precios por millón de tokens de entrada/salida): `claude-opus-5-5` 4 $ / 20 $; `claude-haiku-5-5` 0,10 $ / 0,50 $. Para resúmenes y chat, `AI_MODEL=claude-haiku-5-5` reduce mucho el coste. La elección es tuya.
- **Sin IA:** el chat funciona en modo local (registra comidas y responde cuánto te queda) y todo lo demás muestra un aviso claro.
- **Para usar la API de pago:** crea una clave en console.anthropic.com, ponla en `.env`, fija `AI_PROVIDER=anthropic` y reinicia.

## 4 y 5. Gmail y Google Calendar — conectados mediante los conectores de Claude (21/10/2026)

**Cómo funciona:** Dani ha instalado en Claude los conectores de Gmail y Google Calendar. La app **no** tiene credenciales de Google. Cuando le pides a Claude «sincroniza Gmail y calendario», Claude lee los datos con los conectores, los normaliza en un JSON y los importa en la base de datos local con:

```
npx tsx scripts/import-google.ts <archivo.json>
```

(El importador valida el JSON y funciona aunque la app esté abierta.) El código está en `src/server/integrations/google-import.ts`.

- **Gmail (solo lectura):** importa un elemento por hilo con remitente, asunto, extracto, leído/no leído, destacado, fecha y **enlace «Abrir en Gmail»**.
  - La prioridad se deduce de las etiquetas de Gmail: personal e importante → alta; importante → media; promociones y el resto → baja.
  - «Necesita respuesta» se marca en los correos personales cuyo remitente no es automático (no-reply, avisos, boletines…).
  - Al volver a sincronizar se actualizan los datos de Gmail, pero **se respetan tus decisiones en la app** (archivado, necesita respuesta, prioridad).
  - Los borradores se quedan en la app: **nunca se envía nada**.
- **Google Calendar (solo lectura):** importa el calendario principal y el de festivos, con enlace «Abrir en Google Calendar».
  - Los eventos de día completo respetan tu zona horaria.
  - Dentro del rango sincronizado, los eventos borrados o cancelados en Google desaparecen de la app.
  - Los eventos de Google son de solo lectura en la app (la API responde 409 si se intenta editarlos); se cambian en Google.
- **Sin duplicados:** cada elemento se identifica por su id de Google (`source` + `externalId`, con índice único).
- **Registro:** cada sincronización queda en `sync_runs` y se ve en Ajustes → Integraciones y en los subtítulos de la bandeja y del calendario.
- **Limitación:** la sincronización es **bajo demanda**, porque solo Claude puede usar los conectores. Se puede automatizar con una tarea programada de Claude. La alternativa independiente de Claude sería OAuth propio (`gmail.readonly` y `calendar.readonly`) con un proyecto de Google Cloud.

## 6. Banco y finanzas — pendiente (CSV operativo)

**Lo que funciona hoy:** cuentas con saldo manual, movimientos manuales, importación CSV con mapeo de columnas, vista previa y deduplicación por huella, transferencias internas excluidas de ingresos y gastos, cuentas espejo que no se suman dos veces y previsiones explícitas.

**No hay API universal ni se piden credenciales bancarias.** En la UE el acceso de solo lectura se hace con un proveedor regulado de información de cuentas (AISP, PSD2), mediante un flujo en el que te autenticas directamente en tu banco.

| Proveedor | Situación (oct. 2026) | Coste para uso personal | Notas |
|---|---|---|---|
| **GoCardless Bank Account Data** (antes Nordigen) | **Altas nuevas cerradas** desde 2025 según su propia página | — | Ya no es una opción para un proyecto nuevo |
| **Enable Banking** | Activo; más de 2.700 bancos en unos 30 países europeos, según el proveedor | Nivel gratuito *Restricted Production* limitado a cuentas que vinculas tú. Producción completa con contrato y precio bajo presupuesto | Opción recomendada. Comprueba en su explorador de cobertura que están tus bancos de España |
| Tink, TrueLayer, Salt Edge, Plaid (UE) | Activos | Orientados a empresas; contratos y KYB | Desproporcionados para un uso personal |

**Pasos propuestos (cuando decidas conectar):**
1. Comprobar que tus bancos están en la cobertura de Enable Banking (ES).
2. Crear la aplicación *Restricted Production* y generar el par de claves. La clave privada se queda solo en el servidor (`ENABLE_BANKING_PRIVATE_KEY_PATH`), fuera del repositorio.
3. Implementar el adaptador de solo lectura: `accounts`, `balances` y `transactions`.
4. Autorizar en la web de tu banco. El consentimiento PSD2 dura como máximo 180 días y después hay que renovarlo.
5. Guardar los movimientos con `origin='synced'` y `externalId` del banco (índice único, sin duplicados).

## 7. Base de datos nutricional — pendiente

- **Open Food Facts:** API pública y gratuita, sin clave, con búsqueda por nombre y por código de barras. Hay que respetar su *User-Agent* y sus límites.
- **Hoy:** catálogo propio de alimentos (valores por 100 g/ml y unidades). El catálogo de ejemplo es aproximado y está marcado como Demo.

## 8. Tiempo de uso de dispositivos — manual + CSV

Una web **no puede** medir el uso de otros programas ni del móvil. Restricciones por sistema:

- **Windows:** no hay API de "tiempo de pantalla" exportable. Haría falta un agente local opcional que registre la ventana activa (`GetForegroundWindow`) con consentimiento explícito, que se pueda pausar y que guarde solo nombre de app e intervalos, sin títulos de ventana.
- **macOS:** los datos de Screen Time no tienen API pública. El agente local necesitaría permisos de Accesibilidad. Leer bases internas del sistema no es estable ni recomendable.
- **Android:** una app complementaria puede usar `UsageStatsManager` si concedes manualmente el permiso *Acceso al uso* (`PACKAGE_USAGE_STATS`).
- **iOS:** el framework Screen Time (DeviceActivity / FamilyControls) **no permite exportar** los datos a otras apps. Solo queda el registro manual o un Atajo que registre sesiones a mano.

**Formato CSV de importación** (Organización → Tiempo digital → Importar CSV):

```
inicio,fin,dispositivo,app,categoria
2026-10-20T21:00:00+02:00,2026-10-20T22:00:00+02:00,movil,YouTube,ocio
```

El agente local, si se construye, será un componente separado del dashboard que solo exporte este CSV o lo envíe a `POST /api/time/import-usage`.

## 9. Salud y sueño — pendiente

- **Android:** Health Connect, desde una app nativa.
- **iOS:** HealthKit, desde una app nativa con su propio permiso.
- Ninguno es accesible desde una web. El modelo `sleep_logs.origin` ya distingue `manual` y `device`.

## 10. X (Twitter) — pendiente de tu decisión

- Desde 2026 la API de X cobra la lectura por uso con créditos prepago (aprox. 0,005 USD por publicación leída, según varias guías; confírmalo en docs.x.com). Leer unas 50 publicaciones al día costaría unos 7-8 USD al mes.
- Variable prevista: `X_BEARER_TOKEN`. Hasta entonces solo hay publicaciones de ejemplo.

---

## 11. Atlas, OpenRouter y App Oficina — operativa con clave

- **Qué hace:** Atlas responde con modelos gratuitos (`:free`) de OpenRouter y, cuando Dani lo pide nombrando la planta («dile a la planta de investigación que…»), delega en la App Oficina con una tarjeta de permiso. La planta de Investigación (id interno `startup`) tiene un coordinador (Opus 5.5 por defecto) que lanza de 2 a 8 subagentes, Claude o gratuitos, que se ven como personitas. El resultado se guarda como nota en el segundo cerebro y Atlas avisa.
- **Rotación de modelos:** el catálogo se descarga de `/api/v1/models` (solo gratuitos y con herramientas para Atlas), se refresca cada 6 h y se guarda en la base de datos para arrancar sin red. Un 429 pasa al siguiente modelo y queda registrado en `or_cambios`; la cuota diaria de la cuenta pausa todo y avisa con la hora de reinicio. Nada toca la red hasta el primer mensaje.
- **Recuperación:** al arrancar, las tareas que quedaron a medias pasan a `interrumpida` con «Reanudar» y un aviso; reanudar no repite los agentes ya terminados.
- **Variables:**
  - `OPENROUTER_API_KEY` (obligatoria para OpenRouter); `OPENROUTER_FAVORITOS`, `OPENROUTER_EXCLUIDOS` (ids separados por comas); `OPENROUTER_SONDEO=1` (opcional).
  - `ATLAS_RESERVA_CLAUDE=1`: si OpenRouter no puede (todo agotado o sin clave), el turno lo atiende Claude (`AtlasEngine`) con la sesión de Claude Code; `ATLAS_MODEL` elige su modelo. Sin esta variable, Atlas nunca usa Claude.
  - `OFICINA_INVESTIGACION_MODELO` (por defecto `claude-opus-5-5`), `OFICINA_STARTUP_DIR` (por defecto `Documentos\Investigaciones`), `OFICINA_MODEL`.
  - `OFICINA_MAX_PARALELO` (6), `OFICINA_MAX_AGENTES_TAREA` (8), `OFICINA_TOPE_TOKENS_TAREA` (300 000). Los valores mayores que los topes fijos se recortan.
  - `OFICINA_GRABAR=1`: graba los eventos de la oficina para depurar.
- **Credenciales:** la clave de OpenRouter solo vive en el proceso del servidor; los subagentes Claude se lanzan sin las variables con nombre de secreto. El coordinador Opus y los subagentes Claude usan la sesión de Claude Code iniciada con tu suscripción.
- **Coste:** sin crédito, OpenRouter da unas 50 peticiones diarias, unos 10-15 mensajes de Atlas (cada mensaje con herramientas hace varias). Con 10 $ de crédito el límite sube a 1000 diarias.
- **Comprobaciones:** `npx.cmd tsx scripts/openrouter-smoke.ts`, `npx.cmd tsx scripts/verificar-opus.ts` y `npx.cmd tsx scripts/investigacion-smoke.ts "<encargo>"`.

## Seguridad de las integraciones

- Las claves, tokens y secretos van **solo** en `.env` o en un gestor de secretos, nunca en el cliente ni en el repositorio (`.gitignore` excluye `.env` y la base de datos).
- Se piden siempre los permisos mínimos y de solo lectura cuando es posible.
- Los tokens OAuth y bancarios (pendientes) se guardarán cifrados en reposo con una clave del entorno.
- Toda sincronización queda registrada en `sync_runs` (inicio, fin, estado, elementos y error) y se muestra en Ajustes.
