# GOmarket como tercera unidad de negocio — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que GOmarket (client GOcuotas `7110111`) sea una unidad propia en 360: sus cuotas en los ingresos del flujo, sus pedidos en Envíos dentro de la pestaña Warehouse Andreani (en cola / piqueados / expedidos, con píldoras Total / GOcelular / GOmarket) y elegible por separado en Cosechas e indicadores.

**Architecture:** La clasificación en tres unidades (GOcelular propio / GOmarket / terceros) vive solo en `lib/client-ids.ts` y todos los filtros "terceros por exclusión" pasan por ahí. Lo operativo de GOmarket se lee de las tablas `commerce_*` de la réplica de GOcelular con un módulo puro nuevo (`lib/envios-gomarket.ts`) que arma etapas y marcas. Lo financiero entra por el filtro de clientes: ingresos desde GOcuotas directa (ya), indicadores y cosechas desde la réplica cuando Pedro sincronice el client.

**Tech Stack:** Next.js (App Router, server components + server actions), TypeScript, `pg` contra réplica GOcelular y GOcuotas directa (solo lectura), Supabase, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-gomarket-unidad-negocio-design.md`

## Global Constraints

- Client ID de GOmarket: `'7110111'`. Propios GOcelular: `'2026134'`, `'2461631'` (no cambian).
- Ids internos de canal: `total`, `propia`, `gomarket`, `terceros`. Etiquetas visibles: **Total / GOcelular / GOmarket / GOcelular3ros**.
- Bases de GOcelular y GOcuotas: solo `SELECT`. Nada de DDL ni escrituras.
- Base directa de GOcuotas: toda query filtra por lista explícita de clients (universo). Pool máx 3: no agregar una segunda pasada de la query de ingresos.
- Envíos carga por pestaña: lo nuevo solo se fetchea en su pestaña, más lo mínimo para badges y buscador.
- **No se crea ninguna pestaña nueva en Envíos**: GOmarket va dentro de Warehouse Andreani (pedido de Emiliano 11/12/2026) y como bloque en Alertas / Demoras / Arrepentimientos.
- El informe diario usa `getWarehouseReport` y no debe cambiar: el default del parámetro nuevo es `'gocelular'`.
- Las filas GOmarket en Envíos son de solo lectura (sin botones de anular / cancelar / acción Andreani).
- No tocar las listas legacy (`SQL_IDS_TODOS`), ni Inventario / Stock / Lista de precios / compras.
- Trabajar en la rama `feat/gomarket-unidad` (la repo está en `master`). Commit por tarea.
- Antes de cada deploy: `npm test`, `npx tsc --noEmit` y `npm run lint` limpios. **Cada deploy (`npx vercel deploy --prod --yes`) requiere el OK explícito de Emiliano.**
- Orden obligatorio: el Deploy 1 sale antes de que Pedro active la sincronización del client en la réplica.

## Review Focus

1. Client id numérico (`7110111` como number, viene así de GOcuotas directa) → `unidadDeClient` debe clasificarlo igual que el string. (Test en Task 1.)
2. Orden GOmarket paga sin grupo de despacho → no se pierde: aparece con la etapa que surge del estado de la orden. (Test en Task 7.)
3. Estado de grupo que el mapeo no conoce → etapa `otro` con el estado crudo, nunca excepción ni fila oculta. (Test en Task 7.)
4. Sin cuotas GOmarket (lista vacía o falla del pool) → el flujo `total`/`propia`/`terceros` da igual que hoy y `gomarket` sale con el calendario en cero. (Test en Task 4.)
5. Valores viejos o inválidos: cosecha guardada con canal `propia` sigue siendo válida; un `negocio` inválido en el reporte de warehouse cae en `total`; combinar con un reporte GOmarket vacío no altera los números de GOcelular. (Tests en Task 12 y Task 9.)

---

## Etapa 1A — Deploy protector (clasificación + anti doble conteo)

### Task 1: Tres unidades en `lib/client-ids.ts`

**Files:**
- Modify: `lib/client-ids.ts`
- Test: `__tests__/client-ids.test.ts`

**Interfaces:**
- Produces:
  - `export const CLIENT_IDS_GOMARKET: string[]` = `[CLIENT_ID_GOMARKET]`
  - `export const CLIENT_IDS_NUESTROS: string[]` = propios + GOmarket
  - `export const SQL_IDS_NUESTROS: string` (ids entre comillas simples, separados por `, `)
  - `export const CLIENTES_TERCEROS: FiltroClientes` = `{ notIn: CLIENT_IDS_NUESTROS }`
  - `export type Unidad = 'gocelular' | 'gomarket' | 'terceros'`
  - `export function unidadDeClient(clientId: string | number | null | undefined): Unidad`
  - `export function esTercero(clientId: string | number | null | undefined): boolean`

- [ ] **Step 1: Tests que fallan** — en `__tests__/client-ids.test.ts`, actualizar el test existente de terceros y agregar:

```ts
it('terceros = NOT IN nuestros (propios + GOmarket)', () => {
  expect(sqlCondicionClientes(CLIENTES_TERCEROS, 'o.client_id::text'))
    .toBe("o.client_id::text NOT IN ('2026134', '2461631', '7110111')")
})
describe('unidadDeClient', () => {
  it('clasifica las tres unidades, con id string o numérico', () => {
    expect(unidadDeClient('2026134')).toBe('gocelular')
    expect(unidadDeClient('2461631')).toBe('gocelular')
    expect(unidadDeClient('7110111')).toBe('gomarket')
    expect(unidadDeClient(7110111)).toBe('gomarket')
    expect(unidadDeClient('6033574')).toBe('terceros')
    expect(unidadDeClient(null)).toBe('terceros')
  })
  it('esTercero es falso para propios y GOmarket', () => {
    expect(esTercero('7110111')).toBe(false)
    expect(esTercero('2026134')).toBe(false)
    expect(esTercero('1')).toBe(true)
  })
})
it('SQL_IDS_NUESTROS', () => {
  expect(SQL_IDS_NUESTROS).toBe("'2026134', '2461631', '7110111'")
})
```

- [ ] **Step 2:** `npx vitest run __tests__/client-ids.test.ts` → FALLA (exports inexistentes).
- [ ] **Step 3: Implementar** los exports del bloque Interfaces. Reemplazar el comentario "sumarlo a propios es una decisión pendiente" por la regla nueva (tres unidades, decisión de Emiliano 11/12/2026). `CLIENT_IDS_PROPIOS` y `SQL_IDS_PROPIOS` no cambian de valor.
- [ ] **Step 4:** `npx vitest run __tests__/client-ids.test.ts` → PASA.
- [ ] **Step 5: Commit** `feat(client-ids): GOmarket como tercera unidad (propios / gomarket / terceros)`

### Task 2: Migrar todos los "terceros por exclusión"

**Files (Modify):**
- `lib/gocelular.ts` — los 7 `NOT IN (${SQL_IDS_PROPIOS})` (hoy ~líneas 2538, 2549, 2616, 2690, 2725, 3026, 3094) → `SQL_IDS_NUESTROS`; `esTercero: !CLIENT_IDS_PROPIOS.includes(r.client_id)` (~2803) → `esTercero(r.client_id)`.
- `lib/actions/finanzas.ts` — `resolverFiltro`: el merchant elegido no puede ser de `CLIENT_IDS_NUESTROS`; `fetchFlujoDeFondosPorCanal`: `tercerosIds = universo.filter(esTercero)`.
- `lib/actions/proyecciones.ts:247`, `lib/actions/partner-samsung.ts:42` — `{ notIn: CLIENT_IDS_PROPIOS }` → `CLIENTES_TERCEROS`.
- `lib/actions/crm-terceros.ts:213,288` — `excl` arma con `CLIENT_IDS_NUESTROS`.
- `lib/actions/resultado-terceros.ts:154`, `lib/segmentos.ts:161,462,490`, `lib/actions/simulador-datos.ts:33` — exclusión con nuestros.
- `lib/actions/upselling.ts:113-114`, `lib/ventas-dia.ts:46`, `app/share/terceros/page.tsx:58`, `app/(admin)/dashboard/terceros/page.tsx:26` — `CLIENT_IDS_PROPIOS.includes` usado para decidir "es tercero" → `esTercero` / `unidadDeClient`.
- `app/(admin)/dashboard/VentasHistoricasChart.tsx:15,35` — borrar la constante duplicada; importar `CLIENT_IDS_PROPIOS` de `@/lib/client-ids`.
- `lib/celia/contexto.ts:12` — la regla pasa a: propias GOcelular `('2026134','2461631')`, GOmarket `'7110111'`, terceros = el resto.
- Test: `__tests__/ventas-dia.test.ts`, `__tests__/segmentos.test.ts` (ajustar expectativas si fijan el `NOT IN`).

**Interfaces:**
- Consumes: Task 1 (`CLIENTES_TERCEROS`, `CLIENT_IDS_NUESTROS`, `SQL_IDS_NUESTROS`, `esTercero`, `unidadDeClient`).

Regla para decidir cada ocurrencia: si el código pregunta "¿es propio GOcelular?" queda con `CLIENT_IDS_PROPIOS`; si pregunta "¿es un merchant de terceros?" pasa a la definición nueva. Los usos de `CLIENT_IDS_PROPIOS` como filtro positivo de venta propia (`IN (${SQL_IDS_PROPIOS})`, `fetchPDIndicadores(CLIENT_IDS_PROPIOS)`, `resultado.ts`) NO se tocan.

- [ ] **Step 1: Test que falla** — en `__tests__/ventas-dia.test.ts`, una venta con `client_id: '7110111'` en la entrada de `resumenVentasDia` no suma a `terceros`:

```ts
it('una fila de réplica con el client GOmarket no cuenta como terceros', () => {
  const r = resumenVentasDia([{ store_name: 'GOmarket', client_id: '7110111', ventas: 3, monto: 300 }], [], [])
  expect(r.hoy.terceros.ventas).toBe(0)
})
```

- [ ] **Step 2:** `npx vitest run __tests__/ventas-dia.test.ts` → FALLA.
- [ ] **Step 3: Implementar** los reemplazos de la lista. En `lib/ventas-dia.ts`, una fila de réplica con client GOmarket se descarta (sus ventas entran por el parámetro `gomarket`, que viene de `commerce_orders`).
- [ ] **Step 4: Verificar que no queda ninguna exclusión vieja:**

Run: `grep -rn "NOT IN (\${SQL_IDS_PROPIOS})\|notIn: CLIENT_IDS_PROPIOS\|!CLIENT_IDS_PROPIOS.includes\|!(CLIENT_IDS_PROPIOS" app lib components`
Expected: sin resultados.

- [ ] **Step 5:** `npm test && npx tsc --noEmit` → todo verde.
- [ ] **Step 6: Commit** `refactor(canales): terceros excluye también a GOmarket en todos los consumidores`

### Task 3: Anti doble conteo de ventas en la réplica

**Files:**
- Modify: `lib/gocelular.ts` — `fetchVentasHoy` (~129), `fetchVentasUlt30d` (~159), `fetchVentasHistoricasLive` (~1085, la query de `gocuotas_orders`), ventas por tienda diarias (~1535), y la de ~744 (ventas mensuales por tienda).
- Test: `__tests__/client-ids.test.ts`

**Interfaces:**
- Produces: `export const SQL_SIN_GOMARKET = (col: string) => string` en `lib/client-ids.ts` → devuelve `` `${col} <> '7110111'` `` (col ya casteada a text por el caller).

- [ ] **Step 1: Test** `expect(SQL_SIN_GOMARKET('o.client_id::text')).toBe("o.client_id::text <> '7110111'")` → corre y FALLA.
- [ ] **Step 2: Implementar** el helper y agregar `AND ${SQL_SIN_GOMARKET('<alias>.client_id::text')}` en las cinco queries. Comentario en cada una: las ventas GOmarket salen de `commerce_orders`; sin esto se duplican cuando la réplica sincronice el client.
- [ ] **Step 3:** `npm test && npx tsc --noEmit && npm run lint` → verde.
- [ ] **Step 4: Commit** `fix(ventas): la réplica excluye el client GOmarket donde ya se suma commerce_orders`

### Checkpoint — Deploy 1

- [ ] Pedir OK a Emiliano y deployar. Verificar en producción que Dashboard, `/dashboard/terceros` y `/finanzas` muestran los mismos números que antes del deploy (GOmarket todavía no está en la réplica: no debe cambiar nada).

---

## Etapa 1B — Ingresos de GOmarket en el flujo de fondos

### Task 4: Variante `gomarket` en `armarFlujoPorCanal` (lógica pura)

**Files:**
- Modify: `lib/flujo-canal.ts`
- Test: `__tests__/flujo-canal.test.ts`

**Interfaces:**
- Produces:
  - `FuentesFlujo.incomeGomarket: IncomeRow[]` (campo nuevo, obligatorio)
  - `FlujoPorCanal = { total; propia; gomarket; terceros }` (cada uno `FlujoDiario[]`)
  - Regla de egresos: los de columna `out_descartables` (compras GOmarket) van a `total` y `gomarket`; salen de `propia`.

- [ ] **Step 1: Tests que fallan** (usar el helper de fuentes que ya tiene el archivo de test, agregando `incomeGomarket`):

```ts
it('gomarket lleva solo sus cuotas y el egreso de compras GOmarket', () => {
  const r = armarFlujoPorCanal(fuentes({
    incomeGomarket: [{ cash_date: '2026-12-15', in_adelantado: 0, in_en_termino: 100, in_atrasado: 0, in_pendiente: 0, in_vencida: 0 }],
    egresos: [
      { cash_date: '2026-12-15', column: 'out_descartables', amount: -40 },
      { cash_date: '2026-12-15', column: 'out_celulares', amount: -70 },
    ],
  }))
  const gm = r.gomarket.find(d => d.cash_date === '2026-12-15')!
  expect(gm.in_en_termino).toBe(100)
  expect(gm.out_descartables).toBe(-40)
  expect(gm.out_celulares).toBe(0)
  const propia = r.propia.find(d => d.cash_date === '2026-12-15')!
  expect(propia.out_descartables).toBe(0)
  expect(propia.out_celulares).toBe(-70)
  const total = r.total.find(d => d.cash_date === '2026-12-15')!
  expect(total.in_en_termino).toBe(100)
  expect(total.out_descartables).toBe(-40)
})
it('sin cuotas GOmarket: total/propia/terceros no cambian y gomarket queda en cero', () => {
  const base = fuentes({})
  const r = armarFlujoPorCanal({ ...base, incomeGomarket: [] })
  expect(r.gomarket.every(d => d.in_en_termino === 0 && d.net_flow === 0)).toBe(true)
})
```

(Usar el signo de `amount` que ya usan los tests existentes del archivo para egresos.)

- [ ] **Step 2:** `npx vitest run __tests__/flujo-canal.test.ts` → FALLA.
- [ ] **Step 3: Implementar.** `total.income` = propia + gomarket + terceros. `gomarket` sin asistencias, mayoristas, proyección ni V3. Actualizar el comentario de cabecera del archivo con las cuatro variantes.
- [ ] **Step 4:** `npx vitest run __tests__/flujo-canal.test.ts` → PASA (incluidos los 5 tests previos).
- [ ] **Step 5: Commit** `feat(flujo): variante gomarket en el flujo por canal`

### Task 5: Cuotas GOmarket desde GOcuotas directa

**Files:**
- Modify: `lib/actions/finanzas.ts` (`fetchClientIdsUniverso`, `fetchIncomePorCanalFromGocuotas`, `fetchFlujoDeFondosPorCanal`)
- Modify: `app/(admin)/finanzas/page.tsx` (`FLUJO_VACIO` con `gomarket: []`)

**Interfaces:**
- Consumes: Task 1 (`CLIENT_ID_GOMARKET`, `esTercero`), Task 4 (`FuentesFlujo.incomeGomarket`).
- Produces: `fetchIncomePorCanalFromGocuotas(universo: string[]): Promise<{ propia: IncomeRow[]; gomarket: IncomeRow[]; terceros: IncomeRow[] }>`

- [ ] **Step 1:** `fetchClientIdsUniverso` arranca el `Set` con `CLIENT_IDS_NUESTROS` (también en el fallback sin pool).
- [ ] **Step 2:** En la query de ingresos reemplazar la columna `es_propio` por `unidad`:
  `CASE WHEN o.client_id IN (<propios>) THEN 'gocelular' WHEN o.client_id = <gomarket> THEN 'gomarket' ELSE 'terceros' END AS unidad` — sigue siendo UNA pasada, `GROUP BY 1, 2`, mismos parámetros posicionales + uno para GOmarket. Repartir las filas en las tres listas por `unidad`.
- [ ] **Step 3:** `fetchFlujoDeFondosPorCanal` pasa `incomeGomarket` a `armarFlujoPorCanal`; `tercerosIds` ya excluye GOmarket (Task 2).
- [ ] **Step 4:** `npx tsc --noEmit && npm test` → verde.
- [ ] **Step 5: Verificación con datos reales** (solo lectura, script temporal fuera de la repo o `next dev` + `/finanzas`): la suma de `in_*` de la variante `gomarket` (cobrado + pendiente + vencida) debe dar ≈ **$82,96M** al corte 11/12/2026 (crece con ventas nuevas); `propia` y `terceros` iguales a producción.
- [ ] **Step 6: Commit** `feat(finanzas): las cuotas GOmarket entran a los ingresos del flujo`

### Task 6: Píldoras Total / GOcelular / GOmarket / GOcelular3ros en el Flujo

**Files:**
- Modify: `app/(admin)/finanzas/CanalPills.tsx`, `app/(admin)/finanzas/FlujoTab.tsx`, `app/(admin)/finanzas/page.tsx`, `app/(admin)/finanzas/CosechasTab.tsx` (`LABELS_CANAL`), `app/(admin)/dashboard/SegmentosClientes.tsx` (etiquetas de sus píldoras)

**Interfaces:**
- Produces:
  - `export type Canal = 'total' | 'propia' | 'gomarket' | 'terceros'`
  - `export const LABEL_CANAL: Record<Canal, string>` = `{ total: 'Total', propia: 'GOcelular', gomarket: 'GOmarket', terceros: 'GOcelular3ros' }`
  - `CanalPills` props: `{ canal: Canal; onChange: (c: Canal) => void; opciones?: Canal[] }` — default `['total', 'propia', 'terceros']` (PD/DPD/Vintage/Cosechas siguen con tres hasta la Etapa 3); `FlujoTab` pasa las cuatro.
  - `FlujoTab` prop `canales: Record<Canal, CanalFlujo>`.

- [ ] **Step 1:** Implementar tipos, `LABEL_CANAL` y la prop `opciones`. Todo lugar que muestre el nombre del canal usa `LABEL_CANAL` (incluye `LABELS_CANAL` de `CosechasTab` y las píldoras de `SegmentosClientes`). Los títulos de tarjetas de `ProductosTab` y `SimuladorTab` no se tocan.
- [ ] **Step 2:** `page.tsx` arma `canales.gomarket = { flujo: flujoPorCanal.gomarket, stats: CUOTAS_VACIO }`. En `FlujoTab`, `NOTA_CANAL.gomarket` = "Cuotas de GOmarket (GOcuotas) y egresos de compras GOmarket. El estado de cuotas va a estar disponible cuando GOmarket se sincronice en la réplica."; `NOTA_CANAL.propia` aclara que ya no incluye las compras GOmarket.
- [ ] **Step 3:** `npx tsc --noEmit && npm run lint && npm test` → verde.
- [ ] **Step 4: Verificación manual** con `npm run dev` en `/finanzas` → pestaña Flujo: cuatro píldoras con los nombres exactos; GOmarket muestra ingresos desde el 2/12/2026; Total = suma de las otras tres en un día de control.
- [ ] **Step 5: Commit** `feat(finanzas): píldora GOmarket en el flujo y canal terceros renombrado a GOcelular3ros`

### Checkpoint — Deploy 2

- [ ] OK de Emiliano → deploy → comprobar en producción el total de ingresos GOmarket y que `/finanzas` carga en el tiempo habitual (la query de ingresos no debe sumar una segunda pasada).

---

## Etapa 2 — Envíos (dentro de la pestaña Warehouse Andreani; sin pestaña nueva)

### Task 7: `lib/envios-gomarket.ts` (lógica pura de etapas y marcas)

**Files:**
- Create: `lib/envios-gomarket.ts`
- Test: `__tests__/envios-gomarket.test.ts`

**Interfaces:**
- Consumes: `horasHabilesEntre`, `HORAS_DEMORA_PREPARACION` de `@/lib/demoras-preparacion`; `UMBRAL_DIAS` de `@/lib/demoras`.
- Produces:

```ts
export type EtapaGomarket =
  | 'en_espera' | 'en_cola' | 'aceptado' | 'picking' | 'expedido'
  | 'en_transito' | 'entregado' | 'cancelado' | 'otro'
