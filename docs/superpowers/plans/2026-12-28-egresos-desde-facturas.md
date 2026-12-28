# Egresos automáticos desde facturas de proveedor — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Al subir un comprobante a un pedido enviado del Gestor, el sistema lo lee y carga solo los egresos en `flujo_egresos`, en la fecha de pago y la columna (GOcelular / GOmarket) que corresponden.

**Architecture:** Tres módulos puros (`plazos`, `fechas-pago`, `decision`) concentran todas las reglas y se prueban sin base ni IA. Un módulo de lectura es el único que habla con Anthropic. Una server action orquesta lectura → decisión → escritura, y se engancha en `subirFacturaPedido` / `eliminarFacturaPedido`. Los egresos automáticos son filas comunes de `flujo_egresos` con `origen = 'comprobante'`, así el flujo de fondos no cambia su lectura.

**Tech Stack:** Next.js (App Router, server actions), Supabase (Postgres + Storage, `createAdminClient`), `@anthropic-ai/sdk`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-egresos-desde-facturas-design.md` — leerla antes de cada tarea.

## Global Constraints

- Subir una factura NUNCA falla por la lectura: cualquier error deja el archivo subido y el comprobante en `error_lectura`.
- El monto del egreso es el `total` leído del comprobante. **No se compara contra el importe del pedido.**
- La condición de pago sale del pedido, nunca del comprobante. La lectura no extrae condición ni vencimiento.
- Concepto del egreso: `pedido.plataforma === 'gomarket'` → `'GOmarket'`; si no → `'GOcelulares'`. `medio_de_pago: 'Transferencia'`, `cuotas: 1`.
- Tolerancia de montos parecidos: 2%. "Fecha cercana" del posible duplicado manual: ±10 días.
- Fechas siempre ISO `YYYY-MM-DD`; "hoy" es el día en Argentina (`America/Argentina/Buenos_Aires`).
- Solo comprobantes subidos desde el deploy. No hay backfill de facturas viejas.
- Migración idempotente y que solo AGREGA (estilo de `supabase/migrations/20261226_despacho_genesio.sql`). RLS habilitado sin políticas en la tabla nueva.
- Textos de UI y mensajes en español, en lenguaje de usuario (sin nombres de tablas ni estados internos).
- No aplicar la migración en producción ni deployar sin OK explícito de Emiliano (Tarea 9).
- Verde antes de cada commit: `npm test`. `npx tsc --noEmit` tiene 1 error previo en `__tests__/gocelular-prices.test.ts` y `npm run lint` errores previos en archivos ajenos: no deben sumarse nuevos.

## Review Focus

1. **Doble ejecución**: `procesarComprobante` corre dos veces para el mismo `factura_path` (reintento, doble click) → un solo comprobante y los mismos egresos. Test en Tarea 6.
2. **Lectura que devuelve basura**: JSON inválido, total negativo o cero, fecha imposible (`2026-13-40`), fecha futura lejana → `error_lectura` / para revisar, nunca un egreso. Tests en Tareas 4 y 5.
3. **Pedido que cambia después**: se borra la proforma cuando su factura ya heredó el egreso; se borra la factura que heredó → el egreso no queda huérfano ni duplicado. Test en Tarea 6.
4. **Proveedor incompleto**: sin CUIT (el control de CUIT no aplica) o sin `plazo_dias` en pedido a plazo (para revisar, con motivo claro). Tests en Tarea 4.
5. **Archivo que no es comprobante** (foto de un remito, imagen ilegible, PDF de varias facturas): tipo `otro` o confianza baja → para revisar. Test en Tarea 4.

---

### Task 1: Migración de datos

**Files:**
- Create: `supabase/migrations/20261228_egresos_desde_facturas.sql`
- Test: `__tests__/egresos-desde-facturas-migracion.test.ts`

**Interfaces:**
- Produces: tabla `pedido_comprobantes` y columnas nuevas, con estos nombres exactos:
  - `pedido_comprobantes(id uuid pk default gen_random_uuid(), pedido_id text not null, factura_path text not null unique, tipo text check in ('factura','proforma','nota_credito','otro'), numero text, cuit_emisor text, fecha_documento date, total numeric, moneda text, confianza numeric, estado text not null check in ('con_egreso','sin_egreso','para_revisar','error_lectura','reemplazada'), motivo_revision text, reemplaza_a uuid references pedido_comprobantes(id) on delete set null, lectura jsonb, created_at timestamptz default now(), updated_at timestamptz default now())`, índice por `pedido_id`.
  - `flujo_egresos`: `origen text not null default 'manual' check in ('manual','comprobante')`, `comprobante_id uuid references pedido_comprobantes(id) on delete cascade`, `tramo int`, `editado_manual boolean not null default false`; índice único `(comprobante_id, tramo) where comprobante_id is not null`.
  - `compras_proveedores.plazo_dias int[]`, completado desde `notas::jsonb ->> 'plazos'` con este mapa: `'30 días'→{30}`, `'60 días'→{60}`, `'90 días'→{90}`, `'30 y 60 días'→{30,60}`, `'30, 60 y 90 días'→{30,60,90}`, `'30, 60, 90 y 120 días'→{30,60,90,120}`. `notas` puede no ser JSON (texto libre viejo): esas filas quedan en NULL sin romper la migración.

- [ ] **Step 1:** Test que lee el archivo SQL y verifica: contiene `create table if not exists pedido_comprobantes`, `add column if not exists` para las cinco columnas, el índice único `(comprobante_id, tramo)`, `enable row level security`, y **no** contiene `drop ` ni `delete from`.
- [ ] **Step 2:** `npx vitest run __tests__/egresos-desde-facturas-migracion.test.ts` → FALLA (no existe el archivo).
- [ ] **Step 3:** Escribir la migración. Para el backfill de `plazo_dias`, filtrar las filas con `notas ~ '^\s*\{'` antes de castear a jsonb.
- [ ] **Step 4:** Test → PASA. No aplicar en ninguna base todavía.
- [ ] **Step 5:** Commit `feat(finanzas): migración de comprobantes de pedido y egresos con origen`.

### Task 2: Plazos y condición de pago (puro)

**Files:**
- Create: `lib/comprobantes/plazos.ts`
- Test: `__tests__/comprobantes-plazos.test.ts`

**Interfaces:**
- Produces:
  - `export type CondicionPago = 'contado' | 'plazo_proveedor'`
  - `export function plazoADias(texto: string | null | undefined): number[] | null` — parsea los seis textos de `PLAZOS_OPTIONS`; cualquier otro → `null`.
  - `export function textoDePlazo(dias: number[]): string` — inversa, para mostrar ("30 y 60 días").
  - `export function condicionDePedido(p: { condicionPago?: CondicionPago; items: { plazo: string }[] }): CondicionPago` — si el pedido trae `condicionPago` gana; si no, algún item con plazo `30 dias` (sin distinguir mayúsculas ni tilde) → `'plazo_proveedor'`; el resto → `'contado'`.

- [ ] **Step 1:** Tests: `plazoADias('30, 60 y 90 días')` = `[30,60,90]`; `plazoADias('Contado')` = `null`; `plazoADias(null)` = `null`; `textoDePlazo([30,60])` = `'30 y 60 días'`; `condicionDePedido` con items `['Contado','48hs']` = `'contado'`, con `['Contado','30 dias']` = `'plazo_proveedor'`, con `condicionPago: 'contado'` e items `['30 dias']` = `'contado'`, con items `[]` = `'contado'`.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** Correr → PASA.
- [ ] **Step 5:** Commit `feat(comprobantes): plazos en días y condición de pago del pedido`.

### Task 3: Fechas de pago (puro)

**Files:**
- Create: `lib/comprobantes/fechas-pago.ts`
- Modify: `lib/dias-habiles.ts` (exportar `esFeriado`, `sumarDias`; ampliar feriados)
- Test: `__tests__/comprobantes-fechas-pago.test.ts`, `__tests__/dias-habiles.test.ts`

**Interfaces:**
- Consumes: `CondicionPago` (Tarea 2).
- Produces:
  - En `lib/dias-habiles.ts`: `export function esFeriado(iso: string): boolean` (ya existe privada) y `export function sumarDias(iso: string, dias: number): string`. Sumar a `FERIADOS_FIJOS` los nacionales inamovibles: `03-24`, `05-25`, `06-20`, `07-09`, `12-08`, `12-25`. Los trasladables y puentes no se incluyen (un año sin dato se trata como hábil, según la spec). Verificar que `primerDiaHabil` sigue pasando sus tests.
  - `export interface TramoPago { fecha: string; proporcion: number }`
  - `export function fechasDePago(x: { condicion: CondicionPago; fechaDocumento: string; plazoDias: number[] | null; hoy: string }): TramoPago[] | null` — `null` solo cuando es a plazo y `plazoDias` es null o vacío.
  - `export function repartir(total: number, tramos: TramoPago[]): number[]` — montos a 2 decimales; la diferencia de redondeo va al último.
- Reglas (de la spec): contado = primer martes **estrictamente posterior** a `fechaDocumento`; si ese martes es anterior a `hoy`, primer martes estrictamente posterior a `hoy`; martes feriado → día siguiente no feriado ni fin de semana. A plazo = `fechaDocumento + n días` por cada `n`, con sábado/domingo → lunes (`aDiaHabilSiguiente`); proporciones iguales.

- [ ] **Step 1:** Tests con estas fechas (28/12/2026 es lunes; 29/12 y 05/01/2027 son martes):
  - contado, doc `2026-12-28`, hoy `2026-12-28` → `[{fecha:'2026-12-29', proporcion:1}]`
  - contado, doc `2026-12-29` (martes), hoy `2026-12-29` → `2027-01-05`
  - contado, doc `2026-12-02`, hoy `2026-12-28` (martes ya pasado) → `2026-12-29`
  - contado, doc `2026-12-02`, hoy `2026-12-29` (hoy es martes) → `2027-01-05`
  - contado, doc `2027-02-03`, hoy `2027-02-03` (martes 09/02/2027 es carnaval) → `2027-02-10`
  - plazo `[30,60]`, doc `2026-12-28` → `2027-01-27` y `2027-02-26`, proporción 0.5 cada uno
  - plazo `[30]`, doc `2026-12-04` (cae domingo 03/01) → `2027-01-04`
  - plazo con `plazoDias: null` → `null`; con `[]` → `null`
  - `repartir(1000.01, dos tramos de 0.5)` = `[500, 500.01]`; `repartir(100, tres tercios)` suma exactamente `100`.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** `npx vitest run __tests__/comprobantes-fechas-pago.test.ts __tests__/dias-habiles.test.ts` → PASA.
- [ ] **Step 5:** Commit `feat(comprobantes): fechas de pago por contado (martes) y a plazo`.

### Task 4: Decisión (puro)

**Files:**
- Create: `lib/comprobantes/decision.ts`
- Test: `__tests__/comprobantes-decision.test.ts`

**Interfaces:**
- Consumes: `fechasDePago`, `repartir`, `TramoPago` (Tarea 3); `CondicionPago` (Tarea 2).
- Produces:

```ts
export type TipoComprobante = 'factura' | 'proforma' | 'nota_credito' | 'otro'
export interface Lectura { tipo: TipoComprobante | null; numero: string | null; cuit_emisor: string | null; fecha_documento: string | null; total: number | null; moneda: string | null; confianza: number | null }
export interface ComprobantePrevio { id: string; pedido_id: string; tipo: TipoComprobante | null; numero: string | null; cuit_emisor: string | null; total: number | null; estado: string }
export interface EgresoManual { flujo_dia: string; concepto: string; monto: number }
export interface EgresoNuevo { flujo_dia: string; concepto: 'GOcelulares' | 'GOmarket'; monto: number; tramo: number }
export type Decision =
  | { accion: 'generar'; egresos: EgresoNuevo[] }
  | { accion: 'atar'; proformaId: string }
  | { accion: 'sin_egreso' }
  | { accion: 'revisar'; motivo: string }
