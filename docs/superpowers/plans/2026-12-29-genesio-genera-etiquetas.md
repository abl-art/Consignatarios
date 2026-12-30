# Genesio genera sus etiquetas — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** el operador de Genesio genera la etiqueta desde su portal; Yami solo recibe excepciones.

**Architecture:** una fila de `despachos_preparacion` por pedido desde que queda listo (la da de alta el sincronizador). La etiqueta se agrega a la fila al generarla (POST/GET `local-labels` de GOcelular, firmado) o al importarla si se generó por fuera. Lógica pura en `lib/despacho-genesio.ts`, escrituras en `lib/actions/despacho-genesio.ts`.

**Tech Stack:** Next.js 14, Supabase (service role), vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-genesio-genera-etiquetas-design.md`

## Global Constraints

- Genesio solo ve pedidos GoMarket, depósito Genesio, sin conflicto, `estado === 'a_preparar'` (o con etiqueta vigente).
- Nunca repetir el POST ante 500 / sin respuesta: se consulta el GET.
- Sin PII ni respuestas completas en logs: solo número de pedido y código.
- El secreto (`GOCELULAR_WEBHOOK_SECRET`) solo en servidor.
- Gracia de réplica: 15 min. Candado «generando»: 10 min.
- Textos de interfaz en español rioplatense.

## Review Focus

- Réplica atrasada tras generar: la fila no se anula ni desaparece dentro de la gracia.
- Dos operadores generan a la vez: un solo POST.
- POST 200 con GET caído: queda seguimiento sin PDF y se completa después.
- Fila anulada con «NO ENTREGAR» sin confirmar: no se da de alta de nuevo.
- Filas existentes (con etiqueta, sin `listo_at`) siguen funcionando igual.

---

### Task 1: migración y cliente del endpoint

**Files:** Create `supabase/migrations/20261229_genesio_genera_etiquetas.sql`; Modify `lib/gocelular-webhook.ts`; Test `__tests__/gocelular-local-labels.test.ts`.

**Produces:**
- Columnas: `listo_at`, `generando_at`, `trabado_at`, `trabado_motivo`, `trabado_origen ('atencion'|'generar')`, `error_etiqueta_at`, `error_etiqueta_por`, `error_etiqueta_motivo`; `tracking` y `etiqueta_cargada_at` nullable; tipos de evento nuevos.
- `postEtiquetaLocal(groupId): Promise<RespuestaLocal<{ trackings: string[] }>>`
- `getEtiquetaLocal(groupId): Promise<RespuestaLocal<{ pdf: Buffer }>>`
- `type RespuestaLocal<T> = ({ ok: true } & T) | { ok: false; status: number; code: string; mensaje: string }`

Tests: firma `timestamp.rawBody` en POST y `timestamp.groupId` en GET; 200; error con `errors[0].message`; sin respuesta → status 0.

### Task 2: lógica pura

**Files:** Modify `lib/despacho-genesio.ts`; Test `__tests__/despacho-genesio.test.ts`.

**Produces:**
- `FilaPreparacion` con las columnas nuevas; `PedidoPortal` con `conEtiqueta`, `faltaPdf`, `generando`, `listoAt`, `trabadoMotivo`, `puedeReintentar`, `errorMotivo`; `DatosPortal` con `trabados` y `porError`.
- `veGenesio(p)`, `enGracia(f, ahoraMs)`, `filaVigente(f, p, ahoraMs)`.
- `clasificarPost(r): 'trabado' | 'reintentar' | 'consultar' | 'error'`, `clasificarGet(r): 'creada' | 'generando' | 'reintentar' | 'trabado'`.
- `cambiosDeSincronizacion(pedidos, filas, desdeISO, ahoraISO)` suma `altas`, `importar`, `trabar`, `destrabar`, `revisarGenerando`.
- `tableroDeposito`: pendientes sin trabados ni errores, mediana desde `listo_at`, `erroresMes`.

### Task 3: acciones de servidor

**Files:** Modify `lib/actions/despacho-genesio.ts`, `lib/actions/despacho-portal.ts`; Test `__tests__/despacho-genesio-server.test.ts`.

**Produces:** `generarEtiqueta(groupId, quien, ahora)`, `marcarErrorEtiqueta(groupId, motivo, quien, ahora)`, `revertirErrorEtiqueta(groupId, quien, ahora)`; `marcarSinStock` sin etiqueta; sincronizador con alta, importación, trabados y candados colgados; acciones `accionGenerar`, `accionErrorEtiqueta`, `accionEraCorrecta`.

### Task 4: pantalla del portal

**Files:** Modify `app/(despacho)/despacho/PortalClient.tsx`; Test `__tests__/despacho-portal.test.tsx`.

Botones «Generar etiqueta», tanda con confirmación y contador, «La generé por error», bloques «Trabados» y «Avisadas por error», textos del tablero.

### Task 5: 360 y tarea diaria

**Files:** Modify `lib/despachos-locales.ts`, `lib/actions/despachos-locales.ts`, `app/(admin)/compras/envios/LocalesTable.tsx`; Tests `despachos-locales*.test.ts`, `locales-table.test.tsx`.

Fuera `porSubir` / `faltaSubirEtiqueta`; marcas «Trabado» y «Etiqueta por error»; la tarea diaria lista solo el depósito de Go y una sección «Genesio — para mirar» (trabados y atrasados de más de 20 horas hábiles).

### Task 6: verificación

Suite completa, `tsc`, simulación con datos reales en solo lectura. Migración, merge, deploy y la nota a Yami: con el OK de Emiliano.
