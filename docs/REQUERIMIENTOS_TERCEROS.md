# Requerimientos para terceros — Importación de listas y altas desde 360

De: GOcelular360 (consignacion-app)
Para: Pedro (GoCelular / GoMarket). Sección aparte para Andreani (vía GoCelular).
Fecha: 12/12/2026. Estado: enviado a Pedro por Novedades el 12/12/2026 (en partes numeradas).

Cómo está ordenado:
- **A. GoCelular / GoMarket**, separado en IMPRESCINDIBLE y DESEABLE.
- **B. Andreani**: un requisito operativo y consultas.
- **C. Preguntas abiertas**: lo que no podemos saber hasta que respondan.

## Contexto

Hoy cada SKU nuevo se carga a mano en el admin de GoCelular o GoMarket, y recién
cuando aparece en la base que leemos se puede comprar desde 360. Vamos a importar
en 360 las listas de precios de los proveedores (Excel), clasificar cada producto
y armar ahí las notas de pedido. Una lista típica tiene unas 70 filas y se compran
unas 10; **solo se da de alta lo que se compra**.

Queremos que el alta del SKU salga de 360 hacia ustedes con un endpoint del mismo
estilo que el de precios de tienda (`/api/webhooks/gocelular/prices`): preview +
apply, lote atómico, idempotente, firmado con HMAC. Mientras no exista, de nuestro
lado queda apagado y 360 genera una planilla para cargar a mano como hoy.

**Qué usamos hoy de ustedes** (lo vemos en nuestro código):
`POST /api/webhooks/gocelular/purchase` (informe de compra),
`POST /api/webhooks/commerce/v1/purchases` (compra GoMarket, `validate`/`apply`),
`GET` y `POST /api/webhooks/gocelular/prices` (precio de venta),
`/api/webhooks/gocelular/wholesale`, `/api/webhooks/gocelular/cancelaciones`
y el canal de Novedades. **Todo endpoint que aparece abajo y no está en esta lista
es una sugerencia, a confirmar con GoCelular.** Si ya existe algo equivalente, lo
usamos tal como esté.

## Convenciones comunes (las mismas que ya usamos con ustedes)

- Autenticación: headers `X-Gocelular-Signature` y `X-Gocelular-Timestamp`.
  Firma HMAC-SHA256 en hexadecimal sobre `timestamp + "." + body crudo`, con el
  secreto compartido actual. Timestamp ISO-8601 con offset -03:00, sin milisegundos.
- Montos: pesos como string decimal con 2 decimales y punto (`"412000.00"`).
- `mode`: `"preview"` (o `"validate"` en GoMarket) valida todo sin escribir; `"apply"` escribe.
  `preview` corre exactamente las mismas validaciones que `apply`.
- Lote atómico: se aplica todo o nada.
- Máximo 100 líneas por lote y body de hasta 1 MB (los topes que ya usamos con precios).
- Errores con `code`, `request_id`, `retryable` y un array `errors` con `path`.
- Mientras esté en integración: 503 `integration_disabled` en `apply`, como
  hicieron con precios.

### Referencia del lote y reintentos (cómo la vamos a usar)

Proponemos el mismo contrato de idempotencia que precios: **misma
`batch_reference` con el mismo contenido devuelve el resultado original (sin
duplicar); misma referencia con otro contenido devuelve 409 `batch_conflict`.**
De nuestro lado lo usamos así, para que nunca choquemos con ese 409 por error:

- La referencia es `ALTA-<importación>-<n>`. `n` empieza en 1 y es único dentro de
  cada importación. Guardamos junto a cada lote el hash del contenido enviado
  (`payload_hash`).
- **Resultado dudoso** (timeout, corte de red, 5xx): reenviamos la **misma**
  referencia con el **mismo** contenido. Esperamos el resultado original si ya
  estaba aplicado.
- **Rechazo por datos** (400, 409 o 422): como el lote es atómico, asumimos que no
  se aplicó nada. Corregimos la línea y mandamos **`n + 1`**, una referencia nueva.
- Antes de pasar a `n + 1` después de un resultado dudoso, buscamos los SKU del lote
  en la base que leemos; los que ya existen no se reenvían.
- Un lote aplicado no se reenvía nunca.

Necesitamos que nos confirmen que el endpoint se comporta así (pregunta P8).

---

## A. Para GoCelular / GoMarket

### IMPRESCINDIBLE

