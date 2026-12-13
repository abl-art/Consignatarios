# Nota de pedido, paso 5a: Confirmar suma a la nota y pantalla de solo lectura — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Al confirmar una importación, las filas con cantidad quedan guardadas como ítems de la nota abierta del proveedor (una por plataforma), y Compras → Notas de pedido las muestra en solo lectura.

> **Cambio del 13/12/2026 (decisión de Emiliano): no hay pantalla intermedia de notas.** Al confirmar, las filas con cantidad van directo al Gestor de pedidos como nota en **borrador** (`flujo_config`, `pedido_NP-<ms>-N360-<clave de la lista>[-gm]`), y desde ahí se editan, se descarga el PDF, se confirman y se envían como siempre. Reglas: un borrador por lista (proveedor + archivo) y plataforma, puede haber varios del mismo proveedor; manda siempre la última confirmación de esa lista (reemplaza el borrador, también lo editado a mano; lo que queda sin cantidad sale); una nota confirmada o enviada no se toca y se crea un borrador nuevo; las filas sin producto (Kits esperando alta) no van y se avisan; los colores de un mismo producto se suman en un ítem. Código: `lib/compras-import/borrador-gestor.ts` y el paso 9 de `confirmarImportacion`. Se eliminaron `/compras/notas` y la escritura en `compras_notas`, `compras_nota_items` y `compras_nota_eventos` (las tablas quedan en la base, sin uso). Todo lo que este documento dice sobre la nota acumulada, sus estados y el botón «Enviar al Gestor» quedó reemplazado por esto.

> **Corrección del 13/12/2026 (revisión independiente, hallazgos C1, C2, I1, I2, M1, M4, M5).** Lo que sigue en este plan quedó reemplazado en estos puntos; el código y sus tests mandan:
> - Un aporte es **una fila de una lista dentro de una nota**: `idAporte(notaId, proveedorId, huellaLista, fila)`, con `huellaLista` = `compras_importaciones.archivo_huella`. El evento se escribe con upsert que **pisa** (sin `ignoreDuplicates`): reconfirmar la misma lista (otra importación, otras decisiones, el flag de costos) deja la última cantidad, no la suma. Listas distintas del mismo producto sí suman.
> - Las filas de esa misma lista que tenían cantidad en la nota y ahora no la tienen pasan a 0, y la respuesta lo avisa («Se quitaron de la nota N ítems…»).
> - Siempre contra la nota **abierta**; nunca se escribe ni se proyecta en una cerrada o enviada. Si se agotan las 3 vueltas de reproyección, es error.
> - En `confirmarImportacion` la nota es el **paso 9, después de aplicar** (paso 8). Si falla no es «a medias»: la importación queda aplicada, se avisa y la «repetida» la completa. Un intento que no llegó a aplicarse no deja nada en la nota.
> - «Repetida» sin ninguna cantidad guardada: no valida ni toca la nota.
> - Sin producto ni código de proveedor, la clave es `prov:<12 de la huella>:fila-N`.
> - Segunda revisión (13/12): al terminar el paso 9 se marca `contadores.nota_ok`. La «repetida» solo pasa por la nota si la importación no tiene la marca **y** es la última aplicada de su lista: así no repite la lista en una nota nueva cuando la anterior ya se cerró o envió, ni pisa a una confirmación más nueva. Sin cantidades guardadas igual pasa (para terminar de poner en 0), sin validar ni leer filas. Un aporte reescrito conserva su `created_at`, y el piso en 0 de la proyección se aplica una sola vez al final.
> - Decisión de Emiliano (13/12): lo que no tiene cantidad al reconfirmar la misma lista **sale de la nota**, con aviso.
> - Para quien arme el pedido (5b): los ítems quitados quedan en `compras_nota_items` con cantidad 0 y hay que filtrarlos; antes de escribir conviene volver a comprobar que la nota sigue abierta.
> - Sin resolver (para 5b): M2 (color crudo parte un producto en dos ítems), M3 (`claveSku` junta códigos parecidos en kits), M6 (largo de URL con colores largos).

