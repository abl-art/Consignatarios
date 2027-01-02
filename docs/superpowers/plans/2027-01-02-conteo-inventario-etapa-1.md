# Conteo de inventario (etapa 1: control físico) — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tener para el lunes 4/1/2027 una pantalla de conteo físico por SKU (Nosotros / Andreani / Contado / diferencias / explicación) con muestra de seriales por lector, para las planillas Andreani y Locales (Go + Genesio).

**Architecture:** La lógica (muestra, clasificación de lecturas, subtotales por modelo, parseo del pegado, resumen) vive en un módulo puro testeado. Las lecturas de la réplica de GOcelular van en un módulo de datos aparte (solo `SELECT`). El conteo se guarda en tres tablas nuevas de Supabase; el admin ve la comparación completa y las tablets usan un link por token que cuenta a ciegas.

**Tech Stack:** Next.js App Router (server components + server actions), TypeScript, `pg` contra la réplica de GOcelular, Supabase (admin client), vitest, `xlsx`.

**Spec:** `docs/superpowers/specs/2027-01-02-conteo-inventario-design.md`

## Global Constraints

- Réplica de GOcelular: solo `SELECT`. Nada de DDL ni escrituras.
- No tocar `auditorias_stock_propio`, `control_stock_*`, ni sus pantallas: se retiran en la etapa 2.
- No llamar a la API de Andreani: solo leer `wh_stock_readings` y `commerce_inventory_balances`.
- «Nosotros» en celulares = `inventory_items.status = 'available'` en la ubicación de la planilla. Nada más.
- Devueltos, fallados y en tránsito no generan filas.
- La ruta pública (`/share/conteo`) nunca devuelve `nosotros` ni `andreani` al cliente.
- Un valor de Andreani con origen `manual` o `pegado` no lo pisa una actualización desde la lectura.
- Contado vacío (`null`) es «sin contar»; `0` es un conteo válido.
- Textos de interfaz en español rioplatense, como el resto de la app.
- Rama `feat/conteo-inventario` desde `master`. Commit por tarea.
- Antes del deploy: `npm test`, `npx tsc --noEmit`, `npm run lint` limpios. **Crear las tablas en Supabase y el deploy a producción requieren el OK explícito de Emiliano.**

## Review Focus

1. Lectura con espacios, guiones o minúsculas → se normaliza y encuentra el IMEI igual. (Test en Task 1.)
2. La réplica no responde al validar una lectura → la lectura no se guarda como «no reconocido»; se informa el error y queda para reintentar. (Test en Task 4.)
3. Pegado de Andreani con encabezado, filas vacías, separador de miles («1.250») o tabulaciones y punto y coma → se leen las cantidades correctas y se informan las filas ignoradas. (Test en Task 1.)
4. Dos tablets cargan filas distintas a la vez → ninguna pisa a la otra: cada guardado toca una sola fila. (Test en Task 4.)
5. El mismo serial leído en dos tablets → cuenta una sola vez para el objetivo del modelo. (Test en Task 1 y restricción única en Task 2.)

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `lib/conteo-inventario.ts` | Tipos y lógica pura |
| `__tests__/conteo-inventario.test.ts` | Tests de la lógica pura |
| `scripts/2027-01-02_conteos_inventario.sql` | Tablas de Supabase |
| `lib/conteo-inventario-datos.ts` | Consultas a la réplica |
| `lib/actions/conteo-inventario.ts` | Server actions (admin y link público) |
| `__tests__/conteo-inventario-actions.test.ts` | Tests de las actions con Supabase y réplica simulados |
| `app/share/conteo/page.tsx`, `ConteoClient.tsx` | Pantalla de conteo para tablets |
| `app/(admin)/inventario/conteo/page.tsx`, `ConteoAdminClient.tsx` | Lista, comparación y cierre |

---

### Task 1: Lógica pura

**Files:**
- Create: `lib/conteo-inventario.ts`
- Test: `__tests__/conteo-inventario.test.ts`

**Interfaces:**
- Consumes: `normalizarScan`, `esImeiPlausible` de `@/lib/asn-control`.
- Produces:

```ts
export type Planilla = 'andreani' | 'locales'
export type Deposito = 'andreani' | 'go' | 'genesio'
export type Negocio = 'gocelular' | 'gomarket'
export type TipoLinea = 'celular' | 'accesorio' | 'gomarket'
export type OrigenAndreani = 'lectura' | 'manual' | 'pegado'

export interface LineaConteo {
  id: string
  deposito: Deposito
  negocio: Negocio
  tipo: TipoLinea
  sku: string
  modelo: string          // alias para celulares; nombre del producto en el resto
  nombre: string
  nosotros: number
  compartido: boolean     // SKU informado en Go y en Genesio
  andreani: number | null
  andreaniTotal: number | null
  andreaniOrigen: OrigenAndreani | null
  andreaniLeidoAt: string | null
  contado: number | null
  explicacion: string
  contadoPor: string | null
  contadoAt: string | null
  agregadaAMano: boolean
}

export const MUESTRA_POR_MODELO = 60
export const MODELOS_TOP = 7
export const PESO_MINIMO = 0.05
export const MODELO_CHICO = 20

export function objetivosMuestra(
  modelos: { modelo: string; unidades: number; ventas30: number }[],
): Record<string, number>

export interface ItemSerial { imei: string; sku: string; modelo: string; status: string; ubicacion: string }
export type ResultadoLectura = 'validado' | 'no_reconocido' | 'alerta' | 'descartado' | 'repetido'
export function clasificarLectura(
  codigo: string,
  item: ItemSerial | undefined,
  planilla: Planilla,
  yaLeidos: Set<string>,
): { codigo: string; resultado: ResultadoLectura; sku: string | null; modelo: string | null; motivo: string | null }

export interface GrupoModelo {
  modelo: string
  lineas: LineaConteo[]
  nosotros: number
  andreani: number | null   // null si alguna línea no tiene dato
  contado: number | null    // null si alguna línea está sin contar
  difNosotros: number | null
  difAndreani: number | null
}
export function agruparPorModelo(lineas: LineaConteo[]): GrupoModelo[]

export function sugerirExplicaciones(
  grupo: GrupoModelo,
  ctx: { fantasmasPorSku: Map<string, number>; transitoPorSku: Map<string, number> },
): Map<string, string[]>   // clave: id de línea

export function parsearPegadoAndreani(texto: string): {
  filas: { sku: string; cantidad: number }[]
  ignoradas: string[]
}

export interface ResumenConteo {
  negocio: Negocio | 'total'
  nosotros: number; andreani: number; contado: number
  filas: number; filasConDiferencia: number; filasSinContar: number
}
export function resumirConteo(lineas: LineaConteo[]): ResumenConteo[]  // total, gocelular, gomarket
```

- [ ] **Step 1: Tests que fallan** — `__tests__/conteo-inventario.test.ts`:

```ts
describe('objetivosMuestra', () => {
  it('60 para los 7 más vendidos con stock, todos para los chicos, 0 para el resto', () => {
    const modelos = [
      ...['A','B','C','D','E','F','G'].map((m, i) => ({ modelo: m, unidades: 200, ventas30: 900 - i * 100 })),
      { modelo: 'H', unidades: 100, ventas30: 50 },   // 8º en ventas, 100/1523 > 5%
      { modelo: 'I', unidades: 21, ventas30: 10 },    // ni top, ni peso, ni chico
      { modelo: 'J', unidades: 2, ventas30: 0 },      // chico
      { modelo: 'K', unidades: 0, ventas30: 999 },    // sin stock: no entra al top
    ]
    const o = objetivosMuestra(modelos)
    expect(o.A).toBe(60); expect(o.G).toBe(60); expect(o.H).toBe(60)
    expect(o.I).toBe(0); expect(o.J).toBe(2); expect(o.K).toBe(0)
  })
  it('un top con menos de 60 unidades pide todas', () => {
    expect(objetivosMuestra([{ modelo: 'A', unidades: 43, ventas30: 500 }]).A).toBe(43)
  })
})

describe('clasificarLectura', () => {
  const ok: ItemSerial = { imei: '350000000000011', sku: 'S1', modelo: 'Moto G06', status: 'available', ubicacion: 'andreani_wh' }
  it('valida un disponible del depósito y normaliza la lectura', () => {
    const r = clasificarLectura(' 3500-0000 0000011 ', ok, 'andreani', new Set())
    expect(r).toMatchObject({ codigo: '350000000000011', resultado: 'validado', modelo: 'Moto G06', sku: 'S1' })
  })
  it('un IMEI que no es nuestro (IMEI 2) es no reconocido, no alerta', () => {
    expect(clasificarLectura('350000000000029', undefined, 'andreani', new Set()).resultado).toBe('no_reconocido')
  })
  it('lo que no parece IMEI se descarta', () => {
    expect(clasificarLectura('CAJA-12', undefined, 'andreani', new Set()).resultado).toBe('descartado')
  })
  it('un serial ya leído es repetido', () => {
    expect(clasificarLectura('350000000000011', ok, 'andreani', new Set(['350000000000011'])).resultado).toBe('repetido')
  })
  it.each([
    [{ ...ok, status: 'assigned' }, 'andreani', /asignado/i],
    [{ ...ok, status: 'returned' }, 'andreani', /devuelto/i],
    [{ ...ok, ubicacion: 'in_transit_andreani' }, 'andreani', /tránsito/i],
    [{ ...ok, ubicacion: 'local' }, 'andreani', /otro depósito/i],
    [ok, 'locales', /otro depósito/i],
  ] as const)('es alerta con motivo', (item, planilla, motivo) => {
    const r = clasificarLectura(item.imei, item, planilla, new Set())
    expect(r.resultado).toBe('alerta'); expect(r.motivo).toMatch(motivo)
  })
})

describe('agruparPorModelo', () => {
  it('el subtotal netea un cruce de color', () => {
    const [g] = agruparPorModelo([linea({ sku: 'N', modelo: 'G06', nosotros: 400, andreani: 400, contado: 402 }),
                                  linea({ sku: 'A', modelo: 'G06', nosotros: 421, andreani: 421, contado: 419 })])
    expect(g).toMatchObject({ nosotros: 821, contado: 821, difNosotros: 0, difAndreani: 0 })
  })
  it('contado y diferencias son null si falta contar una línea; 0 sí cuenta', () => {
    const [g] = agruparPorModelo([linea({ modelo: 'X', nosotros: 5, contado: 0 }), linea({ modelo: 'X', nosotros: 3, contado: null })])
    expect(g.contado).toBeNull(); expect(g.difNosotros).toBeNull()
  })
  it('un SKU compartido Go/Genesio cuenta Nosotros una sola vez y suma los dos contados', () => {
    const [g] = agruparPorModelo([linea({ sku: 'Z', modelo: 'TV', deposito: 'go', compartido: true, nosotros: 10, contado: 4 }),
                                  linea({ sku: 'Z', modelo: 'TV', deposito: 'genesio', compartido: true, nosotros: 10, contado: 6 })])
    expect(g).toMatchObject({ nosotros: 10, contado: 10, difNosotros: 0 })
  })
})

describe('sugerirExplicaciones', () => {
  it('sugiere cruce de color, despacho sin IMEI y tránsito', () => { /* modelo con dif 0 y líneas +2/−2 → "cruce de color" en ambas;
    línea con dif −1 y fantasmasPorSku=1 → /despacho sin IMEI/; línea con dif +3 y transitoPorSku=70 → /en tránsito/ */ })
  it('no sugiere nada en líneas sin diferencia o sin contar', () => {})
})

describe('parsearPegadoAndreani', () => {
  it('lee tabulaciones o punto y coma, salta encabezado y vacías, entiende miles', () => {
    const r = parsearPegadoAndreani('SKU\tCantidad\n853496\t1.250\n\nNM2L15G;104\nsin-cantidad\n')
    expect(r.filas).toEqual([{ sku: '853496', cantidad: 1250 }, { sku: 'NM2L15G', cantidad: 104 }])
    expect(r.ignoradas).toEqual(['sin-cantidad'])
  })
})

describe('resumirConteo', () => {
  it('da total, gocelular y gomarket, y cuenta filas sin contar y con diferencia', () => {})
})
```

`linea(parcial)` es un helper del test que completa un `LineaConteo` con valores por defecto. Los dos tests con cuerpo en comentario se escriben con esos valores exactos.