#### I1. Alta de SKU de GoCelular en lote (a confirmar con GoCelular)

**Por qué:** es lo que hoy se carga a mano uno por uno y frena las compras. Además
necesitamos que el grupo (Celulares / Addons) y la subcategoría del addon queden
guardados en GoCelular y se puedan consultar, para que 360 y GoCelular no diverjan.

**Método y URL sugerida:** `POST /api/webhooks/gocelular/catalog/skus`

**Request de ejemplo**

```json
{
  "batch_reference": "ALTA-000123-1",
  "mode": "preview",
  "source": "consignacion-app",
  "timestamp": "2026-12-11T15:12:15-03:00",
  "lines": [
    {
      "line_reference": "L1",
      "item_type": "device",
      "group": "celulares",
      "model": {
        "model_code": "SAM-A36-256",
        "create_if_missing": true,
        "name": "Samsung Galaxy A36 256GB",
        "brand": "Samsung",
        "device_type": "phone",
        "storage_gb": 256
      },
      "sku": "SM-A366BZKAARO",
      "color": "Negro",
      "ean": "8806095000000"
    },
    {
      "line_reference": "L2",
      "item_type": "device",
      "group": "celulares",
      "model": { "model_code": "SAM-A36-256", "create_if_missing": false },
      "sku": "SM-A366BLVAARO",
      "color": "Lavanda",
      "ean": null
    },
    {
      "line_reference": "L3",
      "item_type": "device",
      "group": "addons",
      "model": {
        "model_code": "SAM-TABA9-64",
        "create_if_missing": true,
        "name": "Samsung Galaxy Tab A9 64GB",
        "brand": "Samsung",
        "device_type": "tablet",
        "storage_gb": 64
      },
      "sku": "SM-X110NZAAARO",
      "color": "Gris",
      "ean": null
    },
    {
      "line_reference": "L4",
      "item_type": "addon",
      "group": "addons",
      "addon_category": "parlante",
      "sku": "JBL-GO4-BLK",
      "name": "Parlante JBL Go 4 Negro",
      "brand": "JBL",
      "ean": "2991234567890",
      "ean_is_provisional": true
    }
  ]
}
```

(Los SKU, EAN, códigos y nombres del ejemplo son inventados.)

Sobre los campos de grupo:
- `item_type` es lo técnico: `device` lleva IMEI o número de serie (celulares y
  tablets); `addon` no. Es el mismo valor que ya mandamos en el informe de compra.
- `group` es la clasificación comercial: `celulares` o `addons`. Las **tablets van
  como `item_type: "device"` con `group: "addons"`**: para el filtro son Addons,
  pero se siguen tratando como equipo con número de serie (línea L3).
- `addon_category` (solo para `group: "addons"`): un valor de una **lista cerrada**.
  Proponemos: `tablet`, `smartwatch`, `parlante`, `auricular`, `kit_seguridad`,
  `accesorio`. Si ustedes ya tienen otra lista, usamos la suya (pregunta P15).

**Response 200 de ejemplo (preview)**

```json
{
  "result": "preview_ok",
  "request_id": "req_abc123",
  "batch_reference": "ALTA-000123-1",
  "summary": { "lines": 4, "would_create": 3, "already_exists": 1, "errors": 0 },
  "lines": [
    { "line_reference": "L1", "status": "would_create", "sku": "SM-A366BZKAARO",
      "model_code": "SAM-A36-256", "model_status": "would_create",
      "group": "celulares", "is_addon": false },
    { "line_reference": "L2", "status": "would_create", "sku": "SM-A366BLVAARO",
      "model_code": "SAM-A36-256", "model_status": "same_batch",
      "group": "celulares", "is_addon": false },
    { "line_reference": "L3", "status": "would_create", "sku": "SM-X110NZAAARO",
      "model_code": "SAM-TABA9-64", "model_status": "would_create",
      "group": "addons", "addon_category": "tablet", "is_addon": true },
    { "line_reference": "L4", "status": "already_exists", "sku": "JBL-GO4-BLK",
      "group": "addons", "addon_category": "parlante", "is_addon": true }
  ]
}
```

**Response 200 de ejemplo (apply):** igual, con `"result": "applied"`,
`"applied_at"`, `status` `created` / `already_exists` por línea, el `model_code`
**asignado** (si ustedes asignan uno distinto del que mandamos), los
identificadores internos que generen (ej. `store_product_id`) y el estado en la
tienda (ej. `"store_status": "draft"`). Si repetimos el mismo lote, la misma
respuesta con `original_request_id`.