export const CONFIANZA_MINIMA = 0.7
export const TOLERANCIA = 0.02
export const DIAS_DUPLICADO_MANUAL = 10
export function decidir(x: {
  lectura: Lectura
  condicion: CondicionPago
  plataforma: 'gocelular' | 'gomarket'
  cuitsProveedor: string[]          // vacío = sin CUIT cargado, no se controla
  plazoDias: number[] | null
  previos: ComprobantePrevio[]      // TODOS los comprobantes ya cargados con el mismo CUIT+tipo+número, más los del mismo pedido
  pedidoId: string
  egresosManuales: EgresoManual[]   // origen 'manual'
  hoy: string
}): Decision
export function normalizarCuit(c: string | null | undefined): string  // solo dígitos
```

- Orden de evaluación (el primero que aplique gana), con estos motivos textuales:
  1. `total` o `fecha_documento` null, fecha inválida, `total <= 0`, o fecha más de 60 días en el futuro respecto de `hoy` → revisar `'No se pudo leer la fecha o el importe del comprobante'`.
  2. `confianza` null o `< CONFIANZA_MINIMA` → revisar `'La lectura del comprobante no es confiable'`.
  3. `tipo` no es `factura` ni `proforma` → revisar `'No es una factura ni una proforma'`.
  4. `moneda` distinta de `ARS` (null se toma como ARS) → revisar `'El comprobante no está en pesos'`.
  5. `cuitsProveedor` no vacío y `normalizarCuit(cuit_emisor)` no está entre ellos → revisar `'El CUIT del comprobante no es el del proveedor del pedido'`.
  6. Existe un previo con mismo CUIT normalizado + tipo + número (número no null) y estado distinto de `error_lectura` → revisar `'Este comprobante ya está cargado'`.
  7. `tipo === 'proforma'` y condición `plazo_proveedor` → `sin_egreso`.
  8. `tipo === 'factura'`, condición `contado`, y en el mismo pedido hay proformas con estado `con_egreso`: si alguna tiene `total` dentro de ±2% → `atar` a esa (si hay varias, la de total más cercano); si ninguna → revisar `'El importe no coincide con ninguna proforma del pedido: ¿reemplaza a una proforma o es otro pago?'`.
  9. `fechasDePago(...)` devuelve null → revisar `'El proveedor no tiene el plazo de pago cargado'`.
  10. Para algún tramo existe un egreso manual del mismo concepto con monto dentro de ±2% del monto del tramo y `flujo_dia` a ±10 días → revisar `'Posible duplicado de un egreso cargado a mano'`.
  11. Si no → `generar` con un `EgresoNuevo` por tramo (`tramo` desde 1).

- [ ] **Step 1:** Un test por cada punto 1-11 (incluye: total `0`, fecha `'2026-13-40'`, tipo `'otro'`, moneda `'USD'`, proveedor sin CUIT que **no** frena, CUIT con guiones vs sin guiones que **sí** coincide, repetido en otro pedido, proforma a plazo, factura que ata a la proforma más cercana, factura de contado sin proformas que genera normal, plazo `[30,60]` que genera dos egresos con `tramo` 1 y 2, concepto `'GOmarket'` con plataforma gomarket). Un test extra: un pedido con dos facturas distintas a plazo genera egresos para las dos (no hay control contra el importe del pedido).
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** Correr → PASA.
- [ ] **Step 5:** Commit `feat(comprobantes): decisión de egresos, proformas y casos para revisar`.

### Task 5: Lectura con IA

**Files:**
- Create: `lib/comprobantes/lectura.ts`
- Test: `__tests__/comprobantes-lectura.test.ts`

**Interfaces:**
- Consumes: `Lectura`, `TipoComprobante` (Tarea 4).
- Produces:
  - `export function parsearLectura(texto: string): Lectura` — pura. Quita cercos ```` ```json ````, parsea, y sanea campo por campo: tipo fuera de la lista → `'otro'`; `total` no numérico → null; fecha que no matchea `^\d{4}-\d{2}-\d{2}$` → null; `moneda` en mayúsculas; `confianza` fuera de 0..1 → null. JSON inválido → todos los campos null.
  - `export async function leerComprobante(archivo: { bytes: Buffer; mimeType: string }): Promise<Lectura>` — mismo armado de bloque `document` (PDF) / `image` que `app/api/extraer-pago/route.ts`. Mime no soportado → tira error (lo captura la Tarea 6).
