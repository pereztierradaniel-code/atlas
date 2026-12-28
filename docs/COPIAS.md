# Arranque automático y copias de seguridad

## Arranque con Windows

Personal OS arranca solo, **sin ventana**, cada vez que inicias sesión en Windows. Así funciona siempre desde el móvil (con Tailscale) sin tener que abrir nada.

| Archivo | Para qué |
|---|---|
| `Activar-inicio-automatico.cmd` | Crea `Personal OS.vbs` en tu carpeta de Inicio (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`). No necesita permisos de administrador. |
| `Desactivar-inicio-automatico.cmd` | Borra ese lanzador. No para el servidor si ya está en marcha. |
| `Detener.cmd` | Para el servidor, tanto el de segundo plano como el de una ventana. |
| `Iniciar-produccion.cmd` | Arranque manual con ventana. Si el servidor ya está en marcha, lo avisa y no abre otro. |
| `scripts/start-hidden.mjs` | Lo que ejecuta el lanzador: comprueba que no esté ya en marcha, recompila la interfaz solo si el código ha cambiado y arranca el servidor en segundo plano. |

- **Registro del servidor:** `data/logs/server.log` (se rota al pasar de 5 MB). Si algo no arranca, mira las últimas líneas.
- **Para usarlo:** abre <http://127.0.0.1:4310> en el PC o la dirección de Tailscale en el móvil.

## Copias de seguridad diarias

- **Qué se copia:** la base de datos completa (`data/personal-os.db`). La copia se hace con `VACUUM INTO`, que es coherente aunque la app esté escribiendo, y se verifica con `PRAGMA quick_check` antes de darla por buena.
- **Cuándo:** al arrancar el servidor, si la última copia tiene más de 20 horas, y después se comprueba cada hora. Así hay una copia al día aunque el PC haya estado apagado a la hora habitual.
- **Dónde:** en `data/backups/` y, en una segunda copia, en `F:\PersonalOS-copias` (otro disco). Se configura en `.env`:
  ```
  BACKUP_MIRROR_DIRS=F:\PersonalOS-copias
  BACKUP_KEEP=30
  ```
- **Cuántas:** se conservan las 30 más recientes de cada tipo en cada carpeta: las diarias (`personal-os-auto-…`) y las manuales (`personal-os-manual-…`) se cuentan por separado, así que hacer muchas copias manuales no borra las diarias. La copia se escribe primero como `.tmp` y solo recibe su nombre cuando ha pasado la verificación.
- **Copia manual y estado:** en Ajustes → Datos → «Hacer copia ahora». Ahí se ve la fecha de la última copia y cualquier error, por ejemplo si el disco F: no está disponible.
- **Privacidad:** las copias contienen todos tus datos (correo, salud y finanzas). Están fuera de git y no salen de tu PC.

## Restaurar una copia

1. Para el servidor: doble clic en `Detener.cmd`.
2. En una terminal, dentro de la carpeta del proyecto:
   ```
   npx.cmd tsx scripts/restore-backup.ts data\backups\personal-os-auto-AAAA-MM-DDTHH-MM-SSZ.db
   ```
   (o la ruta de la copia en `F:\PersonalOS-copias`).
3. Vuelve a arrancar: doble clic en `Iniciar-produccion.cmd`, o cierra sesión en Windows y vuelve a entrar.

El script se niega si la app está en marcha o si la copia está dañada. Antes de sustituir nada, guarda la base de datos actual en `data/antes-de-restaurar-<fecha>/`, así que la restauración se puede deshacer.

Si la restauración se cortara justo después de apartar la base (algo muy improbable), no se pierde nada: la base anterior está en esa carpeta y la restaurada en `data/personal-os.db.restoring-<número>`. Basta con renombrar esta última a `personal-os.db`, o devolver la anterior a `data/`.