- [ ] **Step 2:** `npx vitest run __tests__/conteo-inventario.test.ts` → FALLA (módulo inexistente).
- [ ] **Step 3: Implementar `lib/conteo-inventario.ts`** con las firmas de Interfaces. Reglas que los tests no fijan:
  - `objetivosMuestra`: top = los `MODELOS_TOP` con mayor `ventas30` entre los que tienen `unidades > 0`; peso = `unidades / total >= PESO_MINIMO`; resultado `min(MUESTRA_POR_MODELO, unidades)`; `unidades <= MODELO_CHICO` → `unidades`.
  - `clasificarLectura`: ubicación esperada `andreani_wh` para `andreani` y `local` para `locales`. Orden: descartado (no plausible y sin item) → repetido → no reconocido (sin item) → alerta (ubicación o estado) → validado. Motivos: «asignado a un pedido», «devuelto», «fallado», «perdido», «dado de baja», «vendido mayorista», «en tránsito a Andreani», «figura en otro depósito».
  - `agruparPorModelo`: orden por `|difNosotros|` descendente y después por nombre.
- [ ] **Step 4:** `npx vitest run __tests__/conteo-inventario.test.ts` → PASA.
- [ ] **Step 5:** `git add lib/conteo-inventario.ts __tests__/conteo-inventario.test.ts && git commit -m "feat(conteo): lógica del conteo de inventario"`

---

### Task 2: Tablas

**Files:**
- Create: `scripts/2027-01-02_conteos_inventario.sql`

**Interfaces:**
- Produces: tablas `conteos_inventario`, `conteos_inventario_lineas`, `conteos_inventario_seriales`.

- [ ] **Step 1: Escribir el script** (idempotente, `create table if not exists`, estilo de `scripts/2026-11-26_asn_controles.sql`):

```sql
create table if not exists conteos_inventario (
  id uuid primary key default gen_random_uuid(),
  planilla text not null check (planilla in ('andreani','locales')),
  estado text not null default 'abierto' check (estado in ('abierto','cerrado')),
  token text not null unique,
  foto_at timestamptz not null default now(),
  objetivos jsonb not null default '{}',      -- { modelo: seriales a validar }
  a_verificar jsonb not null default '[]',    -- [{ imei, modelo, pedido, estado }] informativo
  transito jsonb not null default '{}',       -- { sku: unidades en tránsito a Andreani }
  cerrado_por text, cerrado_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists conteos_inventario_lineas (
  id uuid primary key default gen_random_uuid(),
  conteo_id uuid not null references conteos_inventario(id) on delete cascade,
  deposito text not null check (deposito in ('andreani','go','genesio')),
  negocio text not null check (negocio in ('gocelular','gomarket')),
  tipo text not null check (tipo in ('celular','accesorio','gomarket')),
  sku text not null, modelo text not null, nombre text not null,
  nosotros integer not null default 0,
  compartido boolean not null default false,
  andreani integer, andreani_total integer,
  andreani_origen text check (andreani_origen in ('lectura','manual','pegado')),
  andreani_leido_at timestamptz,
  contado integer, explicacion text not null default '',
  contado_por text, contado_at timestamptz,
  agregada_a_mano boolean not null default false,
  unique (conteo_id, deposito, sku)
);
create table if not exists conteos_inventario_seriales (
  id bigint generated always as identity primary key,
  conteo_id uuid not null references conteos_inventario(id) on delete cascade,
  codigo text not null,
  resultado text not null check (resultado in ('validado','no_reconocido','alerta')),
  sku text, modelo text, motivo text, leido_por text,
  leido_at timestamptz not null default now(),
  unique (conteo_id, codigo)
);
create index if not exists conteos_inventario_lineas_conteo_idx on conteos_inventario_lineas (conteo_id);
create index if not exists conteos_inventario_seriales_conteo_idx on conteos_inventario_seriales (conteo_id);
```

RLS: habilitada en las tres con la política `admin_all` de `scripts/control-stock-cortes.sql`; el link público entra por server actions con el admin client.

- [ ] **Step 2: Pedir el OK de Emiliano y aplicar el script en Supabase.** Verificar: `select count(*) from conteos_inventario` devuelve 0 sin error.
- [ ] **Step 3:** `git add scripts/2027-01-02_conteos_inventario.sql && git commit -m "feat(conteo): tablas del conteo de inventario"`

