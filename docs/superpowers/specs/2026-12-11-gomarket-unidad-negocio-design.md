# GOmarket como tercera unidad de negocio en 360 — diseño

Fecha: 11/12/2026 · Pedido por Emiliano · Estado: aprobado por Emiliano el 11/12/2026 (con el nombre GOcelular3ros)

## Por qué

GOmarket (tienda GM-*, vende celulares y otros productos) arrancó a vender el
14/11/2026 con su propio client de GOcuotas. La app 360 se armó con dos
mundos — venta propia (GOcelular) y venta de terceros — y GOmarket no encaja
en ninguno: hoy no aparece en Envíos, sus cuotas no entran a los ingresos del
flujo de fondos (los egresos por compras GOmarket sí) y no se puede elegir en
Cosechas ni en los indicadores.

## Datos verificados (11/12/2026, consultas de solo lectura)

- Owner / client ID de GOmarket en GOcuotas: **7110111** (ya existe como
  `CLIENT_ID_GOMARKET` en `lib/client-ids.ts`; NO está en `CLIENT_IDS_PROPIOS`).
- Base directa de GOcuotas (`orders`, `installments`): 3.021 órdenes creadas,
  273 entregadas y vigentes ($83,8M), 2.371 cuotas ($82,96M, vencimientos
  2/12/2026 → 10/8/2027).
- Réplica de GOcelular: **0 filas** del client 7110111 en `gocuotas_stores`,
  `gocuotas_orders` y `gocuotas_installments`.
- Operación GOmarket en la base de Pedro (tablas `commerce_*`):
  - `commerce_orders` (order_number GM-*, status, customer_*, delivery_type,
    total en pesos, paid_at, hold_until / hold_released_at,
    `gocuotas_order_id`, attention_reason, withdrawal_requested_at).
    Estados hoy: paid_on_hold 188, requires_attention 79, fulfilling 18,
    fulfilled 2, cancelled 17, payment_expired 3.142, pending_payment 8.
  - `commerce_fulfillment_groups` (un grupo por despacho de la orden; status
    queued 194, accepted 36, picking 8, in_transit 21, delivered 29,
    cancelled 17; location_id, current_attempt_id).
  - `commerce_fulfillment_attempts` (orden_wh, tracking y un timestamp por
    etapa: sent_at, accepted_at, picking_at, expedido_at, admitted_at,
    delivered_at).
  - `commerce_fulfillment_group_items`, `commerce_order_items` (sku_code,
    title, quantity), `commerce_refunds` (17), `commerce_invoices`,
    `commerce_order_events`.
- Las órdenes GM NO pasan por `store_orders` / `andreani_wh_pedidos` /
  `shipments`, que es de donde lee toda la página de Envíos.

## Objetivos

1. GOmarket es una unidad propia, distinta de GOcelular y de terceros, definida
   en un solo lugar del código.
2. Flujo de fondos: los ingresos incluyen las cuotas de GOmarket.
3. Envíos: se ve qué pedidos GOmarket están en cola, cuáles fueron piqueados y
   cuáles expedidos, y GOmarket aparece en las pestañas operativas.
4. Cosechas e indicadores (PD, DPD, Vintage, estado de cuotas): GOmarket se
   puede elegir por separado de GOcelular.

## No objetivos

- No se migran las listas legacy congeladas (`SQL_IDS_TODOS`: upselling,
  ventas por modelo de compras, ventas propias diarias).
- No se cambia el circuito de compras GOmarket ni Inventario/Stock/Lista de
  precios, que ya distinguen GOmarket.
- Rescates, Siniestros, Devoluciones y Pendiente de regreso para GOmarket
  quedan para una segunda vuelta (dependen de cómo Pedro modele los envíos de
  vuelta de commerce; decisión mía, ver "Decisiones tomadas por Claude").
- Carga de factura, Costos, Warehouse Andreani, ASN y Control Stock no cambian
  (no dependen de la orden de venta).

## Anti-objetivos

