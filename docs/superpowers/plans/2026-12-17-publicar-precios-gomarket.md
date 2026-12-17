# Publicar precios de GOmarket — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publicar desde /canales/lista-precios?tienda=gomarket los PVP de la lista en GOmarket, con prueba, diff y tildes.

**Architecture:** Lógica pura en `lib/gomarket-prices.ts` (armado de líneas, diff, traducción de respuesta), cliente HTTP firmado en el mismo archivo, server actions en `lib/actions/publicar-precios-gomarket.ts`, modal cliente `PublicarPreciosGomarket.tsx`. La publicación de GOcelular no se toca.

**Tech Stack:** Next.js 14 (server actions), TypeScript, vitest, pg (réplica GOcelular), Supabase.

**Spec:** `docs/superpowers/specs/2026-12-17-publicar-precios-gomarket-design.md`

## Global Constraints

- URL `https://gocelular.gocuotas.com/api/webhooks/commerce/v1/prices`; headers `X-Commerce-Signature`, `X-Commerce-Timestamp`, `Idempotency-Key` = `batch_reference`; secret `GOMARKET_WEBHOOK_SECRET`; firma con `signWebhook`/`buildTimestamp` de `lib/gocelular-webhook.ts`.
- Body: `{mode:'validate'|'apply', storefront:'go-market', batch_reference, lines}`; línea `{line_reference, sku, expected_price, expected_compare_at_price, new_price, new_compare_at_price}`; montos string con 2 decimales (`formatearPesos`), las dos claves de tachado siempre presentes (null = sin tachado).
- 1 a 100 líneas; variación máxima 50 % por línea; tachado nuevo > precio nuevo.
- Nunca partir un lote ni reintentar un 4xx. Se reintenta solo red caída / 5xx (misma referencia).
- Textos al usuario en castellano rioplatense, sin jerga técnica.

## Review Focus

- Precio vigente con decimales o formato distinto ("1011600" vs "1011600.00"): `expected_price` sale siempre con 2 decimales. → Task 1.
- Tachado vigente ≤ precio nuevo: se manda null y se avisa, no se rompe el lote. → Task 1.
- Más de 100 líneas tildadas: error claro antes de enviar. → Task 3.
- Respuesta 200 sin `lines` o con campos desconocidos: el diff igual se muestra con nuestros números. → Task 1.
- Apply sin respuesta (timeout): el modal conserva referencia y líneas para reintentar igual. → Task 4 (verificación manual).

---

### Task 1: Lógica pura

**Files:** Create `lib/gomarket-prices.ts`, `__tests__/gomarket-prices.test.ts`

**Interfaces — Produces:**
```ts
export interface ListingVigente { price: string; compareAt: string | null }
export interface LineaPrecioGm { line_reference: string; sku: string; expected_price: string; expected_compare_at_price: string | null; new_price: string; new_compare_at_price: string | null }
export interface FilaDiffGm { sku: string; nombre: string; actual: number; nuevo: number; deltaPct: number; cuota: number; multiploPropio: boolean; cambia: boolean; avisos: string[]; linea: LineaPrecioGm }
export interface ExcluidaGm { nombre: string; motivo: string }
export const MAX_LINEAS_PRECIOS = 100
export function armarDiffGomarket(filas: FilaGomarket[], vigentes: Record<string, ListingVigente>, conMultiploPropio: ReadonlySet<string>): { diff: FilaDiffGm[]; excluidas: ExcluidaGm[] }
export interface RespuestaPreciosGm { result?: string; code?: string; request_id?: string; retryable?: boolean; lines?: { line_reference?: string; sku?: string; status?: string; [k: string]: unknown }[]; errors?: { path?: string; code?: string; message?: string; sku?: string; line_reference?: string; [k: string]: unknown }[] }
export function traducirRespuestaPrecios(skus: string[], ok: boolean, status: number, body: RespuestaPreciosGm | null): { mensaje: string; porSku: Record<string, { ok: boolean; texto: string }> }
```

- [ ] **Step 1: tests que fallan** (`armarDiffGomarket`)
  - costo 100000 × 1.4 → PVP 140400; vigente `{price:'150000', compareAt:null}` → línea `expected_price '150000.00'`, `new_price '140400.00'`, ambos tachados null, `deltaPct -6.4`, `cuota 15600`, `cambia true`, `line_reference '1'`.
  - vigente igual al PVP → `cambia false`, sigue en el diff.
  - sin costo → excluida «sin costo cargado»; sin vigente → «sin publicación en GOmarket»; sin código → idem; delta > 50 % → «cambia más de 50 %: GOmarket no lo acepta, se carga desde su admin».
  - tachado vigente '200000.00' y PVP 140400 → `new_compare_at_price '200000.00'`; tachado '140000.00' → null + aviso «el precio tachado deja de mostrarse».
  - `multiploPropio` según el set (por `productoId`).
  - dos filas con el mismo código (caso real Bicimoto duplicada): solo una línea.
- [ ] **Step 2: tests que fallan** (`traducirRespuestaPrecios`)
  - ok con `lines:[{sku:'A',status:'would_update'},{line_reference:'2',status:'unchanged'}]` → porSku A «Va a cambiar», B «Sin cambio».
  - 409 `errors:[{path:'lines[1].expected_price',code:'price_drift'}]` → porSku del 2.º SKU con «Alguien cambió este precio en GOmarket…», mensaje general que pide volver a probar.
  - 403 `code:'endpoint_disabled'` → «GOmarket todavía no habilitó la publicación. La prueba sí funciona.»
  - status 0 → «GOmarket no respondió. Podés reintentar: no se duplica.»
  - 200 body null → mensaje vacío, porSku `{}`.
