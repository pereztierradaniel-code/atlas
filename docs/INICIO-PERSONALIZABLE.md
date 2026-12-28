# Inicio personalizable (especificación)

Confirmado con Dani el 2026-10-26. Las pruebas que lo definen están en
`tests/layouts.test.ts` (lógica pura) y `tests/layouts-api.test.ts` (API).

## Qué es
- El Inicio muestra un **diseño**: una cuadrícula de 12 columnas con **ventanas**.
- Cada ventana es una **vista** de un apartado (`type`) con su propia configuración (`config`).
- Hay **varios diseños con nombre**. Un selector encima del Inicio cambia el activo; se pueden
  crear (desde plantilla), duplicar, renombrar y borrar.
- El Inicio actual se conserva como el diseño **«Clásico»** (`id: 'clasico'`), que siempre existe y
  se puede **restablecer** a su forma original.
- **Editar** (mover, redimensionar, añadir, quitar, configurar) solo en el PC con la ventana a
  **1180 px o más** de ancho. Por debajo solo se puede elegir el diseño:
  - Entre 900 y 1180 px las ventanas van en orden de lectura con colocación automática: media fila
    si `w ≤ 4`, la fila entera si no (la regla de las antiguas `col-*`).
  - En el móvil (ancho < 900 px) se ven **apiladas en una columna**, en orden de lectura
    (arriba→abajo, izquierda→derecha).
- En modo vista (≥ 1180 px) las filas se **comprimen a bandas** (`rowBands`): los valores únicos de
  `{y, y+h}` ordenados; cada ventana ocupa de la banda de su `y` a la de su `y+h` y cada banda mide lo
  que su contenido (sin huecos por alto fijo). Las vistas de relleno (God eye, Cerebro, gráfica del
  banco) tienen como alto mínimo el de sus `h` filas. En edición se usa la rejilla de filas fijas.

## Modelo de datos (`src/shared/logic/layouts.ts` y `src/shared/schemas.ts`)
```ts
type WidgetType =
  | 'news' | 'gmail' | 'calories' | 'gym' | 'sleep' | 'tasks' | 'balance' | 'project' | 'leisure' // las 9 de hoy
  | 'project-progress'  // config: { projectId?: string }   (vacío = proyecto activo)
  | 'godeye'            // config: { view?: 'monforte' | 'camaras' | 'trafico' | 'tierra' }
  | 'brain'             // config: { folder?: string }      (la araña del Cerebro)
  | 'bank-chart'        // config: { chart?: 'gastos-ingresos' | 'saldo' ; months?: 1..24 }
type LayoutItem = { id: string; type: WidgetType; x: number; y: number; w: number; h: number; config: Record<string, unknown> };
type HomeLayout = { id: string; name: string; items: LayoutItem[] };
```
Reglas de una ventana: `x` 0–11, `w` 1–12, `x + w ≤ 12`, `y ≥ 0`, `h` 1–12 (filas), enteros,
sin solaparse con otra, como mucho 24 ventanas por diseño. `config`: como mucho 10 claves de ≤ 40
caracteres con valores escalares (texto ≤ 200, número, booleano o null). Nombre: 1–60 caracteres, único
(sin distinguir mayúsculas), recortado. Como mucho 20 diseños.

## Plantillas (`templateItems(n)`, n = 1..4)
- 1: una ventana 12×8.
- 2: dos columnas 6×8.
- 3: una grande a la izquierda 8×8 y dos a la derecha 4×4 apiladas.
- 4: rejilla 2×2 de 6×4 (el ejemplo de Dani: proyecto, God eye, araña, banco).
Las ventanas de una plantilla nacen con `type` elegido por el usuario o `'project-progress'` por defecto.

## API (`/api/layouts`, guardado en `ctx.kv` con la clave `homeLayouts`)
- `GET /api/layouts` → `{ activeId, layouts }`. Si no hay nada guardado devuelve solo «Clásico» activo.
- Lo guardado se valida por partes al leerlo (`sanitizeLayoutStore`): se descartan diseños y ventanas
  no válidos (tipos desconocidos, fuera de rango, solapes), «Clásico» siempre existe y un `activeId`
  que no apunta a ningún diseño pasa a `'clasico'`. Pruebas: `tests/layouts-store.test.ts`.
- `POST /api/layouts` `{ name, template?: 1|2|3|4, items? }` → **201** con el diseño nuevo (id generado).
- `PATCH /api/layouts/:id` `{ name?, items? }` → 200; valida las reglas; 404 si no existe.
- `POST /api/layouts/:id/duplicate` `{ name? }` → **201**; nombre por defecto «<nombre> (copia)», o
  «(copia 2)», «(copia 3)»… si ya existe; el nombre base se recorta para que quepa en 60 caracteres.
- `DELETE /api/layouts/:id` → **204**; «Clásico» no se puede borrar (**409**); si se borra el activo, pasa a «Clásico».
- `PUT /api/layouts/active` `{ id }` → 200; 404 si no existe.
- `POST /api/layouts/clasico/reset` → 200 con «Clásico» restaurado a `CLASSIC_ITEMS`.
- Errores de validación: 400 `{ error: 'Datos no válidos', details: { fields } }` como el resto de la API.

## Interfaz (fuera de las pruebas automáticas; se comprueba en el navegador)
- Botón «Personalizar» en el Inicio (solo PC, ≥ 1180 px) → modo edición con asa de arrastre, esquina de
  redimensionar, ✕ para quitar, ⚙ para configurar y «+ Añadir» con el catálogo agrupado por apartado.
- «Guardar» / «Cancelar». La cuadrícula encaja al soltar y no permite solapes.
- Librería sugerida: `react-grid-layout` (o `dnd-kit` + redimensionado propio). Elegirla en el plan.
- God eye fuera del PC muestra el aviso de «solo en el PC» (reutiliza `isThisPc()`).

## Fuera de alcance
Ventanas flotantes o superpuestas, editar en el móvil, compartir diseños, vistas nuevas que no
existan hoy en ningún apartado.