**Comportamiento que necesitamos**
- `apply` es todo o nada para el lote; idempotente según "Referencia del lote".
- Un SKU que ya existe con los mismos datos **no es error**: `already_exists`.
- `device` con `model_code` existente = agregar un color al modelo. Con
  `create_if_missing: true` y modelo inexistente = crear modelo + primer color.
- **Guardar `group` y `addon_category`, y devolverlos** en la respuesta y en la
  lectura del catálogo (D1). Para `group: "addons"`, que el producto quede con
  `is_addon = true` en la tienda (hoy no vemos desde nuestro código cómo se setea:
  pregunta P15).
- Lo que se cree en la tienda queda en **borrador**, sin publicar y sin precio; el
  precio se sigue publicando por el endpoint de precios.
- Alcanza con que el SKU exista para que el informe de compra
  (`/api/webhooks/gocelular/purchase`) lo acepte y se pueda dar de alta en Andreani.

**Validaciones que esperamos**
- `sku` obligatorio, único, sin espacios; si ya existe con los mismos datos,
  `already_exists`; si existe bajo otro modelo, error `sku_model_mismatch`.
- `ean` EAN-13 válido y único; se acepta `null` en equipos si todavía no lo
  tenemos, y el rango provisorio 299 en addons (pregunta P10).
- `item_type` en `device|addon`; `device` exige `model` y `color`, con
  `device_type` en `phone|tablet`.
- `group` en `celulares|addons`, coherente con el tipo: `phone` → `celulares`;
  `tablet` y `addon` → `addons`.
- `addon_category` obligatorio si `group` es `addons`, dentro de la lista cerrada.
- `model_code` existente, o `create_if_missing: true` con `name` y `brand`.
- Máximo 100 líneas por lote; body de hasta 1 MB.

**Errores esperados**

| HTTP | code | Cuándo | `retryable` |
|---|---|---|---|
| 400 | `invalid_payload` | Falta un campo o formato inválido (con `path`) | no |
| 401 | `invalid_signature` | Firma o timestamp inválidos | no |
| 409 | `batch_conflict` | Misma `batch_reference` con otro contenido | no |
| 409 | `sku_model_mismatch` | El SKU ya existe bajo otro modelo | no |
| 409 | `ean_duplicado` | El EAN ya pertenece a otro SKU | no |
| 422 | `model_desconocido` | `model_code` no existe y no se pidió crearlo | no |
| 422 | `addon_category_desconocida` | `addon_category` fuera de la lista cerrada | no |
| 422 | `group_inconsistente` | `group` no coincide con `item_type` / `device_type` | no |
| 422 | `batch_too_large` | Más de 100 líneas | no |
| 503 | `integration_disabled` | Integración aún no habilitada | sí, más adelante |
| 5xx | — | Temporal; reintentamos con la misma referencia | sí |

**Sobre `model_code`:** el que enviamos es una **referencia propuesta** por 360
(formato `MARCA-MODELO-CAPACIDAD`, ej. `SAM-A36-256`, `MOTO-G17-128`). Hoy
cruzamos nuestro código con su `model_code` por igualdad y, si no coincide, por
nombre; no damos por hecho que sean el mismo. Si ustedes son los dueños de ese
identificador y prefieren asignarlo, devuelvan el asignado en cada línea y lo
guardamos como equivalencia. Ver pregunta P13.

**Qué NO pedimos:** publicar el producto en la tienda, fijarle precio de venta ni
guardar el costo (sigue viajando como `unit_cost` en cada compra).

**Volumen estimado:** de las ~10 filas que se compran por lista, pocas son nuevas.
Esperamos lotes de 1 a 30 líneas, unas pocas veces por semana. Tope 100 por lote.

#### I2. Alta de producto/SKU de GoMarket en lote (a confirmar con GoCelular)

**Por qué:** mismo motivo; hoy el alta vive solo en el admin de GoMarket y una
compra con SKU desconocido rebota con `unknown_sku`.

**Método y URL sugerida:** `POST /api/webhooks/commerce/v1/products`
(con `mode: "validate" | "apply"`, igual que `/commerce/v1/purchases`). Si
prefieren un único endpoint para los dos catálogos, nos sirve igual (pregunta P8).

**Request de ejemplo**