export const ETAPAS_EMBUDO: EtapaGomarket[] // las 7 primeras, en ese orden
export const LABEL_ETAPA: Record<EtapaGomarket, string>
// 'En espera' | 'En cola' | 'Aceptado' | 'Picking' | 'Expedido' | 'En tránsito' | 'Entregado' | 'Cancelado' | 'Otro'

export interface PedidoGomarketRaw {
  orderNumber: string; orderStatus: string; attentionPreviousStatus: string | null
  attentionReason: string | null
  clienteNombre: string | null; clienteDni: string | null; clienteTelefono: string | null
  deliveryType: string | null            // 'home' | 'branch'
  paidAt: string; holdReleasedAt: string | null
  gocuotasOrderId: string | null
  withdrawalRequestedAt: string | null; withdrawalClearedAt: string | null
  groupId: string | null; groupStatus: string | null; resendCount: number
  deposito: string | null                // commerce_inventory_locations.kind
  ordenWh: string | null; tracking: string | null
  sentAt: string | null; acceptedAt: string | null; pickingAt: string | null
  expedidoAt: string | null; admittedAt: string | null; deliveredAt: string | null
  productos: string | null               // "2× JBL Go 5 · 1× Funda"
  items: { titulo: string; cantidad: number }[]
}

export interface PedidoGomarket {
  orderNumber: string; groupId: string | null
  cliente: string; dni: string | null; telefono: string | null
  productos: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  deposito: 'Andreani' | 'Local' | '—'
  etapa: EtapaGomarket; estadoCrudo: string | null
  etapaDesde: string                     // ISO del hito que abrió la etapa
  tracking: string | null; ordenWh: string | null; reenvios: number
  requiereAtencion: boolean; razonAtencion: string | null
  demoraPreparacion: boolean; horasHabilesPreparacion: number
  demoraEntrega: boolean; diasEnViaje: number
  arrepentimiento: 'pendiente' | 'resuelto' | null
  paidAt: string; gocuotasOrderId: string | null
}