- Prompt: pedir **solo** JSON con `tipo` (factura | proforma | nota_credito | otro), `numero` (punto de venta y número, ej. `0003-00012345`), `cuit_emisor`, `fecha_documento` (fecha de emisión, YYYY-MM-DD), `total` (importe total a pagar, número), `moneda` (ARS | USD), `confianza` (0 a 1). Aclarar: es proforma si no tiene CAE o dice proforma/presupuesto/pedido; no extraer vencimiento ni condición de pago; si el archivo trae más de un comprobante, `tipo: 'otro'`.
- Modelo: constante `MODELO_LECTURA` en el archivo. Antes de fijarla, invocar la skill `claude-api` para elegir el modelo vigente con soporte de PDF (no copiar a ciegas el id de `extraer-pago`).

- [ ] **Step 1:** Tests de `parsearLectura`: JSON limpio; con cercos markdown; `'no es json'` → todo null; `total: "1.250.000,50"` (string) → null; `tipo: 'remito'` → `'otro'`; `fecha_documento: '28/12/2026'` → null; `confianza: 1.4` → null; `moneda: 'ars'` → `'ARS'`.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** Correr → PASA.
- [ ] **Step 5:** Commit `feat(comprobantes): lectura de facturas y proformas con IA`.

### Task 6: Aplicación — procesar, borrar y resolver