```json
{
  "batch_reference": "ALTA-000124-1",
  "mode": "validate",
  "source": "consignacion-app",
  "timestamp": "2026-12-11T15:12:15-03:00",
  "lines": [
    {
      "line_reference": "L1",
      "product": {
        "product_id": null,
        "brand": "Philco",
        "name": "Aire acondicionado split 3000 frigorías frío/calor",
        "category_id": "<id de commerce_categories: Climatización>"
      },
      "sku": "PHS32HA4CN",
      "variant_name": null,
      "ean": "2990000000000",
      "ean_is_provisional": true
    }
  ]
}
```

**`category_id`:** es el `id` de `commerce_categories`, que leemos de la réplica
junto con el nombre. Usamos **solo categorías existentes y activas**; no pedimos
crear categorías.

**Response de ejemplo**

```json
{
  "result": "validated",
  "request_id": "req_def456",
  "batch_reference": "ALTA-000124-1",
  "summary": { "lines": 1, "would_create": 1, "already_exists": 0, "errors": 0 },
  "lines": [
    { "line_reference": "L1", "status": "would_create", "sku": "PHS32HA4CN",
      "category_id": "<id>", "category_name": "Climatización" }
  ]
}
```

En `apply`: `"result": "applied"`, `status` `created` / `already_exists`, y por
línea `product_id`, `product_created`, la categoría guardada (`category_id` y
`category_name`) y si el SKU quedó activo (`"active": true|false`).

**Validaciones:** `brand` y `name` obligatorios al crear producto; `category_id`
obligatorio, existente y activo; `product_id` informado = agregar variante a un
producto existente (con `variant_name` obligatorio); `sku` único; EAN válido y
único.

**Errores esperados:** los mismos de I1, más `422 categoria_desconocida` y
`422 product_desconocido`.

**Volumen:** menor que I1; lotes de 1 a 20 líneas.

#### I3. Aceptar el campo `ean` en el informe de compra

**Por qué:** hoy lo tenemos apagado porque el endpoint lo rechaza. Para que
Andreani prepare por código de barras sin ambigüedad de color, necesitamos poder
informarlo por línea.

**Cambio:** en `POST /api/webhooks/gocelular/purchase` y
`POST /api/webhooks/commerce/v1/purchases`, aceptar `ean` (string EAN-13)
opcional en cada línea. Sin cambios en el resto del contrato.

```json
{ "line_reference": "L1", "item_type": "device", "sku": "SM-A366BZKAARO",
  "imeis": ["350000000000001"], "unit_cost": "412000.00", "ean": "8806095000000" }
```

**Validación:** formato EAN-13; si el SKU ya tiene otro EAN cargado, que devuelva
un warning (no un rechazo de toda la compra) indicando cuál gana.

#### I4. Respuestas que necesitamos (no requieren desarrollo)

Para cerrar el diseño necesitamos, antes que nada, las respuestas a P1 (regla de
color), P2 (retraso de la réplica), P13 (`model_code`) y P15 (`is_addon` y
subcategoría de addons).

---

### DESEABLE

#### D1. Lectura del catálogo por API, con grupo y categoría (a confirmar con GoCelular)

**Por qué:** hoy leemos el catálogo desde la réplica y no sabemos cuánto retraso
tiene, y no podemos consultar el grupo ni la subcategoría de un addon. Un GET nos
daría el estado real justo después de un alta, y nos permitiría verificar que
nuestra clasificación coincide con la de ustedes.

**Sugerido:** `GET /api/webhooks/gocelular/catalog/skus?updated_since=<ISO>` (y el
equivalente de GoMarket con producto, SKU y `category_id`).

```json
{
  "generated_at": "2026-12-11T15:20:00-03:00",
  "skus": [
    { "sku": "SM-A366BZKAARO", "model_code": "SAM-A36-256", "color": "Negro",
      "ean": "8806095000000", "item_type": "device", "device_type": "phone",
      "group": "celulares", "is_addon": false, "active": true },
    { "sku": "JBL-GO4-BLK", "item_type": "addon", "group": "addons",
      "addon_category": "parlante", "is_addon": true, "active": true,
      "store_status": "draft" }
  ]
}
```

**Volumen:** una consulta por importación (algunas por día como mucho). Si no se
hace, seguimos con la réplica.

#### D2. Cambiar categoría / grupo de un SKU existente (a confirmar con GoCelular)

**Por qué:** si corregimos en 360 la categoría de un producto de GoMarket, nuestra
sincronización la vuelve a pisar con la de ustedes. Para que la corrección valga
hay que escribirla allá.