- [ ] **Step 3:** `npx vitest run __tests__/gomarket-prices.test.ts` → FAIL (módulo inexistente)
- [ ] **Step 4:** implementar. Δ % = `round((nuevo−actual)/actual×1000)/10`.
- [ ] **Step 5:** tests PASS; commit.

### Task 2: Cliente HTTP y lectura en vivo

**Files:** Modify `lib/gomarket-prices.ts`, `lib/gocelular.ts` (reemplazar `fetchPreciosListingGomarketLive` y su export cacheado), `lib/actions/lista-precios-canales.ts` (usar la lectura nueva), `__tests__/gomarket-prices.test.ts`

**Interfaces — Produces:**
```ts
// lib/gomarket-prices.ts
export async function enviarPreciosGomarket(mode: 'validate' | 'apply', batchReference: string, lines: LineaPrecioGm[]): Promise<{ ok: boolean; status: number; body: RespuestaPreciosGm | null }>
// lib/gocelular.ts — sin cache; solo storefront go-market, listing published, fila activa
export async function fetchListingsGomarketVivo(): Promise<Record<string, { price: string; compareAt: string | null }>>
```

- [ ] **Step 1: test que falla** con `fetch` mockeado (`vi.stubGlobal`) y `GOMARKET_WEBHOOK_SECRET` de prueba: URL exacta, los tres headers, `Idempotency-Key === batch_reference`, body con `mode`, `storefront:'go-market'`, y firma = `signWebhook(secret, ts, body)` sobre el body tal cual viajó; un 409 no se reintenta (1 llamada); un 502 seguido de 200 → ok (2 llamadas, timers falsos); sin secret → `code 'secret_no_configurado'` sin llamar a fetch.
- [ ] **Step 2:** FAIL → implementar (3 intentos, backoff 2 s/4 s, timeout 30 s por intento; `endpoint_disabled` no se reintenta) → PASS.
- [ ] **Step 3:** `fetchListingsGomarketVivo` + `getListaPreciosGomarket` arma `preciosListing` desde ella (`Number(price) > 0`). `npx tsc --noEmit` limpio; `npx vitest run` verde.
- [ ] **Step 4:** verificar contra la réplica real con un script temporal: 42 SKU, `PHCT302B` = 1332900. Commit.

### Task 3: Server actions

**Files:** Create `lib/actions/publicar-precios-gomarket.ts`

**Interfaces — Produces:**
```ts
export interface PreviewGomarket { error?: string; batchReference?: string; diff?: (FilaDiffGm & { estado: { ok: boolean; texto: string } | null })[]; excluidas?: ExcluidaGm[]; requestId?: string | null; pruebaOk?: boolean }
export async function previewPreciosGomarket(): Promise<PreviewGomarket>
export async function aplicarPreciosGomarket(batchReference: string, lineas: LineaPrecioGm[]): Promise<{ ok: boolean; mensaje: string; requestId: string | null; porSku: Record<string, { ok: boolean; texto: string }> }>
```

- [ ] **Step 1:** `previewPreciosGomarket`: `requierePermiso('canales','lista-precios','operar')`; lee `getListaPreciosGomarket()` + `fetchListingsGomarketVivo()` + claves `listaprecios_multiplo_%` (set de múltiplo propio); `armarDiffGomarket`; si no hay líneas → error; si > 100 → manda a validar solo las que cambian y, si siguen siendo > 100, error «Hay N cambios y GOmarket acepta 100 por vez…»; referencia `LP-GM-YYYYMMDD-HHMMSS` (hora argentina, `ahoraArgentina`); `validate`. Si la prueba falla, devuelve igual el diff con `pruebaOk:false`, el mensaje y los estados por línea (para destildar lo rechazado y volver a probar).
- [ ] **Step 2:** `aplicarPreciosGomarket`: permiso; valida forma (1–100 líneas, strings, referencia `^LP-GM-[0-9-]+$`); `apply`; `revalidatePath('/canales/lista-precios')`; log `console.info` con usuario, referencia, cantidad, http, request_id (sin montos ni secretos).
- [ ] **Step 3:** `npx tsc --noEmit` limpio. Commit.

### Task 4: Interfaz

**Files:** Create `app/(admin)/canales/lista-precios/PublicarPreciosGomarket.tsx`; Modify `ListaGomarketTable.tsx` (botón a la derecha del múltiplo general; comentario y pie), `page.tsx` (bajada de GOmarket)

- [ ] **Step 1:** modal calcado de `PublicarPrecios.tsx`: columnas tilde · Producto (+ chip «múltiplo general») · Tienda hoy · Nuevo · Δ % · Cuota · Estado/avisos. Tildadas por defecto: `cambia && multiploPropio && estado?.ok !== false`. Las que no cambian, grises y sin tilde. Lista de excluidas con motivo al pie. Muestra referencia y `request_id` de la prueba. Botón «Publicar N cambios» (deshabilitado con 0 o si la prueba falló para alguna tildada); tras un error de apply el modal queda abierto con el mensaje y el botón pasa a «Reintentar». Éxito: cierra, cartel verde, `router.refresh()`.
- [ ] **Step 2:** textos: bajada «…El precio se publica desde acá con "Publicar precios en tienda"; la columna Dif controla los desvíos.» y pie equivalente.
- [ ] **Step 3:** `npx tsc --noEmit`, `npx next lint --dir app/\(admin\)/canales`, `npx vitest run` verdes. Commit.

### Task 5: Verificación de punta a punta

- [ ] `npm run build` limpio.
- [ ] Revisión del diff completo de la rama por un revisor independiente (`revisor-codigo`); corregir lo que encuentre.
- [ ] Tras el deploy: correr la prueba real desde la pantalla y registrar resultado y `request_id` para Pedro.