**Files:**
- Create: `lib/actions/comprobantes.ts` (`'use server'`)
- Modify: `lib/actions/compras.ts` (`subirFacturaPedido`, `eliminarFacturaPedido`, exportar `CUITS_EXTRA`), `lib/actions/finanzas.ts` (`editarEgreso`, `fetchEgresos`)
- Test: `__tests__/comprobantes-aplicacion.test.ts` (Supabase falso: seguir el patrón de `__tests__/compras-import-supabase-falso.test.ts`; `leerComprobante` mockeado)

**Interfaces:**
- Consumes: `decidir`, `Decision`, `Lectura` (Tarea 4); `leerComprobante` (Tarea 5); `condicionDePedido` (Tarea 2); `Pedido`, `guardarPedido`, `CUITS_EXTRA` de `lib/actions/compras.ts`.
- Produces:
  - `export async function procesarComprobante(pedidoId: string, facturaPath: string): Promise<{ estado: EstadoComprobante }>` — nunca tira. Si ya existe una fila con ese `factura_path` y estado distinto de `error_lectura`, devuelve su estado sin hacer nada. Descarga el archivo del bucket `facturas-pedidos`, lee, arma las entradas de `decidir` (previos = comprobantes del pedido + los que comparten CUIT/tipo/número; egresos manuales = `flujo_egresos` con `origen = 'manual'` de los conceptos `GOcelulares`/`GOmarket`; `cuitsProveedor` = `cuit` del proveedor + `CUITS_EXTRA`; `plazoDias` = `compras_proveedores.plazo_dias`; `hoy` en Argentina) y aplica:
    - `generar` → upsert comprobante `con_egreso` + insert de egresos (`origen: 'comprobante'`, `comprobante_id`, `tramo`, `medio_de_pago: 'Transferencia'`, `cuotas: 1`).
    - `atar` → comprobante de la factura `con_egreso` con `reemplaza_a = proformaId`; la proforma pasa a `reemplazada`; los egresos de la proforma pasan a `comprobante_id` de la factura y su `monto` se actualiza al total de la factura **solo si `editado_manual = false`**; `flujo_dia` no cambia.
    - `sin_egreso` → comprobante `sin_egreso`. `revisar` → `para_revisar` con `motivo_revision`.
    - cualquier excepción → comprobante `error_lectura` con `motivo_revision: 'No se pudo leer el archivo'`.
    - Al final `revalidatePath('/finanzas')` y `revalidatePath('/compras')`.
  - `export async function quitarComprobante(facturaPath: string): Promise<void>` — borra la fila (los egresos caen por cascada). Excepción: si es una proforma `reemplazada`, se borra sola (sus egresos ya son de la factura).
  - `export type EstadoComprobante = 'con_egreso' | 'sin_egreso' | 'para_revisar' | 'error_lectura' | 'reemplazada'`
  - `export interface ComprobanteVista { id: string; pedido_id: string; factura_path: string; tipo: string | null; numero: string | null; cuit_emisor: string | null; fecha_documento: string | null; total: number | null; estado: EstadoComprobante; motivo_revision: string | null; egresos: { flujo_dia: string; monto: number }[]; proveedorNombre: string; plataforma: 'gocelular' | 'gomarket' }`
  - `export async function getComprobantesDePedidos(pedidoIds: string[]): Promise<ComprobanteVista[]>`
  - `export async function getComprobantesParaRevisar(): Promise<ComprobanteVista[]>` — estados `para_revisar` y `error_lectura`.
  - `export async function resolverComprobante(id: string, x: { accion: 'generar' | 'atar' | 'sin_egreso'; proformaId?: string; correccion?: { tipo?: TipoComprobante; fecha_documento?: string; total?: number } }): Promise<{ ok: true } | { error: string }>` — exige `requierePermiso('finanzas', 'egresos', 'operar')`. `generar` recalcula fechas con `fechasDePago` usando los datos corregidos y **saltea los controles** de `decidir` (la persona ya decidió), salvo que falte fecha, total o plazo del proveedor → `{ error }` con el mismo texto de motivo.