**Sugerido:** `POST /api/webhooks/commerce/v1/products/categories`

```json
{
  "batch_reference": "CAT-000007-1",
  "mode": "apply",
  "source": "consignacion-app",
  "timestamp": "2026-12-11T15:12:15-03:00",
  "lines": [
    { "sku": "PHS32HA4CN", "expected_category_id": "<actual>", "new_category_id": "<nueva>" }
  ]
}
```

Con `expected_category_id` como compare-and-set, igual que `expected_price` en
precios. Errores: `categoria_desconocida`, `category_drift`, `unknown_sku`.
Volumen: esporádico, menos de 10 por semana.

Para GoCelular, lo equivalente sería poder cambiar `group` / `addon_category` de
un producto existente. Baja prioridad: de nuestro lado lo resolvemos con un dato
propio.

#### D3. Regla de color documentada y visible

**Por qué:** el cliente no elige color; cada color es un SKU distinto y Andreani
prepara por SKU. Necesitamos que la regla sea conocida y que 360 pueda ver qué
color se asignó.

**Pedido:**
1. Regla que proponemos al asignar la unidad de una venta de tienda: entre los SKU
   del modelo con stock disponible en Andreani (stock menos reservas) que cubran la
   cantidad, el de **mayor stock**; empate, el de **ingreso más antiguo**;
   reservando la unidad en el momento. Es la misma regla que ya usamos del lado de
   360 para elegir el SKU en ventas mayoristas.
2. Si el color asignado se queda sin stock antes del despacho: reasignar con la
   misma regla y actualizar el pedido en Andreani. Andreani no sustituye por su
   cuenta.
3. Si no queda ningún color: avisarnos por el webhook de Novedades existente.

**Ejemplo de novedad**

```json
{
  "type": "order_color_reassigned",
  "order_number": "GC-102345",
  "model_code": "SAM-A36-256",
  "previous_sku": "SM-A366BLVAARO",
  "new_sku": "SM-A366BZKAARO",
  "reason": "out_of_stock",
  "timestamp": "2026-12-11T16:02:00-03:00"
}
```

y `"type": "order_without_stock"` con `order_number` y `model_code` cuando no hay
ningún color.

Si la regla actual ya es equivalente, con que nos la confirmen alcanza (P1).

#### D4. Proveedores duplicados

**Por qué:** en `suppliers` hay el mismo proveedor con nombres distintos (por
ejemplo "SYNA SA", "SYNA S.A." y "SYNS S.A"), y el informe de compra exige
nombre exacto.

**Pedido:** unificar duplicados y, si es posible, aceptar en el informe de
compra un `supplier_id` (o CUIT) además del nombre.

---

## B. Para Andreani (vía GoCelular)

**No pedimos ningún desarrollo directo a Andreani.** 360 no se integra con
Andreani: el alta de artículos, las ASN y los pedidos los envía GoCelular. Lo
que sigue es un requisito de operación y consultas, para canalizar por quien
tenga el contacto.

### IMPRESCINDIBLE (operativo, a confirmar)

#### AN1. Preparación por SKU exacto, sin sustituir color

- **Qué:** que cada línea de pedido se prepare por el SKU con color indicado,
  verificado por EAN (y por IMEI si el pedido lo trae), y que ante un faltante
  **no se sustituya** por otro color del mismo modelo: se informa el faltante.
- **Por qué:** cada color es un artículo distinto; una sustitución silenciosa
  descuadra el stock por SKU y el IMEI asignado.
- **Datos mínimos por línea** (en el formato que GoCelular ya use): número de
  pedido, SKU, EAN, descripción con color, cantidad, IMEI si aplica.
- **Respuesta esperada ante faltante:** número de pedido, SKU, cantidad pedida,
  cantidad disponible, motivo.

### Consultas

