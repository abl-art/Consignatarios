# Warehouses locales Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pestaña «Warehouses locales» en `/compras/envios`, historial propio de los despachos locales y una tarea diaria a las 0 hs en el Backlog de Operaciones de Yami con lo que hay que preparar en el depósito de Go y en el de Genesio.

**Architecture:** Toda la regla de negocio vive en un módulo puro (`lib/despachos-locales.ts`) con tests. Una consulta propia a la réplica de GoMarket trae solo los grupos del depósito local con SKU y `hold_until`. Un módulo server (`lib/actions/despachos-locales.ts`) junta réplica + notas de pedido + Supabase y lo usan la página y el cron.

**Tech Stack:** Next.js App Router, TypeScript, Supabase (service role), `pg` contra la réplica de GoMarket, vitest, cron de Vercel.

**Spec:** `docs/superpowers/specs/2026-12-24-warehouses-locales-design.md`

## Global Constraints

- Solo lectura sobre GoMarket y Andreani. Nada se le envía a Genesio.
- Estados derivados; ningún estado se carga a mano.
- Un SKU es de Genesio solo si figura en una nota **informada a GoMarket**: `plataforma === 'gomarket'` y `gocelular.estado === 'informado'`, con proveedor cuyo nombre contiene «genesio» (sin distinguir mayúsculas). SKU comparado con `trim().toUpperCase()`.
- `deposito` y `primer_corte` del historial no se pisan una vez cargados.
- No se guarda ni se loguea DNI ni dirección. No loguear nombres de clientes.
- Cron: `0 3 * * *` (0 hs Argentina), `Authorization: Bearer ${CRON_SECRET}`.
- Tarea: prioridad `durante_dia`; primera línea exacta: `Descartá los mails de despachos de días anteriores: todos los pedidos a preparar están en este.`
- «Preparados sin retirar» se listan pedido por pedido desde **3 días** con tracking. «Despachado» en la pestaña: últimos **30 días**.
- La migración y el alta del cron en producción requieren el OK explícito de Emiliano; no se aplican dentro de este plan.
- Tests: `npx vitest run __tests__/<archivo>`; al final `npx vitest run` y `npx tsc --noEmit`.

## Review Focus

1. Pedido local cuyo SKU no figura en ninguna nota (o ítem sin SKU): debe quedar en `go`, no romper ni quedar sin depósito. → Task 1.
2. Grupo con tracking pero orden todavía `paid_on_hold`: manda el tracking (`preparado`), no «en espera». → Task 1.
3. `hold_until` nulo en una orden en espera: se trata como espera vencida sin liberar (no se puede prometer hora). → Task 1.
4. Cron que corre dos veces el mismo día, o reintenta tras fallar el mail: una sola tarea por fecha; la segunda corrida solo sincroniza. → Task 4.
5. Réplica caída durante el corte: no se crea tarea ni corte, no se cierran las tareas viejas, y la ruta responde error (no «0 a preparar»). → Task 4.

---

### Task 1: Reglas puras (depósito, estado, listas)

**Files:**
- Create: `lib/despachos-locales.ts`
- Test: `__tests__/despachos-locales.test.ts`

**Interfaces:**
- Produces:

```ts
export type DepositoLocal = 'go' | 'genesio' | 'mixto'
export type EstadoLocal = 'a_preparar' | 'en_espera' | 'preparado' | 'despachado' | 'cancelado'
export const LABEL_DEPOSITO: Record<DepositoLocal, string>   // Go / Genesio / Mixto
export const LABEL_ESTADO: Record<EstadoLocal, string>       // A preparar / En espera / Preparado / Despachado / Cancelado
export const DIAS_LISTAR_PREPARADO = 3
export const DIAS_DESPACHADO_VISIBLE = 30

export interface ItemLocalRaw { sku: string | null; titulo: string; cantidad: number }
export interface PedidoLocalRaw {
  groupId: string; orderNumber: string
  orderStatus: string; attentionPreviousStatus: string | null
  groupStatus: string
  clienteNombre: string | null; deliveryType: string | null
  paidAt: string; holdUntil: string | null; holdReleasedAt: string | null
  tracking: string | null
  sentAt: string | null; acceptedAt: string | null; admittedAt: string | null; deliveredAt: string | null
  statusChangedAt: string | null
  items: ItemLocalRaw[]
}
export interface NotaCompra { proveedorNombre?: string; plataforma?: string; gocelular?: { estado?: string }; items?: { productoCodigo?: string; proveedorNombre?: string }[] }
export interface ItemLocal { sku: string | null; titulo: string; cantidad: number; deposito: 'go' | 'genesio' }
export interface PedidoLocal {
  groupId: string; orderNumber: string
  deposito: DepositoLocal; estado: EstadoLocal
  /** Solo en en_espera: true si hold_until ya pasó o es nulo */
  esperaVencida: boolean
  cliente: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  items: ItemLocal[]; productos: string            // "1× Lavarropas 11KG (P111FL) · …"
  pagadoAt: string; liberadoAt: string | null; liberaAt: string | null
  tracking: string | null; trackingAt: string | null; despachadoAt: string | null; entregadoAt: string | null; canceladoAt: string | null
  estadoDesde: string; diasEnEstado: number
  primerCorte: string | null                        // YYYY-MM-DD, viene del historial
}
export function skusGenesio(notas: NotaCompra[]): Set<string>
export function armarLocales(
  rows: PedidoLocalRaw[], genesio: Set<string>,
  fijados: Map<string, { deposito: DepositoLocal; primerCorte: string | null }>,
  ahoraISO: string,
): PedidoLocal[]                                    // lo más viejo (estadoDesde) arriba
export function enDeposito(p: PedidoLocal, d: 'go' | 'genesio'): boolean   // mixto pertenece a los dos
export function contarLocales(pedidos: PedidoLocal[], ahoraISO: string): Record<'todos' | 'go' | 'genesio', Record<Exclude<EstadoLocal, 'cancelado'>, number>>
export function filtrarLocales(pedidos: PedidoLocal[], f: { deposito: 'todos' | 'go' | 'genesio'; estado: Exclude<EstadoLocal, 'cancelado'> }, ahoraISO: string): PedidoLocal[]
export function textoParaCopiar(pedidos: PedidoLocal[]): string             // una línea por pedido: pedido · productos · cliente · tracking
```

- Reglas de `armarLocales` (spec, «Reglas»):
  - Depósito de ítem: `genesio` si su SKU normalizado está en el set; si no (incluye SKU nulo) `go`. Pedido: todos genesio → `genesio`; ninguno → `go`; mezcla → `mixto`. Si `fijados` trae el `groupId`, se usa ese depósito y ese `primerCorte`.
  - Estado, en orden: `cancelado` (orden o grupo `cancelled`) → `despachado` (grupo `admitted`/`in_transit`/`delivered`, o `admittedAt`/`deliveredAt`) → `preparado` (hay tracking) → `en_espera` (`orderStatus` o `attentionPreviousStatus` = `paid_on_hold` y `holdReleasedAt` nulo) → `a_preparar`.
  - `trackingAt = acceptedAt ?? sentAt`; `despachadoAt = admittedAt ?? (grupo in_transit ? statusChangedAt : null) ?? deliveredAt`; `canceladoAt = statusChangedAt` si cancelado.
  - `estadoDesde`: a_preparar → `holdReleasedAt ?? paidAt`; en_espera → `paidAt`; preparado → `trackingAt ?? paidAt`; despachado → `despachadoAt ?? paidAt`. `diasEnEstado` = días enteros hasta `ahoraISO`, mínimo 0.
  - `liberaAt = holdUntil` solo en `en_espera` no vencida.
- `filtrarLocales`: nunca devuelve cancelados; en `despachado` solo los de `estadoDesde` dentro de `DIAS_DESPACHADO_VISIBLE`.

- [ ] **Step 1: Escribir los tests que fallan** en `__tests__/despachos-locales.test.ts`, con un helper local `raw(over)` (grupo `queued`, orden `fulfilling`, liberado, sin tracking, un ítem `PE-VP150`). Casos y aserciones:
  - `skusGenesio`: nota gomarket informada de «Genesio Hogar» con `productoCodigo: ' pe-vp150 '` → contiene `PE-VP150`; la misma nota con `gocelular.estado: 'no_enviado'` → vacío; nota informada de «BGH S.A.» → vacío; nota informada con `plataforma: 'gocelular'` → vacío; SKU presente en una nota de Genesio informada y en otra de «Avenida Hogar» → sigue en el set.
  - Depósito: ítem genesio → `genesio`; ítem desconocido o `sku: null` → `go`; uno y uno → `mixto` y `enDeposito` true para los dos; `fijados` con `deposito: 'go'` gana aunque el SKU sea de Genesio.
  - Estado: los cinco; grupo `accepted` con tracking y orden `paid_on_hold` → `preparado`; `paid_on_hold` sin liberar con `holdUntil` futuro → `en_espera`, `esperaVencida` false, `liberaAt` = holdUntil; con `holdUntil` pasado o `null` → `esperaVencida` true, `liberaAt` null; `requires_attention` con `attentionPreviousStatus: 'paid_on_hold'` → `en_espera`.
  - `diasEnEstado`: preparado con `acceptedAt` 5 días antes de `ahoraISO` → 5.
  - Orden: el de `estadoDesde` más viejo primero.
  - `filtrarLocales`: despachado hace 31 días no aparece, hace 29 sí; cancelado nunca.
  - `contarLocales`: un mixto a preparar suma 1 en `go`, 1 en `genesio` y 1 en `todos`.