- Que GOmarket aparezca como un "merchant de terceros" en cualquier pantalla.
- Que una venta GOmarket se cuente dos veces (réplica + `commerce_orders`).
- Que los números históricos de GOcelular propio o de terceros cambien por
  sumar GOmarket.
- Queries nuevas sin filtro de universo contra la base directa de GOcuotas
  (es toda la plataforma; ver bug de prod del 17/9/2026).

## Restricciones

- Las bases de GOcelular y GOcuotas son de solo lectura.
- Pool de GOcuotas directa: máximo 3 conexiones; la query de ingresos ya
  retiene una ~12-20 s. No sumar una segunda pasada de esa query.
- Plan Hobby de Vercel, deploy manual (`npx vercel deploy --prod --yes`).
- La página de Envíos carga por pestaña (dic 2026): lo nuevo respeta ese
  esquema — solo se fetchea la pestaña activa más el set liviano de badges.

## Enfoques considerados (fuente de las cuotas GOmarket para indicadores)

- **A — Pedro sincroniza el client 7110111 en la réplica.** Las queries de PD,
  DPD, Vintage, cuotas y cosechas quedan como están; GOmarket entra por el
  filtro de clientes. Depende de los tiempos de Pedro. **Elegido por Emiliano
  el 11/12/2026.** Pedido enviado a Pedro por el endpoint de novedades
  (novedad `0d9d82f9-7a65-4cec-8574-da83853625ca`, HTTP 200).
- **B — Leer GOmarket de la base directa de GOcuotas.** Sin dependencia, pero
  obliga a reescribir 4-5 queries grandes en otro esquema sobre una tabla de
  80M+ filas y a mantener dos versiones. Descartado.
- **C — Sumar 7110111 a `CLIENT_IDS_PROPIOS`.** Un renglón, pero mezcla
  GOmarket con GOcelular: no permite elegirlos por separado y cambia los
  históricos de "propia". Descartado.

Los ingresos del flujo de fondos no dependen de A: esa query ya corre sobre
GOcuotas directa; solo le falta el client en el universo.

## Diseño

### Etapa 1 — Base de clasificación + ingresos (no depende de Pedro)

**Debe estar en producción antes de que Pedro active la sincronización**: el
día que 7110111 aparezca en la réplica, todo lo que hoy filtra "terceros por
exclusión" lo mostraría como tercero y el Dashboard lo contaría dos veces.
Por eso la etapa 1 se entrega en dos deploys: primero uno chico y protector
(clasificación en `client-ids` + exclusión anti doble conteo de ventas) y
después el de ingresos del flujo. A Pedro se le pidió por novedad que avise
antes de activar la sincronización y espere nuestro OK.

**Regla para "Total" cuando la réplica tenga GOmarket:** Total incluye a
GOmarket en todo lo financiero (PD, DPD, Vintage, cuotas, informe diario,
Celia) — es negocio nuestro. La única excepción son las queries de VENTAS que
conviven con la fuente `commerce_orders`, que excluyen el client para no
duplicar. Las cosechas ya guardadas no cambian: su membresía es una lista de
órdenes congelada al crearlas. La etapa 3 incluye repasar las lecturas de
`gocuotas_orders` / `gocuotas_installments` sin filtro de client (~18
archivos) para confirmar que cada una cae en una de esas dos reglas.

`lib/client-ids.ts` pasa a expresar tres unidades:

- `CLIENT_IDS_PROPIOS` sigue siendo GOcelular propio (sin cambios de valor).
- `CLIENT_ID_GOMARKET` = '7110111'; `CLIENT_IDS_GOMARKET = [CLIENT_ID_GOMARKET]`.
- `CLIENT_IDS_NUESTROS` = propios + GOmarket.
- `CLIENTES_TERCEROS` pasa a ser `{ notIn: CLIENT_IDS_NUESTROS }`.
- `SQL_IDS_NUESTROS` para las queries que interpolan `NOT IN` de terceros.
- Helper `unidadDeClient(clientId): 'gocelular' | 'gomarket' | 'terceros'`.