| # | Consulta | Por qué |
|---|---|---|
| C1 | ¿El maestro de artículos guarda un EAN por cada SKU de color, y el preparador valida escaneando ese EAN? | Es lo que garantiza que no se mande otro color |
| C2 | ¿Qué campos recibe exactamente Andreani en cada pedido de preparación? | Confirmar que va SKU exacto + EAN + descripción con color + cantidad (+ IMEI). No lo vemos desde nuestro lado |
| C3 | Si falta el SKU pedido, ¿rechazan la línea, la dejan pendiente o sustituyen? ¿Cómo, por qué canal y cuándo lo informan? | Definir la reasignación de color (D3) |
| C4 | ¿Aceptan EAN de rango interno (prefijo 299) para artículos sin código de barras del fabricante? | Productos sin EAN real |
| C5 | ¿Cada cuánto se actualiza el stock por SKU que informan? ¿Se puede consultar por SKU en el momento, o con más frecuencia? | Saber con qué frescura se decide el color |
| C6 | ¿Admiten modificar el SKU de una línea de un pedido ya ingresado y no preparado, o hay que anular y recrear? | Saber si la reasignación de color es una modificación o un pedido nuevo |

---

## C. Preguntas abiertas (no podemos saberlo hasta que respondan)

**Para Pedro**

1. **P1.** ¿Con qué regla se elige hoy el color (SKU) de una venta de tienda, y en
   qué momento (al pagar, al asignar IMEI, al crear el pedido a Andreani)?
2. **P2.** ¿Cuánto retraso tiene la réplica que leemos? ¿Segundos, minutos, horas?
3. **P3.** `device_models.default_price`: ¿es costo o precio de venta?
4. **P4.** ¿Qué payload exacto se le manda a Andreani por pedido? ¿Lleva SKU, EAN, IMEI?
5. **P5.** ¿Qué pasa hoy si Andreani no encuentra la unidad del color asignado?
6. **P6.** ¿Un SKU puede existir sin estar publicado en la tienda (borrador)? ¿El
   informe de compra lo acepta en ese estado?
7. **P7.** Para un celular o tablet nuevo: ¿el alta del modelo requiere datos que no
   tenemos en la lista del proveedor (TAC, solución de bloqueo, imágenes,
   descripción, garantía)? ¿Cuáles son obligatorios? ¿Y para un SKU de GoMarket?
8. **P8.** ¿I1 e I2 pueden ser un solo endpoint, o prefieren uno por catálogo como
   hoy con compras? ¿Confirman el contrato de "Referencia del lote y reintentos"
   (mismo contenido = respuesta original; otro contenido = 409 `batch_conflict`)?
9. **P9.** ¿Hay un tope de líneas distinto de 100, o de frecuencia, que debamos respetar?
10. **P10.** ¿Aceptan EAN provisorio (prefijo 299) también en el alta, como ya hacen
    en el informe de compra de addons y GoMarket?
11. **P11.** Las tablets: ¿para ustedes son `device` (como en el informe de compra) y
    en la tienda `is_addon`? Queremos reflejar lo mismo (`item_type: "device"`,
    `group: "addons"`).
12. **P12.** ¿Tienen ambiente de pruebas o usamos `preview` en producción, como con
    precios?
13. **P13.** `model_code`: hoy cruzamos nuestro código de celular (`SAM-A36-256`)
    con el suyo por igualdad y, si no, por nombre. ¿Lo define 360 al dar de alta,
    lo asignan ustedes y nos lo devuelven, o conviene otro campo de referencia
    (ej. `external_model_ref`)? ¿Qué hacen si llega el alta de un modelo que ya
    existe con otro `model_code` pero el mismo nombre y capacidad?
14. **P14.** El informe de compra se arma con lo **recibido** por color, no con lo
    pedido (ej. pedimos 5 Negro + 5 Lavanda y llegan 7 Negro + 3 Lavanda: se
    informan 7 y 3). ¿Hay algo de su lado (alta en Andreani, ASN, stock) que
    dependa de lo pedido y no de lo informado?
15. **P15.** ¿Cómo se determina hoy `store_products.is_addon` (por el tipo de ítem al
    crear el producto, a mano, otra regla)? ¿Dónde guardan la subcategoría de un
    addon (parlante, auricular, kit…), existe un campo o hay que crearlo, y cuál
    es su lista de valores válidos?
16. **P16.** ¿Los Kits de Seguridad (`KS-*`) se dan de alta como addon común (I1) o
    tienen su propio circuito?
17. **P17.** Un SKU de GoMarket creado por el endpoint, ¿nace activo o inactivo?
    ¿Qué lo activa? (Lo necesitamos porque solo tomamos como existentes los SKU
    activos.)
18. **P18.** Al dar de alta un SKU, ¿se crea el artículo en Andreani en ese momento
    o recién con la primera compra?

**Para Andreani (vía GoCelular):** las consultas C1 a C6 de la sección B.

*(fin)*