- Cambios en archivos existentes:
  - `subirFacturaPedido`: después de `guardarPedido` exitoso, `await procesarComprobante(pedidoId, nueva.path)` dentro de `try/catch` que solo loguea. El resultado de la subida no cambia.
  - `eliminarFacturaPedido`: después de borrar del bucket, `await quitarComprobante(path)`.
  - `editarEgreso`: si la fila tiene `origen = 'comprobante'`, además setea `editado_manual = true`.
  - `fetchEgresos`: sumar `origen, comprobante_id` al select y al tipo devuelto.
  - La lectura corre dentro de la server action de subida: verificar que `app/(admin)/compras/gestor/page.tsx` exporte `maxDuration` ≥ 60; si no, agregarlo.

- [ ] **Step 1:** Tests:
  - factura a plazo `[30,60]` → 1 comprobante `con_egreso`, 2 egresos con `origen 'comprobante'`, tramos 1 y 2, concepto según plataforma.
  - **doble ejecución** con el mismo `facturaPath` → sigue habiendo 1 comprobante y 2 egresos.
  - proforma de contado → egreso; después factura con total +1% → sin egreso nuevo, el egreso existente cambia de `comprobante_id` y de `monto`, `flujo_dia` intacto, proforma `reemplazada`.
  - igual que el anterior pero con el egreso `editado_manual = true` → el `monto` no cambia.
  - `quitarComprobante` de una factura → sus egresos desaparecen; de una proforma `reemplazada` → el egreso sigue, colgado de la factura; de la factura que heredó → el egreso desaparece.
  - `leerComprobante` tira → comprobante `error_lectura`, 0 egresos, `procesarComprobante` no tira.
  - `error_lectura` y se vuelve a procesar con lectura buena → pasa a `con_egreso`.
  - `resolverComprobante` `generar` con `correccion.total` → egreso con el total corregido; sin permiso → rechaza.
  - `subirFacturaPedido` con `procesarComprobante` que tira → la subida devuelve ok igual.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** `npm test` → PASA todo.