---

### Task 3: Consultas a la réplica

**Files:**
- Create: `lib/conteo-inventario-datos.ts`

**Interfaces:**
- Consumes: `getPool` de `@/lib/db-pool`; tipos de Task 1.
- Produces:

```ts
export interface FilaFoto {
  ubicacion: 'andreani_wh' | 'local'
  negocio: Negocio; tipo: TipoLinea
  sku: string; modelo: string; nombre: string; nosotros: number
}
/** Stock disponible por SKU y ubicación. null si la réplica no responde. */
export async function fetchFoto(planilla: Planilla): Promise<FilaFoto[] | null>

export interface LecturaAndreani { sku: string; disponible: number; total: number | null; leidoAt: string }
/** Última lectura medida por SKU: wh_stock_readings + commerce_inventory_balances. */
export async function fetchLecturaAndreani(): Promise<LecturaAndreani[] | null>

/** Ventas de 30 días por modelo (equipos asignados), para elegir la muestra. */
export async function fetchVentas30PorModelo(): Promise<Map<string, number> | null>

/** Equipos `assigned` en andreani_wh con pedido ni expedido ni cancelado. */
export async function fetchAVerificar(): Promise<{ imei: string; modelo: string; pedido: string; estado: string }[] | null>

/** Unidades `available` en `in_transit_andreani` por SKU. */
export async function fetchTransitoPorSku(): Promise<Map<string, number> | null>

/** Busca lecturas en inventory_items.imei. null si la réplica no responde. */
export async function buscarSeriales(codigos: string[]): Promise<Map<string, ItemSerial> | null>
```

- [ ] **Step 1: Implementar.** Fuentes, todas verificadas contra la réplica el 2/1:
  - Celulares: `inventory_items` `status = 'available'`, agrupado por `sku` y `physical_location`; modelo = `COALESCE(dm.name, ii.model_code)` con `device_models dm ON dm.model_code = ii.model_code`; nombre = `store_products.display_name` del SKU o el modelo.
  - Accesorios (solo `andreani`): saldo de `addon_stock_movements` con `location = 'andreani_wh'`, `HAVING SUM(delta) > 0`, sin SKU `KS-%` (mismo criterio que `SQL_ACCESORIOS` en `lib/existencia-final-datos.ts`).
  - GOmarket: `commerce_inventory_movements` con `disposition = 'sellable'` y `kind NOT IN ('reserve','release','commit')`, agrupado por `sku_id` y `location_id`, `HAVING SUM(quantity) > 0`; ubicación por `commerce_inventory_locations.slug` (`andreani-wh` / `local`); nombre = `commerce_products.name`.
  - Lectura GOcelular: por SKU, la fila más reciente de `wh_stock_readings` con `medido = true` (`DISTINCT ON (sku) … ORDER BY sku, run_at DESC`): `and_disponible`, `and_total`, `run_at`.
  - Lectura GOmarket: `commerce_inventory_balances` en `andreani-wh`, `disposition = 'sellable'`, `andreani_disponible IS NOT NULL`: `andreani_disponible`, `andreani_applied_at`; `total = null`.
  - A verificar: la consulta del spec (join `store_orders.gocuotas_order_id::text = ii.assigned_to_order_id`, `andreani_wh_pedidos.estado NOT IN ('expedido','cancelled')`).
  - Todas devuelven `null` ante error de conexión o consulta, con `console.error` (patrón de `fetchDatosExistencia`).
- [ ] **Step 2: Verificar contra la réplica** con un script temporal fuera del repo que imprima totales. Esperado al 2/1: Andreani celulares ≈ 4.417 u; accesorios ≈ 3.707 u; GOmarket Andreani 19 SKU / 742 u; GOmarket local 45 SKU / 506 u; lectura GOmarket 28 SKU; a verificar 47 equipos. Diferencias chicas por ventas del fin de semana son esperables; un orden de magnitud distinto es un error de consulta.
- [ ] **Step 3:** `npx tsc --noEmit` limpio. `git add lib/conteo-inventario-datos.ts && git commit -m "feat(conteo): lecturas de stock y de Andreani"`

---

### Task 4: Server actions