- [ ] **Step 2:** `npx vitest run __tests__/despachos-locales.test.ts` → falla por módulo inexistente.
- [ ] **Step 3:** Implementar `lib/despachos-locales.ts` con las firmas de arriba. Sin acceso a datos ni a `Date.now()`.
- [ ] **Step 4:** Correr el test → pasa.
- [ ] **Step 5:** Commit `feat(envios): reglas de depósito y estado de los despachos locales`.

### Task 2: Lista del corte y texto de la tarea

**Files:**
- Modify: `lib/despachos-locales.ts`
- Test: `__tests__/despachos-locales-corte.test.ts`

**Interfaces:**
- Consumes: `PedidoLocal`, `enDeposito`, `DIAS_LISTAR_PREPARADO` (Task 1).
- Produces:

```ts
export interface BloqueDeposito {
  anteriores: PedidoLocal[]        // a_preparar con primerCorte < fecha
  delDia: PedidoLocal[]            // a_preparar con primerCorte null o === fecha
  seLiberanHoy: PedidoLocal[]      // en_espera no vencida
  esperaVencida: PedidoLocal[]
  preparados: PedidoLocal[]        // todos los preparados
  preparadosViejos: PedidoLocal[]  // preparados con diasEnEstado >= 3
}
export interface CorteArmado { fecha: string; go: BloqueDeposito; genesio: BloqueDeposito; aPreparar: number; conteo: Record<string, number> }
export function armarCorte(pedidos: PedidoLocal[], fecha: string): CorteArmado
export function tareaDespachos(c: CorteArmado): { titulo: string; detalle: string; prioridad: 'durante_dia' } | null   // null si aPreparar === 0
```

- `aPreparar` cuenta pedidos únicos (un mixto cuenta una vez; aparece en los dos bloques).
- `conteo`: claves `go_anteriores`, `go_del_dia`, `go_espera`, `go_espera_vencida`, `go_preparados`, y las mismas con `genesio_`.
- Texto de `detalle` (plano, tablas con « | » para `partirDetalle`; un dato que contenga `|` se reemplaza por `/`):

```
Descartá los mails de despachos de días anteriores: todos los pedidos a preparar están en este.

DEPÓSITO GO — 2 a preparar

Pendientes de fechas anteriores (1)
Pedido | Pagado | Días | Productos | Cliente | Entrega
1. GM-AAA | 20/12 | 3 | 1× … (SKU) | Ana Pérez | Domicilio

Preparación del día (1)
Pedido | Pagado | Productos | Cliente | Entrega
1. GM-BBB | 23/12 | … | … | Sucursal

DEPÓSITO GENESIO — 10 a preparar (generá la etiqueta y mandásela a Genesio)
…mismas dos tablas…

Se liberan hoy: Go 0 · Genesio 4 (GM-CCC 09:30, GM-DDD 14:10, …)
Espera vencida sin liberar (revisar stock): Go 0 · Genesio 2 (GM-EEE, GM-FFF)

Preparados que Andreani todavía no retiró: Go 15 · Genesio 78
Genesio, 3 días o más (40)
Pedido | Tracking | Días | Productos
1. GM-GGG | 3600… | 15 | …
```

  - Título: `Despachos locales del DD/MM: N a preparar (Go X · Genesio Y)`.
  - Tabla vacía → la línea `Nada`. Bloques «3 días o más» sin filas se omiten. Fechas y horas en hora argentina (`America/Argentina/Buenos_Aires`).