**Architecture:** `compras_nota_eventos` es el libro de aportes (un evento `item_agregado` por importación + fila, con id determinístico) y `compras_nota_items` es su proyección: cada escritura inserta eventos con `ignoreDuplicates` y después recalcula los ítems afectados desde los eventos. Así un reintento, un doble clic o un corte a mitad no duplican ni pierden cantidades, sin transacciones ni funciones en la base. El paso se engancha en `confirmarImportacion` después de guardar las filas (paso 7) y antes de marcar la importación como aplicada (paso 8), y también en el camino "repetida".

**Tech Stack:** Next.js (app router, server actions), Supabase (`createAdminClient`), vitest con `__tests__/helpers/supabase-falso.ts`.

**Spec:** `docs/superpowers/specs/2026-12-12-compras-importar-lista-design.md` (4.3, 4.4, 5.7, 5.12).

## Global Constraints

- No se modifica ninguna tabla ni se agrega ninguna migración: `compras_notas`, `compras_nota_items` y `compras_nota_eventos` ya existen en producción (verificado 12/12/2026, vacías).
- Una nota *abierta* por proveedor + plataforma (índice único parcial `compras_notas_abierta_uidx`). GoCelular y GoMarket nunca comparten nota.
- Solo aportan las filas con `cantidad > 0`. Una fila tildada sin cantidad no va a la nota.
- El precio del ítem es `costo_pesos` de la fila (sin IVA, en pesos).
- Cada ítem guarda copia de código, nombre, color y precio del momento (5.7).
- Toda lectura de más de una página usa `leerTodo` con `.order(...)` + `.range()` (supabase-js corta en 1000).
- No se toca `guardarPedido`, el Gestor ni `flujo_config`. Enviar al Gestor, editar, cerrar y exportar son pasos posteriores (5b en adelante).
- Textos de pantalla en español rioplatense, estilo de las pantallas de Finanzas (tablas compactas, botones `bg-gray-900`).
- Antes de dar una tarea por terminada: `npx vitest run` completo y `npx tsc --noEmit` (solo se acepta el error viejo de `__tests__/gocelular-prices.test.ts`).

## Review Focus

1. **La misma lista confirmada de nuevo (camino "repetida")**: la importación de BGH `67324310…` ya está aplicada sin nota. Volver a confirmarla con las mismas cantidades tiene que sumar sus ítems a la nota una sola vez (Task 2, test "repetida").
2. **Corte entre el evento y el ítem**: si se insertó el evento y falló el upsert del ítem, el reintento tiene que dejar la cantidad correcta, no cero ni doble (Task 2, test "reintento tras corte").
3. **Dos importaciones del mismo producto con precios distintos**: suma cantidades, queda el precio más reciente y devuelve el aviso "precio actualizado de $X a $Y" (Task 1).
4. **Nota cerrada entre un intento y el reintento**: el aporte ya registrado queda en la nota donde entró; no se duplica en la nota nueva (Task 2).
5. **Fila con cantidad pero sin producto (Kit de Seguridad con alta pendiente)**: entra a la nota con `producto_id` vacío, y la pantalla la marca "espera alta" (Task 1 y Task 3).

---

### Task 1: Lógica pura de la nota

**Files:**
- Create: `lib/compras-import/nota.ts`
- Test: `__tests__/compras-nota.test.ts`

**Interfaces:**
- Consumes: `claveSku` de `lib/compras-import/confirmacion.ts`; el generador de uuid determinístico de `lib/compras-import/escritura.ts` (el que usan `idImportacion` / `idHistorialCosto`; exportarlo si no lo está).
- Produces:

```ts
export type PlataformaNota = 'gocelular' | 'gomarket'

/** Forma mínima de una fila de compras_importacion_filas */
export interface FilaParaNota {
  fila_numero: number
  codigo: string | null            // código del proveedor
  descripcion: string | null
  costo_pesos: number | null
  producto_id: string | null
  fila_original: { color?: string | null } | null
  clasificacion: { plataforma?: string | null } | null
}
export interface ProductoParaNota { id: string; codigo: string | null; nombre: string; plataforma: string | null }

export interface AporteNota {
  id: string                       // idAporte(importacionId, fila)
  plataforma: PlataformaNota
  clave_item: string
  importacion_id: string
  fila_numero: number
  producto_id: string | null
  codigo: string | null            // el nuestro si hay producto; si no, el del proveedor
  nombre: string | null
  color: string | null
  cantidad: number
  precio: number | null
}

export function idAporte(importacionId: string, fila: number): string
export function claveItem(x: { productoCodigo: string | null; productoId: string | null; codigoProveedor: string | null; fila: number; color: string | null }): string
export function aportesDeImportacion(x: {
  importacionId: string
  filas: FilaParaNota[]
  decisiones: { fila: number; cantidad: number | null }[]
  productos: ProductoParaNota[]
}): AporteNota[]

/** Evento del libro (compras_nota_eventos) */
export interface EventoNota { id: string; tipo: string; detalle: Record<string, unknown>; created_at: string }
export interface ItemProyectado {
  clave_item: string; producto_id: string | null; importacion_id: string | null; fila_numero: number | null
  codigo: string | null; nombre: string | null; color: string | null; cantidad: number; precio: number | null
}
export function detalleDeAporte(a: AporteNota): Record<string, unknown>
export function proyectarItems(eventos: EventoNota[]): { items: ItemProyectado[]; avisos: string[] }
```

Decisiones:
- `claveItem`: con producto → `claveSku(productoCodigo ?? productoId)`; sin producto → `prov:` + `claveSku(codigoProveedor)` o `prov:fila-<n>` si no hay código. Si hay color, se agrega `|` + color en minúsculas sin espacios de más.
- `plataforma`: la del producto si existe; si no, `clasificacion.plataforma`; por defecto `gocelular`.
- `proyectarItems` ordena por `created_at` y después `id`. Cantidad = suma de `detalle.cantidad` de los `item_agregado` + suma de `detalle.delta` de los `item_modificado` (para el paso 5b), nunca menor a 0. Código, nombre, color, precio, importación y fila salen del último `item_agregado`. Aviso por ítem cuando un aporte posterior trae otro precio: `"<nombre>: precio actualizado de $X a $Y"` (formato `toLocaleString('es-AR')`).

- [ ] **Step 1: tests que fallan** en `__tests__/compras-nota.test.ts`:
  - `aportesDeImportacion`: solo filas con cantidad > 0; fila tildada con `cantidad: null` no aporta; precio = `costo_pesos`; con producto usa código y nombre del producto y su plataforma (`gomarket` para `PNE040288`, 50 u., $206611.57); sin producto usa código y descripción del proveedor, `producto_id: null`, plataforma de la clasificación.
  - `idAporte` es estable y distinto por fila e importación.
  - `claveItem`: mismo producto con dos colores da dos claves; mayúsculas y espacios del color no cambian la clave.
  - `proyectarItems`: dos aportes del mismo ítem (50 a $100 y después 20 a $120) → cantidad 70, precio 120, un aviso con "de $100 a $120"; el mismo evento repetido en la entrada no cuenta dos veces (deduplicar por `id`); `item_modificado` con `delta: -80` deja 0, no negativo.
- [ ] **Step 2:** `npx vitest run __tests__/compras-nota.test.ts` → falla (módulo inexistente).
- [ ] **Step 3:** implementar `lib/compras-import/nota.ts`.
- [ ] **Step 4:** mismo comando → pasa.
- [ ] **Step 5:** commit `feat(compras): lógica pura de la nota de pedido (aportes por importación y proyección de ítems)`.

### Task 2: Escritura en la base y enganche en Confirmar

**Files:**
- Create: `lib/compras-import/nota-escritura.ts`
- Modify: `lib/actions/compras-import.ts` (`confirmarImportacion`, `repetida`, `ResultadoConfirmacion`)
- Modify: `__tests__/helpers/supabase-falso.ts` (`UNICAS_IMPORTAR`: agregar `compras_nota_items: [['nota_id', 'clave_item']]`)
- Test: `__tests__/compras-nota-escritura.test.ts`, y casos nuevos en `__tests__/compras-import-confirmar.test.ts`

**Interfaces:**
- Consumes: todo lo de Task 1.
- Produces:

```ts
export interface NotaTocada { notaId: string; numero: number; plataforma: PlataformaNota; items: number; unidades: number }
export interface ResultadoNota { notas: NotaTocada[]; avisos: string[] }

/** null en data = la importación no tiene filas con cantidad */
export async function sumarImportacionANota(
  supabase: SupabaseAdmin,
  x: { importacionId: string; proveedorId: string; usuario: string | null; ahora: string; filas: FilaParaNota[]; decisiones: { fila: number; cantidad: number | null }[] },
): Promise<{ data: ResultadoNota | null; error: { message?: string } | null }>
```

  y en `ResultadoConfirmacion`: `nota: ResultadoNota | null`.

Algoritmo de `sumarImportacionANota` (el orden importa):
1. Lee `compras_productos` (`id, codigo, nombre, plataforma`) de los `producto_id` de las filas con cantidad, en tandas. Calcula `aportesDeImportacion`. Sin aportes → `{ data: null, error: null }`.
2. Lee los eventos que ya existen con esos ids (`compras_nota_eventos`, `id, nota_id`), en tandas.
3. Para los aportes que faltan, por plataforma: busca la nota `abierta` del proveedor + plataforma; si no hay, la inserta (`created_by: usuario`); si el insert da `23505` (otra petición la creó), la vuelve a leer.
4. Inserta los eventos faltantes con `upsert(..., { onConflict: 'id', ignoreDuplicates: true })`: `id: aporte.id`, `nota_id`, `tipo: 'item_agregado'`, `detalle: detalleDeAporte(aporte)`, `usuario`, `created_at: ahora`.
5. Vuelve a leer a qué nota pertenece cada evento de esta importación (otra petición pudo ganarlos) y, por cada nota afectada, lee todos sus eventos con `leerTodo`, corre `proyectarItems` y hace upsert de los ítems de las claves afectadas (`onConflict: 'nota_id,clave_item'`, con `updated_at: ahora`); después actualiza `compras_notas.updated_at`.
6. Devuelve, por nota, cuántos ítems y unidades aportó ESTA importación, y los avisos de precio.

Enganche en `confirmarImportacion`:
- Paso nuevo **7c**, después de 7b y antes de 8: `sumarImportacionANota` con las `filas` que se acaban de guardar y las `decisiones`. Si da error → `aMedias('nota', error)`. El resultado va en `nota` y sus avisos se agregan a `avisos`.
- Camino `repetida`: antes de devolver, lee las filas de esa importación (`compras_importacion_filas`, con `leerTodo`) y sus decisiones guardadas (`contadores.decisiones`, validadas con `validarDecisiones`), y llama a `sumarImportacionANota`. Si falla, devuelve igual la respuesta de repetida con `nota: null` y el aviso `"No se pudieron sumar las cantidades a la nota: volvé a confirmar."`. `repetida()` pasa a recibir la nota.
- Actualizar el comentario de cabecera de `confirmarImportacion` con el paso 7c.

- [ ] **Step 1: tests que fallan** (`__tests__/compras-nota-escritura.test.ts`, con `crearSupabaseFalso`):
  - primera vez: crea una nota abierta por plataforma, 4 eventos y 4 ítems con las cantidades 50/100/20/20; devuelve `items: 4, unidades: 190`.
  - segunda llamada idéntica: mismos 4 eventos y mismas cantidades (no 380).
  - reintento tras corte: con los eventos ya insertados y `compras_nota_items` vacío, la llamada deja los 4 ítems con sus cantidades.
  - otra importación del mismo producto con otro precio: cantidad sumada, precio nuevo, aviso de precio.
  - nota cerrada entre medio: el aporte ya registrado no se repite en la nota nueva; un aporte nuevo abre otra nota.
  - sin filas con cantidad: `data: null` y no crea nota.
  - más de 1000 eventos en la nota: la proyección los cuenta todos.
