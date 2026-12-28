# iPhone: widgets, centro de control y modo sin PC

Especificación: `SegundoCerebro/Sistema/PersonalOS/iPhone-especificacion.md`.

## Cómo funciona
- Un **cargador** de Scriptable (Ajustes › iPhone › Copiar cargador) descarga la app `ios/scriptable/personalos.js` desde `GET /ios/app.js` y la guarda en el almacenamiento local del iPhone. Cambiar ese archivo en el PC actualiza el móvil solo.
- El código del iPhone va en el llavero; el PIN (4-6 cifras) tapa el saldo. 5 fallos → 5 min bloqueado.
- Cada acción se guarda en una cola local (`pos-cola.json`) con un id propio y se envía a `POST /ios/enviar`. El servidor trata cada id una vez (`ios_envios`): sin PC no se pierde nada y los reintentos no duplican.
- Desde el móvil no se borra ni se edita nada (solo la casilla del daily, completar una serie sin hacer y terminar el entreno).
- Permisos por área en Ajustes › iPhone: resumen, movimientos, saldo, daily, sueño, comida, gimnasio.

## Rutas `/ios` (con `Authorization: Bearer <código>`)
| Ruta | Permiso | Qué hace |
|---|---|---|
| `GET /resumen` | resumen | Copia de lo último (sin saldos) |
| `GET /app.js` | resumen | App de Scriptable (ETag) |
| `POST /enviar` | según el tipo | movimiento, daily, sueno, comida, serie, fin_entreno |
| `POST /foto` | comida | Estima la comida (no guarda nada). 6/10 min, 30/día |
| `GET /saldo` | saldo | Total y cuentas, 10/min |
| `POST /sleep` | sueno | Sueño desde Salud (Atajos) |

Límites: 120 peticiones/min; 10 códigos malos en 10 min → 15 min bloqueado.

## Widgets (Scriptable › Editar widget › Script `PersonalOS`, Parámetro)
- `daily` (pequeño) · `saldo` (pequeño, en pila con daily) · `nutri` (mediano: calorías | sueño) · `gym` (grande).
- Tocar abre la acción: `scriptable:///run/PersonalOS?accion=daily|saldo|comida|sueno|serie&ej=ID|fin_entreno`.

## Atajos
- «Movimiento»: Ejecutar script › PersonalOS › Texto `movimiento` › Open When Run apagado, Show When Run encendido. En el centro de control.
- «Sincronizar»: igual con `sincronizar` (opcional, automatización al llegar a la Wi-Fi de casa).
- Ventanas flotantes desde el escritorio: carpeta de Atajos «Personal OS» con «Daily» (`daily`), «Sueño» (`sueno`), «Saldo» (`saldo`) y «Comida» («Hacer foto» → Ejecutar script con tipo de entrada Imágenes = Foto, Allow Long Running encendido), mostrada con un widget mediano de Atajos. Los widgets de Scriptable siempre abren Scriptable; los de Atajos no.

## Al importar el extracto de BBVA
Los movimientos que coinciden con uno del iPhone (misma cuenta, importe, ±3 días) salen como «ya apuntados» y no se duplican; se pueden desmarcar.
