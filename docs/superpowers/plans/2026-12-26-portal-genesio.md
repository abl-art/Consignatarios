# Portal de despachos para Genesio — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline, TDD). Una tarea = un commit.

**Goal:** portal con login para que Genesio imprima etiquetas, tilde «preparado» y vea su tablero; carga masiva de etiquetas para Yami; depósito local en la nota de pedido.

**Architecture:** lógica pura en `lib/despacho-genesio.ts` (sin red), servidor en `lib/actions/despacho-genesio.ts` (sin `'use server'`, recibe `admin` y funciones de lectura), acciones delgadas con chequeo de sesión en `lib/actions/despacho-portal.ts` y `despacho-etiquetas.ts`. Lee la réplica con `getLocales()`/`fetchPedidosLocalesRawVivo`; escribe en Supabase.

**Tech Stack:** Next.js App Router, Supabase (auth + Postgres + Storage), vitest, `unpdf` (texto de PDF, autorizado por Emiliano 26/12), `pdf-lib` (unir etiquetas para «Imprimir todas», misma autorización), `jszip` (ya instalado).

**Spec:** `docs/superpowers/specs/2026-12-26-portal-genesio-design.md`

## Global Constraints

- No loguear filas ni nombres de clientes. Al cliente del portal solo el DTO `PedidoPortal`.
- Tablas con RLS habilitado y sin políticas. Bucket `etiquetas-despacho` privado.
- Rol `despacho` (`app_metadata.rol`) con `app_metadata.proveedor = 'genesio'`; fuera de `/despacho` no entra a nada.
- Horario hábil: lunes a viernes, 8 a 18, hora de Argentina (UTC−3 fijo). Sin feriados.
- Sin «atrasado» ni objetivo de horas.
- Nada se escribe si la réplica no responde.
- No aplicar la migración en producción ni desplegar sin OK de Emiliano.

## Review Focus

1. Un operador `despacho` llamando una acción con el `groupId` de un pedido del depósito de Go → rechazo.
2. Dos tildes simultáneos → un solo `preparado_por`; el segundo recibe quién y cuándo.
3. Pedido tildado que luego se cancela → una sola tarea «NO ENTREGAR» aunque la sincronización corra dos veces.
4. Réplica caída → el portal avisa y no escribe; nunca lista vacía silenciosa.
5. PDF sin tracking reconocible, repetido o no-PDF en la carga masiva → queda en «no reconocidas», no rompe la carga.

---

### Task 1: migración y lógica pura

**Files:** Create `supabase/migrations/20261226_despacho_genesio.sql`, `lib/despacho-genesio.ts`, `__tests__/despacho-genesio.test.ts`.

**Produces:**
- Tablas `despachos_preparacion` (pk `group_id`) y `despachos_preparacion_eventos` (columnas del spec, más `sin_stock_revertido` en `tipo`), `alter table despachos_locales add column if not exists preparado_genesio_at timestamptz`, bucket privado.
- `diaHabilDe(iso): string` (YYYY-MM-DD AR; después de las 18, sábado o domingo → siguiente hábil).
- `horasHabilesEntre(desdeISO, hastaISO): number`.
- `trackingsEnTexto(texto): string[]` (secuencias de 15 dígitos; Andreani usa 360…).
- `asignarEtiquetas(archivos: {nombre, texto}[], candidatos: {groupId, orderNumber, tracking, tieneEtiqueta}[])` → `{ asignadas, noReconocidas, repetidas, sinPdf }`.
- `type FilaPreparacion`, `type PedidoPortal`, `armarPortal(pedidos: PedidoLocal[], filas: FilaPreparacion[], desdeISO, ahoraISO)` → `{ paraPreparar, listos, noEntregar, sinStock, despachados }`.
- `cambiosDeSincronizacion(pedidos, filas)` → `{ anular: {groupId, motivo, estabaTildado}[], retiradosSinMarcar: string[] }`.
- `tableroDeposito(filas, hoyISO)` → hoy (recibidos/preparados/pendientes/anteriores), serie 14 días hábiles, % en el día semana actual y anterior, retirados sin tildar, sin stock del mes, mediana horas hábiles de la semana.

