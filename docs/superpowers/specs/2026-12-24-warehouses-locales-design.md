# Warehouses locales: pestaña, historial y corte diario para Yami

**Fecha:** 2026-12-24 · **Aprobado por Emiliano:** 24/12/2026 («mete este cambio y el diseño está aprobado»)

## Intención

Las ventas de GoMarket que salen del «Depósito local» hoy se despachan desde dos lugares físicos: el depósito de Go y el de Genesio Hogar (proveedor externo). GoMarket no los distingue. Yami genera el tracking de Andreani de cada pedido local y, si el producto es de Genesio, le manda la etiqueta a Genesio para que lo despache.

Emiliano quiere que Yami sepa cada día, sin armar nada a mano, qué tiene que preparar ella y qué le tiene que pasar a Genesio, y quiere un historial propio porque Genesio es un tercero. Es temporal en un punto: a futuro el local será uno solo.

## Objetivos

1. Pestaña «Warehouses locales» en `/compras/envios`, al lado de «Warehouse Andreani», con los pedidos locales filtrables por depósito y estado. Los estados se actualizan solos.
2. Historial en tablas propias: una fila por pedido local con su recorrido.
3. Corte diario a las 0 hs (Argentina): tarea en el Backlog de Operaciones de Yami, prioridad «Durante el día», con la lista de despachos locales de los dos depósitos. El mail sale solo (mecanismo existente del backlog).

## Fuera de alcance

- No se escribe nada en GoMarket ni en Andreani. Todo es lectura de la réplica.
- No se le manda nada automático a Genesio: Yami le sigue pasando las etiquetas.
- No se tocan las otras pestañas ni los pedidos de GOcelular.
- No hay estados cargados a mano.

## Lo que no debe pasar

- Que un pedido con tracking se pierda de vista mientras sigue sin salir del depósito: deja de estar «a preparar», pero sigue visible como «Preparado» (pestaña y tarea) hasta que Andreani lo retira.
- Que Yami tenga que juntar varios mails para saber qué preparar: el mail del día reemplaza a los anteriores.
- Que el cron duplique la tarea del día si corre dos veces.

## Datos (verificado contra la réplica el 24/12/2026)

- `commerce_inventory_locations`: una sola fila `kind = 'local'` («Deposito local»).
- Pedidos locales = `commerce_fulfillment_groups` con esa `location_id`, de órdenes con `paid_at`. Ya los trae `fetchPedidosGomarketRaw` (`lib/gocelular.ts`), cacheada 5 min, con `deposito`, `tracking`, `groupStatus`, fechas del intento e ítems. Hoy los ítems no traen SKU: hay que sumarlo (`commerce_skus.sku` vía `commerce_order_items.sku_id`, con respaldo en `sku_code`). También hay que sumar `commerce_orders.hold_until`.
- Espera de arrepentimiento: la orden queda `paid_on_hold` unas 15 hs después de la compra (`hold_until`) y pasa a la cola al liberarse (`hold_released_at`). Las que siguen `paid_on_hold` con `hold_until` vencido no se liberaron por falta de stock al momento de la venta (problema histórico, ya corregido en la venta).
- El tracking lo genera Yami. En los 89 grupos locales `accepted` con tracking, `accepted_at` está siempre cargado; `admitted_at` aparece cuando Andreani lo retira; `expedido_at` y `picking_at` no se usan en el local.
- Foto del 24/12: sin tracking 54 (52 en espera, 53 de Genesio); con tracking sin retirar 93 (78 de Genesio, del 9/12 al 21/12); en viaje 12; entregados 52. Ningún grupo mezcla SKU de los dos depósitos.
- Compras: notas de pedido en `flujo_config`, clave `pedido_NP-…`, JSON con `proveedorNombre` e `items[].productoCodigo` (SKU). Hoy hay 2 notas a «Genesio Hogar» y 25 SKU.

## Reglas