Todos los consumidores que hoy arman "terceros" con `NOT IN propios` o
`!CLIENT_IDS_PROPIOS.includes(...)` pasan a usar la definición nueva. Lista
relevada: `lib/gocelular.ts` (los `NOT IN (${SQL_IDS_PROPIOS})` de terceros y
`esTercero`), `lib/actions/finanzas.ts` (`resolverFiltro`, `getFiltrosTerceros`,
`tercerosIds` del flujo), `lib/actions/informe-diario.ts`,
`lib/actions/proyecciones.ts`, `lib/actions/crm-terceros.ts`,
`lib/actions/resultado-terceros.ts`, `lib/actions/simulador-datos.ts`,
`lib/actions/partner-samsung.ts`, `lib/actions/upselling.ts` (solo la
etiqueta Propio/Tercero), `lib/segmentos.ts`, `lib/ventas-dia.ts`,
`app/share/terceros/page.tsx`, `app/(admin)/dashboard/terceros/page.tsx`.
Se elimina el `CLIENT_IDS_PROPIOS` duplicado a mano en
`app/(admin)/dashboard/VentasHistoricasChart.tsx` y se corrige la lista de
client IDs del contexto de Celia (`lib/celia/contexto.ts`) para que nombre a
GOmarket.

**Anti doble conteo de ventas.** Las ventas GOmarket del Dashboard y de
Inventario siguen saliendo de `commerce_orders` (tiene producto y estado
operativo). Las queries de ventas que leen `gocuotas_orders` sin filtro de
client y conviven con la fuente commerce (`fetchVentasHoy`,
`fetchVentasUlt30d`, `fetchVentasHistoricas`, ventas por tienda diarias)
excluyen explícitamente el client GOmarket.

**Ingresos del flujo de fondos** (`lib/actions/finanzas.ts`,
`lib/flujo-canal.ts`, `app/(admin)/finanzas/FlujoTab.tsx`):

- `fetchClientIdsUniverso` siempre incluye `CLIENT_ID_GOMARKET` (aunque la
  réplica no lo tenga).
- `fetchIncomePorCanalFromGocuotas` sigue siendo UNA sola pasada; en vez del
  booleano `es_propio` devuelve la unidad (gocelular / gomarket / terceros) y
  el resultado trae `propia`, `gomarket` y `terceros`.
- `armarFlujoPorCanal` suma una cuarta variante `gomarket`:
  - `total`: todo, ahora con las cuotas GOmarket.
  - `propia` (GOcelular): como hoy, **menos** el egreso de compras GOmarket.
  - `gomarket`: cuotas GOmarket + egreso de compras GOmarket (columna interna
    `out_descartables`).
  - `terceros`: como hoy. El egreso V3 (`fetchVta3eroFromGocuotas`) no incluye
    a GOmarket.
- La píldora de canal pasa a Total / GOcelular / GOmarket / GOcelular3ros. Ids
  internos: `total`, `propia`, `gomarket`, `terceros` (`propia` se conserva
  porque hay cosechas guardadas con ese valor).
- Las tarjetas de estado de cuotas (`fetchCuotasStats`) leen la réplica: para
  GOmarket quedan vacías hasta la etapa 3 y la pestaña lo aclara con una nota.

### Etapa 2 — Envíos (no depende de Pedro)

Cambio pedido por Emiliano el 11/12/2026: **no se crea una pestaña nueva**;
GOmarket va dentro de la pestaña **Warehouse Andreani**, y la tarjeta "Ahora
mismo" lleva píldoras **Total / GOcelular / GOmarket**.

Fuente: `commerce_orders` + `commerce_fulfillment_groups` +
`commerce_fulfillment_attempts` + `commerce_order_items`. Lógica en dos
módulos puros nuevos (`lib/envios-gomarket.ts`: etapas y marcas por pedido;
`lib/warehouse-gomarket.ts`: reporte con la misma forma que el de GOcelular y
combinación de ambos) y la query en `lib/gocelular.ts`, cacheada.