- [ ] **Step 1: Tests que fallan.** Casos: separación anteriores/del día por `primerCorte` (`'2026-12-23'` con fecha `'2026-12-24'` → anteriores; `null` → del día); primer corte (todos `null`) → `anteriores` vacío y la tabla dice `Nada`; `tareaDespachos` devuelve `null` con 0 a preparar aunque haya preparados y espera vencida; título exacto `Despachos locales del 24/12: 3 a preparar (Go 1 · Genesio 2)`; `detalle.split('\n')[0]` es la primera línea exacta de Global Constraints; el encabezado de Genesio contiene `generá la etiqueta y mandásela a Genesio`; preparado de 2 días no se lista y el de 3 sí; `partirDetalle(detalle)` (de `lib/backlog-operaciones.ts`) devuelve bloques `tabla` cuyas filas tienen el mismo largo que su encabezado; un cliente `A | B` sale como `A / B`; mixto aparece en los dos bloques y `aPreparar` lo cuenta una vez.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar `armarCorte` y `tareaDespachos`.
- [ ] **Step 4:** Correr → pasa.
- [ ] **Step 5:** Commit `feat(envios): lista del corte diario de despachos locales`.

### Task 3: Datos — consulta a la réplica, migración e id de la tarea

**Files:**
- Modify: `lib/gocelular.ts` (junto a `fetchPedidosGomarketRaw`, ~línea 3618)
- Modify: `lib/backlog-server.ts`, `__tests__/backlog-server.test.ts`
- Create: `supabase/migrations/20261224_despachos_locales.sql`

**Interfaces:**
- Produces:
  - `fetchPedidosLocalesRawVivo(): Promise<PedidoLocalRaw[]>` (sin caché, para el cron; **lanza** si no hay pool o falla la consulta) y `fetchPedidosLocalesRaw` = la misma con `cachear(…, 'pedidos-locales', CINCO_MIN)`.
  - `crearTareaYAvisar(...)` devuelve además `id?: string` en los dos casos de éxito.
  - Tablas `despachos_locales` y `despachos_locales_cortes` con las columnas del spec (nombres exactos de la tabla del spec; `group_id text primary key`; `fecha date primary key`; `tarea_id uuid`; `items jsonb`, `conteo jsonb`).

- [ ] **Step 1:** Actualizar `__tests__/backlog-server.test.ts`: los `toEqual({ ok: true })` pasan a `toEqual({ ok: true, id: 'x' })`. Correr → falla.
- [ ] **Step 2:** En `crearTareaYAvisar` sumar `id: data.id` a los dos retornos de éxito. Correr → pasa. Verificar con `grep -rn "crearTareaYAvisar(" lib app` que ningún otro uso compara el resultado por igualdad.
- [ ] **Step 3:** Consulta. Misma base que `fetchPedidosGomarketRaw`, con `JOIN commerce_inventory_locations l ON l.id = g.location_id AND l.kind = 'local'` (grupo obligatorio), `o.paid_at IS NOT NULL`, más `o.hold_until::text AS "holdUntil"`, y los ítems como `jsonb_agg(jsonb_build_object('sku', COALESCE(s.sku, oi.sku_code), 'titulo', oi.title, 'cantidad', gi.quantity))` con `LEFT JOIN commerce_skus s ON s.id = oi.sku_id`. No trae DNI.
- [ ] **Step 4:** Verificar contra la réplica con un script temporal en el scratchpad (solo lectura, `node --env-file=.env.local`): la cantidad de filas por `groupStatus` coincide con `SELECT g.status, count(*) FROM commerce_fulfillment_groups g JOIN commerce_inventory_locations l ON l.id=g.location_id WHERE l.kind='local' …` y ningún ítem de los grupos abiertos queda sin SKU.
- [ ] **Step 5:** Escribir la migración: `create table if not exists` x2, `alter table … enable row level security` sin políticas, índice en `despachos_locales(estado)` y en `(primer_corte)`. Encabezado con el mismo estilo que `20261212_compras_importar_lista.sql`. **No aplicarla.**
- [ ] **Step 6:** `npx tsc --noEmit` limpio. Commit `feat(envios): consulta de pedidos locales, tablas de historial y id de la tarea del backlog`.

### Task 4: Corte diario (server + cron)