### Depósito de un pedido

- Un SKU es de **Genesio** si aparece en alguna nota de pedido cuyo proveedor es Genesio Hogar (comparación de SKU sin espacios y en mayúsculas). Si además se compró a otro proveedor, sigue siendo de Genesio (caso actual: `HDR280F50B`, también comprado a Avenida Hogar). *(decisión de Emiliano: «todos los SKU comprados a Genesio»)*
- Todo otro SKU es de **Go**.
- Pedido: `genesio` si todos sus ítems son de Genesio, `go` si ninguno, `mixto` si hay de los dos. Un mixto aparece en los dos filtros, marcado «Mixto», y en las dos secciones de la tarea. *(decisión mía: hoy no existe ninguno)*
- El depósito se calcula en vivo para un pedido nuevo y queda **fijo** en el historial desde la primera vez que se registra, aunque después cambien las compras.
- Identificación del proveedor: por nombre que contenga «genesio», sin distinguir mayúsculas. *(decisión mía; es temporal)*
- Notas que cuentan: solo las ya **informadas a GoMarket** (`gocelular.estado === 'informado'` en una nota de `plataforma: 'gomarket'`). Una nota confirmada o enviada pero sin informar no cuenta, y un borrador tampoco. *(decisión de Emiliano, 24/12)*

### Estado de un pedido local (derivado, nunca manual)

**Simplificado por Emiliano el 24/12** («solo quiero un listado para que Yami prepare los pedidos; una vez enviada la etiqueta, que diga pedido preparado»). A la vista hay **dos** estados:

1. **A preparar**: liberado y sin etiqueta (tracking). Es la lista de Yami.
2. **Preparado**: ya tiene etiqueta y sigue en el depósito. Cuando Andreani lo retira deja de mostrarse en la pestaña y queda solo en el historial, con su fecha de retiro. *(Emiliano, 24/12)*

No se muestra en ningún lado (ni pestaña ni tarea): lo que todavía no se liberó (dentro de las 15 hs de espera, o sin stock), lo que tiene un arrepentimiento del cliente sin resolver, y lo cancelado. Internamente quedan como `no_listo` y `cancelado` en el historial.

### Fechas del recorrido

- Tracking generado: `accepted_at` del intento actual (respaldo: `sent_at`).
- Despachado: `admitted_at`; respaldo, la salida estimada que ya calcula `expedidoEstimadoDe`.
- Entregado: `delivered_at`.

## Pestaña «Warehouses locales»

- Id de pestaña `locales`, ubicada justo después de `warehouse`. El número de la pestaña es la cantidad **a preparar**.
- Usa los pedidos de GoMarket que la página ya trae en el set liviano; necesita además el conjunto de SKU de Genesio y los datos del historial (primer corte, depósito fijado).
- Filtros: depósito (Todos / Go / Genesio) y estado (A preparar / Preparado), con la cantidad en cada chip. Por defecto: Todos + A preparar. Preparado muestra solo lo que Andreani todavía no retiró, sin tope de días.
- Columnas: pedido, pagado, depósito, cliente, productos (cantidad × título, con SKU), entrega, tracking (enlace al seguimiento de Andreani), estado («A preparar · hace N días» o «Pedido preparado · etiqueta del DD/MM»).
- Orden: lo más viejo arriba.
- Botón «Copiar lista»: copia al portapapeles las filas visibles como texto (pedido, productos, cliente, tracking), para pegarle a Genesio. *(decisión mía)*
- Bloque «Historial»: buscador por pedido y tabla de los cortes diarios (fecha, cuántos a preparar por depósito, si salió la tarea), con el detalle de cada pedido y sus fechas. Se carga al abrirlo.
- Solo lectura. Muestra nombre del cliente: no loguear.

## Historial (tablas nuevas en Supabase)

Solo agregan; RLS habilitado sin políticas (acceso solo server con service role), igual que `20261212_compras_importar_lista.sql`. Migración idempotente.