**Files:**
- Create: `lib/actions/conteo-inventario.ts`
- Test: `__tests__/conteo-inventario-actions.test.ts`

**Interfaces:**
- Consumes: Task 1 (lógica), Task 3 (datos), `createAdminClient`, `leerDepositosNotas` de `@/lib/actions/despachos-locales`, `control_stock_ajustes` (fantasmas vigentes).
- Produces:

```ts
type Res<T = object> = ({ ok: true } & T) | { error: string }

// Admin
export async function crearConteo(planilla: Planilla): Promise<Res<{ id: string }>>
export async function regenerarFoto(conteoId: string): Promise<Res>           // solo sin nada contado ni leído
export async function actualizarDesdeAndreani(conteoId: string): Promise<Res<{ actualizadas: number; sinLectura: number }>>
export async function guardarAndreaniManual(lineaId: string, valor: number | null): Promise<Res>
export async function pegarAndreani(conteoId: string, texto: string): Promise<Res<{ cargadas: number; agregadas: number; ignoradas: string[] }>>
export async function guardarObjetivo(conteoId: string, modelo: string, objetivo: number): Promise<Res>
export async function guardarExplicacion(lineaId: string, texto: string): Promise<Res>
export async function cerrarConteo(conteoId: string, forzar: boolean): Promise<Res>
export async function listarConteos(): Promise<ConteoResumen[]>
export async function getConteoAdmin(conteoId: string): Promise<ConteoAdmin | null>

// Link público (token)
export async function getConteoPublico(token: string): Promise<ConteoPublico | null>
export async function guardarContado(token: string, lineaId: string, contado: number | null, quien: string): Promise<Res>
export async function agregarFilaPublico(token: string, fila: { deposito: Deposito; sku: string; nombre: string; contado: number }, quien: string): Promise<Res>
export async function registrarLecturas(token: string, codigos: string[], quien: string): Promise<Res<{ resultados: ReturnType<typeof clasificarLectura>[]; progreso: Record<string, number> }>>

export interface ConteoPublico {
  planilla: Planilla; estado: 'abierto' | 'cerrado'
  lineas: { id: string; deposito: Deposito; negocio: Negocio; tipo: TipoLinea; sku: string; modelo: string; nombre: string; contado: number | null }[]
  objetivos: Record<string, number>; progreso: Record<string, number>   // validados por modelo
}
export interface ConteoAdmin {
  id: string; planilla: Planilla; estado: 'abierto' | 'cerrado'; token: string; fotoAt: string
  lineas: LineaConteo[]; objetivos: Record<string, number>; progreso: Record<string, number>
  sugerencias: Record<string, string[]>                               // por id de línea
  seriales: { codigo: string; resultado: string; modelo: string | null; motivo: string | null; leidoPor: string | null; leidoAt: string }[]
  aVerificar: { imei: string; modelo: string; pedido: string; estado: string }[]
  resumen: ResumenConteo[]
}
```

- [ ] **Step 1: Tests que fallan** — Supabase y el módulo de datos simulados con `vi.mock` (patrón de los tests de actions existentes):

```ts
it('getConteoPublico no expone nosotros ni andreani', async () => {
  const c = await getConteoPublico('tok')
  expect(JSON.stringify(c)).not.toMatch(/nosotros|andreani/i)
})
it('token inexistente o conteo cerrado: guardarContado devuelve error y no escribe', async () => {})
it('guardarContado actualiza solo la fila indicada, filtrando por id y conteo_id', async () => {
  // el update simulado recibe exactamente { contado: 5, contado_por: 'Ana', contado_at: <iso> } y eq('id', L1), eq('conteo_id', C1)
})
it('guardarContado acepta 0 y null como valores distintos; rechaza negativos y decimales', async () => {})
it('registrarLecturas: si buscarSeriales devuelve null no guarda nada y devuelve error', async () => {
  expect(res).toEqual({ error: expect.stringMatching(/reintent/i) }); expect(insertSeriales).not.toHaveBeenCalled()
})
it('registrarLecturas guarda validado, alerta y no reconocido; no guarda descartado ni repetido', async () => {})
it('actualizarDesdeAndreani no pisa líneas con origen manual o pegado', async () => {})
it('pegarAndreani agrega con nosotros = 0 los SKU que no estaban y marca origen pegado', async () => {})
it('crearConteo locales: separa Go y Genesio, y duplica el SKU en conflicto con compartido = true', async () => {})
it('cerrarConteo sin forzar falla si hay filas sin contar; forzando cierra', async () => {})
it('regenerarFoto falla si ya hay algo contado o leído', async () => {})
```