**Files:**
- Create: `lib/actions/despachos-locales.ts` (sin `'use server'`: lo llaman la página y la ruta, no el navegador)
- Create: `app/api/cron/despachos-locales/route.ts`
- Modify: `vercel.json`
- Test: `__tests__/despachos-locales-server.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3; `hoyArgentina` de `lib/fecha-ar.ts`; `createAdminClient`.
- Produces:

```ts
export async function leerSkusGenesio(): Promise<Set<string>>      // flujo_config, key like 'pedido_NP-%'
export async function leerFijados(): Promise<Map<string, { deposito: DepositoLocal; primerCorte: string | null }>>
export async function getLocales(): Promise<{ pedidos: PedidoLocal[]; error: string | null }>   // página: réplica cacheada; nunca lanza
export interface ResultadoCorte { fecha: string; aPreparar: number; sincronizados: number; tareaId: string | null; tareaCreada: boolean; yaExistia: boolean; cerradas: number; mailError: string | null; simulado: boolean; detalle: string | null }
export async function ejecutarCorte(opts?: { simular?: boolean; ahora?: Date }): Promise<ResultadoCorte>
export async function getHistorialLocales(q?: string): Promise<{ cortes: {...}[]; pedidos: {...}[] }>  // últimos 60 cortes; pedidos por order_number ilike, máx 100
```

- Tablas ausentes (la migración se aplica después del deploy): `leerFijados` devuelve un mapa vacío y `getHistorialLocales` devuelve listas vacías con `aviso: 'Faltan crear las tablas del historial'`; la pestaña funciona igual. `ejecutarCorte` sin `simular` sí falla con ese mensaje y no crea la tarea.
- Orden de `ejecutarCorte`:
  1. `fetchPedidosLocalesRawVivo()`; si lanza, **propaga** (no escribe nada).
  2. `armarLocales` con `leerSkusGenesio` y `leerFijados`.
  3. `armarCorte(pedidos, fecha)`.
  4. Si `simular`: devuelve conteos y `detalle` sin escribir nada.
  5. Upsert en `despachos_locales` por `group_id`: las filas nuevas llevan `deposito` e `items`; las existentes actualizan solo recorrido/estado (`tracking`, `tracking_at`, `despachado_at`, `entregado_at`, `cancelado_at`, `liberado_at`, `estado`, `actualizado_at`). `primer_corte = fecha` solo para los `a_preparar` que lo tienen nulo.
  6. Leer `despachos_locales_cortes` por `fecha`. Si existe con `tarea_id` → `yaExistia: true`, no crea tarea.
  7. Cerrar tareas viejas: `update backlog_operaciones set realizado_at = now()` donde `id` ∈ `tarea_id` de cortes con `fecha < hoy` y `realizado_at is null`.
  8. Si `tareaDespachos` no es null y no existía: `crearTareaYAvisar(titulo, detalle, 'durante_dia')`; guardar el corte con `tarea_id`, `conteo`, `detalle`, `mail_error`.
  9. Si es null: guardar el corte con `tarea_id` null.
- Ruta: copia el esquema de `app/api/cron/devoluciones/route.ts` (`dynamic = 'force-dynamic'`, `maxDuration = 60`, 401 sin el Bearer). `?simular=1` → `ejecutarCorte({ simular: true })`. Si `ejecutarCorte` lanza → `500 { ok: false, error }`. La respuesta de simulación no incluye `detalle` completo en logs.
- `vercel.json`: agregar `{ "path": "/api/cron/despachos-locales", "schedule": "0 3 * * *" }`.

- [ ] **Step 1: Tests que fallan** (mocks de `@/lib/supabase/admin`, `@/lib/gocelular`, `@/lib/backlog-server` al estilo de `__tests__/backlog-server.test.ts`, con un almacén en memoria por tabla):
  - Corte normal: crea 1 tarea, guarda el corte con su `tarea_id`, pone `primer_corte` a los a preparar.
  - Segunda corrida el mismo día: `yaExistia: true`, `crearTareaYAvisar` llamado 1 sola vez en total.
  - Día siguiente: la tarea de ayer sin realizar queda con `realizado_at`; un pedido que sigue a preparar conserva el `primer_corte` de ayer y sale en `anteriores`.
  - Fila ya existente con `deposito: 'go'`: el upsert no lo cambia aunque el SKU ahora sea de Genesio.
  - Nada a preparar: no llama a `crearTareaYAvisar`, guarda el corte con `tarea_id: null` y **igual** cierra la tarea vieja.
  - `fetchPedidosLocalesRawVivo` lanza: `ejecutarCorte` rechaza; ninguna escritura ni cierre.
  - `simular: true`: ninguna escritura, devuelve `detalle`.
  - Tabla `despachos_locales` inexistente (el select devuelve error): `leerFijados` → mapa vacío; `ejecutarCorte()` rechaza sin llamar a `crearTareaYAvisar`; `ejecutarCorte({ simular: true })` igual devuelve el detalle.
  - Mail falla (`crearTareaYAvisar` → `{ ok: true, id, mailError }`): el corte guarda `mail_error` y la tarea no se duplica al reintentar.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar el módulo, la ruta y el cron en `vercel.json`.
- [ ] **Step 4:** Correr → pasa.
- [ ] **Step 5:** Commit `feat(envios): corte diario de despachos locales con tarea para Yami`.

### Task 5: Pestaña «Warehouses locales»

**Files:**
- Create: `app/(admin)/compras/envios/LocalesTable.tsx` (cliente), `app/(admin)/compras/envios/HistorialLocales.tsx` (cliente, se carga al abrirlo)
- Create: `lib/actions/despachos-locales-historial.ts` (`'use server'`; envuelve `getHistorialLocales` con el mismo control de permiso que usa `lib/actions/warehouse-andreani.ts`)
- Modify: `app/(admin)/compras/envios/page.tsx`
- Test: `__tests__/locales-table.test.tsx`

**Interfaces:**
- Consumes: `getLocales`, `contarLocales`, `filtrarLocales`, `textoParaCopiar`, `LABEL_*` (Tasks 1 y 4).
- Produces: `<LocalesTable pedidos={PedidoLocal[]} error={string | null} ahoraISO={string} />`.

- `page.tsx`: nueva entrada `{ id: 'locales', base: 'Warehouses locales' }` justo después de `warehouse`; `getLocales()` se suma al `Promise.all` del set liviano con `t('getLocales', …)` y `.catch(() => ({ pedidos: [], error: 'No se pudieron leer los pedidos locales' }))`; `badges.locales` = cantidad `a_preparar` de `todos`; `case 'locales'` renderiza `<LocalesTable …/>` y debajo `<HistorialLocales />`.
- `LocalesTable`: chips de depósito (Todos / Go / Genesio) y de estado (A preparar / En espera / Preparado / Despachado) con su cantidad; por defecto Todos + A preparar. Columnas del spec; tracking enlaza a `https://www.andreani.com/envio/<tracking>`; un mixto muestra la etiqueta «Mixto»; «En espera» muestra «se libera DD/MM HH:mm» o «espera vencida». Botón «Copiar lista» → `navigator.clipboard.writeText(textoParaCopiar(filas))` con confirmación «Copiado». Con `error` muestra el aviso en vez de una tabla vacía. Estilos como `GomarketEnTab.tsx`.