1. **Warehouse Andreani.** Las píldoras van en la cabecera de la tarjeta
   "Ahora mismo", arrancan en Total y gobiernan todo el reporte de la pestaña
   (Ahora mismo, pipeline del período, tiempos por etapa y gráfico de
   expedidos). Equivalencias GOmarket: En cola = grupo en cola con el hold
   liberado; Enviados pendientes de picking = aceptado por el depósito;
   Picking = `picking_at`; Expedido = `expedido_at`. Los pedidos pagos todavía
   en hold se muestran aparte, como "+N en espera (hold)" en la tarjeta En
   cola. GOmarket no tiene hora límite de despacho: no aporta "vencidos". Los
   listados por etapa muestran productos GOmarket junto a los modelos.

   ```
   AHORA MISMO                         [ Total ] [ GOcelular ] [ GOmarket ]
   En cola 6          Enviados — pend. de picking 36     Pickeados hoy 8
   +188 en espera     Esperando prom. 1d 4h              →5 expedidos hoy
   ```

   Con la píldora en GOmarket, debajo aparece una sección plegable "Pedidos
   GOmarket por etapa": chips de conteo (En espera, En cola, Aceptado,
   Picking, Expedido, En tránsito, Entregado) y la tabla pedido por pedido
   (GM-*, cliente, DNI, productos, etapa, desde cuándo, depósito, tracking y
   marcas de atención / demora / arrepentimiento). Es la respuesta a "qué
   pedidos están en cola, cuáles fueron piqueados y cuáles expedidos".

   Etapas de un pedido (una por grupo de despacho): En espera = orden paga en
   hold; En cola = `queued` con hold liberado; Aceptado = `accepted`; Picking
   = `picking`; Expedido = `expedido_at` sin `admitted_at`; En tránsito =
   `admitted_at` sin `delivered_at`; Entregado = `delivered_at`.

   El informe diario usa el mismo reporte y no cambia (sigue siendo GOcelular).
2. **GOmarket en las pestañas existentes**, como bloque "GOmarket (N)" de
   solo lectura debajo de la tabla actual (sin píldora a nivel página):
   - Alertas: órdenes `requires_attention` con su `attention_reason`.
   - Demoras de preparación: en cola o aceptados hace +48 h hábiles sin picking.
   - Demoras de entrega: expedidos hace más de 14 días sin entrega (el mismo
     umbral que GOcelular).
   - Arrepentimientos: órdenes con `withdrawal_requested_at` (la gestión se
     hace en la app de Pedro).
   - Buscador transversal: encuentra por GM-*, DNI, cliente y tracking, y
     lleva a Warehouse Andreani.
   Cuándo sale una fila GOmarket de cada pestaña (sin almacenamiento nuevo):
   - Arrepentimientos: cuenta como pendiente mientras tenga
     `withdrawal_requested_at`, `withdrawal_cleared_at` vacío y la orden no
     esté cancelada; con cualquiera de las dos cosas pasa a resuelto.
   - Alertas: mientras la orden siga en `requires_attention`.
   - Demoras: hasta que el grupo se entregue o se cancele; el descarte manual
     existente (por tracking) también sirve para trackings GOmarket.
   Los timestamps de etapa se leen del intento vigente
   (`current_attempt_id`); un reenvío se muestra con la etapa del intento
   nuevo y el contador `resend_count`. Un estado que el mapeo no conozca se
   muestra como "Otro (<estado>)" en vez de romper u ocultar la fila. El
   buscador usa `commerce_orders.customer_dni` (verificado que existe). La
   etapa 2 se construye ya, sin esperar la confirmación de Pedro sobre la
   estabilidad de las tablas. Las acciones que escriben contra GOcelular
   (anular orden, cancelar pedido, acción Andreani) no se ofrecen en filas
   GOmarket.

### Etapa 3 — Cosechas e indicadores (depende de la sincronización de Pedro)