- [ ] **Step 2:** correr → fallan.
- [ ] **Step 3:** implementar `nota-escritura.ts`; correr → pasan; commit `feat(compras): suma de una importación a la nota abierta del proveedor`.
- [ ] **Step 4: tests que fallan** en `__tests__/compras-import-confirmar.test.ts`: confirmar con cantidades devuelve `nota` con los ítems y deja la importación `aplicada`; si la escritura de la nota falla, la importación NO queda aplicada y devuelve el error de "a medias"; confirmar otra vez lo mismo (`repetida: true`) con la nota vacía la completa y una tercera vez no cambia nada; sin cantidades, `nota: null` y no se crea ninguna nota.
- [ ] **Step 5:** enganchar en `confirmarImportacion` y `repetida`; `npx vitest run` completo y `npx tsc --noEmit`; commit `feat(compras): Confirmar suma las cantidades a la nota de pedido (paso 5a)`.

### Task 3: Pantalla "Notas de pedido" (solo lectura) y avisos en Importar

**Files:**
- Create: `lib/actions/compras-notas.ts`, `app/(admin)/compras/notas/page.tsx`, `app/(admin)/compras/notas/NotasClient.tsx`
- Modify: `lib/permisos-catalogo.ts` (subítem nuevo después de `importar`: `{ id: 'notas', label: 'Notas de pedido', ruta: '/compras/notas', operar: true }`), `app/(admin)/compras/page.tsx` (tarjeta nueva, mismo estilo que la de Importar lista), `app/(admin)/compras/importar/PanelConfirmar.tsx`, `lib/compras-import/pantalla.ts`
- Test: `__tests__/compras-notas-acciones.test.ts`, casos nuevos en `__tests__/compras-import-pantalla-confirmar.test.ts`

**Interfaces:**
- Consumes: `ResultadoNota` (Task 2).
- Produces:

```ts
export interface ItemNotaVista {
  id: string; codigo: string | null; nombre: string | null; color: string | null
  cantidad: number; precio: number | null; subtotal: number | null
  esperaAlta: boolean                       // producto_id vacío
  origen: { archivo: string | null; fecha: string | null } | null   // de compras_importaciones
}
export interface NotaVista {
  id: string; numero: number; proveedorId: string; proveedorNombre: string | null
  plataforma: 'gocelular' | 'gomarket'; estado: string; createdAt: string; updatedAt: string
  items: ItemNotaVista[]; unidades: number; total: number   // total sin IVA
}
export async function getNotasAbiertas(): Promise<{ notas: NotaVista[] } | { error: string }>
```

Decisiones:
- `getNotasAbiertas` exige el mismo permiso que usa `compras-import.ts` para leer, trae las notas en estado `abierta` ordenadas por proveedor y plataforma, y solo ítems con `cantidad > 0`.
- La pantalla agrupa por proveedor; cada nota muestra "Nota N° <numero> · GoCelular|GoMarket · Abierta", la tabla (Código, Producto, Color, Cantidad, Costo unitario sin IVA, Subtotal, Origen), total de unidades y total sin IVA. Un ítem con `esperaAlta` lleva la etiqueta "espera alta". Sin notas: "Todavía no hay notas abiertas. Se arman solas al confirmar una importación con cantidades." con link a `/compras/importar`.
- `PanelConfirmar` (resultado): por cada nota tocada, "Se sumaron <items> ítems (<unidades> u.) a la nota N° <numero> de <plataforma>" con link "Ver nota" a `/compras/notas`.
- Resumen "Vas a:" (`pantalla.ts`): cuando hay filas con cantidad, agrega "agregar <n> ítems (<u> unidades) a la nota abierta del proveedor".

- [ ] **Step 1: tests que fallan**: `getNotasAbiertas` devuelve notas abiertas con subtotales y totales, excluye cerradas y los ítems en 0, marca `esperaAlta`, y sin permiso devuelve error; el texto de "Vas a:" incluye la línea de la nota solo cuando hay cantidades; el texto del resultado por nota.
- [ ] **Step 2:** correr → fallan.
- [ ] **Step 3:** implementar acción, página, cliente, permiso, tarjeta y textos.
- [ ] **Step 4:** `npx vitest run` completo, `npx tsc --noEmit` y `npx next build` → sin errores nuevos.
- [ ] **Step 5:** commit `feat(compras): pantalla Notas de pedido en solo lectura y avisos de la nota al confirmar`.