**`despachos_locales`** — una fila por grupo de despacho local.

| Columna | Contenido |
|---|---|
| `group_id` (pk, text) | id del grupo en GoMarket |
| `order_number` | número GM-… |
| `deposito` | `go` / `genesio` / `mixto`, fijado al crear la fila |
| `items` (jsonb) | `[{sku, titulo, cantidad, deposito}]` |
| `cliente`, `entrega` | nombre y tipo de entrega («Domicilio» o «Sucursal»). No se guarda DNI ni dirección |
| `pagado_at`, `liberado_at` | de la orden |
| `primer_corte` (date) | primer corte en que salió en la lista «a preparar»; null si nunca |
| `tracking`, `tracking_at`, `despachado_at`, `entregado_at`, `cancelado_at` | recorrido |
| `estado` | último estado derivado |
| `creado_at`, `actualizado_at` | |

**`despachos_locales_cortes`** — una fila por día.

| Columna | Contenido |
|---|---|
| `fecha` (pk, date) | día argentino del corte |
| `conteo` (jsonb) | cantidades por depósito y bloque |
| `detalle` (text) | el texto tal como salió en la tarea |
| `tarea_id` | id en `backlog_operaciones`; null si no hubo tarea |
| `mail_error` | texto si el mail falló |
| `creado_at` | |

El historial se actualiza en el corte diario (una vez por día). La pestaña muestra el estado en vivo; el historial puede tener hasta un día de atraso en las fechas. *(decisión mía)*

## Corte diario

- Cron nuevo `/api/cron/despachos-locales` en `vercel.json`, `0 3 * * *` (0 hs de Argentina), con `Authorization: Bearer CRON_SECRET` como los demás.
- Pasos: leer pedidos locales sin caché → calcular depósito y estado → upsert en `despachos_locales` (sin pisar `deposito` ni `primer_corte` ya cargados) → armar la lista → crear la tarea → guardar el corte.
- **Idempotencia:** si ya existe el corte de esa fecha con tarea, no crea otra; solo vuelve a sincronizar el historial. El día se reserva (fila del corte con la lista) **antes** de crear la tarea: una fila con lista y sin tarea significa «otra corrida la está mandando o falló al anotarla» y no se recrea. Las tareas viejas se cierran al final, después de resolver la nueva.
- Si no hay nada «a preparar», no se crea tarea ni sale mail, aunque haya pedidos en espera o preparados sin retirar (el corte se guarda igual con `tarea_id` null). *(decisión mía)*
- En cada corte, haya o no tarea nueva, las tareas de cortes anteriores que sigan sin realizar se marcan como realizadas, porque su lista ya está vieja. Se hace con una actualización directa, sin pasar por `marcarRealizadaBacklog`: no le genera el ToDo «Yami completó» a Emiliano. *(decisión mía)*
- `crearTareaYAvisar` hoy no devuelve el id de la tarea. Se le agrega al resultado (cambio aditivo; los otros usos no cambian).

### Contenido de la tarea (y del mail)

Se crea con `crearTareaYAvisar` (`lib/backlog-server.ts`), prioridad `durante_dia`. El detalle es texto plano con tablas separadas por « | », el formato que ya entiende `partirDetalle` y que sale igual en el mail.

- Título: `Despachos locales del 24/12: 12 a preparar (Go 2 · Genesio 10)`.
- Primera línea: **«Descartá los mails de despachos de días anteriores: todos los pedidos a preparar están en este.»**
- Por cada depósito (Go primero, Genesio después; el de Genesio aclara «generá la etiqueta y mandásela a Genesio»), dos tablas separadas:
  1. **Pendientes de fechas anteriores**: a preparar que ya habían salido en un corte previo (`primer_corte` anterior a hoy), con los días que llevan. Lo más viejo arriba.
  2. **Preparación del día**: a preparar que entran por primera vez en este corte.
  - Columnas: Pedido | Pagado | Productos | Cliente | Entrega (solo «Domicilio» o «Sucursal»; la dirección está en la etiqueta).
  - Una tabla vacía se reemplaza por «Nada».