- [ ] **Step 5:** Commit `feat(comprobantes): egresos automáticos al subir la factura del pedido`.

### Task 7: Condición de pago en el pedido y plazo en días del proveedor

**Files:**
- Modify: `lib/actions/compras.ts` (`Pedido`, `ProveedorInput`, `agregarProveedor`, `editarProveedor`), `app/(admin)/compras/proveedores/ProveedoresClient.tsx`, `app/(admin)/compras/gestor/GestorClient.tsx`, `lib/compras-import/borrador-gestor.ts`, `app/(admin)/compras/modelos/ModelosClient.tsx`
- Test: ampliar `__tests__/comprobantes-plazos.test.ts`; los tests existentes de `compras-import-*` deben seguir pasando.

**Interfaces:**
- Consumes: `CondicionPago`, `plazoADias`, `textoDePlazo`, `condicionDePedido` (Tarea 2).
- Produces:
  - `Pedido.condicionPago?: CondicionPago`.
  - `ProveedorInput.plazo_dias?: number[] | null`; `agregarProveedor` / `editarProveedor` lo guardan. `ProveedoresClient` lo calcula con `plazoADias(plazos)` al guardar (el texto en `notas` se sigue escribiendo igual).
  - Gestor, armado del pedido: por cada nota (grupo proveedor|plataforma) un selector con dos opciones, `Contado` y `Plazo del proveedor (<textoDePlazo>)`. Valor inicial: `condicionDePedido` sobre los items del grupo. Si el proveedor no tiene `plazo_dias`, la segunda opción se muestra como `Plazo del proveedor (sin cargar)` y sigue siendo elegible. Se guarda en `pedido.condicionPago` al generar la nota y al editar un pedido existente. `item.plazo` se sigue guardando: `'Contado'` o el texto del plazo del proveedor.
  - `borrador-gestor.ts`: el pedido importado lleva `condicionPago` derivada con `condicionDePedido` del plazo por defecto.
  - `ModelosClient.tsx`: `PLAZOS` queda en `['Contado', '30 dias']` para elecciones nuevas; un precio que ya tenga un plazo corto guardado lo sigue mostrando.