- [ ] **Step 2:** `npx vitest run __tests__/conteo-inventario-actions.test.ts` → FALLA.
- [ ] **Step 3: Implementar.** Decisiones:
  - Token: `crypto.randomUUID()` sin guiones.
  - `crearConteo`: foto (Task 3) → líneas; planilla `andreani` toma las filas `andreani_wh` con `deposito = 'andreani'`; planilla `locales` toma las `local`: celulares → `go`; GOmarket → `genesio` si el SKU está en `leerDepositosNotas().genesio`, si no `go`; si está en `conflicto`, una línea en cada depósito con `compartido = true`. Objetivos con `objetivosMuestra` (unidades por modelo de la foto + `fetchVentas30PorModelo`), solo `tipo = 'celular'`. En `andreani` además guarda `a_verificar` y `transito`, y corre `actualizarDesdeAndreani`.
  - Si la réplica devuelve `null` en la foto: error «No se pudo leer la base de GOcelular, reintentá», sin crear nada.
  - Las actions de admin validan sesión con rol admin igual que `lib/actions/auditoria-stock.ts` / las demás actions de admin; las públicas validan token y `estado = 'abierto'`.
  - `registrarLecturas`: `yaLeidos` = códigos ya guardados del conteo; inserta con `onConflict (conteo_id, codigo)` ignorando duplicados; `progreso` = validados por modelo.
  - `getConteoAdmin`: `sugerencias` con `sugerirExplicaciones`, fantasmas de `control_stock_ajustes` vigentes por SKU y `transito` del conteo.
  - `revalidatePath('/inventario/conteo')` en las escrituras de admin.
- [ ] **Step 4:** `npx vitest run __tests__/conteo-inventario-actions.test.ts` → PASA. `npx tsc --noEmit` limpio.
- [ ] **Step 5:** `git add lib/actions/conteo-inventario.ts __tests__/conteo-inventario-actions.test.ts && git commit -m "feat(conteo): acciones del conteo de inventario"`

---

### Task 5: Pantalla de conteo para tablets

**Files:**
- Create: `app/share/conteo/page.tsx`, `app/share/conteo/ConteoClient.tsx`

**Interfaces:**
- Consumes: `getConteoPublico`, `guardarContado`, `agregarFilaPublico`, `registrarLecturas`, `ConteoPublico` (Task 4).

- [ ] **Step 1: `page.tsx`** — `force-dynamic`, token por `searchParams.token` (patrón de `app/share/asn/page.tsx`); sin token o sin conteo: «Acceso no autorizado»; conteo cerrado: «Este conteo ya se cerró».
- [ ] **Step 2: `ConteoClient.tsx`** (client component):
  - Al abrir pide el nombre de quien cuenta una vez y lo guarda en `localStorage`.
  - Dos pestañas: **Cantidades** y **Seriales**.
  - **Cantidades:** secciones por depósito (en `locales`: Go y Genesio) y dentro por negocio/tipo; filtro Total / GOcelular / GOmarket; buscador por SKU o nombre; filas agrupadas por modelo; un input numérico por fila que guarda al salir del campo y muestra guardado / error con reintento; contador «N de M filas contadas»; botón «Agregar algo que no está en la lista». Nunca muestra Nosotros ni Andreani.
  - **Seriales:** campo con foco permanente que recibe el lector (Enter por lectura); las lecturas se mandan de a lotes cortos a `registrarLecturas`; aviso por lectura: verde «validado · modelo», gris «no reconocido, probá el otro código de la caja», rojo «alerta · motivo», sin bloquear la siguiente lectura; si la action devuelve error, las lecturas quedan en cola local y se reintentan; tablero de progreso por modelo («G06 64gb: 42/60») con tilde al llegar al objetivo, y la leyenda «Tomá los equipos de al menos 3 pallets o posiciones distintas».
  - Refresca `getConteoPublico` cada 30 s para ver lo cargado por otras tablets, sin pisar el campo que se está editando.
  - Estilos: Tailwind, mismas clases base que `app/share/asn/ChecklistClient.tsx`; objetivos táctiles de 44 px.