- `FiltroIndicadores.canal` y `FiltrosCosecha.canal` aceptan `gomarket`;
  `resolverFiltro` lo traduce a `CLIENT_IDS_GOMARKET`.
- `CanalPills` (compartida por Flujo, PD, DPD, Vintage y Cosechas) muestra la
  cuarta opción; `/finanzas` precarga la variante GOmarket de PD, DPD,
  Vintage y cuotas igual que las otras tres.
- Formulario de cosecha: con canal GOmarket se ocultan los filtros que no
  aplican (bloqueo, Trustonic, modelo de celular, merchant/tienda).
- Mientras la réplica no tenga datos de GOmarket, la opción se muestra con el
  aviso "GOmarket todavía no está sincronizado" en vez de un gráfico vacío.
- Al activarse la sincronización: verificar que órdenes y cuotas de la
  réplica coincidan con GOcuotas directa (273 órdenes / 2.371 cuotas al
  11/12) antes de dar por buena la etapa.

## Verificación

- Tests vitest de la lógica pura: `unidadDeClient` y filtros de
  `client-ids`, `armarFlujoPorCanal` con la variante gomarket (total = suma de
  las tres unidades), mapeo de etapas de `envios-gomarket`, reporte y combinación de
  `warehouse-gomarket`.
- Ingresos: el total de cuotas GOmarket del flujo debe dar ≈ $82,96M al corte
  del 11/12 y `propia` + `terceros` no deben moverse respecto de hoy (salvo el
  egreso de compras GOmarket, que pasa de `propia` a `gomarket`).
- Envíos: con la píldora GOmarket los conteos de Warehouse Andreani coinciden
  con los de `commerce_fulfillment_groups`; con GOcelular son idénticos a hoy.
- `npm test`, `npx tsc --noEmit` y lint limpios antes de cada deploy.

## Pendiente de Pedro (novedad enviada 11/12)

1. Alta del client 7110111 en la sincronización de la réplica (bloquea la
   etapa 3).
2. Confirmar que las tablas/estados `commerce_fulfillment_*` son estables
   para leerlos.
3. Confirmar que `commerce_orders.gocuotas_order_id` = `gocuotas_orders.order_id`.

## Decisiones tomadas por Claude (para revisar)

- Nombre de las píldoras: Total / GOcelular / GOmarket / GOcelular3ros ("Venta
  Propia" pasa a llamarse GOcelular). "Venta de Terceros" pasa a llamarse
  **GOcelular3ros** — pedido de Emiliano 11/12/2026: los terceros son
  merchants que venden celulares GOcelular, y el nombre lo deja explícito
  frente a GOmarket. El id interno sigue siendo `terceros`.
- El egreso de compras GOmarket sale del flujo "propia" y pasa al flujo
  "gomarket" (cambia el número de "propia" que se ve hoy).
- Las ventas GOmarket del Dashboard siguen saliendo de `commerce_orders`
  aunque después exista la réplica.
- Rescates, Siniestros, Devoluciones y Pendiente de regreso de GOmarket
  quedan fuera de esta vuelta.
- En Envíos las filas GOmarket son de solo lectura (sin botones de acción).
- Las píldoras de "Ahora mismo" gobiernan todo el reporte de Warehouse
  Andreani, no solo esa tarjeta.
- El reporte GOmarket incluye todos sus despachos, también los que salen
  del depósito local (la lista muestra el depósito de cada pedido).
- La lista pedido por pedido existe solo para GOmarket.
- "Total" pasa a incluir GOmarket en todo lo financiero cuando esté
  sincronizado (los indicadores Total se van a mover; propia y terceros no).
- La etapa 2 no espera la confirmación de Pedro sobre las tablas commerce.

## Queda a criterio de quien implemente

- Forma exacta de las queries commerce y su cacheo.
- Diseño visual de la sección de pedidos GOmarket y del bloque GOmarket en las pestañas,
  siguiendo los componentes existentes de Envíos.
- Orden de migración de los consumidores de la etapa 1.