- [ ] **Step 1:** Tests: `condicionDePedido` con `condicionPago: 'plazo_proveedor'` e items `['Contado']` = `'plazo_proveedor'`; test de `borrador-gestor` que el pedido armado trae `condicionPago`.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar. **Step 4:** `npm test && npx tsc --noEmit` → sin errores nuevos.
- [ ] **Step 5:** Commit `feat(compras): condición de pago por pedido y plazo del proveedor en días`.

### Task 8: Pantallas — estado por factura y comprobantes para revisar

**Files:**
- Create: `app/(admin)/finanzas/ComprobantesParaRevisar.tsx`, `lib/comprobantes/vista.ts`
- Modify: `app/(admin)/compras/gestor/page.tsx`, `app/(admin)/compras/gestor/GestorClient.tsx` (bloque de facturas, ~línea 1803), `app/(admin)/finanzas/page.tsx`, `app/(admin)/finanzas/FlujoTab.tsx`, `app/(admin)/finanzas/FinanzasManual.tsx`
- Test: `__tests__/comprobantes-vista.test.ts`

**Interfaces:**
- Consumes: `ComprobanteVista`, `getComprobantesDePedidos`, `getComprobantesParaRevisar`, `resolverComprobante` (Tarea 6).
- Produces: `export function textoEstado(c: ComprobanteVista): string` en `lib/comprobantes/vista.ts`, con estos textos exactos:
  - `con_egreso` un tramo → `Egreso cargado · <dd/mm> · <monto>`; varios → `Egresos cargados · <n> pagos desde <dd/mm>`
  - `sin_egreso` → `Sin egreso (proforma a plazo)`; si fue marcado a mano → `Sin egreso`
  - `reemplazada` → `Reemplazada por su factura`
  - `para_revisar` → `Para revisar: <motivo_revision>`
  - `error_lectura` → `No se pudo leer: cargá los datos a mano`
- Gestor: al lado de cada factura del pedido, `textoEstado` de su comprobante (nada si la factura es anterior al cambio y no tiene fila).
- Finanzas › Flujo: si `getComprobantesParaRevisar()` trae filas y el usuario puede operar egresos, aviso `N comprobantes para revisar` que despliega `ComprobantesParaRevisar`: por fila, pedido, proveedor, tipo y número, fecha, importe, motivo, link para abrir el archivo (`getFacturaPedidoUrl`), campos editables de tipo/fecha/importe y los botones `Cargar egreso`, `Atar a proforma` (solo si el pedido tiene proformas con egreso), `Sin egreso`. Errores de `resolverComprobante` se muestran en la fila.
- `FinanzasManual`: los egresos con `origen === 'comprobante'` llevan la etiqueta `Factura`.

- [ ] **Step 1:** Tests de `textoEstado` para los seis textos.
- [ ] **Step 2:** Correr → FALLA. **Step 3:** Implementar helper y pantallas siguiendo los componentes y clases que ya usan `FinanzasActions.tsx` y el bloque de facturas del Gestor. **Step 4:** `npm test && npx tsc --noEmit && npm run lint` → sin errores nuevos.
- [ ] **Step 5:** Commit `feat(finanzas): comprobantes para revisar y estado del egreso por factura`.

### Task 9: Verificación y salida

- [ ] **Step 1:** `npm test`, `npx tsc --noEmit`, `npm run lint` → sin errores nuevos respecto de master. Pegar los totales.
- [ ] **Step 2:** Revisión de la rama completa con el agente `revisor-codigo` contra la spec y el Review Focus; corregir lo que encuentre.
- [ ] **Step 3:** La migración va ANTES del deploy (el código nuevo lee columnas que hoy no existen). **Pedir OK a Emiliano** para aplicar la migración en producción. Aplicarla (`scripts/run-migration.sh`) y verificar con un SELECT que `pedido_comprobantes` existe y cuántos proveedores quedaron con `plazo_dias` y cuántos sin (listar los que quedaron sin, para que los complete).
- [ ] **Step 4:** **Pedir OK a Emiliano** para merge a master, push y `vercel deploy --prod` (el push no deploya solo).
- [ ] **Step 5:** Prueba en producción con Emiliano: un pedido de contado (proforma y luego factura) y uno a plazo partido; verificar los egresos en las columnas GOcelular y GOmarket del flujo y borrar los de prueba eliminando el comprobante.