- [ ] **Step 3: Verificar en el navegador** con `npm run dev` y un conteo de prueba: cargar una cantidad, recargar y verla; escribir un IMEI disponible real, uno inexistente de 15 dígitos y un texto corto, y ver los tres avisos; abrir en dos pestañas y confirmar que cada una ve lo de la otra tras el refresco. Probar a 768 px de ancho.
- [ ] **Step 4:** `npm run lint` limpio. `git add app/share/conteo && git commit -m "feat(conteo): pantalla de conteo por link"`

---

### Task 6: Pantalla de admin

**Files:**
- Create: `app/(admin)/inventario/conteo/page.tsx`, `app/(admin)/inventario/conteo/ConteoAdminClient.tsx`
- Modify: `app/(admin)/inventario/page.tsx` (link «Conteo de inventario» junto a los accesos existentes)

**Interfaces:**
- Consumes: actions de admin y `ConteoAdmin` (Task 4); `agruparPorModelo` (Task 1); `xlsx`.

- [ ] **Step 1: `page.tsx`** — lista de conteos (planilla, fecha, estado, avance) y botones «Nuevo conteo Andreani» / «Nuevo conteo Locales»; con `?id=` muestra el detalle.
- [ ] **Step 2: `ConteoAdminClient.tsx`:**
  - Encabezado: link para las tablets con botón copiar, fecha de la foto, «Regenerar foto» (deshabilitado si ya hay conteo), «Actualizar desde Andreani», «Pegar de Andreani» (textarea de dos columnas, muestra cargadas / agregadas / ignoradas), «Exportar a Excel», «Cerrar conteo».
  - Resumen por negocio (`resumen`).
  - Tabla: columnas Modelo / SKU, Nosotros, Andreani, Contado, Dif vs nosotros, Dif vs Andreani, Explicación; fila de subtotal por modelo con `agruparPorModelo`; filtro Total / GOcelular / GOmarket y «solo con diferencia». En `locales` no hay columnas de Andreani y se separa por depósito. Andreani editable por fila, con etiqueta de origen y fecha; una lectura anterior al 31/12 07:38 ARG o faltante se marca «cargar a mano». Diferencias en rojo / verde; sin contar en gris. Explicación: texto editable más las sugerencias como botones que lo completan.
  - Seriales: progreso por modelo con objetivo editable, lista de alertas (rojo) y de no reconocidos.
  - «A verificar» (solo Andreani): tabla informativa de los equipos asignados sin despacho.
  - Cerrar: si hay filas sin contar, confirma «Quedan N filas sin contar. ¿Cerrar igual?» y llama con `forzar = true`.
  - Excel: una hoja con las líneas y subtotales, otra con los seriales, otra con «a verificar».
- [ ] **Step 3: Verificar en el navegador:** crear un conteo Andreani real y comparar el total de Nosotros con los números de Task 3; confirmar que la columna Andreani trae lectura con fecha; cargar uno a mano, actualizar desde Andreani y ver que no se pisa; pegar dos filas; crear un conteo Locales y ver Go y Genesio separados; exportar y abrir el Excel; cerrar un conteo de prueba y ver que el link público queda bloqueado. Borrar los conteos de prueba.
- [ ] **Step 4:** `npm test && npx tsc --noEmit && npm run lint` limpios. `git add "app/(admin)/inventario" && git commit -m "feat(conteo): comparación y cierre del conteo en Inventario"`

---

### Task 7: Salida a producción

- [ ] **Step 1:** Revisión de la rama completa (`superpowers:requesting-code-review`) y corrección de lo que surja.
- [ ] **Step 2:** Pedir el OK explícito de Emiliano para el deploy. Con el OK: merge a `master` y `npx vercel deploy --prod --yes`.
- [ ] **Step 3: Verificar en producción:** crear el conteo Andreani y el de Locales del lunes, abrir cada link en una tablet, cargar y borrar una cantidad de prueba, y pasarle a Emiliano los dos links y la lista de filas marcadas «cargar a mano».