export function etapaDe(r: PedidoGomarketRaw): EtapaGomarket
export function armarPedidosGomarket(rows: PedidoGomarketRaw[], ahoraISO: string): PedidoGomarket[]
export function contarPorEtapa(pedidos: PedidoGomarket[]): Record<EtapaGomarket, number>
```

Reglas que el código no puede deducir solo:
- `etapaDe`, en este orden de precedencia: orden o grupo `cancelled` → `cancelado`; `deliveredAt` o grupo `delivered` → `entregado`; `admittedAt` → `en_transito`; `expedidoAt` → `expedido`; grupo `in_transit` → `en_transito`; `picking` → `picking`; `accepted` → `aceptado`; grupo `queued` o sin grupo: si (`orderStatus` o `attentionPreviousStatus`) es `paid_on_hold` y `holdReleasedAt` es null → `en_espera`, si no → `en_cola`; cualquier otro estado → `otro`.
- `etapaDesde`: el timestamp del hito de la etapa; para `en_espera` `paidAt`; para `en_cola` `holdReleasedAt ?? paidAt`.
- `requiereAtencion`: `orderStatus === 'requires_attention'`.
- `demoraPreparacion`: etapa `en_cola` o `aceptado` y horas hábiles desde `etapaDesde` ≥ 48. (`en_espera` nunca es demora.)
- `demoraEntrega`: etapa `expedido` o `en_transito` y días desde `expedidoAt ?? admittedAt` > 14.
- `arrepentimiento`: null sin `withdrawalRequestedAt`; `resuelto` si hay `withdrawalClearedAt` o la etapa es `cancelado`; si no `pendiente`.
- Orden de salida: por `etapaDesde` ascendente (lo más viejo arriba).

- [ ] **Step 1: Tests que fallan** — `__tests__/envios-gomarket.test.ts`, con un helper `raw(overrides)` que devuelve una fila paga, `orderStatus: 'fulfilling'`, `groupStatus: 'queued'`, `holdReleasedAt` cargado, `items: []`:

```ts
it('etapas del embudo', () => {
  expect(etapaDe(raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null }))).toBe('en_espera')
  expect(etapaDe(raw({}))).toBe('en_cola')
  expect(etapaDe(raw({ groupStatus: 'accepted' }))).toBe('aceptado')
  expect(etapaDe(raw({ groupStatus: 'picking' }))).toBe('picking')
  expect(etapaDe(raw({ groupStatus: 'in_transit', expedidoAt: '2026-12-09T12:00:00Z' }))).toBe('expedido')
  expect(etapaDe(raw({ groupStatus: 'in_transit', expedidoAt: '2026-12-09T12:00:00Z', admittedAt: '2026-12-10T12:00:00Z' }))).toBe('en_transito')
  expect(etapaDe(raw({ groupStatus: 'delivered' }))).toBe('entregado')
  expect(etapaDe(raw({ groupStatus: 'cancelled' }))).toBe('cancelado')
})
it('requires_attention que venía de hold sigue en espera', () => {
  expect(etapaDe(raw({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null }))).toBe('en_espera')
})
it('estado desconocido → otro, conserva el estado crudo', () => {
  const [p] = armarPedidosGomarket([raw({ groupStatus: 'returning' })], '2026-12-11T15:00:00Z')
  expect(p.etapa).toBe('otro'); expect(p.estadoCrudo).toBe('returning')
})
it('orden paga sin grupo no se pierde', () => {
  const [p] = armarPedidosGomarket([raw({ groupId: null, groupStatus: null, orderStatus: 'paid_on_hold', holdReleasedAt: null })], '2026-12-11T15:00:00Z')
  expect(p.etapa).toBe('en_espera')
})
it('demora de preparación: aceptado hace +48 h hábiles; el hold no cuenta', () => {
  const ahora = '2026-12-11T15:00:00Z' // viernes
  const [a] = armarPedidosGomarket([raw({ groupStatus: 'accepted', acceptedAt: '2026-12-08T15:00:00Z' })], ahora)
  expect(a.demoraPreparacion).toBe(true)
  const [b] = armarPedidosGomarket([raw({ groupStatus: 'accepted', acceptedAt: '2026-12-10T15:00:00Z' })], ahora)
  expect(b.demoraPreparacion).toBe(false)
  const [c] = armarPedidosGomarket([raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null, paidAt: '2026-12-01T15:00:00Z' })], ahora)
  expect(c.demoraPreparacion).toBe(false)
})
it('demora de entrega: más de 14 días desde el expedido sin entrega', () => {
  const [p] = armarPedidosGomarket([raw({ groupStatus: 'in_transit', expedidoAt: '2026-11-25T12:00:00Z', admittedAt: '2026-11-26T12:00:00Z' })], '2026-12-11T15:00:00Z')
  expect(p.demoraEntrega).toBe(true)
})
it('arrepentimiento: pendiente hasta que se limpia o se cancela', () => {
  const ahora = '2026-12-11T15:00:00Z'
  expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z' })], ahora)[0].arrepentimiento).toBe('pendiente')
  expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z', withdrawalClearedAt: '2026-12-11T10:00:00Z' })], ahora)[0].arrepentimiento).toBe('resuelto')
  expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z', groupStatus: 'cancelled' })], ahora)[0].arrepentimiento).toBe('resuelto')
  expect(armarPedidosGomarket([raw({})], ahora)[0].arrepentimiento).toBeNull()
})
it('contarPorEtapa cuenta todas las etapas, incluidas las vacías', () => {
  const c = contarPorEtapa(armarPedidosGomarket([raw({}), raw({ groupStatus: 'picking' })], '2026-12-11T15:00:00Z'))
  expect(c.en_cola).toBe(1); expect(c.picking).toBe(1); expect(c.entregado).toBe(0)
})
```

- [ ] **Step 2:** `npx vitest run __tests__/envios-gomarket.test.ts` → FALLA.
- [ ] **Step 3: Implementar** el módulo según Interfaces y reglas.
- [ ] **Step 4:** `npx vitest run __tests__/envios-gomarket.test.ts` → PASA.
- [ ] **Step 5: Commit** `feat(envios): lógica de etapas de despacho GOmarket`

### Task 8: Query `fetchPedidosGomarketRaw` / `fetchPedidosGomarket`

**Files:**
- Modify: `lib/gocelular.ts` (junto a `fetchPendientesGomarketLive`)

**Interfaces:**
- Consumes: Task 7 (`PedidoGomarketRaw`, `armarPedidosGomarket`).
- Produces:
  - `export const fetchPedidosGomarketRaw: () => Promise<PedidoGomarketRaw[]>` — cacheada con `cachear(..., 'pedidos-gomarket', CINCO_MIN)`.
  - `export async function fetchPedidosGomarket(ahora?: Date): Promise<PedidoGomarket[]>` — arma sobre la cruda, fuera del cache (patrón de `fetchAlertasEnvios`).

Query (una fila por grupo de despacho; solo lectura; historia completa — GOmarket vende desde el 14/11/2026 y la serie de expedidos necesita todo):
- `FROM commerce_orders o LEFT JOIN commerce_fulfillment_groups g ON g.order_id = o.id LEFT JOIN commerce_fulfillment_attempts a ON a.id = g.current_attempt_id LEFT JOIN commerce_inventory_locations l ON l.id = g.location_id`
- items: `LEFT JOIN LATERAL` sobre `commerce_fulfillment_group_items gi JOIN commerce_order_items oi ON oi.id = gi.order_item_id` con `jsonb_agg(jsonb_build_object('titulo', oi.title, 'cantidad', gi.quantity))`; si la orden no tiene grupo, mismo agregado sobre `commerce_order_items` de la orden. `productos` se deriva de `items` en JS.
- `WHERE o.paid_at IS NOT NULL`. Enums y timestamps casteados a `::text`. `l.kind` → `deposito`.
- Comentario en el código: cuando el volumen crezca (decenas de miles de grupos), mover los agregados del reporte a SQL.

- [ ] **Step 1: Implementar** ambas funciones.
- [ ] **Step 2: Verificar contra la réplica** (script temporal en el scratchpad, solo lectura): `contarPorEtapa` del resultado debe coincidir con `SELECT status, count(*) FROM commerce_fulfillment_groups GROUP BY 1` (referencia 11/12: queued 194 = en espera + en cola, accepted 36, picking 8, in_transit 21 = expedido + en tránsito, delivered 29, cancelled 17). Ninguna fila en etapa `otro`; si aparece, sumar ese estado al mapeo de Task 7 con su test.
- [ ] **Step 3:** `npx tsc --noEmit && npm run lint` → verde.
- [ ] **Step 4: Commit** `feat(envios): fetchPedidosGomarket desde las tablas commerce`

### Task 9: Reporte de warehouse GOmarket y combinación (lógica pura)

**Files:**
- Create: `lib/warehouse-gomarket.ts`
- Test: `__tests__/warehouse-gomarket.test.ts`

**Interfaces:**
- Consumes: `PedidoGomarketRaw`, `etapaDe` (Task 7); `import type { WarehouseReport } from '@/lib/actions/warehouse-andreani'`.
- Produces:
  - `export type NegocioWarehouse = 'total' | 'gocelular' | 'gomarket'`
  - `export function parseNegocioWarehouse(v: unknown): NegocioWarehouse` — inválido → `'total'`.
  - `export function armarReporteWarehouseGomarket(rows: PedidoGomarketRaw[], desdeISO: string, hastaISO: string, ahoraISO: string): WarehouseReport`
  - `export function combinarReportesWarehouse(a: WarehouseReport, b: WarehouseReport): WarehouseReport`
  - `WarehouseSnapshot` (en `lib/actions/warehouse-andreani.ts`) suma el campo opcional `enEspera?: number` (pedidos pagos en hold; solo GOmarket lo carga).

Equivalencias GOmarket → `WarehouseReport` (se excluyen las filas sin grupo y las `cancelado` salvo para `counts.cancelado`):
- Ingreso a la cola = `holdReleasedAt ?? paidAt` (hace el papel de `created_at` del pedido GOcelular). Enviado = `sentAt`. Picking = `pickingAt`. Expedido = `expedidoAt`.
- `counts` y `etapas`: misma regla que GOcelular — cuenta/promedia la transición cuyo evento final cae en `[desde, hasta)`. `counts.requiereAtencion` = órdenes `requires_attention` con `etapaDesde` en el período.
- `snapshot.enCola`: etapa `en_cola` (antigüedad desde el ingreso a la cola); `vencidos` = 0 (GOmarket no tiene hora límite de despacho). `snapshot.enEspera` = cantidad en `en_espera`.
- `snapshot.pendientesPicking`: etapa `aceptado` (antigüedad desde `sentAt ?? acceptedAt`).
- `snapshot.picking`: `hoy` = `pickingAt` en el día ART de `ahora`; `ultimaHora` = últimos 60 min; `ultimoHaceMin` = minutos desde el último `pickingAt`; `enProceso` = etapa `picking`; `atascados` = etapa `picking` con `pickingAt` de hace +1 h.
- `snapshot.hoyFlujos`: ingresados / enviadosWh / expedidos con su timestamp en el día ART de `ahora`.
- `snapshot.modelos.*`: suma de `items` por `titulo`, orden descendente por cantidad.
- `expedidosPorDia`: historia completa por día ART de `expedidoAt`.

`combinarReportesWarehouse`: cantidades y `counts` se suman; promedios ponderados por `muestras` (etapas) o por `cantidad` (snapshot `promHoras`); `maxHoras` = el mayor; `ultimoHaceMin` = el menor no nulo; listas de modelos se concatenan sumando títulos iguales y se reordenan; `expedidosPorDia` se suma por `dia` y se ordena; `enEspera` se suma tratando ausente como 0.

- [ ] **Step 1: Tests que fallan:**

```ts
const AHORA = '2026-12-11T15:00:00Z'
const DESDE = '2026-12-01T03:00:00Z', HASTA = '2026-12-12T03:00:00Z'
it('snapshot: en espera aparte de en cola; aceptado = pendiente de picking', () => {
  const r = armarReporteWarehouseGomarket([
    raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null }),
    raw({ holdReleasedAt: '2026-12-11T13:00:00Z' }),
    raw({ groupStatus: 'accepted', sentAt: '2026-12-11T11:00:00Z', acceptedAt: '2026-12-11T11:05:00Z' }),
  ], DESDE, HASTA, AHORA)
  expect(r.snapshot.enEspera).toBe(1)
  expect(r.snapshot.enCola.cantidad).toBe(1)
  expect(r.snapshot.enCola.maxHoras).toBe(2)
  expect(r.snapshot.enCola.vencidos).toBe(0)
  expect(r.snapshot.pendientesPicking.cantidad).toBe(1)
})
it('counts y etapas del período', () => {
  const r = armarReporteWarehouseGomarket([raw({
    groupStatus: 'in_transit', holdReleasedAt: '2026-12-09T12:00:00Z', sentAt: '2026-12-09T13:00:00Z',
    pickingAt: '2026-12-10T13:00:00Z', expedidoAt: '2026-12-10T15:00:00Z',
    items: [{ titulo: 'JBL Go 5', cantidad: 2 }],
  })], DESDE, HASTA, AHORA)
  expect(r.counts).toMatchObject({ enCola: 1, enviado: 1, picking: 1, expedido: 1 })
  expect(r.etapas.colaAEnviado).toEqual({ minutos: 60, muestras: 1 })
  expect(r.etapas.pickingAExpedido).toEqual({ minutos: 120, muestras: 1 })
  expect(r.expedidosPorDia).toEqual([{ dia: '2026-12-10', cantidad: 1 }])
})
it('combinar: suma cantidades y pondera promedios', () => {
  const a = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T13:00:00Z' })], DESDE, HASTA, AHORA) // 2 h en cola
  const b = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T11:00:00Z' }), raw({ holdReleasedAt: '2026-12-11T11:00:00Z' })], DESDE, HASTA, AHORA) // 4 h ×2
  const c = combinarReportesWarehouse(a, b)
  expect(c.snapshot.enCola.cantidad).toBe(3)
  expect(c.snapshot.enCola.maxHoras).toBe(4)
  expect(c.snapshot.enCola.promHoras).toBeCloseTo(3.3, 1)
})
it('combinar con un reporte GOmarket vacío deja el otro igual', () => {
  const a = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T13:00:00Z' })], DESDE, HASTA, AHORA)
  const vacio = armarReporteWarehouseGomarket([], DESDE, HASTA, AHORA)
  expect(combinarReportesWarehouse(a, vacio)).toEqual({ ...a, snapshot: { ...a.snapshot, enEspera: 0 } })
})
it('parseNegocioWarehouse', () => {
  expect(parseNegocioWarehouse('gomarket')).toBe('gomarket')
  expect(parseNegocioWarehouse('xx')).toBe('total')
  expect(parseNegocioWarehouse(undefined)).toBe('total')
})
```

(`raw` = el mismo helper de Task 7; exportarlo desde un archivo compartido de test o duplicarlo.)

- [ ] **Step 2:** `npx vitest run __tests__/warehouse-gomarket.test.ts` → FALLA.
- [ ] **Step 3: Implementar.** **Step 4:** correr → PASA.
- [ ] **Step 5: Commit** `feat(envios): reporte de warehouse GOmarket y combinación con GOcelular`

### Task 10: Pestaña Warehouse Andreani con píldoras Total / GOcelular / GOmarket

**Files:**
- Modify: `lib/actions/warehouse-andreani.ts`, `app/(admin)/compras/envios/WarehouseAndreani.tsx`
- Create: `app/(admin)/compras/envios/PedidosGomarketTable.tsx` (client)

**Interfaces:**
- Consumes: Task 8, Task 9.
- Produces:
  - `getWarehouseReport(desdeISO: string, hastaISO: string, negocio: NegocioWarehouse = 'gocelular'): Promise<WarehouseReport>` — el default `'gocelular'` deja intacto al informe diario (`lib/actions/informe-diario.ts`), que no debe cambiar. `'gomarket'` → `armarReporteWarehouseGomarket(await fetchPedidosGomarketRaw(), …)`; `'total'` → `combinarReportesWarehouse` de ambos. El parámetro pasa por `parseNegocioWarehouse`.
  - `export async function getPedidosGomarket(): Promise<PedidoGomarket[]>` (server action en el mismo archivo, con el mismo control de permisos que `getWarehouseReport`).

UI:
- Las píldoras **Total / GOcelular / GOmarket** van en la cabecera de la tarjeta "Ahora mismo" (a la derecha del título), mismo estilo que `CanalPills`; arrancan en **Total**. Gobiernan todo el reporte de la pestaña (Ahora mismo, pipeline del período, tiempos y gráfico de expedidos): un solo estado `negocio` que se manda a `getWarehouseReport`.
- En la tarjeta En Cola, si `snapshot.enEspera` > 0: línea "+N en espera (hold)".
- Con píldora GOmarket o Total: los listados por etapa muestran productos GOmarket junto a los modelos.
- Con píldora **GOmarket**: debajo de "Ahora mismo", sección plegable "Pedidos GOmarket por etapa" (`PedidosGomarketTable`, se carga con `getPedidosGomarket()` al abrirla): chips de conteo por etapa en el orden de `ETAPAS_EMBUDO` (click = filtra) y tabla Pedido · Cliente · DNI · Productos · Etapa · Desde · Depósito · Entrega · Tracking · marcas (Atención / Demora / Arrepentimiento / Reenvíos N). Sin botones de acción. Entregados y cancelados de hace más de 30 días ocultos por defecto.

- [ ] **Step 1:** Implementar la action (parámetro `negocio`, `getPedidosGomarket`).
- [ ] **Step 2:** Implementar píldoras, línea de en espera y `PedidosGomarketTable`.
- [ ] **Step 3:** `npx tsc --noEmit && npm run lint && npm test` → verde.
- [ ] **Step 4: Verificación manual** (`npm run dev`, `/compras/envios?tab=warehouse`): con GOcelular los números son idénticos a producción; con GOmarket, En cola + en espera = grupos `queued` (ref. 194), pendientes de picking = `accepted` (ref. 36), en proceso = `picking` (ref. 8); Total = suma de ambas. El informe diario (`/api/cron` de informe, modo simulación) da igual que antes.
- [ ] **Step 5: Commit** `feat(envios): GOmarket en Warehouse Andreani con píldoras Total/GOcelular/GOmarket`

### Task 11: GOmarket en Alertas, Demoras, Arrepentimientos y el buscador

**Files:**
- Create: `app/(admin)/compras/envios/GomarketEnTab.tsx`
- Modify: `app/(admin)/compras/envios/page.tsx`, `lib/buscador-envios.ts`
- Test: `__tests__/buscador-envios.test.ts`

**Interfaces:**
- Consumes: `fetchPedidosGomarket` (Task 8).
- Produces:
  - `GomarketEnTab` props `{ pedidos: PedidoGomarket[]; columnaExtra: 'razon' | 'horas' | 'dias' | 'arrepentimiento' }` — bloque de solo lectura con encabezado "GOmarket (N)" debajo de la tabla existente; tabla compacta (Pedido, Cliente, Productos, Etapa, Tracking + la columna extra). No renderiza nada con lista vacía.
  - `FuentesBusqueda.pedidosGomarket: { orderNumber: string; cliente: string; dni: string | null; tracking: string | null; productos: string; etapa: string }[]`; los resultados apuntan a la pestaña `warehouse` con etiqueta "Warehouse Andreani · GOmarket" y no llevan `accion`.

`page.tsx`: `fetchPedidosGomarket()` entra al set liviano (query cacheada 5 min) con `.catch(() => [])` y el wrapper `t('fetchPedidosGomarket', …)`. Qué va en cada pestaña:
- `alertas`: `requiereAtencion` → columna `razon`.
- `demoras-preparacion`: `demoraPreparacion` → `horas`.
- `demoras`: `demoraEntrega` y tracking fuera del set `descartadas` existente → `dias`.
- `arrepentimientos`: `arrepentimiento !== null`, pendientes arriba → `arrepentimiento`.
Los badges de esas cuatro pestañas suman los GOmarket pendientes. No hay píldora a nivel página.

- [ ] **Step 1: Test que falla** (con el helper de fuentes vacías del archivo):

```ts
it('encuentra un pedido GOmarket por número, DNI o tracking', () => {
  const fuentes = { ...vacias, pedidosGomarket: [{ orderNumber: 'GM-HQ6ACT', cliente: 'Juan Pérez', dni: '30111222', tracking: '360003288505280', productos: '1× JBL Go 5', etapa: 'Aceptado' }] }
  for (const q of ['GM-HQ6ACT', 'gm-hq6act', '30111222', '360003288505280']) {
    const r = buscarEnvios(q, fuentes)
    expect(r).toHaveLength(1)
    expect(r[0].tab).toBe('warehouse')
  }
})
```

- [ ] **Step 2:** correr → FALLA. **Step 3:** implementar buscador, `GomarketEnTab` y el cableado en `page.tsx`.
- [ ] **Step 4:** `npx tsc --noEmit && npm run lint && npm test` → verde. Manual: Alertas muestra el bloque GOmarket con las órdenes `requires_attention` (ref. 11/12: 79) y su razón; las tablas GOcelular quedan idénticas.
- [ ] **Step 5: Commit** `feat(envios): GOmarket en alertas, demoras, arrepentimientos y buscador`

### Checkpoint — Deploy 3

- [ ] OK de Emiliano → deploy → revisar en los logs `[envios-timing] fetchPedidosGomarket` (debe quedar bien por debajo del resto del set liviano) y los números de la pestaña Warehouse Andreani con cada píldora.

---

## Etapa 3 — Cosechas e indicadores (se construye ya; se valida cuando Pedro sincronice)

### Task 12: Canal `gomarket` en filtros de indicadores y cosechas

**Files:**
- Modify: `lib/actions/finanzas.ts` (`FiltroIndicadores`, `resolverFiltro`), `lib/cosechas.ts` (`FiltrosCosecha`, `validarDefCosecha`)
- Create: `lib/canal-clientes.ts`
- Test: `__tests__/canal-clientes.test.ts`, `__tests__/cosechas.test.ts`

**Interfaces:**
- Produces:
  - `lib/canal-clientes.ts`: `export type CanalId = 'total' | 'propia' | 'gomarket' | 'terceros'`; `export function clientesDeCanal(canal: CanalId): FiltroClientes` → `total`: `CLIENTES_TODOS`, `propia`: `CLIENT_IDS_PROPIOS`, `gomarket`: `CLIENT_IDS_GOMARKET`, `terceros`: `CLIENTES_TERCEROS`.
  - `FiltroIndicadores.canal` y `FiltrosCosecha.canal` de tipo `CanalId`. `resolverFiltro` usa `clientesDeCanal`.
  - `validarDefCosecha`: con canal `gomarket`, error si vienen `bloqueo`, `trustonic`, `modelos`, `merchantId` o `storeId` ("Ese filtro no aplica a GOmarket").

- [ ] **Step 1: Tests que fallan:**

```ts
// canal-clientes.test.ts
it('cada canal resuelve a su filtro de clientes', () => {
  expect(clientesDeCanal('gomarket')).toEqual(['7110111'])
  expect(clientesDeCanal('propia')).toEqual(['2026134', '2461631'])
  expect(clientesDeCanal('terceros')).toEqual({ notIn: ['2026134', '2461631', '7110111'] })
  expect(clientesDeCanal('total')).toEqual({ notIn: [] })
})
// cosechas.test.ts
it('canal gomarket es válido; con filtros de celulares no', () => {
  expect(validarDefCosecha(def({ filtros: { canal: 'gomarket' } }))).toBeNull()
  expect(validarDefCosecha(def({ filtros: { canal: 'gomarket', trustonic: ['locked'] } }))).toMatch(/no aplica a GOmarket/)
})
it('una cosecha vieja con canal propia sigue siendo válida', () => {
  expect(validarDefCosecha(def({ filtros: { canal: 'propia' } }))).toBeNull()
})
```

(`def` = helper del archivo de test existente; si no existe, crearlo con una definición válida mínima.)

- [ ] **Step 2:** correr ambos → FALLAN. **Step 3:** implementar. **Step 4:** `npm test && npx tsc --noEmit` → verde.
- [ ] **Step 5: Commit** `feat(indicadores): canal gomarket en filtros de indicadores y cosechas`

### Task 13: Variante GOmarket precargada en `/finanzas` + aviso de "no sincronizado"

**Files:**
- Modify: `lib/actions/finanzas.ts`, `app/(admin)/finanzas/page.tsx`, `app/(admin)/finanzas/useIndicadoresFiltro.ts`, `app/(admin)/finanzas/FiltrosIndicadores.tsx`, y las tabs que reciben `canales` (`IndicadoresTab.tsx`, `DPDTab.tsx`, `VintageTab.tsx`, `FlujoTab.tsx`)

**Interfaces:**
- Consumes: Task 6 (`Canal`, `opciones`), Task 12.
- Produces:
  - `export async function gomarketSincronizado(): Promise<boolean>` en `lib/actions/finanzas.ts` — `SELECT EXISTS (SELECT 1 FROM gocuotas_orders WHERE client_id::text = '7110111')` sobre la réplica, cacheado; `false` si no hay pool.
  - `useIndicadoresFiltro<T>(canales: Record<Canal, T>, …)`; las tabs reciben además `gomarketSincronizado: boolean`.

- [ ] **Step 1:** `page.tsx`: sumar `fetchPDIndicadores(CLIENT_IDS_GOMARKET)`, `fetchDPDIndicadores(CLIENT_IDS_GOMARKET)`, `fetchVintageAnalysis(CLIENT_IDS_GOMARKET)` y `fetchCuotasStats(CLIENT_IDS_GOMARKET)` a los `Promise.all` por canal que ya existen, **solo si** `gomarketSincronizado()` es true (si no, los vacíos). No aumentar la concurrencia pico contra el pool: van en la misma tanda que propia/terceros.
- [ ] **Step 2:** Todas las `CanalPills` de finanzas pasan a las cuatro opciones. Con canal `gomarket` y `gomarketSincronizado === false`, la tab muestra en lugar del gráfico: "GOmarket todavía no está sincronizado en la réplica de GOcelular. Los indicadores van a aparecer solos cuando se active." Con canal `gomarket`, `FiltrosIndicadores` oculta bloqueo y merchant/tienda.
- [ ] **Step 3:** quitar de `FlujoTab` la nota provisoria de estado de cuotas cuando `gomarketSincronizado` es true.
- [ ] **Step 4:** `npx tsc --noEmit && npm run lint && npm test` → verde. Manual: píldora GOmarket en PD/DPD/Vintage muestra el aviso (hoy la réplica no tiene el client).
- [ ] **Step 5: Commit** `feat(finanzas): GOmarket en PD, DPD, Vintage y estado de cuotas`

### Task 14: Cosechas GOmarket

**Files:**
- Modify: `app/(admin)/finanzas/CosechaForm.tsx`, `app/(admin)/finanzas/CosechasTab.tsx`, `lib/actions/cosechas.ts`

**Interfaces:**
- Consumes: Task 12, Task 13 (`gomarketSincronizado`).

- [ ] **Step 1:** `CosechaForm`: cuatro opciones de canal. Con `gomarket`: se ocultan y se limpian bloqueo, Trustonic, modelos y merchant/tienda (mismo mecanismo que ya limpia merchant al salir de `terceros`); si `gomarketSincronizado` es false, el botón de crear queda deshabilitado con el aviso de Task 13.
- [ ] **Step 2:** `lib/actions/cosechas.ts` (`resolverMiembros`): con canal `gomarket` no se arman los `EXISTS` contra `devices`. `CosechasTab` muestra el canal con `LABEL_CANAL`.
- [ ] **Step 3:** `npx tsc --noEmit && npm run lint && npm test` → verde.
- [ ] **Step 4: Commit** `feat(cosechas): cosechas de GOmarket separadas de GOcelular`

### Checkpoint — Deploy 4 (puede salir antes de la sincronización: muestra el aviso)

- [ ] OK de Emiliano → deploy.

### Task 15: Activación con Pedro y reconciliación

**Files:**
- Create: `scripts/reconciliar-gomarket-replica.mjs` (solo lectura; imprime conteos, nunca credenciales)
- Modify: los archivos que el repaso del Step 1 marque

- [ ] **Step 1: Repaso de lecturas sin filtro de client.** Run: `grep -rln "gocuotas_orders\|gocuotas_installments" lib app --include=*.ts --include=*.tsx`. Para cada archivo, clasificar cada query en: (a) financiera → "Total" incluye GOmarket, no se toca; (b) ventas que conviven con `commerce_orders` → debe tener `SQL_SIN_GOMARKET` (Task 3); (c) supone celulares (join obligatorio con `devices`/IMEI/Trustonic) → verificar que una orden sin device no rompa ni infle el resultado. Corregir lo que caiga en (b) o (c) sin cubrir, con su test. Dejar el resultado del repaso en el cuerpo del commit.
- [ ] **Step 2:** Con Deploy 1-4 en producción, avisar a Pedro por novedad que puede activar la sincronización (redactar; **enviar solo con OK de Emiliano**).
- [ ] **Step 3: Reconciliar** cuando Pedro confirme: el script compara, para el client `7110111`, órdenes vigentes y cantidad/monto de cuotas entre la réplica y GOcuotas directa. Expected: diferencias 0 (o explicables por el desfasaje del sync, reintentar a la hora). Referencia 11/12: 273 órdenes vigentes, 2.371 cuotas, $82,96M.
- [ ] **Step 4: Verificación final en producción:** Dashboard y `/dashboard/terceros` sin cambios respecto de antes de la sincronización (GOmarket no aparece como merchant ni se duplica); PD/DPD/Vintage/Cosechas con píldora GOmarket muestran datos; crear una cosecha GOmarket de prueba y borrarla.
- [ ] **Step 5: Commit** `chore(gomarket): repaso de queries sin filtro y script de reconciliación`

---

## Fuera de este plan (segunda vuelta)

Rescates, Siniestros, Devoluciones y Pendiente de regreso de GOmarket; lista pedido por pedido para GOcelular en Warehouse Andreani; títulos "Venta Propia / Venta de Terceros" en las tarjetas de Productos y Simulador; migración de las listas legacy `SQL_IDS_TODOS`.