- La tarea no trae nada más: ni pedidos en espera, ni sin liberar, ni los ya preparados. *(simplificación de Emiliano, 24/12)*

En el primer corte todo lo que esté a preparar sale como «Preparación del día», porque no hay cortes previos.

## Enfoques considerados

1. **Foto por día**: cada corte guarda la lista. Simple, pero no dice cuándo salió cada pedido y obliga a recorrer días.
2. **Una fila por pedido con su recorrido, más una fila por corte** *(elegido por Emiliano)*: responde «se lo pasamos a Genesio tal día y salió tantos días después» y permite comparar Genesio contra Go.
3. Lista de SKU de Genesio cargada a mano: descartado; Emiliano quiere que salga de las compras.

## Lo que queda al constructor

- Cómo sumar SKU y `hold_until` a la consulta (ampliar la existente o una propia para el local) sin romper a quienes ya usan `PedidoGomarketRaw`.
- Organización de archivos: lógica pura con tests (vitest) separada del acceso a datos, como en `lib/envios-gomarket.ts` y `lib/backlog-operaciones.ts`.
- Cómo marcar las tareas viejas del corte (identificarlas de forma segura, por ejemplo guardando `tarea_id` en el corte).
- Diseño visual de la pestaña siguiendo las tablas vecinas.

## Verificación

- Tests de la lógica pura: depósito por SKU (incluye mixto y SKU repetido en dos proveedores), estado (los cinco, con precedencia), separación «anteriores / del día», texto de la tarea, idempotencia del corte.
- Contra la réplica (solo lectura): los conteos de la pestaña deben coincidir con la foto del 24/12 ajustada al momento.
- La migración se aplica en producción solo con el OK de Emiliano. El cron se prueba primero en modo simulación (sin crear tarea ni mandar mail).

## Órdenes de GOcelular en el depósito de Go *(Emiliano, 24/12)*

Para que Yami vea el total de lo que despacha, el depósito de Go suma las órdenes de GOcelular (otro modelo de negocio, otras tablas) que no salen del warehouse de Andreani. Cada pedido lleva su **origen** (GoMarket / GOcelular), visible en la pestaña y en la tarea diaria; en el historial el id de GOcelular empieza con `cel-`.

**A preparar sale de lo que indica el sistema de origen, siempre orden paga, no cancelada y sin arrepentimiento:**

- GoMarket: grupo `queued`, sin etiqueta, sin arrepentimiento pendiente (`withdrawal_requested_at` sin `withdrawal_cleared_at`), con la orden `fulfilling` o `paid_on_hold` **ya cumplidas las 15 hs** (`hold_until` pasado). En los pedidos locales «pago en espera» se refiere al pago, no al picking: la orden pasa a `fulfilling` recién cuando Yami genera la etiqueta *(Emiliano, 24/12; verificado: 114 de 125 pasaron en el mismo minuto que la etiqueta)*. Dentro de las 15 hs no se muestra; `requires_attention` tampoco.
- GOcelular: orden `paid` con `paid_at` y sin `cancelled_at`; compra confirmada en GOcuotas en los últimos 45 días, sin descartar ni anular a mano; sin reembolso (`gocuotas_order_refunds`); que nunca tuvo pedido al warehouse de Andreani (ni siquiera cancelado); sin etiqueta; y sin arrepentimiento registrado en el 360 (tabla `arrepentimientos`, salvo los descartados).
- Un pedido con arrepentimiento sin resolver no se muestra en ningún estado, tenga o no etiqueta.
- Si no se pueden leer los arrepentimientos, la pestaña avisa el error y el corte no crea la tarea: mejor no listar que mandar a preparar un arrepentimiento.