- [ ] **Step 1: Tests que fallan** (Testing Library): por defecto solo se ven los a preparar; al elegir «Genesio» desaparece la fila de Go y el chip muestra su cantidad; un mixto aparece con Go y con Genesio; «Copiar lista» llama a `clipboard.writeText` con el texto de las filas visibles; con `error` se ve el mensaje y no «0 pedidos».
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar componentes y el cambio en `page.tsx`.
- [ ] **Step 4:** Correr → pasa. `npx vitest run` completo y `npx tsc --noEmit` limpios.
- [ ] **Step 5:** Commit `feat(envios): pestaña Warehouses locales con filtro por depósito y estado`.

### Task 6: Verificación contra datos reales

**Files:** ninguno del repo (scripts en el scratchpad).

- [ ] **Step 1:** Script de solo lectura que llama a la lógica real (`fetchPedidosLocalesRawVivo` + `leerSkusGenesio` + `armarLocales` + `armarCorte`) e imprime conteos por depósito y estado, y el `detalle` con los nombres de cliente tapados. Comparar con una consulta SQL directa a la réplica: sin tracking / con tracking sin retirar / en viaje / entregados deben coincidir.
- [ ] **Step 2:** `npm run build` sin errores.
- [ ] **Step 3:** Levantar la app local y abrir `/compras/envios?tab=locales`: los chips coinciden con el Step 1; el filtro Genesio y «Copiar lista» funcionan. El bloque Historial muestra el aviso de «faltan las tablas» sin romper la pestaña (las tablas todavía no existen).
- [ ] **Step 4:** Reportar a Emiliano los conteos y el texto de la tarea simulada, y pedirle el OK para: aplicar la migración en producción, mergear a `master` y desplegar (lo que prende el cron). No hacer ninguna de las tres sin ese OK.
