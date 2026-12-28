# Usar Personal OS desde el móvil

Objetivo: abrir la app en Android o iPhone de forma privada, sin exponerla a Internet, e instalarla en la pantalla de inicio como si fuera una app.

## Cómo está protegida

- **Contraseña:** se crea solo desde el propio ordenador. Se guarda como hash scrypt con sal, nunca en claro.
- **Cuando hay contraseña**, se pide en todos los dispositivos, también en el ordenador.
- **Sin contraseña**, la app solo responde desde el propio ordenador. Cualquier acceso que llegue a través de un proxy (por ejemplo Tailscale) se trata como remoto y queda bloqueado.
- **Sesión:** cookie `HttpOnly`, `SameSite=Strict` y `Secure` por HTTPS. Dura 30 días (`SESSION_DAYS`). En la base de datos solo se guarda el hash del token.
- **Intentos fallidos:** tras 5 fallos seguidos, el acceso desde ese cliente se bloquea 15 minutos.
- **Cambio de contraseña:** cierra las sesiones de los demás dispositivos.
- **Hosts:** solo se aceptan `localhost`/`127.0.0.1` y los nombres exactos de `ALLOWED_HOSTS`.
- **Servidor:** sigue escuchando solo en `127.0.0.1`. Tailscale le reenvía las peticiones desde tu red privada.

## Pasos

1. **Crea la contraseña.** En el ordenador, abre la app → Ajustes → Seguridad → *Crear contraseña*.
2. **Instala Tailscale** (gratis para uso personal) en el ordenador y en el móvil, e inicia sesión con la misma cuenta en los dos.
   - Windows: <https://tailscale.com/download/windows>
   - Android / iPhone: desde su tienda de aplicaciones.
3. **Activa HTTPS en Tailscale.** En la consola web de Tailscale → *DNS*, activa **MagicDNS** y **HTTPS Certificates**.
4. **Arranca la app en modo producción** (si activaste el inicio automático, ya lo está: ver `docs/COPIAS.md`). Haz doble clic en `Iniciar-produccion.cmd`, o ejecuta:
   ```
   npm.cmd run build
   npm.cmd start
   ```
5. **Publícala en tu red privada.** En una terminal del ordenador:
   ```
   tailscale serve --bg 4310
   ```
   Te mostrará una dirección como `https://tu-pc.tu-red.ts.net`. Solo es accesible desde los dispositivos de tu cuenta de Tailscale.
6. **Autoriza ese nombre.** En `.env` (cópialo desde `.env.example` si no existe), pon:
   ```
   ALLOWED_HOSTS=tu-pc.tu-red.ts.net
   ```
   y reinicia la app.
7. **En el móvil**, con Tailscale activo, abre `https://tu-pc.tu-red.ts.net` e inicia sesión.
8. **Instálala:**
   - **Android (Chrome):** menú ⋮ → *Añadir a pantalla de inicio* / *Instalar aplicación*.
   - **iPhone (Safari):** botón Compartir → *Añadir a pantalla de inicio*.

Para dejar de publicarla: `tailscale serve reset`, o desactiva Tailscale.

## Qué hacer si algo falla

| Síntoma | Causa probable |
|---|---|
| «Host no permitido» | El nombre de `ALLOWED_HOSTS` no coincide exactamente con el de Tailscale, o no reiniciaste la app. |
| Pide contraseña en bucle | Estás entrando por `http://` en lugar de `https://`. Usa la dirección que da `tailscale serve`. |
| «Configura una contraseña desde el propio equipo…» | Aún no has creado la contraseña (paso 1). |
| No carga en el móvil | Tailscale no está activo en el móvil, o el ordenador está apagado o suspendido. |

## Limitaciones

- El ordenador tiene que estar encendido y con la app arrancada: los datos viven en él.
- Sin conexión, la app instalada se abre, pero no muestra datos. Las respuestas de la API nunca se guardan en caché, por privacidad y para que siempre sean actuales.
- No uses `tailscale funnel`: publicaría la app en Internet abierto.