Tests: cada función con los casos del spec (borde 18:00, viernes 19 hs → lunes, fin de semana; mixto y `go` fuera; anterior a la fecha de arranque fuera; tracking cambiado → `etiqueta_regenerada`; cancelado tildado → noEntregar hasta aviso visto).

### Task 2: servidor

**Files:** Create `lib/actions/despacho-genesio.ts`, `lib/etiqueta-local.ts`, `__tests__/despacho-genesio-server.test.ts` (fake de Supabase en memoria, como `despachos-locales-server.test.ts`).

**Produces** (todas reciben `quien: {id, nombre}` salvo lecturas):
- `leerPortal(ahora?)` → `{ datos, error }` (corre `sincronizarPreparacion` antes; si la réplica falla devuelve error).
- `marcarPreparado(groupId, quien)`, `deshacerPreparado(groupId, quien)`, `marcarSinStock(groupId, motivo, quien)`, `revertirSinStock(groupId, quien)`, `marcarAvisoVisto(groupId, quien)` → `{ ok } | { error }`. Revalidan contra `fetchPedidosLocalesRawVivo`.
- `sincronizarPreparacion(ahora?)` → `{ anulados, noEntregar, retiradosSinMarcar }`; tarea de backlog solo si el update devolvió fila.
- `registrarEtiquetas(items: {groupId, pdf: Buffer}[], quien)`, `obtenerEtiqueta(groupId)`, `registrarDescarga(groupId, quien)`.
- `leerTablero(ahora?)`.

### Task 3: acceso

**Files:** Modify `middleware.ts`, `app/login/page.tsx` (si redirige por rol), `lib/actions/usuarios.ts` (alta de usuario `despacho`); Create `app/(despacho)/despacho/layout.tsx`, `lib/despacho-sesion.ts` (`requiereDespacho(): {id, nombre, proveedor, soloLectura}`), tests de middleware si existen.

Reglas: rol `despacho` → solo `/despacho`, `/login`, `/establecer-password`, `/auth/*`; `/login` con sesión `despacho` → `/despacho`; otros roles no entran a `/despacho` salvo `admin` (solo lectura).

### Task 4: portal

**Files:** Create `lib/actions/despacho-portal.ts` (`'use server'`), `app/(despacho)/despacho/page.tsx`, `PortalClient.tsx`, `app/api/despacho/etiqueta/[groupId]/route.ts`, `app/api/despacho/etiquetas/route.ts` (todas unidas), `__tests__/despacho-portal.test.tsx`.

Pantalla del spec: tarjetas, bloque NO ENTREGAR, lista con Imprimir / Preparado (deshabilitado hasta imprimir; confirma si >1 unidad) / No lo tengo, Deshacer 30 min, pestañas Listos y Tablero, modo sin conexión, refresco cada 3 min y al volver a la pestaña.

### Task 5: carga de etiquetas (Yami)

**Files:** Create `lib/actions/despacho-etiquetas.ts` (`'use server'`, `requierePermiso('compras','envios','editar')`), `app/(admin)/compras/envios/EtiquetasGenesio.tsx`, test; Modify `LocalesTable.tsx`. Instalar `unpdf` y `pdf-lib`.

Dos pasos: `analizarEtiquetas(FormData)` → propuesta (sin guardar); `confirmarEtiquetas(asignaciones)` → guarda. Acepta PDFs sueltos o `.zip`.

### Task 6: depósito en la nota de pedido

**Files:** Modify `lib/despachos-locales.ts` (`skusGenesio`, conflicto), tipo `Pedido`, `app/(admin)/compras/gestor/GestorClient.tsx`; tests.

### Task 7: 360 interno

**Files:** Modify `lib/actions/despachos-locales.ts` (corte copia `preparado_genesio_at`, sincroniza; texto «subila en Etiquetas de Genesio»), `LocalesTable.tsx` (estado y tarjeta «Preparado por Genesio»), `vercel.json` + `app/api/cron/despacho-sync/route.ts` (`*/15 11-20 * * 1-5`); tests.

### Task 8: revisión final

Revisor independiente sobre toda la rama; un solo pase de arreglos con test RED→GREEN.
