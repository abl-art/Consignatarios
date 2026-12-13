# Compras en 360 — Diseño de la Fase 2

Importar listas de proveedores, nota de pedido acumulada, clasificación automática y colores con Andreani.

Documento de diseño **aprobado** (12/12/2026), con las correcciones del jurado incorporadas. No hay código escrito ni nada modificado en el repo.

**Cómo leerlo:** si tenés 5 minutos, leé las secciones 1 y 2 y la 9 ("Decisiones tomadas"). El resto es el respaldo. Lo que se le pide a Pedro y a Andreani está en un archivo aparte, `docs/REQUERIMIENTOS_TERCEROS.md` (ver sección 8).

**Cómo marco lo que sé y lo que supongo:**
- **[Código]** lo vi yo en el repo (cito el archivo).
- **[Relevamiento]** sale del resumen de la Fase 1 (datos de base consultados en solo lectura).
- **[Supuesto]** no lo pude comprobar; lo digo para que lo corrijas si está mal.

---

## 1. Resumen en una página

### Qué vas a poder hacer

1. Entrás a una pantalla nueva, **Compras → Importar lista**, elegís el proveedor y soltás el Excel.
2. La primera vez con ese proveedor le indicás qué columna es el código, cuál la descripción y cuál el precio (el sistema propone, vos confirmás). Queda guardado; la próxima vez no pregunta.
3. Ves la **vista previa**: cada fila ya viene marcada como *Nuevo*, *Precio cambiado* (anterior → nuevo, %), *Sin cambios* o *Con error* (con el motivo), y con su categoría asignada. Las dudosas vienen en amarillo para que las corrijas ahí mismo con un desplegable.
4. En esa misma tabla escribís la **cantidad** en las 10 filas que querés comprar.
5. Apretás **Confirmar**. En un solo paso: se actualizan los precios que cambiaron, se dan de alta solo los SKU nuevos que vas a comprar, y esos ítems se suman a la **nota abierta de ese proveedor**.
6. Cuando la nota está lista, la exportás a Excel o PDF, la cerrás y la enviás. Al enviarla pasa al Gestor de siempre, donde seguís como hoy (IMEIs, factura, informar la compra).

### Lo que cambia respecto de hoy

Hoy: cargás el SKU en GoCelular → esperás a que aparezca en 360 → recién ahí pedís.
Con esto: **pedís primero**. El alta en GoCelular deja de frenar el pedido al proveedor; solo hace falta que exista antes de *informar la compra*, que ocurre días después, cuando llega la mercadería.

### Enfoque elegido

**Enfoque A: "Importador en 360 con pantalla nueva y puente al Gestor"** (decisión 1). Todo lo nuevo vive en una pantalla y tablas nuevas; no se toca `GestorClient.tsx`. La clasificación es por reglas más tus correcciones, con IA opcional solo para las filas dudosas. El alta en GoCelular va por el endpoint que le pedís a Pedro, detrás de un flag; mientras no exista, 360 te arma la planilla de altas para cargar a mano como hoy.

### Qué depende de terceros

| Parte | ¿Funciona sin Pedro? |
|---|---|
| Leer el Excel, vista previa, comparar precios, actualizar costos | Sí, completo |
| Clasificación, correcciones, filtros | Sí, completo |
| Nota de pedido acumulada, exportación | Sí, completo |
| Alta automática del SKU en GoCelular / GoMarket | **No.** Necesita un endpoint nuevo (flag apagado hasta entonces; mientras tanto, planilla para alta manual) |
| Regla de color para Andreani | **No del todo.** El color de cada venta lo asigna hoy el sistema de Pedro. De nuestro lado va la visibilidad y la compra por color; la regla hay que acordarla con él |

### Tres cosas que conviene que sepas antes de empezar

1. **De 70 filas solo se dan de alta (como producto y en GoCelular) las que comprás** (decisión 2). Las otras 60 quedan registradas en el detalle de la importación con su precio, así la próxima vez se compara anterior → nuevo; pero no ensucian el catálogo de compras ni le generan trabajo a Pedro (detalle en 5.4).
2. **Actualizar un costo mueve la Lista de Precios, y en un caso llega hasta la tienda.** El costo de `compras_precios` es el que usa la Lista de Precios para calcular el PVP **[Código: `lib/actions/lista-precios-canales.ts`, `elegirCosto` en `lib/lista-precios.ts`]**. La importación no publica nada en la tienda, pero **leí el código del cron de bonos (`lib/actions/publicar-precios.ts`) y confirma que republica el PVP recalculado cuando un bono arranca o vence**. **[Cambio del 12/12/2026 a pedido de Emiliano]**: los modelos con bono **no se bloquean**: su costo se aplica como el de cualquier otro, porque el bono toca el precio de venta y no el costo (si el costo de reposición nuevo mueve el precio de la tienda, está bien: si no, se relega margen). Queda solo un aviso en el resumen y en el resultado (detalle en 5.3). *Antes:* «los modelos con bono vienen con el costo sin aplicar y bloqueados hasta que los tildes».
3. **"Addons" no puede reemplazar a las categorías que ya usa el sistema.** El código decide si un producto lleva IMEI o número de serie mirando si la categoría es `Celulares` o `Tablets` **[Código: `CATEGORIAS_DEVICE` en `lib/actions/purchase-webhook.ts`]**. Por eso el grupo Celulares/Addons se guarda como un dato aparte y no pisa la categoría actual (detalle en 5.5).

---

## 2. Los tres enfoques y la comparación

### Enfoque A — Importador en 360, pantalla nueva y puente al Gestor (recomendado)

- Pantalla nueva `/compras/importar`. Tablas nuevas para importaciones, perfiles de columnas, reglas de clasificación, notas e historial.
- Los precios se escriben donde ya viven (`compras_precios`), con la misma lógica que la carga manual.
- La nota acumulada vive en tablas propias mientras está abierta. Al enviarla se convierte en un pedido del Gestor actual (el mismo JSON `pedido_<id>`), así todo lo que viene después sigue igual.
- Clasificación en capas: correcciones guardadas → catálogo existente → reglas → (opcional) IA para las dudosas.
- Alta en GoCelular/GoMarket: endpoint nuevo de Pedro (preview + apply), con flag. Sin endpoint: planilla de altas.
- Colores: se compra por modelo con desglose por color; la regla de asignación se acuerda con Pedro; 360 suma un panel de stock por color.

### Enfoque B — Lo mínimo, extendiendo lo que ya hay

- Un botón "Importar Excel" dentro de **Modelos y Precios** (`ModelosClient.tsx`) que escribe directo en `compras_productos` y `compras_precios`.
- La nota acumulada es el pedido en estado `borrador` que ya existe en `flujo_config`, al que se le agregan ítems desde el Gestor.
- Clasificación solo por palabras clave (ampliando `lib/categoria-accesorio.ts`). Sin tabla de correcciones: la corrección es editar el producto.
- Colores: no se toca nada; se documenta la pregunta para Pedro.

Es lo más rápido, pero toca las dos pantallas más delicadas (el Gestor tiene 1990 líneas y ningún test de componente **[Relevamiento]**), deja la nota en un JSON que se pisa entero en cada guardado **[Código: `guardarPedido` hace `upsert` del JSON completo]**, y no deja auditoría ni historial de precios.

### Enfoque C — GoCelular como única fuente de verdad

- Se le pide a Pedro una API de catálogo completa: alta, costo, categoría, variantes de color y asignación de color.
- 360 solo sube el Excel, lo traduce y se lo manda; la vista previa la arma GoCelular (como hace hoy con precios de tienda).
- Clasificación con IA como método principal, guardada del lado de Pedro.

Es lo más prolijo a largo plazo (un solo catálogo), pero no podés usar nada hasta que Pedro entregue varias cosas, y hoy no existe ni un endpoint de alta **[Relevamiento]**.

### Comparación con tus criterios

Escala: ●●● muy bien, ●● aceptable, ● flojo.

| Criterio | A (recomendado) | B (mínimo) | C (todo en GoCelular) |
|---|---|---|---|
| Menos riesgo sobre lo que ya funciona | ●●● Pantalla y tablas nuevas. El Gestor no se toca; solo recibe pedidos ya armados por la misma función de hoy | ● Modifica Modelos y el Gestor, sin tests de componentes | ●● No toca 360, pero cambia el sistema de Pedro, que no controlamos |
| Simpleza | ●● Más piezas que B, pero cada una hace una sola cosa | ●●● Menos piezas | ● Dos equipos, contratos grandes |
| Reutilización del código existente | ●●● Patrón preview/apply, firma HMAC, lector de Excel, diff de catálogo, regla de color, PDF, permisos | ●●● Reusa todo, incluso lo frágil | ● Casi todo es nuevo del lado de Pedro |
| Esfuerzo nuestro | ●● Medio (7 pasos chicos) | ●●● Bajo | ●●● Bajo de nuestro lado, alto en total |
| Precisión de la clasificación | ●●● Reglas + correcciones + IA opcional, medible | ● Solo palabras clave, no aprende | ●● Depende de IA; con 37 ejemplos en GoMarket no se puede validar bien |
| Dependencia de terceros | ●●● Un endpoint (alta), y el sistema sirve sin él | ●●● Ninguna, pero no resuelve el alta | ● Total |
| Auditoría e historial | ●●● Incluidos | ● No hay | ●● Los tendría Pedro |
| Reimportar sin duplicar / sin cambios a medias | ●●● Transacción única + estados | ● Escrituras sueltas una por una | ●●● Si Pedro lo hace atómico |

### Recomendación

**Enfoque A.** Razones, en tu orden de prioridades:

1. **Seguridad y riesgo:** es el único que no modifica el flujo manual. Si la pantalla nueva falla, seguís trabajando como hoy.
2. **No te deja esperando a Pedro:** el 80% del valor (leer Excel, comparar precios, clasificar, armar la nota) funciona el día uno. El alta automática se enchufa cuando esté el endpoint.
3. **Reutiliza lo que ya probaste en producción:** el patrón preview + apply de precios de tienda.

Lo que se resigna: sigue habiendo dos catálogos (el nuestro de compras y el de Pedro) hasta que exista el endpoint; A los mantiene alineados con un estado visible ("alta pendiente"), no los unifica.

Si querés algo intermedio: se puede arrancar con A hasta el paso 3 (importar + clasificar + precios) y decidir después lo de la nota y los colores. Los pasos están pensados para poder cortar ahí.

---

## 3. Supuestos

Marcá los que estén mal; cada uno indica qué cambia.

| # | Supuesto | Si no es así |
|---|---|---|
| S1 | La lista del proveedor trae al menos descripción y precio; el código/SKU puede faltar en algunos proveedores | Sin código, la identidad pasa a ser la descripción normalizada + proveedor (ya previsto en 5.2) |
| S2 | En celulares, cuando el proveedor trae código, suele ser el SKU del fabricante con color (ej. `SM-A165MZAMARO`), que es lo que guarda Pedro en `device_model_skus` | Si traen códigos propios, se resuelve la primera vez con la tabla de equivalencias |
| S3 | Una lista puede mezclar productos de GoCelular y de GoMarket | Si nunca se mezclan, la plataforma se elige una vez por proveedor y listo |
| S4 | Las listas vienen en pesos o en dólares, con o sin IVA, según el proveedor | Ya está contemplado en el perfil del proveedor |
| S5 | **Decidido** (decisión 3): "Addons" = todo lo que en GoCelular no es celular. Las **Tablets que van a GoCelular** quedan en Addons para el filtro, pero siguen tratándose técnicamente como equipo con número de serie. Qué tablets van a GoCelular y cuáles a GoMarket lo definís vos la primera vez que aparece el tipo (decisión 11) | Ya no es supuesto; si algún día cambia, es una línea de la tabla de mapeo |
| S6 | Recibís unas pocas listas por semana | Solo afecta el volumen que le informo a Pedro |
| S7 | Quien importa es un usuario logueado de 360 con permiso de Compras | — |
| S8 | No querés que 360 le mande nada directo a Andreani; todo sigue pasando por GoCelular | Si querés un canal directo, es otro proyecto |
| S9 | El cliente final acepta cualquier color (hoy no elige) | Si se abre la elección de color, cambia la sección 5.8 |

---

## 4. Cómo se usa (recorrido completo)

### 4.1 Subir la lista

- Elegís proveedor (lista de `compras_proveedores`) y soltás el archivo `.xlsx`, `.xls` o `.csv`.
- Si el proveedor ya tiene perfil guardado y los encabezados coinciden, pasa directo a la vista previa.
- Si es la primera vez o el formato cambió, aparece **"Decime qué es cada columna"**: las primeras 10 filas del Excel con un desplegable arriba de cada columna (Código, Descripción, Precio, Marca, Categoría del proveedor, EAN, Color, ignorar). El sistema propone según el nombre del encabezado. Abajo, tres preguntas: moneda (pesos/dólares), ¿el precio incluye IVA? (y qué alícuota), y plataforma por defecto (GoCelular/GoMarket). Guardar.

### 4.2 Vista previa

Arriba, cuatro contadores que funcionan como filtro: **Nuevos · Precio cambiado · Sin cambios · Con error**. Al lado, filtros por **Celulares/Addons** y por **categoría de GoMarket**, y un buscador.

Cada fila muestra:

| Columna | Contenido |
|---|---|
| Estado | Nuevo / Precio cambiado / Sin cambios / Con error. Se calcula contra el precio de **esa misma fila** (ese color) en la lista anterior del proveedor, en la moneda del proveedor (5.3). Un candado indica modelo con bono (desde el 12/12/2026 es solo un aviso: no frena el costo) |
| Producto | Descripción del proveedor y, debajo, con qué producto nuestro se cruzó |
| Precio | Anterior → nuevo y diferencia % (verde baja, rojo sube), en la moneda del proveedor; debajo, el costo en pesos que resulta |
| Categoría | La asignada. Verde = segura. Amarillo = revisar. Rojo = sin categoría. Clic para corregir |
| Color / modelo | Si es una variante de color: a qué modelo pertenece (corregible) |
| Cantidad | Casillero vacío. Lo que escribís acá va a la nota |
| Aplicar | Tilde (viene tildado en "Precio cambiado"; en "Nuevo" se tilda solo si ponés cantidad) |

Las filas con error muestran el motivo en palabras: "Precio vacío", "Código repetido en la lista con dos precios distintos (fila 12 y fila 40)", "El precio cambió más de 30%: confirmá que la moneda es correcta", "Coincide con dos productos del catálogo".

Si casi toda la lista cambia de golpe, aparece además un cartel arriba que **bloquea Confirmar** hasta que revises el mapeo (detalle en 5.3, "Aviso global").

### 4.3 Confirmar

Un botón, con un resumen antes de ejecutar:

> Vas a: actualizar 14 precios · dar de alta 3 productos nuevos · agregar 10 ítems (86 unidades) a la nota abierta de SYNA · Esto cambia el PVP sugerido de 5 modelos en la Lista de Precios.

No hay otro nivel de aprobación. Hasta que apretás Confirmar no se escribe nada en catálogo ni en precios.

### 4.4 La nota

> **Cambio del 13/12/2026 (decisión de Emiliano): no hay pantalla intermedia de notas.** Al confirmar, las filas con cantidad van directo al Gestor de pedidos como nota en **borrador** (`flujo_config`, `pedido_NP-<ms>-N360-<clave de la lista>[-gm]`), y desde ahí se editan, se descarga el PDF, se confirman y se envían como siempre. Reglas: un borrador por lista (proveedor + archivo) y plataforma, puede haber varios del mismo proveedor; manda siempre la última confirmación de esa lista (reemplaza el borrador, también lo editado a mano; lo que queda sin cantidad sale); una nota confirmada o enviada no se toca y se crea un borrador nuevo; las filas sin producto (Kits esperando alta) no van y se avisan; los colores de un mismo producto se suman en un ítem. Código: `lib/compras-import/borrador-gestor.ts` y el paso 9 de `confirmarImportacion`. Se eliminaron `/compras/notas` y la escritura en `compras_notas`, `compras_nota_items` y `compras_nota_eventos` (las tablas quedan en la base, sin uso). Todo lo que este documento dice sobre la nota acumulada, sus estados y el botón «Enviar al Gestor» quedó reemplazado por esto.


**Compras → Notas abiertas** muestra una nota por proveedor y plataforma, con sus ítems, de qué importación vino cada uno, cantidades editables y total. Botones: Exportar Excel, Exportar PDF, Cerrar, Enviar. Al enviar pasa al Gestor de siempre.

---

## 5. Diseño detallado (cada punto de la Fase 2)

### 5.1 Lectura de Excel y mapeo de columnas por proveedor

**Lectura.** Se reutiliza el mismo mecanismo que `WarehouseFacturaUpload.tsx`: el archivo se lee **en el navegador** con la librería `xlsx` que ya está instalada, y al servidor viajan solo las filas ya convertidas a texto y números **[Código: `XLSX.read(await file.arrayBuffer())` en ese componente]**. Para CSV, `papaparse`, también instalada.

Leer en el navegador tiene dos ventajas: no se sube el archivo del proveedor al servidor (menos superficie de ataque, un Excel de terceros es contenido no confiable) y no hay límite de tamaño de subida. Límites propios: 5 MB y 5.000 filas por archivo; no se evalúan fórmulas ni macros, solo valores.

> Nota de seguridad **[a verificar al implementar]**: la versión instalada es `xlsx` 0.18.5 **[Código: `package.json`]**, que según los avisos públicos de la librería tiene vulnerabilidades conocidas al abrir archivos maliciosos, corregidas en versiones posteriores que no se distribuyen por npm. Propongo evaluar la actualización como un paso aparte, porque esa librería ya la usan otras pantallas.

**Detección del encabezado.** Se busca la primera fila que tenga al menos tres celdas reconocibles como títulos (sinónimos: "código", "cod", "sku", "art", "part number"; "descripción", "detalle", "producto"; "precio", "costo", "neto", "USD", "$"). Las filas de arriba (logo, fecha, condiciones) se ignoran. Si hay varias hojas, se propone la que tenga más filas con precio y se puede cambiar.

**Filas de sección.** Muchas listas separan rubros con una fila que solo tiene texto en la primera celda ("LÍNEA BLANCA", "AIRES", "CELULARES") y sin precio. Cuenta como sección solo si esa única celda **no** está en la columna de descripción; un texto solo en la descripción, sin precio, es un producto con error "Precio vacío" (mejor una fila de más que un producto perdido). Las filas de sección no se importan como producto: su texto se toma como **categoría del proveedor** de todas las filas siguientes, hasta la próxima fila de sección. Si el perfil ya tiene mapeada una columna de categoría, manda la columna. Así una lista sin columna de rubro igual le da al clasificador la señal "categoría del proveedor" (5.5). Las filas de totales y las vacías se ignoran.

**Perfil guardado.** Tabla nueva `compras_import_perfiles`:

| Campo | Para qué |
|---|---|
| `proveedor_id` | De quién es |
| `firma_encabezados` | Los títulos normalizados; si coinciden, el perfil se aplica solo |
| `hoja`, `fila_encabezado` | Dónde empieza la tabla |
| `columnas` | Qué columna es código, descripción, precio, marca, categoría del proveedor, EAN, color |
| `moneda`, `incluye_iva`, `alicuota_iva` | Para normalizar el precio |
| `formato_numero` | Coma o punto decimal |
| `plataforma_default`, `plazo_default` | Valores por defecto |

Un proveedor puede tener más de un perfil (por ejemplo, lista de celulares y lista de accesorios con formatos distintos). No se guarda en `compras_proveedores.notas` porque ese campo ya se usa para otro JSON **[Relevamiento]**.

Si el proveedor cambia el formato, la firma no coincide: el sistema muestra de nuevo la pantalla de columnas con lo que pudo adivinar. Nunca aplica un perfil viejo a ciegas.

### 5.2 Normalización y cruce de SKU

**Normalización del código** (función pura, con tests):

1. Convertir a texto. Las celdas numéricas de Excel se convierten sin `.0` ni notación científica (un EAN `7.79E+12` es un error: se marca).
2. Quitar espacios al principio y al final, y caracteres invisibles (espacios duros, saltos de línea).
3. Pasar a mayúsculas.
4. Unificar espacios internos.

Eso da el **código mostrado**. Aparte se calcula una **clave de comparación**, más agresiva: sin guiones, barras, puntos ni espacios, y sin ceros a la izquierda. Se compara por la clave, se guarda y se muestra el código. Si el perfil tiene mapeada la columna de color y la fila trae color, la clave de la fila es `clave|COLOR` (color normalizado): muchos proveedores repiten el código del modelo en cada color, y sin el color dos colores con precios distintos saldrían como "código repetido" y dos con el mismo precio se fusionarían. Esa clave es la que usan los duplicados, la equivalencia guardada y la lista anterior; los pasos 3 y 4 de la cascada cruzan por el código solo (`claveFila` en `lib/compras-import/normalizacion.ts`).

Protección: si dos productos distintos del catálogo terminan con la misma clave (ej. `00123` y `123`), esa clave se declara ambigua y la fila queda **Con error: "coincide con dos productos"** para que elijas. No se elige al azar. Esto también cubre los 5 códigos duplicados que hoy hay en `compras_productos` **[Relevamiento]**.

**EAN:** solo dígitos; se valida con `esEan13Valido`, que ya existe **[Código: `lib/ean-provisorio.ts`]**. Un código de 12 dígitos (UPC) se completa a 13 con cero adelante. Acá los ceros a la izquierda sí cuentan.

**Duplicados dentro de la misma lista:**
- Misma clave, mismo precio → se toma una sola fila y se anota "repetido en filas X e Y".
- Misma clave, precios distintos → **Con error**; elegís cuál vale.

**Cascada de cruce** (se detiene en el primer acierto):

| Orden | Cómo cruza | Resultado |
|---|---|---|
| 1 | Equivalencia guardada: *este proveedor + este código = este producto nuestro* | Seguro |
| 2 | EAN contra `device_model_skus.ean` y `commerce_skus.ean` de la réplica (el EAN de la réplica se normaliza igual que el de la lista; un SKU de `commerce_skus` solo se une con productos de plataforma GoMarket por SKU exacto) | Seguro |
| 3 | Código exacto contra `device_model_skus.sku` (SKU de color de GoCelular) → su modelo → nuestro producto | Seguro |
| 4 | Código exacto contra `commerce_skus.sku` / `compras_productos.codigo`, **solo si este mismo proveedor ya vende ese producto** (ya tiene fila en `compras_precios` para ese producto y este proveedor) | Seguro |
| 4' | El mismo cruce por código exacto, pero el producto **no** lo vende este proveedor | **Sugerido**: "¿es este?", con el nombre de los dos lados; si los nombres no se parecen, además avisa "los nombres no se parecen". Al confirmarlo queda como equivalencia (paso 1) |
| 4b | **Lista anterior del mismo proveedor** (filas de sus importaciones ya aplicadas en `compras_importacion_filas`, por clave de comparación): para filas que ya vimos y no compramos | Seguro (da el precio anterior para comparar) |
| 4c | **Clave canónica del modelo** (marca + modelo + capacidad) contra los modelos que ya creó 360 (por otro proveedor) | **Sugerido** si el código del proveedor es nuevo; se confirma con un clic y queda como equivalencia |
| 5 | Nombre normalizado (misma función `normalizarModelo` que usa hoy la publicación de precios) | **Sugerido**: lo mostrás y confirmás con un clic |
| — | Nada coincide | **Nuevo** |

**Por qué el paso 4 está acotado al proveedor.** Un código solo tiene significado dentro de su proveedor: el "1001" de un proveedor (un cable) y el "1001" de otro (un cargador) no son el mismo producto. `compras_productos.codigo` no es único ni está ligado a un proveedor **[Código: `agregarProducto` en `lib/actions/compras.ts` inserta `codigo` sin chequeo; Relevamiento: 5 repetidos]**, y `setPrecio` hace upsert por `producto_id, proveedor_id` **[Código: `lib/actions/compras.ts`]**: un cruce suelto por código corto crearía o pisaría el costo de ese producto para este proveedor. Con la regla de arriba, un código de otro proveedor nunca escribe un costo sin que lo confirmes.

El paso 3 necesita ir del modelo de Pedro a nuestro producto. Hoy eso se hace por código igual a `model_code` y, si no, por nombre **[Código: `mapearProductosTienda` en `lib/gocelular-prices.ts`]**. Se reutiliza esa misma lógica. Esa función le da el modelo al primer producto que lo reclama; en el cruce, si dos productos del catálogo reclaman el mismo modelo (códigos repetidos), las filas que llegan a ese modelo quedan **ambiguas**.

Cada vez que confirmás un cruce (incluidos los sugeridos y los que corregís a mano) se guarda en `compras_equivalencias` (`proveedor_id`, clave del proveedor, `producto_id`, SKU de color si aplica). Es la única tabla nuestra que guarda el SKU de color de un producto existente; los colores en sí se leen de la réplica (5.8 a). Esto resuelve el problema señalado en el relevamiento: hoy no hay mapeo entre nuestro código de celular (`SAM-A36-256`) y el SKU del proveedor. La segunda lista del mismo proveedor ya cruza sola.

Un cruce por nombre o por clave canónica nunca se aplica solo: un precio escrito en el producto equivocado es peor que una fila sin cruzar.

### 5.3 Comparación de precios

**Idea central: cada fila se compara contra lo que ESE proveedor mandó la vez anterior, en la moneda del proveedor.** No contra el costo en pesos que quedó en `compras_precios`. Para eso cada fila de cada importación aplicada queda guardada en `compras_importacion_filas` (ver 5.9 y 5.12) con precio original, moneda, si incluía IVA, cotización usada y costo en pesos que resultó; "la lista anterior" de un proveedor es, para cada clave de comparación, la fila más reciente de sus importaciones aplicadas (índice por proveedor + clave). Esto resuelve tres problemas a la vez: los colores con precios distintos, el dólar que se mueve, y los SKU de la lista que no comprás.

**Qué se compara.** `compras_precios` guarda costo neto en pesos, sin IVA, por producto y proveedor **[Relevamiento]**. El precio de la lista se lleva a esa unidad para guardarlo, pero la decisión "cambió / no cambió" se toma sobre el precio original del proveedor:

1. **Leer el número** según el formato del perfil (`1.234.567,89` o `1,234,567.89`); se quitan `$`, `USD`, espacios. Si el texto es ambiguo (ej. `1.234`), se resuelve con el formato del perfil y, si no hay, se marca para revisar.
2. **IVA.** Se compara el precio **neto de IVA**: si el perfil dice "incluye IVA", se divide por 1 + alícuota (21% por defecto; 10,5% configurable por fila si el proveedor trae la columna). Se hace igual en las dos listas que se comparan, así que un cambio de criterio de IVA entre listas se ve como cambio y se avisa.
3. **Redondeo** a 2 decimales.
4. **Moneda y cotización** (ver "Dólares" abajo): se convierte a pesos solo para guardar el costo, no para decidir si el proveedor cambió el precio.

**Tolerancia (decisión 6).** Dos precios del proveedor (misma moneda, mismo criterio de IVA) son **Sin cambios** si difieren menos de $1 o menos de 0,05%, lo que sea mayor (en listas en dólares, la unidad mínima es 0,01 dólar). La diferencia se mide en centavos enteros (USD 10,00 → 10,01 es un cambio). Queda como parámetro, por si hiciera falta moverlo.

**Dólares: que el dólar no se confunda con un cambio del proveedor.**
- Un proveedor en dólares cuyo precio no cambió sale **Sin cambios**, aunque la cotización sea otra. La vista previa muestra los dos números por separado: "Proveedor: USD 300 → USD 300 (sin cambios)" y, aparte, un único aviso arriba: "La cotización que cargaste (1.150) es 4,5% distinta de la de la lista anterior (1.100). Los costos en pesos de N productos se recalcularían."
- Hay un interruptor **"Actualizar costos en pesos por la nueva cotización"**, **apagado por defecto** (decisión 12). Apagado: solo se pisan los costos de las filas donde el proveedor cambió el precio (o es la primera vez). Prendido: además se recalculan los costos de todas las filas con el dólar nuevo (también los modelos con bono, **[Cambio del 12/12/2026 a pedido de Emiliano]**; antes: «salvo los modelos con bono, que nunca cambian de costo sin tilde expreso»), y el resumen de confirmación lo dice ("se recalculan 62 costos por cotización").
- Para que el tipeo de la cotización no sea un punto ciego: el campo muestra al lado la cotización de la importación anterior de ese proveedor, y si difiere más de 10% pide confirmar ("¿1.000 y no 1.100?"). Un error de tipeo de un dígito se atrapa; uno chico (1.100 contra 1.110) es una variación real de cotización y queda en el aviso.
- Importante para el resultado: una cotización mal tipeada con el interruptor apagado ya no puede pisar costos de productos que el proveedor no tocó.

**Primera vez o producto sin lista anterior.** Si no hay lista anterior del proveedor para ese código, se compara el costo en pesos contra `compras_precios` (con la misma tolerancia, el mismo freno de ±30% y contando para el aviso global de mapeo) y se ve "anterior en pesos → nuevo en pesos, %". Si alguien cambió a mano el costo en Modelos después de la última importación (el costo guardado no coincide con el último que escribió una importación de ese proveedor, según `compras_precios_historial` con `importacion_id`; las filas anteriores que no escribieron costo no cuentan), también se compara contra el costo actual en pesos y la fila avisa "costo cargado a mano".

**Freno de seguridad (decisión 7).** Si el precio del proveedor cambia más de ±30% respecto de su lista anterior (o, si no hay lista anterior, el costo en pesos respecto de `compras_precios`), la fila va a **Con error: "cambio muy grande, confirmá"** y no se aplica salvo que la tildes a mano. Es la señal típica de columna o moneda equivocada. (Pedro usa ±50% como tope duro para precios de tienda **[Código: `price_delta_exceeded` en `lib/actions/publicar-precios.ts`]**; acá es un aviso por fila, no un bloqueo.)

**Aviso global de mapeo.** Si la mayoría de las filas que tienen precio anterior —de la lista anterior o, en la primera importación, el costo en pesos— (más de la mitad, con un mínimo de 5) varían por un **factor parecido a 1,21** (o a 1/1,21), o **más del 30%**, en la misma dirección, el problema casi seguro no es el proveedor sino el perfil: IVA mal marcado, moneda equivocada o columna de precio cambiada. Aparece un cartel arriba de la vista previa: *"Casi toda la lista varía cerca de 21% (o más de 30%): ¿cambió el IVA, la moneda o la columna de precio?"*, con un botón que lleva a la pantalla de columnas. **Confirmar queda bloqueado** hasta que corrijas el perfil o confirmes expresamente que el mapeo está bien. Es una regla de la función pura de comparación, con su test.

**Colores con precios distintos (el modelo tiene un solo costo, cada color tiene su propia fila).**
- `compras_precios` tiene un único costo por modelo y proveedor. **Decidido (decisión 5): el costo del modelo es el más alto entre los colores de esa lista** (criterio conservador para el margen).
- Pero el estado de cada fila de color (*Sin cambios / Precio cambiado*) se calcula contra **el precio de ese mismo color en la lista anterior**, no contra el costo del modelo. Ejemplo: la lista trae A36 Negro 412.000 y A36 Lavanda 415.000. Se guarda 415.000 en `compras_precios`. La lista siguiente trae lo mismo: Negro 412.000 contra su 412.000 anterior = Sin cambios; Lavanda 415.000 contra 415.000 = Sin cambios. Converge, no hay oscilación.
- El costo del modelo se recalcula **una vez por modelo** (el máximo de sus colores en la lista confirmada, incluyendo los colores de la última importación aplicada del proveedor que esta lista no menciona; un color que el proveedor dejó de mandar no arrastra su costo) y solo se escribe si ese máximo cambió. Por eso `compras_precios_historial` registra **un cambio por modelo**, no uno por color, y el resumen de confirmación cuenta modelos ("actualizar 14 costos de modelo, 19 colores con precio propio distinto"). Los precios por color quedan en `compras_importacion_filas` y en la nota de pedido (cada color con su precio real).
- Si el modelo tiene un solo color en la lista, es trivial: el costo es ese.

**Qué se actualiza y qué no.**
- Se actualiza `compras_precios` (mismo upsert por `producto_id, proveedor_id` que usa hoy `setPrecio` **[Código: `lib/actions/compras.ts`]**). El `plazo` existente se conserva; en productos nuevos se usa el del perfil.
- **Importar nunca aprieta "Publicar".** El precio de venta sigue yendo por Lista de Precios → Publicar, con su propio preview. Pero hay un camino automático que sí hay que cerrar, explicado a continuación.

**Costos de modelos con bono: caso verificado en el código, no una duda.** Leí `lib/actions/publicar-precios.ts` y `app/api/cron/publicar-precios/route.ts`:
- El cron (cada 10 minutos) llama a `reajustarPreciosBonos` y `publicarBonosIniciados`. `reajustarPreciosBonos` hace `getListaPrecios()` (que calcula el PVP a partir de los costos de `compras_precios`), arma las líneas con `armarLineasPrecios` y las **publica en la tienda** cuando un bono venció o agotó su cupo.
- `publicarBonosIniciados` hace lo mismo cuando una campaña arranca. Y `publicarListaCelulares` (el switch del seguro por robo) republica el precio de **todos** los celulares.
- Conclusión: un costo importado hoy para un modelo con campaña de bono pendiente de arrancar o de vencer **se traduciría a precio de tienda en la próxima corrida del cron, sin que nadie apriete Publicar**. Es el único camino por el que importar toca la tienda.

Cómo se trata **[Cambio del 12/12/2026 a pedido de Emiliano]** (reemplaza al bloqueo original):
1. **No hay candado que frene, ni tilde expreso, ni filas destildadas por bono.** Un modelo con bono sigue la regla de cualquier otro: viene tildado si el proveedor cambió el precio y el interruptor de cotización tampoco lo exceptúa. Motivo (Emiliano): el bono toca el precio de venta, no el costo; si el costo de reposición nuevo mueve el precio de la tienda le parece perfecto, porque si no se relega margen.
2. **Queda un aviso, no un freno.** La vista previa sigue leyendo `lista_precios_bonos` (bono vigente, por empezar o por vencer, y vencido con `precio_repuesto_at` vacío) para marcar la fila («Este modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.») y el resumen «Vas a:» y el resultado dicen: «N modelos tienen bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.» Si la lectura de bonos falla no se bloquea nada: se avisa que no se pudo verificar.
3. El paso que escribe costos (3b) sigue **detrás de su flag** (`COMPRAS_IMPORT_APLICAR_COSTOS`, apagado por defecto). Apagado, "Confirmar" crea las altas locales y la nota, pero no toca `compras_precios`.
4. Test: «modelo con bono se aplica y se avisa».

*Texto original (reemplazado):* la vista previa marcaba con candado a esos modelos (y a todos los del proveedor si fallaba la lectura de bonos), venían destildados y con el costo sin aplicar, y había que tildarlos a mano; el resumen decía «El costo de 2 modelos con bono cambiará; el cron puede publicar el nuevo PVP en la tienda cuando el bono arranque o venza».

**Qué escribe el paso 3b, tal como quedó implementado.** Un modelo cruzado con nivel **seguro** cuyo costo cambia (el máximo de sus colores, comparado por color y en la moneda del proveedor; con el interruptor, también por cotización), y el primer costo de cada producto que se crea en esa confirmación (GoCelular y GoMarket). No escriben costo: las filas **Con error** (salvo el freno de ±30% destrabado con tilde, ver abajo), las que **no cruzan** y no se dan de alta, los **Kits de Seguridad** (sin producto todavía) y las filas cuyo **cruce sugerido se confirma en esa misma confirmación** (la comparación se hizo sin ese producto: lo conservador es no escribir; queda avisado para cargarlo en Modelos y Precios). El costo que ve la pantalla por modelo entra en la huella de la vista: si alguien lo cambia a mano entre la vista previa y Confirmar, no se pisa y se pide actualizar la vista. Hoy no hay tilde por fila para no aplicar un costo de «Precio cambiado» (queda para después si hace falta).

**Correcciones de la revisión independiente del paso 3b (12/12/2026).**
- *Base de comparación sin errores (C1).* La «lista anterior» de una clave es su última fila aplicada **que no fue «Con error»**: una fila frenada por el ±30% nunca pasa a ser la base de la lista siguiente ni entra al máximo del modelo (un color con error aporta su último costo sin error). Sin tilde, la fila sigue saliendo frenada en cada lista hasta que el precio vuelva o se tilde.
- *«Aplicar igual este costo» (5.3, «salvo que la tildes a mano»).* Tilde por fila, solo en filas frenadas por el ±30% (contra su lista anterior, o de un modelo frenado contra el costo actual). Viaja en las decisiones (`aplicarIgual`), entra en la huella de decisiones (solo cuando está, así las huellas de siempre no cambian) y el servidor lo valida: en cualquier otra fila (otro error, sin cruzar, sin freno) no se confirma. El costo del modelo se recalcula con el costo real de la fila tildada; «Vas a:» lo dice con su porcentaje contra el costo actual. La fila tildada se registra como «cambiado» (`motivo` = «Aplicada igual con tilde: …»), así es la base de la lista siguiente.
- *Primer costo (I1).* Un modelo cruzado sin costo de este proveedor recibe su costo aunque su fila salga «Sin cambios» (no pisa nada). Cubre también el cruce sugerido confirmado (I2): no se escribe en la misma confirmación; en la lista siguiente sí.
- *Transición (I1).* Para decidir si un costo se escribe, una fila anterior sirve de base solo si su importación **aplicó costos** (marca: `contadores.costos_actualizados` numérico; sin migración). Si ninguna fila del modelo tiene esa base (primera vez o solo importaciones con el flag apagado), se compara el costo de esta lista contra el costo actual en pesos. El estado visible (Nuevo / Precio cambiado / Sin cambios) sigue comparando contra la última lista aplicada sin error. La misma lista con las mismas decisiones ya aplicada con el flag apagado no se da por «repetida»: se confirma como otra importación (id propio y estable).
- *Freno contra el costo actual (I3).* Regla a nivel modelo: si el costo se escribiría y difiere más de ±30% del costo actual en pesos, se frena (no se escribe, la fila avisa y se registra «Con error», así la lista siguiente lo vuelve a frenar) hasta tildar «Aplicar igual». Excepción: la diferencia es solo por cotización (interruptor prendido, ninguna fila del modelo con precio cambiado y el costo actual igual al que dejó la lista anterior). Como una cotización más de 10% distinta ya bloquea Confirmar, en la práctica esa excepción casi no se alcanza.

**Historial.** Antes de pisar un costo se guarda una fila en `compras_precios_historial` (ver 5.9), una por modelo. Hoy no existe historial de costo en ningún lado **[Relevamiento]**.

**Productos que todavía no existen en 360** (Kits de Seguridad con alta pendiente, ver 5.4; **[Cambio del 12/12/2026 a pedido de Emiliano]**: los de GoMarket comprados ya nacen en 360 con su `producto_id`, así que su costo sigue la regla general del paso 3b): no se escribe costo en `compras_precios` al confirmar, porque no hay `producto_id`. El costo queda en la fila de la importación y en `compras_altas`, y se escribe (con su historial) cuando la conciliación crea el vínculo.


### 5.4 Alta de SKU nuevos

**Principio: hay dos niveles de "alta" y no se mezclan.**

| Nivel | Qué es | Cuándo se hace | Quién se entera |
|---|---|---|---|
| **1. Registro en 360 de la lista del proveedor** | La fila queda en `compras_importacion_filas` (código del proveedor, descripción, precio original, clasificación, fecha de la importación) | **Para todas las filas de la lista**, comprés o no (las 70) | Solo 360. No toca `compras_productos` ni a Pedro |
| **2. Alta de producto** | Fila en `compras_productos` y alta en GoCelular/GoMarket (con el momento que corresponde a cada tipo, ver "Dónde queda el alta") | Solo lo que comprás (cantidad > 0) o lo que tildes expresamente (decisión 2). Con tus números, unas 10 de 70 | 360 y Pedro |

Consecuencia del nivel 1: lo que no comprás hoy **no se pierde**. En la lista siguiente de ese proveedor, esas filas no salen como "Nuevo" sin más: salen "Nuevo, visto el 3/12 a $X" y se compara **anterior → nuevo, diferencia %** como cualquier otra, porque el cruce (5.2, paso 4b) también consulta las filas de las importaciones anteriores. Y aparecen en la solapa **"Lista del proveedor"** del listado de precios, con los mismos filtros de categoría y grupo (paso 4). Si un día querés comprar una de ellas, pasa al nivel 2 con su clasificación ya hecha.

**Qué trae la lista y qué falta:**

| Dato | ¿Viene en la lista? | Cómo se completa |
|---|---|---|
| Código / SKU | Casi siempre | Si falta: se genera uno interno provisorio (`PROV-` + proveedor + huella de la descripción) y se marca |
| Nombre | Sí (descripción) | Se propone un nombre limpio (sin códigos ni precios pegados); editable |
| Costo | Sí | Normalizado según 5.3 |
| Plataforma (GoCelular / GoMarket) | No | La propone el clasificador (5.5); por defecto la del perfil |
| Categoría / grupo | A veces (categoría del proveedor) | Clasificador (5.5) |
| Marca | A veces | Columna de marca, o primera palabra del nombre con `marcaDeModelo` **[Código: `lib/marca.ts`]** |
| Color | A veces | Columna de color, o diccionario de colores sobre la descripción (negro, black, azul, blue, grafito, lavanda…) |
| Producto padre (modelo) | No | Ver abajo |
| EAN | Pocas veces | Si no hay, el EAN provisorio determinístico que ya existe (`eanProvisorio`) para lo que no es celular |
| Capacidad (128GB, 8/256) | En la descripción | Se extrae por patrón; forma parte de la identidad del modelo |
| Precio de venta | No | No se define acá; sale de la Lista de Precios |

**Código interno del modelo en celulares (`SAM-A36-256`).** La lista del proveedor trae el SKU de color del fabricante, no este código. Hoy se arma a mano. En el diseño lo propone una función pura y siempre lo ves y lo podés editar antes de confirmar:

1. **Se arma** como `MARCA-MODELO-CAPACIDAD`, imitando la convención que ya existe. Lo que sí está en el repo es la migración que asignó los códigos de 19 celulares **[Código: `supabase/migrations/20260720_add_sku_codigos_productos.sql`, "Nomenclatura: [MARCA]-[MODELO]-[MEMORIA]"]**, y de ahí sale que la convención **no** es "tres letras de marca": la marca es una abreviatura fija por marca (`MOTO`, `SAM`, `XIA`, `NUB`); "Pro" se abrevia con `P` pegada al modelo (`XIA-NOTE14P-256`), "Plus" va entero (`SAM-A11PLUS-128`, en `__tests__/imei-excel-parser.test.ts`) y hay un código sin capacidad (`NUB-MUSIC2`). La RAM no entra. Por eso:
   - La abreviatura de marca sale de una **tabla fija** (marca → prefijo) sembrada con esos prefijos; una marca que no está en la tabla no genera código: la fila pide que lo escribas.
   - Los códigos de los otros modelos (el relevamiento cuenta 47; la migración tiene 19, el resto se cargó a mano y no está en el repo) se **leen de `compras_productos` en el paso 0** (solo lectura) y se fijan como casos del test. La función se ajusta hasta reproducirlos todos; los que no siga ninguna regla se listan como excepción conocida **[Supuesto: hasta leer los 47 reales, la convención está verificada solo para esos 19]**.
   - Nunca se aplica solo: el código propuesto se ve y se edita antes de confirmar, y si ya existe en `compras_productos` la fila no se puede confirmar con ese código.
2. **Se busca antes de crear:** se calcula una **clave canónica del modelo** (marca + modelo normalizado + capacidad, con `normalizarModelo`). Esa clave tiene **índice único** en la tabla nueva `compras_producto_extra` (columna `clave_modelo`). Es el candado contra duplicados que no se puede poner en `compras_productos.codigo`, que ya tiene 5 repetidos y no se modifica.
3. **Dos proveedores que listan el mismo celular nuevo:** como la clave canónica sale de la descripción normalizada y no del código del proveedor, la segunda lista **ofrece el modelo creado por la primera** como cruce sugerido (paso 4c de la cascada, ver 5.2: lo confirmás con un clic) en vez de proponer un modelo nuevo. Si dos filas de una misma confirmación comparten clave, se agrupan como un solo modelo con varios colores. Si de todas formas se llegara a duplicar (descripciones muy distintas), el índice único hace fallar la transacción entera de "Confirmar" con un mensaje claro ("ya existe el modelo X con esta clave: ¿es el mismo?"), nunca se crean dos.
4. **Qué se le manda a Pedro:** el `model_code` de 360 viaja como **referencia propuesta**, no como orden. Pedro es el dueño de la clave de `device_models`; si él prefiere asignar el suyo, el response lo devuelve (`model_code` asignado) y 360 guarda la equivalencia. Hoy cruzamos nuestro `codigo` con su `model_code` por igualdad y, si no, por nombre **[Código: `mapearProductosTienda` en `lib/gocelular-prices.ts`]**, así que no damos por hecho que sean iguales. Es una pregunta abierta explícita (P13 en `docs/REQUERIMIENTOS_TERCEROS.md`), no una imposición.

**A qué producto padre pertenece cada color.** Para una fila nueva que parece celular:

1. Se quita el color y los códigos de la descripción y se normaliza (`normalizarModelo`).
2. Se busca ese nombre entre los modelos existentes (`device_models` de la réplica y nuestros productos).
3. Si coincide: se propone **"color nuevo del modelo X"**.
4. Si no coincide pero hay otras filas de la misma lista con el mismo nombre sin color: se agrupan y se propone **"modelo nuevo con N colores"**.
5. Si queda solo: **"modelo nuevo, color único"**.

Siempre lo ves en la columna "Color / modelo" y lo podés cambiar con un desplegable. Lo que confirmás queda como equivalencia para la próxima.

**Dónde queda el alta.** Cada SKU a dar de alta queda en la tabla nueva `compras_altas` (una fila por SKU: plataforma, SKU, color, EAN, datos del alta, estado *pendiente → enviada → confirmada*, lote y respuesta de Pedro), sin agregar columnas a tablas existentes. Lo que cambia según el tipo es **cuándo nace la fila en `compras_productos`**, porque dos sincronizaciones que ya existen tratan distinto a los productos que todavía no están en la réplica:

| Tipo | ¿Se crea en `compras_productos` al confirmar? | Por qué |
|---|---|---|
| **Celulares y addons de GoCelular (salvo Kits de Seguridad)** | **Sí, enseguida**, con los mismos campos que el alta manual de hoy (`codigo`, `nombre`, `categoria`, `plataforma`, `ean`) **[Código: `agregarProducto` en `lib/actions/compras.ts`]**, y su precio. Para celulares, el producto es el **modelo** (como hoy) | Ningún sync los oculta: los únicos que escriben `compras_productos` además de las acciones manuales son `syncKitsGocelular` (solo filas con categoría `Kits de Seguridad`) y `syncProductosGomarket` (solo filas con plataforma `gomarket`) **[Código: `lib/actions/sync-kits.ts`, `lib/actions/sync-gomarket.ts`]**. Y el informe de compra de GoCelular acepta un SKU desconocido como alias pendiente **[Relevamiento]**. Así se mantiene "pedir primero" |
| **Productos de GoMarket** **[Cambio del 12/12/2026 a pedido de Emiliano]** | **Sí, enseguida** (solo lo comprado o tildado), por el mismo camino y con las mismas garantías que los de GoCelular: candado por alta (`compras_altas`, plataforma `gomarket` + SKU), id determinístico, `compras_producto_extra` (sin `grupo` ni `clave_modelo`), alta ligada con `producto_id` y equivalencias. La fila tiene la forma que le da el sync: `plataforma: 'gomarket'`, `codigo` = SKU, `categoria` = **nombre** de la categoría de GoMarket, `nombre`, `ean`. El alta queda *pendiente* de crear en GoMarket: la pantalla lo **avisa** («N productos pendientes de crear en GoMarket»), no frena | Emiliano necesita poder mandar pedidos sin esperar a Pedro; solo lo pedido se crea en GoMarket cuando Pedro entregue el endpoint. Para que el sync no lo oculte, `planSyncGomarket` recibe los códigos con alta `gomarket` *pendiente* o *enviada* y no los oculta (si no puede leerlas, en esa pasada no oculta nada). Cuando el SKU aparece activo en GoMarket, el sync lo encuentra por `codigo` y lo **actualiza** (no lo duplica). Informar la compra a GoMarket sigue frenando hasta que el SKU exista allá: `prepararCompraGomarket` lo valida contra `commerce_skus` antes de enviar **[Código: `validarSkusCommerce` en `lib/gomarket-purchase.ts`]**. *Antes (texto original):* «No. Quedan solo en `compras_altas` hasta que el SKU aparece activo en la réplica», porque el sync de GoMarket oculta todo producto `gomarket` cuyo código no esté activo en GoMarket **[Código: `planSyncGomarket` en `lib/gomarket-catalogo.ts`, `ocultar`]** y corre cada vez que se abre Gestor, Modelos o Lista de Precios **[Código: `compras/gestor/page.tsx`, `compras/modelos/page.tsx`, `canales/lista-precios/page.tsx`]**. Un producto creado antes quedaría oculto y la nota podría mandar al Gestor un pedido con un producto oculto. Además, cuando el SKU aparece, ese mismo sync **crea la fila solo**, con la categoría de GoMarket (`plan.nuevos`) |
| **Kits de Seguridad (GoCelular, `KS-*`)** | **No.** Quedan solo en `compras_altas` (no cambia con lo del 12/12/2026) | `syncKitsGocelular` oculta todo producto con categoría `Kits de Seguridad` cuyo código no esté en `store_products` (`KS-%`) y, a diferencia del de GoMarket, **nunca lo vuelve a mostrar**: solo escribe `oculto: true` **[Código: `lib/actions/sync-kits.ts`]**. Un kit creado antes de que Pedro lo dé de alta quedaría oculto para siempre. Cuando el kit aparece, ese sync también crea la fila solo |

**Conciliación** (función idempotente, corre al abrir la pantalla de importar y la de notas, después de llamar a los dos sync existentes; **[Cambio del 12/12/2026 a pedido de Emiliano]**: el de GoMarket ahora no oculta los productos con alta pendiente o enviada): para cada alta de kit (y, desde el 12/12/2026, de GoMarket: ahí el producto ya existe y solo falta pasar el alta a *confirmada* cuando el SKU aparece activo en la réplica) en estado *pendiente/enviada* cuyo SKU ya existe en `compras_productos` (lo creó el sync; se busca por `codigo` = SKU y plataforma), en una transacción: pasa el alta a *confirmada*, guarda la equivalencia, escribe el costo en `compras_precios` con su historial (5.3) y vincula los ítems de nota que esperaban ese producto. Si se corta a la mitad, la próxima corrida la termina. Para celulares y addons, la conciliación solo pasa el alta a *confirmada* cuando el SKU aparece en la réplica.

Cómo se envía el alta, en los dos casos:
- **Flag apagado (hoy):** botón **"Descargar altas pendientes"**: un Excel con todos los datos listos para cargar en el admin de GoCelular/GoMarket o mandarle a Pedro. Es el flujo manual de hoy, pero sin tipear de nuevo. Las celdas que empiezan con `=`, `+`, `-` o `@` se escapan, para que una descripción del proveedor no se ejecute como fórmula.
- **Flag encendido:** preview + apply contra el endpoint nuevo (I1/I2 de `docs/REQUERIMIENTOS_TERCEROS.md`), con la referencia de lote de 5.6.

**Qué pasa si pedís algo cuya alta todavía no está confirmada:**
- **Celulares y addons de GoCelular:** la nota se arma, se exporta, se manda al proveedor y pasa al Gestor sin problema. El freno está donde ya está hoy: al informar la compra, la validación existente deja en alias pendiente un SKU desconocido **[Relevamiento: tabla de endpoints]**. La nota muestra un aviso "3 ítems con alta pendiente en GoCelular".
- **GoMarket** **[Cambio del 12/12/2026 a pedido de Emiliano]**: como un producto de GoCelular: ya existe en 360, entra a la nota y pasa al Gestor; el freno está al informar la compra (SKU que todavía no existe en `commerce_skus`). La pantalla avisa cuántos quedan pendientes de crear en GoMarket.
- **Kits** (antes «GoMarket y kits»): el ítem entra a la nota en estado **esperando alta** (sin producto todavía). La nota se puede exportar y mandar al proveedor igual: pedir primero no se pierde. Lo único que espera es **pasarla al Gestor** (5.7): no se crea un pedido del Gestor con ítems sin producto. Para GoMarket eso no agrega demora real, porque el informe de compra rebota un SKU desconocido con `unknown_sku` **[Relevamiento]**.

### 5.5 Clasificación automática

**Qué se asigna a cada fila** (según tu decisión 1):

- **Plataforma:** GoCelular o GoMarket.
- Si es **GoCelular**: grupo **Celulares** o **Addons**.
- Si es **GoMarket**: una de sus 6 categorías existentes (TV, sonido y electrónicos · Tablets y computadoras · Línea blanca · Pequeños electrodomésticos · Climatización · Movilidad). La lista se lee en vivo de `commerce_categories`, nunca está escrita a mano, así que es imposible inventar una categoría o repetir el error "Mobilidad".
  - Ojo con la función que ya existe: `getCategoriasGomarket()` devuelve **solo los nombres** (`string[]`; la consulta es `SELECT name FROM commerce_categories WHERE is_active = true`) **[Código: `lib/actions/sync-gomarket.ts`]**. Alcanza para mostrar y filtrar, pero el alta de GoMarket necesita el `category_id`. Se agrega una función de lectura nueva al lado, `getCategoriasGomarketConId()` → `{ id, name }[]`, con la misma consulta más el `id`. La existente no se toca (la usan Modelos, Proveedores y Lista de Precios). La clasificación guarda el `category_id` y muestra el nombre.

**Primero se decide la plataforma, y es una decisión con su propia regla y su propia confianza** (no sale de comparar categorías de los dos catálogos). Orden, se usa la primera que responde:

| Orden | Regla | Confianza |
|---|---|---|
| 1 | Lo que ya corregiste para este proveedor + código | 100 |
| 2 | El producto ya existe en nuestro catálogo (se cruzó): se usa su plataforma | 100 |
| 3 | El perfil del proveedor dice que solo vende de una plataforma ("lista solo de celulares y accesorios" o "lista solo de electro") | 90 |
| 4 | **Tipos de producto sin ambigüedad:** celular (marca de celulares + memoria + sin palabras de accesorio) y accesorios típicos de celular (funda, vidrio, cargador, cable, kit de seguridad) van a **GoCelular**; heladera, lavarropas, aire, TV, cocina, etc. van a **GoMarket** | 85 |
| 5 | **Tipos que existen en los dos catálogos** (tablets, parlantes, auriculares, smartwatches): hay una **tabla de superposición** con la plataforma por defecto de cada tipo, que **elegís vos la primera vez que aparece cada tipo** (decisión 11, sección 9). Mientras no la elijas, estos tipos **nunca** salen en verde: salen en amarillo con las dos opciones (por ej. "Tablet: ¿GoCelular/Addons o GoMarket/Tablets y computadoras?") | 60 |
| 6 | Sin señales | Rojo, sin plataforma |

Un ejemplo para que se vea: "Parlante JBL Go 4" cae en el orden 5: amarillo, con las dos opciones, elegís una, y esa elección se guarda para ese proveedor + código (orden 1) y, si lo pedís, para todos los parlantes (regla por patrón). Desde la segunda vez es verde. El dato "dónde están hoy los parlantes y tablets que ya compramos" sale de nuestro catálogo (hay 3 parlantes y 2 tablets en la lista de GoCelular, y 8 SKU de tablets y computadoras en GoMarket **[Relevamiento]**), y se muestra como pista al lado de las dos opciones.

La plataforma decide a qué endpoint va el alta (I1 o I2) y qué sync aplica, por eso un error acá es el más caro: el alta **no se envía** a Pedro si la plataforma de la fila sigue en amarillo o rojo sin confirmar. Se confirma en la vista previa antes de la alta, no después.

Una vez fijada la plataforma, la segunda decisión (grupo en GoCelular, o categoría de GoMarket) usa solo las opciones de **esa** plataforma: nunca se comparan las dos listas entre sí.

**Por qué el grupo no reemplaza la categoría actual.** En `compras_productos.categoria` hoy conviven Celulares, Tablets, Smartwatches, Parlantes, Auriculares, Accesorios, Kits **[Relevamiento]**, y el código usa "Celulares" y "Tablets" para decidir si la compra lleva IMEI o número de serie **[Código: `purchase-webhook.ts`]**. Si se reemplazara todo por "Addons", una tablet se informaría mal. Entonces:

- La categoría fina se mantiene tal cual.
- El **grupo** se guarda aparte (`compras_producto_extra.grupo`) y, para los productos existentes, se deduce con una tabla fija: `Celulares → Celulares`; todo lo demás → `Addons` (supuesto S5 sobre Tablets).
- Para un producto nuevo de GoCelular, el clasificador elige también la categoría fina (Auriculares, Smartwatches, etc.), reutilizando las palabras clave de `lib/categoria-accesorio.ts`.

**Método: capas, de la más segura a la menos segura.** Se usa la primera que responde.

| Capa | Fuente | Confianza |
|---|---|---|
| 1 | **Tu corrección guardada** para este proveedor + este código | 100 |
| 2 | **El SKU ya existe** en el catálogo: se usa su categoría actual | 100 |
| 3 | **Regla aprendida**: "en este proveedor, la categoría *Audio* es *TV, sonido y electrónicos*", o "todo lo que diga *aire split* es *Climatización*" | 90 |
| 4 | **Reglas base de palabras clave y marca** (ver abajo) | 60 a 85 |
| 5 | **IA** (opcional, con flag) solo para lo que quedó por debajo de 85 | 70, o 85 si coincide con la capa 4 |

**Capa 4, en concreto.**
- *¿Es celular?* Señales: marca de celulares (la lista `MARCAS_CELULARES` ya existe **[Código: `lib/compras-modelos-filtros.ts`]**), patrón de memoria (`128GB`, `8/256`, `8+256`), palabras ("celular", "smartphone", "5G", "dual sim"), y que **no** aparezcan palabras de accesorio ("funda", "cargador", "vidrio", "cable", "auricular", "buds", "watch", "tab", "tablet"). Samsung fabrica celulares, heladeras y televisores: la marca sola nunca alcanza.
- *Categorías de GoMarket:* un diccionario inicial por categoría (ej. Línea blanca: heladera, lavarropas, freezer, cocina, lavavajillas, secarropas; Climatización: aire, split, estufa, ventilador, calefactor; Movilidad: monopatín, bicicleta, scooter; etc.), que se arma a partir de los 37 SKU ya categorizados y lo revisás una vez.
- *Accesorios que nombran otro producto:* si la descripción tiene una palabra de accesorio (funda, cargador, cable, soporte, vidrio, templado, control remoto, repuesto, adaptador) o la construcción "… para <producto>", se ignoran las palabras de producto. "Funda para Tablet 10" y "Cargador para Notebook" no son tablets ni notebooks: **nunca** salen en verde hacia una categoría de GoMarket (no hay categoría de GoMarket para accesorios **[Relevamiento]**). Van a GoCelular/Addons en amarillo, o en rojo si el proveedor es solo de GoMarket.
- *Puntaje:* una señal sola = 60; dos señales que coinciden = 75; tres o más, o señal + categoría del proveedor que coincide = 85. Si hay señales que apuntan a categorías distintas, baja a 50 y muestra las dos candidatas.

**Umbrales** (valores iniciales, se calibran con la medición de 5.11):

| Confianza | Cómo se ve | Qué tenés que hacer |
|---|---|---|
| 85 o más | Verde | Nada |
| 60 a 84 | Amarillo, con la sugerencia ya elegida | Mirarla; un clic para cambiar |
| Menos de 60 | Rojo, "sin categoría" | Elegirla, **solo si la vas a dar de alta**. Las filas que no comprás no te piden nada |

Hay un filtro "Para revisar" que deja solo amarillas y rojas. Con 70 filas y 10 compras, lo normal va a ser revisar dos o tres.

**Cómo aprende de tus correcciones.** Tabla `compras_clasif_reglas`:

1. Cada corrección se guarda siempre como regla **exacta** (proveedor + código → categoría). La próxima lista de ese proveedor la clasifica bien, con confianza 100.
2. Si el proveedor trae columna de categoría y corregís dos o más filas de la misma categoría del proveedor hacia el mismo destino, la pantalla ofrece: *"¿Todo lo que SYNA llama 'Audio' es 'TV, sonido y electrónicos'?"* Un clic crea la regla por **categoría del proveedor**.
3. Al corregir podés tildar *"aplicar a todo lo que contenga [palabra]"* (la pantalla propone la palabra más distintiva de la descripción). Eso crea una regla por **patrón**, que vale para todos los proveedores.

Las reglas se ven y se borran desde una pantalla simple ("Reglas de clasificación"), con quién la creó y cuántas veces se usó. Si dos reglas chocan, gana la más específica (exacta > categoría de proveedor > patrón) y, a igualdad, la más nueva.

**Sobre la IA (capa 5).** Lo que sé y lo que no:
- La app ya usa la API de Anthropic con un modelo chico en otras funciones **[Código: `app/api/extraer-pago/route.ts`; variable `ANTHROPIC_API_KEY`]**, así que no hay que contratar ni instalar nada nuevo.
- Se le mandaría, en una sola llamada por tanda de 50 filas, la descripción, marca y categoría del proveedor, más la **lista cerrada** de opciones; debe contestar una opción de la lista o "no sé". Cualquier respuesta fuera de la lista se descarta. No se le mandan precios, ni nombres de proveedor, ni datos de clientes.
- Nunca decide sola: su respuesta queda en amarillo salvo que coincida con las reglas.
- Costo y velocidad **[estimación, no medido]**: con 70 filas de las cuales quizá 10 a 20 quedan dudosas, es una llamada de pocos segundos y un costo de centavos de dólar por lista. Con miles de filas, solo se consultarían las dudosas, en tandas en paralelo.
- **Decidido (decisión 4): medir primero.** Se construyen las capas 1 a 4, se mide (5.11) y la IA queda detrás del flag `COMPRAS_CLASIF_IA`, **apagado**. Se enciende solo si la medición muestra que quedan demasiadas filas en amarillo. Con una lista de 70 y tus correcciones acumulándose, es posible que no haga falta.

**Por qué no "similitud con SKU ya clasificados" como método principal.** Hay 37 SKU en GoMarket repartidos en 6 categorías, y dos de ellas tienen 2 y 1 ejemplos **[Relevamiento]**. Con tan pocos ejemplos, un método estadístico no es confiable ni se puede validar. Los ejemplos existentes se usan de dos formas más honestas: como semilla del diccionario de palabras clave y como banco de prueba.

**SKU existentes que hoy no tienen categoría.**
- GoMarket: los 37 ya tienen **[Relevamiento]**. Nada que hacer.
- GoCelular: los 107 productos tienen categoría de texto libre; el grupo se deduce por la tabla fija. Los que no encajen (errores de tipeo como "Mobilidad", o categorías fuera de lista) aparecen en una pantalla única **"Revisar catálogo"**, que es la misma vista previa del clasificador aplicada al catálogo actual. No se escribe nada sin tu confirmación.

**Dónde vive la categoría y quién manda.**
- GoMarket: manda la de Pedro. El sync ya pisa nuestra categoría con la de GoMarket en cada pasada **[Código: `planSyncGomarket`, rama `actualizar`]**. Nuestra clasificación sirve para los nuevos (viaja en el alta) y, para corregir uno existente, hace falta pedírselo a Pedro (requerimiento deseable D2).
- GoCelular: no tiene tabla de categorías **[Relevamiento]**; el grupo vive en 360 y en el alta se informa con `group` (`celulares`/`addons`) y, para addons, `addon_category` (lista cerrada). Se le pide a Pedro que los guarde y los devuelva en el alta y en la lectura del catálogo (I1 y D1 de `docs/REQUERIMIENTOS_TERCEROS.md`), para que 360 y GoCelular no diverjan.

**Filtros.** Una sola función pura (`filtrarPorClasificacion`, con tests) usada en tres lugares:

| Dónde | Cómo |
|---|---|
| Vista previa | Pantalla nueva: desplegables Celulares/Addons y categoría GoMarket |
| Listado de SKU y precios | En **Modelos y Precios**, que ya tiene un filtro de categoría **[Código: `filtroCategoria` en `ModelosClient.tsx`]**: se agregan las dos opciones al filtro existente. Es el único toque a una pantalla manual, es de solo lectura y va en un paso propio |
| Notas de pedido | En la pantalla nueva de notas. El Gestor no se toca |

### 5.6 Propagación y fallas a mitad de camino

Hay dos destinos, y cada uno es todo-o-nada por separado:

**1. Nuestra base (precios, productos, nota).** Todo el "Confirmar" se ejecuta dentro de **una sola transacción** de base de datos (una función en Supabase): precios, historial, productos nuevos (solo los que nacen enseguida, ver 5.4), altas pendientes en `compras_altas`, equivalencias, reglas e ítems de la nota. Si algo falla, no queda nada escrito y la vista previa sigue ahí para reintentar.

- **Doble clic o reintento:** la importación tiene estado (`previsualizada → aplicada`). La transacción empieza cambiando ese estado; si ya estaba aplicada, no hace nada y devuelve el resultado anterior.
- **Reimportar la misma lista:** se calcula una huella del archivo. Si ya se importó, aviso: "Esta lista ya la importaste el 3/12 a las 10:15". Si seguís igual, no se duplica nada: los productos ya existen (cruzan por equivalencia), los precios dan "Sin cambios" y los ítems de la nota solo se agregan si escribís cantidades otra vez.
- **Datos que cambiaron entre la vista previa y el confirmar** (otra persona editó un precio a mano): la transacción compara el precio "anterior" que viste con el actual; si difiere, esa fila no se aplica y se informa, igual que hace Pedro con `price_drift` **[Código: `mensajeError` en `publicar-precios.ts`]**.

**2. El catálogo de Pedro (altas).** Solo con el flag encendido. Sigue el patrón que ya funciona con precios de tienda **[Código: `lib/gocelular-prices.ts`]**:

- `preview` (valida sin escribir) → se muestran los errores → `apply` (lote atómico).
- Reintentos automáticos ante caída de red o error 5xx: 3 intentos con espera de 2 y 4 segundos, igual que hoy; un 503 (`integration_disabled`) no se reintenta **[Código: `enviarListaPrecios` en `lib/gocelular-prices.ts`]**.
- Firma HMAC con las mismas funciones `signWebhook` y `buildTimestamp`. El secreto sigue estando solo en variables de entorno del servidor.

**Referencia del lote y reintentos.** El contrato que le pedimos a Pedro (igual al de precios) dice: misma `batch_reference` con el mismo contenido devuelve el resultado original; misma referencia con **otro** contenido devuelve 409 `batch_conflict`. Por eso la referencia no puede ser solo el id de la importación: si Pedro rechaza un lote y se reenvía corregido con la misma referencia, el propio contrato lo rechaza. La regla:

- Referencia `ALTA-<importación>-<n>`. `n` empieza en 1 y es único dentro de la importación (si hay dos plataformas o más de 100 líneas, cada lote tiene su `n`). Junto con cada lote se guarda en `compras_altas` el `n` y el `payload_hash` (hash del contenido enviado).
- **Resultado dudoso** (corte de red, timeout, 5xx): se reintenta con la **misma** referencia y el **mismo** contenido (mismo `payload_hash`). Si Pedro ya lo había aplicado, devuelve el resultado original y no duplica. Mientras el resultado sea dudoso, las líneas de ese lote no se pueden editar.
- **Rechazo definitivo por datos** (400, 409 o 422 en `preview` o en `apply`; un 401 de firma no es de datos y se trata como error de configuración): Pedro no aplicó nada, porque el lote es atómico. Se corrige la línea y se envía con `n + 1`, una referencia nueva. Por eso `preview` va siempre antes de `apply`: lo normal es que el dato mal cargado aparezca en el `preview`, sin escribir nada.
- **Antes de pasar a `n + 1`** después de un resultado dudoso (por ejemplo, se perdió la respuesta de un `apply` y después se quiere corregir algo), 360 busca los SKU del lote en la réplica. Los que ya están se marcan *confirmada* y no se reenvían.
- **Lote aplicado:** no se vuelve a enviar nunca. Una corrección posterior es otra alta o un cambio manual.

**Orden y estado intermedio.** Primero se confirma lo nuestro; después se envían las altas; al final, la conciliación (5.4). Si el envío a Pedro falla, lo nuestro no se deshace: las altas quedan en estado *pendiente* con un botón "Reintentar" y el motivo traducido. No es un cambio "a medias": es un estado previsto, visible y con salida (reintentar con la regla de arriba, o descargar la planilla y cargar a mano). Si se corta entre la respuesta de Pedro y la conciliación, la conciliación corre sola la próxima vez que se abre la pantalla.

¿Por qué no al revés (primero Pedro)? Porque entonces una caída de Pedro te impediría actualizar costos y armar la nota, que no dependen de él.

### 5.7 Nota de pedido acumulada por proveedor

**Dónde se guarda.** Tablas nuevas `compras_notas` y `compras_nota_items`. No en `flujo_config`: ahí cada guardado pisa el JSON entero **[Código: `guardarPedido`]**, y con una nota que se edita durante días y desde varias importaciones se perderían cambios. Con una fila por ítem, dos ediciones simultáneas no se pisan. (Las tablas viejas `notas_pedidos` existen pero son un resto con 3 filas **[Relevamiento]**; no las reutilizo para no mezclar datos viejos con el esquema nuevo.)

**Una nota abierta por proveedor y plataforma.** Lo garantiza la base con un índice único sobre (proveedor, plataforma) para notas en estado *abierta*. Es por plataforma porque el informe de compra rechaza pedidos que mezclan GoCelular y GoMarket **[Código: error "El pedido mezcla productos…" en `purchase-webhook.ts`]**. En pantalla se ven juntas bajo el mismo proveedor.

**Estados:**

```
abierta ──► cerrada ──► enviada ──► recibida
   │            │
   └────────────┴──► anulada
```

| Estado | Qué se puede hacer |
|---|---|
| **Abierta** | Sumar ítems desde cualquier importación, cambiar cantidades, quitar ítems, agregar un ítem a mano |
| **Cerrada** | No acepta más ítems de importaciones (la próxima abre una nota nueva). Se puede reabrir |
| **Enviada** | Se envió al proveedor. Ya no se edita acá: pasó al Gestor |
| **Recibida** | Se lee del Gestor (entregado / ingreso a stock) |
| **Anulada** | Queda en el historial |

**Reglas al sumar ítems:**
- Mismo producto y mismo color que ya estaba en la nota → se suma la cantidad y se actualiza al precio más reciente, con aviso ("precio actualizado de $X a $Y por la lista del 10/12").
- Cada ítem guarda de qué importación y qué fila salió. Confirmar dos veces la misma importación no lo agrega dos veces.
- Cada ítem guarda una copia del nombre, código y precio del momento, así la nota no cambia sola si después cambia el catálogo.

**Exportación:**
- **Excel:** con la librería `xlsx` ya instalada. Columnas: código del proveedor, descripción del proveedor (la de su lista, para que la reconozcan), color, cantidad, precio unitario, subtotal, total, y el IVA calculado aparte.
- **PDF:** con el mismo generador que ya usan la proforma y la lista de precios **[Código: `lib/pdf/proforma.tsx`, `lib/pdf/lista-precios.tsx`]**.
- WhatsApp y mail: los del Gestor actual, una vez enviada.

**El puente con el Gestor.** Al apretar **Enviar**, la nota se convierte en un pedido del Gestor con la función que ya existe (`guardarPedido`, con la estructura `Pedido` actual) **[Código: `lib/actions/compras.ts`]**. A partir de ahí todo sigue igual que hoy: Excel de IMEIs, factura, informar la compra a GoCelular/GoMarket, ingreso a stock, forecast. La nota guarda el identificador del pedido y muestra su estado en solo lectura.

Qué hay que respetar, leído en el código:
- **El id del pedido es la clave de todo.** `guardarPedido` hace upsert del JSON completo en `flujo_config` bajo `pedido_<id>`: reusar un id pisa otro pedido. Y ese mismo id viaja como `purchase_reference` al informar la compra **[Código: `purchase_reference: pedido.id` en `lib/actions/purchase-webhook.ts`]**. El Gestor arma los suyos como `NP-<Date.now()>-<proveedor>` (más `-gm` en GoMarket) **[Código: `generarNotas` en `GestorClient.tsx`]** y `getPedidos` ordena por el número que sigue a `NP-` **[Código: regex `^NP-(\d{10,})` en `getPedidos`]**.
- **Id determinístico:** `NP-<ms de creación de la nota>-N360-<número de nota>-<plataforma>`. Empieza con `NP-<ms>` para que el orden del Gestor siga funcionando, y el `N360` hace imposible que coincida con un id del Gestor o de `proveedor-kits.ts` (`NP-<ms>-<proveedor>`). Como no depende del momento en que se aprieta Enviar, un reintento produce el mismo id.
- **Campos que el puente completa siempre**, aunque en el tipo sean opcionales: `estado: 'borrador'` (como nace hoy en el Gestor), `fecha` en formato `D/M/AAAA` (`toLocaleDateString('es-AR')`, como el Gestor), `plataforma`, `categoria` (igual que el Gestor: el filtro elegido o `'Celulares'`), y **`destino`**, que define a qué depósito se informa la compra **[Código: `pedido.destino` en `purchase-webhook.ts`; `andreani_wh2` se rechaza al informar una compra de GoCelular]**. La nota guarda su destino (por defecto `andreani_wh`, el mismo que asume el código cuando falta). Proveedor, WhatsApp y mail salen de `compras_proveedores`; cada ítem lleva `productoId`, nombre, código, precio, plazo y cantidad, como `PedidoItem`.
- **Reintento después de un corte:** antes de escribir, se lee `pedido_<id>`. Si no existe, se crea. Si ya existe (el corte fue después de guardar), se compara el contenido y **no se reescribe**; solo se marca la nota como *enviada*. Así un doble clic o un reintento no duplica ni pisa el pedido. Después de crearlo, 360 **nunca vuelve a escribir** ese pedido: lo que sigue lo hace el Gestor.
- **Ítems esperando alta** (kits, 5.4; **[Cambio del 12/12/2026 a pedido de Emiliano]**: los de GoMarket ya no esperan, existen en 360): mientras haya alguno, Enviar al Gestor queda deshabilitado con el motivo ("2 ítems esperan que el SKU exista en GoCelular"). Exportar y mandarle la nota al proveedor no se frena.
- **Test de contrato** (paso 5): con pedidos manuales existentes en `borrador`, `confirmado` y `enviado` del mismo proveedor y plataforma, cerrar y enviar una nota crea un pedido nuevo con el id de arriba, deja los otros intactos byte a byte, y el JSON del pedido creado tiene las mismas claves y tipos que uno armado por `generarNotas` del Gestor.

Así la funcionalidad nueva se apoya en el flujo que ya funciona sin modificarlo: lo alimenta por la misma puerta que usa el flujo manual.

### 5.8 Colores y Andreani, de punta a punta

**Lo que hay hoy (evidencia):**
- Pedro ya agrupa: `device_models` (modelo) → `device_model_skus` (un SKU + EAN por color) **[Relevamiento]**.
- Nosotros compramos por modelo; el color concreto entra recién con el Excel de IMEIs, donde cada línea trae el SKU de color **[Código: `informarCompraGocelular` arma las líneas `device` con el SKU del Excel de IMEIs]**.
- Andreani identifica por SKU con color, y GoCelular le da de alta el artículo a partir de nuestro informe de compra **[Relevamiento]**.
- 360 no le manda nada a Andreani **[Relevamiento]**.
- En ventas mayoristas, 360 ya elige el color: el SKU con más stock que cubra la cantidad **[Código: `elegirSkusConStock`]**. Esa función nació de un rechazo real: se pidió un color con 0 unidades cuando el modelo tenía 185 en otros colores (comentario en el código).
- La regla con la que Pedro elige el color en ventas de tienda no está en el repo **[Relevamiento]**.

**a) Cómo agrupar los colores.** No se inventa un modelo nuevo ni se copia: se usa el de Pedro (modelo → SKU por color) **leyéndolo de la réplica** cuando hace falta (`device_model_skus` por `model_code`, con el mismo cruce producto ↔ modelo de `mapearProductosTienda`). Lo único que 360 guarda de colores es lo que la réplica no puede saber: qué código de cada proveedor es qué SKU de color (`compras_equivalencias`) y los SKU de color que todavía no existen en GoCelular (`compras_altas`, hasta que aparecen). Para GoMarket, el esquema de Pedro ya contempla variantes (`commerce_skus.variant_name`), aunque hoy ningún SKU las usa **[Relevamiento]**.

**b) Quién decide el color de cada pedido, con qué regla y cuándo.**

- **Quién:** el sistema, no una persona ni Andreani. Para ventas de tienda es el sistema de Pedro (es el que crea el pedido a Andreani); para mayoristas, 360, como hoy.
- **Regla a proponerle a Pedro (decisión 8; la misma en los dos canales):**
  1. Entre los colores del modelo con stock disponible en Andreani que cubran la cantidad, el de **mayor stock disponible**.
  2. Empate: el color cuya unidad más vieja lleva más tiempo en depósito (sale primero lo más antiguo).
  3. El stock elegido se **reserva** en el momento, para que dos pedidos simultáneos no tomen la última unidad (así lo hace `elegirSkusConStock` dentro de un mismo lote).
- **Por qué esa regla:** minimiza quedarse sin el color asignado, equilibra el stock entre colores sin trabajo manual, y ya está implementada y probada en mayoristas. "Rotación" y "el más viejo" como regla principal tienden a agotar un color y aumentan el riesgo de faltante.
- **Cuándo:** al confirmarse el pago, en el mismo momento en que se asigna el IMEI. No antes (se reservaría stock de ventas que no se concretan) ni después (Andreani recibiría un pedido sin definir).

Esto es un **pedido a Pedro**, no algo que podamos imponer: primero hay que saber qué regla usa hoy (pregunta P1 de `docs/REQUERIMIENTOS_TERCEROS.md`). Si ya usa "mayor stock", no hay que desarrollar nada.

**c) Qué se le manda a Andreani y en qué formato.** El pedido lo sigue mandando GoCelular. Para que no haya ambigüedad, cada línea debe llevar:

| Dato | Por qué |
|---|---|
| SKU **con color** (nunca el modelo) | Es el identificador del artículo en Andreani |
| EAN de ese SKU | Es lo que escanean al preparar |
| Cantidad | — |
| Descripción con el color escrito | Control visual |
| IMEI, si la asignación es por unidad | Evita que preparen otra unidad del mismo SKU |
| Número de pedido | Trazabilidad |

No puedo afirmar qué manda hoy GoCelular: el payload completo no está en el repo **[Relevamiento]**. Va como pregunta P4 y como consultas C1 a C5 para Andreani en `docs/REQUERIMIENTOS_TERCEROS.md`.

Sobre el EAN: hoy el campo `ean` del informe de compra está apagado porque Pedro lo rechaza **[Relevamiento; `ENVIAR_EAN` en el código]**. Para que Andreani prepare por código de barras conviene habilitarlo (requerimiento I3 de `docs/REQUERIMIENTOS_TERCEROS.md`).

**d) Si se queda sin stock el color asignado.**

| Momento | Qué pasa |
|---|---|
| Antes de que Andreani empiece a preparar | El sistema de Pedro reasigna solo al siguiente color según la misma regla, actualiza el pedido en Andreani y lo registra |
| Andreani informa faltante al preparar (el sistema decía que había, físicamente no) | Andreani **no sustituye por su cuenta**. Informa el faltante; GoCelular reasigna y reenvía |
| No queda ningún color del modelo | El pedido queda "sin stock" y GoCelular avisa a 360 por el canal de Novedades que ya existe **[Relevamiento: único webhook que Pedro nos llama]** |

De nuestro lado, para que eso pase poco: un panel **"Stock por color"** en 360 (solo lectura), con el stock de cada color por modelo (`inventory_items` por SKU y las lecturas de Andreani `wh_stock_readings` **[Relevamiento]**), que marca en rojo los modelos con un solo color con stock. Las lecturas de Andreani son por corridas, no en tiempo real, y el panel lo dice ("actualizado hace X").

**e) Cómo impacta en las compras.**

- **Se decide por modelo y se pide por color.** El costo y la decisión de cuánto comprar son del modelo (el forecast y la Lista de Precios trabajan por modelo). Pero la lista del proveedor viene por color y el proveedor necesita saber qué mandar.
- **En la vista previa:** las filas de color de un mismo modelo se muestran agrupadas bajo el modelo, con su cantidad cada una. El panel de stock por color aparece al lado: "A36 negro: 40 · A36 lavanda: 3".
- **En la nota de pedido:** una línea por modelo con el total, y debajo las sublíneas por color:

```
Samsung Galaxy A36 256GB                 30 u.   $ 412.000   $ 12.360.000
    Negro     SM-A366BZKAARO             20
    Lavanda   SM-A366BLVAARO             10
Motorola G35 128GB (color a definir)     15 u.   $ 198.000   $  2.970.000
```
  *(Códigos y precios de ejemplo, inventados para mostrar el formato.)*

- Si el proveedor no distingue colores, la línea queda como "color a definir" y el color real se conoce cuando manda el Excel de IMEIs, como hoy.
- Lo que realmente llegó sigue siendo lo que dice el Excel de IMEIs; la validación actual que compara cantidades por modelo contra el pedido (`verificarAliasVsPedido` **[Código: `lib/purchase-validation.ts`]**) no cambia.
- **Faltante o sobrante por color.** Como la validación actual compara por modelo, un pedido de 5 Negro + 5 Lavanda que llega 7 Negro + 3 Lavanda pasa sin aviso (10 = 10). La nota, ya en estado *enviada/recibida*, compara en solo lectura lo pedido por color contra lo recibido por SKU de color en el Excel de IMEIs del pedido, muestra la diferencia ("Negro +2 · Lavanda −2"), la registra en `compras_nota_eventos` y deja el faltante de Lavanda como pendiente de entrega si lo marcás así. El informe de compra se sigue armando con lo **recibido**, como hoy: nunca se informa un color que no llegó. Si el proveedor no distinguió colores ("color a definir"), no hay comparación por color. Qué hace Pedro con esa diferencia (si algo de su lado depende de lo pedido y no de lo informado) va como pregunta P14 en `docs/REQUERIMIENTOS_TERCEROS.md`.

### 5.9 Auditoría

| Qué | Dónde queda | Contenido |
|---|---|---|
| Quién importó y cuándo | `compras_importaciones` | Usuario (el de la sesión, obtenido en el servidor como ya hacen otras acciones **[Código: `auth.getUser()` en `lib/actions/anular-orden.ts`]**), fecha y hora, proveedor, nombre y huella del archivo, perfil usado, tipo de cambio, contadores, estado |
| Qué decía cada fila | `compras_importacion_filas` | La fila original tal como vino, el resultado, el motivo de error, con qué producto cruzó, qué se aplicó, y el precio normalizado (original, moneda, IVA, cotización, costo en pesos). Las filas de importaciones aplicadas son además la "lista anterior" de cada proveedor (5.3) y el historial de precios de lo que **no** compraste. No se editan después de aplicar |
| Cambios de precio | `compras_precios_historial` | **Un cambio por modelo** (no por color): producto, proveedor, costo anterior, costo nuevo, %, importación de origen, usuario, fecha. El precio de cada color queda en `compras_importacion_filas` |
| Altas | `compras_altas` | Qué se mandó a Pedro (lote, `n`, `payload_hash`) y qué respondió, por SKU |
| Cambios de categoría o grupo | `compras_categoria_historial` | Producto, valor anterior, valor nuevo, origen (automática con su confianza, corrección manual, regla), usuario, fecha |
| Cambios en la nota | `compras_nota_eventos` | Ítem agregado/modificado/quitado, cambio de estado, usuario, fecha |

Pantalla **"Historial de importaciones"**: lista con fecha, usuario, proveedor y contadores; al abrir una se ve la vista previa tal como quedó.

**Historial de los cambios manuales de costo: decidido para después (decisión 9).** No entra en este proyecto. Mientras tanto, el historial registra solo lo que escribe el importador (y la conciliación). Para que el día que se haga no frene el guardado manual ni duplique filas, queda especificado así:

1. **Primero se versiona el DDL de `compras_precios`** en `supabase/migrations/` (hoy `compras_precios` no aparece en ningún archivo de `supabase/` **[Código: búsqueda en `supabase/migrations/` y `supabase/schema.sql`]**), y recién después se agrega el disparador, en otra migración.
2. **Disparador `AFTER INSERT OR UPDATE OR DELETE`, solo de registro:** escribe una fila en `compras_precios_historial` con origen `manual`. Todo su cuerpo va dentro de `BEGIN … EXCEPTION WHEN OTHERS THEN RAISE WARNING …; END`, así que si el registro falla, el guardado original sigue (el disparador no puede frenar la escritura).
3. **Marca de sesión del importador**, para no duplicar: la función de "Confirmar" hace `set_config('compras.origen', 'importador', true)` (vale solo para su transacción) y el disparador no escribe nada si ve esa marca, porque el importador ya registró su propia fila.
4. **Interruptor:** el disparador lee una fila de configuración (`compras_historial_manual = on/off`) y no hace nada si está en `off`. Apagarlo no requiere deploy; sacarlo del todo es `DROP TRIGGER` en una migración.
5. **Probado contra todos los que escriben la tabla:** en el repo son `setPrecio` (upsert) y `eliminarPrecio` (delete) **[Código: `lib/actions/compras.ts`; son los únicos `upsert`/`delete` sobre `compras_precios` en `lib/` y `app/`]**, más la función del importador.

### 5.10 Performance con miles de filas

Tu caso típico son 70 filas; el diseño aguanta listas de miles sin cambios:

| Etapa | Cómo se mantiene rápida |
|---|---|
| Leer el Excel | En el navegador; miles de filas se leen en uno o dos segundos **[estimación]** |
| Enviar al servidor | Solo las columnas mapeadas, en tandas de 1.000 filas, para no pasar el tope de tamaño de una acción de servidor |
| Cruce y clasificación | Se cargan una sola vez el catálogo, las equivalencias y las reglas (cientos de filas hoy) y se cruza en memoria con diccionarios: una pasada por la lista, sin una consulta por fila |
| Réplica de Pedro | Una consulta por tabla, no por fila; con el pool de conexiones que ya existe |
| IA | Solo las filas dudosas, en tandas de 50, en paralelo; nunca bloquea la vista previa (las filas aparecen y la sugerencia se completa después) |
| Vista previa | Hasta 500 filas se muestran todas; por encima, de a páginas. Los filtros por estado hacen que casi nunca mires todo |
| Confirmar | Escritura en lote dentro de una sola transacción, no una operación por fila |
| Altas a Pedro | Lotes de hasta 100 líneas (el tope que ya usa el envío de precios **[Código: `lib/actions/publicar-precios.ts`]**); si hay más, varios lotes, cada uno con su propio `n` en `ALTA-<importación>-<n>` (5.6) |

### 5.11 Tests

Hoy hay tests solo de funciones puras, y ninguno de server actions ni componentes **[Relevamiento]**. Por eso toda la lógica nueva va en funciones puras, cada una con su test en vitest:

| Función | Casos mínimos |
|---|---|
| Detección de encabezado y columnas | Excel con logo arriba, varias hojas, títulos con sinónimos, sin encabezado; **filas de sección** ("LÍNEA BLANCA") como categoría del proveedor de las filas siguientes |
| Normalización de código | Espacios, minúsculas, ceros a la izquierda, guiones, número leído como científico, colisión `00123`/`123` |
| Lectura de precio | `1.234,56`, `1,234.56`, `$ 1.234`, `USD 150`, vacío, texto, negativo, cero |
| Normalización de precio | Con y sin IVA, 21% y 10,5%, dólares con tipo de cambio, redondeo |
| Comparación | Igual, dentro de tolerancia, cambio normal, cambio mayor al 30%; **colores con precios distintos reimportados dos veces (converge, un solo cambio por modelo)**; **dólar: cotización distinta con precio de proveedor igual = sin cambios**; costo cargado a mano entre importaciones; **modelo con bono se aplica y se avisa** (**[Cambio del 12/12/2026 a pedido de Emiliano]**; antes: «modelo con bono no se aplica sin tilde»); **aviso global: lista entera ×1,21 o +35% bloquea Confirmar** |
| Cruce | Cada paso de la cascada; duplicados en la lista; códigos duplicados en el catálogo; **colisión entre proveedores: el "1001" del proveedor B no cruza solo con el "1001" del A (queda "¿es este?")** |
| Agrupado por color y código de modelo | Extraer color, proponer padre, modelo nuevo con varios colores; generar código interno reproduciendo los códigos reales (los 19 de la migración y el resto leído en el paso 0); marca sin prefijo conocido = sin propuesta; dos proveedores con el mismo celular = un solo modelo |
| Clasificador | Cada capa; choque de reglas; prioridad de correcciones; **plataforma para tipos superpuestos (tablet, parlante) nunca en verde sin elección**; **casos adversariales: "Funda para Tablet 10", "Cargador para Notebook", "Soporte TV 55", "Control remoto Smart TV" nunca en verde hacia GoMarket**; medición con leave-one-out y conjunto independiente (5.11) |
| Plan de importación | Nuevos / cambiados / sin cambios / error; idempotencia (aplicar dos veces da lo mismo); **kits no generan fila en `compras_productos`, solo alta pendiente; GoMarket comprado sí (con alta ligada) y el sync no lo oculta mientras el alta esté pendiente** **[Cambio del 12/12/2026 a pedido de Emiliano]** |
| Conciliación | Alta de GoMarket o kit que aparece en la réplica → se vincula al producto creado por el sync, se escribe su costo y se activan sus ítems de nota; correrla dos veces da lo mismo; cortada a la mitad, la siguiente la termina |
| Nota | Sumar ítem repetido, no duplicar por misma importación, transiciones de estado válidas e inválidas; Enviar al Gestor bloqueado con ítems esperando alta; diferencia por color pedido vs recibido (5/5 → 7/3) |
| Puente al Gestor | La nota convertida cumple la estructura `Pedido` actual con `destino` y `categoria`; id determinístico; reintento después de guardar no reescribe; **test de contrato** contra pedidos manuales en borrador, confirmado y enviado (5.7) |
| Cliente del endpoint de altas | Firma, reintentos, traducción de errores (con respuestas simuladas); referencia `ALTA-<importación>-<n>`: misma referencia y `payload_hash` tras timeout, `n + 1` tras rechazo corregido, búsqueda en la réplica antes de `n + 1` (5.6) |

**Red de seguridad antes de escribir datos (paso 0).** Los dos únicos puntos donde lo nuevo toca lo viejo no tienen tests hoy. Antes del primer paso que escribe, se agregan tests de `setPrecio`, `getPrecios` y `guardarPedido` (con el cliente de Supabase simulado) que fijan su comportamiento actual: `setPrecio` hace upsert con `onConflict: 'producto_id,proveedor_id'` y refresca `created_at` en cada carga (es el "último costo" que usa `/inventario`), y `guardarPedido` hace upsert del JSON completo bajo `pedido_<id>` **[Código: `lib/actions/compras.ts`]**. La función del importador escribe `compras_precios` con **la misma clave de upsert y el mismo `created_at`**, y un test lo compara contra lo que deja `setPrecio`.

**Test de aceptación con un ejemplo fijo.** Una lista de 10 filas de datos (más una fila de sección), siempre la misma, con su salida exacta esperada. Proveedor de prueba con perfil en pesos, sin IVA, y una importación anterior aplicada. Códigos, nombres y precios inventados.

| # | Código | Descripción | Precio | Contexto | Salida esperada |
|---|---|---|---|---|---|
| 1 | SM-A366BZKAARO | Samsung Galaxy A36 256GB Negro | 412.000 | Equivalencia guardada; anterior 412.000 | Sin cambios; cruza con el modelo A36 256 |
| 2 | SM-A366BLVAARO | Samsung Galaxy A36 256GB Lavanda | 415.000 | Equivalencia guardada; anterior 412.000 | Precio cambiado +0,73%; costo del modelo = 415.000 (el más alto); un solo cambio en el historial |
| 3 | SM-A366BLVAARO | Samsung Galaxy A36 256GB Lavanda | 415.000 | Repite la fila 2 | Se fusiona con la 2: "repetido en filas 2 y 3" |
| 4 | XT2513-1 | Motorola G35 128GB Verde | 198.000 | Equivalencia guardada; anterior 150.000 | Con error: cambio de +32%, destildada |
| 5 | 1001 | Cable USB-C 1m | 3.500 | "1001" es código de un producto que vende **otro** proveedor | Nuevo (sin cruzar) con sugerencia amarilla "¿es este?"; no escribe costo sin confirmar |
| 6 | (vacío) | Funda para Tablet 10" | 4.000 | — | Nuevo; código provisorio `PROV-…`; GoCelular/Addons en amarillo; nunca verde a GoMarket |
| 7 | CN-NB65W | Cargador para Notebook 65W | 9.000 | — | Nuevo; nunca verde hacia "Tablets y computadoras" |
| 8 | JBL-GO4-BLK | Parlante JBL Go 4 Negro | 45.000 | Tipo "parlante" sin elegir todavía | Nuevo; amarillo con las dos opciones (GoCelular/Addons o GoMarket/TV, sonido y electrónicos) |
| — | — | LÍNEA BLANCA | — | Fila de sección | No se importa; da "categoría del proveedor" a la fila 9 |
| 9 | PH-HL300 | Heladera Philco 300L | 650.000 | — | Nuevo; GoMarket / Línea blanca en verde (palabra clave + categoría del proveedor = 85) |
| 10 | PH-LV8 | Lavarropas Philco 8kg | (vacío) | — | Con error: "Precio vacío" |

Contadores esperados (9 filas, porque la 3 se fusiona con la 2): Nuevos 5 (filas 5 a 9) · Precio cambiado 1 · Sin cambios 1 · Con error 2 (filas 4 y 10). Si un cambio en las reglas mueve una sola de estas salidas, el test falla y se revisa a propósito.

**Medir qué tan bien clasifica** (script `scripts/medir-clasificacion`, solo lectura, repetible). La medición no puede usar los mismos ejemplos con los que se armó el diccionario, así que se hace así:

1. **Diccionario separado de la prueba.** El diccionario inicial de palabras clave (capa 4) se escribe a partir de **vocabulario general de cada rubro** (qué palabras suelen decir las listas de heladeras, aires, monopatines, etc.), **no copiando los nombres de los 37 SKU**. Cada palabra del diccionario queda registrada con su origen (`rubro` o `ejemplo`). Si alguna se agregó mirando un SKU concreto de los 37, la medición la excluye de ese SKU.
2. **Leave-one-out sobre los 37 de GoMarket.** Para medir cada SKU se reconstruyen las reglas **sin las palabras que vinieron de ese SKU**, se apagan las capas 1 y 2 (que harían trampa) y se oculta su categoría real. Se compara con la categoría real. Así cada SKU se prueba con un diccionario que no lo vio.
3. **GoCelular, con una verdad independiente.** El "grupo real" no se saca de la categoría de `compras_productos` (eso sería medir la tabla fija contra sí misma). Se usa `store_products.is_addon` de la réplica de Pedro como verdad, para los productos que cruzan con la tienda **[Supuesto: no sé cuántos de los 107 cruzan con `store_products`; si son pocos, se completa con el punto 4]**. Y la señal "categoría de `compras_productos`" **no se le da** al clasificador durante la prueba.
4. **La medición que sí vale: una lista real etiquetada por vos.** Con la primera lista real de un proveedor (70 filas), la clasificás vos una sola vez (es mirar y corregir en la vista previa, 10 minutos). Esas 70 filas son el **conjunto de prueba independiente**: ni el diccionario ni las reglas las vieron. Se mide ahí, y el umbral de 85 se calibra con ese conjunto, no con los 37.
5. **Reportar tres números por separado**, cada uno con su margen de error (con 37 ejemplos, un solo error mueve casi 3 puntos; se informa el intervalo, no solo el porcentaje):
   - **Cobertura:** qué porcentaje quedó en verde.
   - **Acierto en verde:** de las verdes, cuántas están bien. Es el número que importa, porque las verdes no las vas a mirar.
   - **Acierto total**, y la tabla de confusiones (qué categoría se confunde con cuál). La plataforma (GoCelular/GoMarket) se mide como una tercera pregunta aparte.
6. **Objetivos iniciales [propuesta]:** acierto en verde de 98% o más para Celulares/Addons y de 95% o más para GoMarket, **medidos en el conjunto del punto 4** (los de 2 y 3 son una verificación de cordura). Si no se llega, se sube el umbral (más filas a amarillo) antes que aceptar errores silenciosos.

Advertencia: con 37 ejemplos, y categorías con 1 y 2 SKU, el número de GoMarket es orientativo. La medición real va a ser el uso: la pantalla de reglas va a mostrar cuántas correcciones hiciste por importación, y ese número debería bajar lista tras lista.

Además, una prueba manual guiada por paso (ver sección 7) con una lista real de un proveedor.

### 5.12 Tablas nuevas (resumen)

Ninguna tabla existente se modifica. Todas las nuevas van con su definición versionada en `supabase/migrations/` (hoy las tablas de compras no tienen DDL versionado **[Relevamiento]**) y con acceso restringido al servidor.

| Tabla | Clave única | Para qué |
|---|---|---|
| `compras_import_perfiles` | proveedor + firma de encabezados | Mapeo de columnas guardado |
| `compras_importaciones` | id | Cabecera y auditoría de cada importación |
| `compras_importacion_filas` | importación + número de fila; índice (no único) por proveedor + clave de comparación | Detalle y resultado por fila, con precio original, moneda, IVA, cotización, costo en pesos, clasificación y producto asociado (vacío si no se compró). Las de importaciones aplicadas son la "lista anterior" de 5.3 y el registro de 5.4 nivel 1 |
| `compras_equivalencias` | proveedor + clave del proveedor | Código del proveedor → producto nuestro (+ SKU de color) |
| `compras_altas` | plataforma + SKU | Bandeja de altas hacia GoCelular/GoMarket: datos del alta, producto (vacío en kits hasta la conciliación; desde el 12/12/2026 los de GoMarket se ligan al confirmar), estado, lote `ALTA-<importación>-<n>`, `payload_hash`, respuesta |
| `compras_producto_extra` | producto; y `clave_modelo` (índice único) | Grupo Celulares/Addons, confianza y origen de la clasificación, clave canónica del modelo (candado contra modelos duplicados) |
| `compras_clasif_reglas` | tipo + alcance + valor | Correcciones y reglas aprendidas |
| `compras_precios_historial` | id | Historial de costos |
| `compras_categoria_historial` | id | Historial de categoría y grupo |
| `compras_notas` | una *abierta* por proveedor + plataforma | Nota acumulada |
| `compras_nota_items` | nota + clave del ítem (SKU de color, o código si no hay color) | Ítems; `producto_id` vacío y `alta_id` cargado mientras el ítem espera alta |
| `compras_nota_eventos` | id | Historial de la nota |

**12 tablas** (eran 13). Qué se sacó y qué se dejó, con el motivo:

- **Se sacó `compras_lista_proveedor`.** Se superponía con `compras_importacion_filas`: todo lo que guardaba (precio original, moneda, IVA, cotización, costo en pesos, clasificación) ya está en las filas, y "la última lista" es la fila más reciente por proveedor + clave entre las importaciones aplicadas. Se conservan las capacidades que el diseño usa: comparar en la moneda original del proveedor y por color (5.3), "Nuevo, visto el 3/12 a $X" (5.4), el máximo entre colores que la lista nueva no menciona (5.3) y la solapa "Lista del proveedor" (paso 4). Con ~70 filas por lista y pocas listas por semana, la consulta es trivial.
- **Se sacó `compras_producto_skus`.** Duplicaba `device_model_skus` de la réplica. Los colores de un producto existente se leen de la réplica (5.8 a); el código del proveedor → SKU de color queda en `compras_equivalencias`.
- **Entra `compras_altas`.** No es una tabla más por gusto: la corrección de la falla 1 exige un lugar para altas de GoMarket y kits que **todavía no tienen** `producto_id`, así que el estado del alta no puede vivir en `compras_producto_extra` (que se indexa por producto), y la regla de reintento de 5.6 necesita guardar `n` y `payload_hash` por lote.
- **`compras_importacion_filas` no absorbe las altas** porque es registro inmutable de lo que vino en la lista; el alta cambia de estado, se reintenta y un mismo SKU puede venir de dos importaciones.
- **`compras_producto_extra` queda** porque es el único lugar donde puede ir el índice único de `clave_modelo` sin tocar `compras_productos`.
- **`compras_nota_eventos` queda** porque una nota se edita durante días y desde varias importaciones, y es donde se registran quién cambió qué y la diferencia por color entre lo pedido y lo recibido (5.8 e).
- **`compras_categoria_historial` y `compras_precios_historial` quedan** porque son la auditoría que pediste (precio y categoría); `compras_clasif_reglas`, `compras_import_perfiles`, `compras_equivalencias`, `compras_importaciones`, `compras_notas` y `compras_nota_items` tienen cada una una sola función que ninguna otra cubre.

---

## 6. Riesgos sobre lo que ya funciona

| Riesgo | Evidencia | Cómo se evita |
|---|---|---|
| Romper el Gestor | 1990 líneas, sin tests de componente | No se modifica. Solo recibe pedidos por `guardarPedido`, como hoy |
| Un costo importado llega a la tienda sin Publicar | La Lista de Precios lee `compras_precios`; el cron de `publicar-precios.ts` republica el PVP recalculado cuando un bono arranca o vence (leído en el código) | **[Cambio del 12/12/2026 a pedido de Emiliano]**: es un riesgo **aceptado**. El costo de los modelos con bono se aplica como cualquier otro y el resumen avisa «N modelos tienen bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.»; escritura de costos detrás del flag `COMPRAS_IMPORT_APLICAR_COSTOS` (5.3). *Antes:* costo sin aplicar y bloqueado salvo tilde explícita |
| Cotización del dólar mal tipeada o distinta | Costo guardado solo en pesos | Se compara en la moneda del proveedor; recálculo por cotización apagado por defecto; aviso si difiere más de 10% de la anterior (5.3) |
| Modelo de celular duplicado | `codigo` sin clave única (5 repetidos) | Clave canónica con índice único en tabla nueva; cruce sugerido entre proveedores (5.4) |
| Alta enviada a la plataforma equivocada | Tablets y parlantes existen en los dos catálogos | La plataforma es una decisión con su regla; los tipos superpuestos nunca salen en verde y no se envía el alta sin confirmar (5.5) |
| Precio escrito en el producto equivocado | 5 códigos duplicados; cruce por nombre; un código corto puede repetirse entre proveedores | Los cruces por nombre nunca se aplican solos; los ambiguos son error; el cruce por código exacto solo es automático si ese proveedor ya vende el producto (5.2) |
| Moneda o columna equivocada | Cada proveedor tiene su formato | Freno de ±30% por fila, aviso global que bloquea Confirmar si casi toda la lista varía ~21% o más de 30%, y perfil confirmado por vos (5.3) |
| Los sync ocultan productos que todavía no existen en la réplica | `planSyncGomarket` oculta los `gomarket` inexistentes; `syncKitsGocelular` oculta los kits inexistentes y nunca los vuelve a mostrar | Kits: no se crean en `compras_productos` hasta que los crea el propio sync; la conciliación los vincula (5.4). GoMarket **[Cambio del 12/12/2026 a pedido de Emiliano]**: se crean al confirmar y `planSyncGomarket` recibe los códigos con alta pendiente o enviada para no ocultarlos (único cambio sobre el sync, mínimo; si no puede leer las altas, no oculta nada en esa pasada). Riesgo que queda: hasta que exista la conciliación, un alta de GoMarket no pasa sola a *confirmada*, así que ese producto no se oculta aunque después lo den de baja en GoMarket; y el sync encuentra el producto por `codigo` exacto, así que si en GoMarket lo cargan con otro SKU queda duplicado |
| Pedido duplicado o pisado en el Gestor al reintentar "Enviar" | `guardarPedido` pisa por id; el id es la `purchase_reference` | Id determinístico con `N360`, se lee antes de escribir y nunca se reescribe; test de contrato (5.7) |
| Alta corregida rechazada por el propio contrato | Misma `batch_reference` con otro contenido = 409 | `ALTA-<importación>-<n>` con `payload_hash` y regla de reintento (5.6) |
| Tablets informadas como accesorio | `CATEGORIAS_DEVICE` | El grupo no pisa la categoría (5.5) |
| Proveedor con nombre distinto en GoCelular | "SYNA SA", "SYNA S.A.", "SYNS S.A"; el informe exige nombre exacto | Fuera de alcance de la importación, pero la nota avisa al enviar si el nombre no coincide con exactamente un proveedor activo (la validación ya existe en `validarCompra`). Limpieza pedida a Pedro (D4 de `docs/REQUERIMIENTOS_TERCEROS.md`) |
| Archivo malicioso de un tercero | Librería `xlsx` 0.18.5 | Lectura en el navegador, límites de tamaño, solo valores; evaluar actualización |
| Credenciales | — | Nada nuevo en el código: se reutiliza el secreto existente por variable de entorno. No se agregan tokens fijos (el relevamiento ya detectó dos; no se tocan acá, pero conviene corregirlos aparte) |
| Acceso | Las acciones actuales de compras no verifican usuario **[Código: `lib/actions/compras.ts` usa el cliente admin sin chequeo de sesión]** | Las acciones nuevas sí verifican sesión y permiso en el servidor, y registran el usuario |
| Dos importaciones a la vez con SKU que solo difieren en guiones, puntos o espacios (revisión M1, **no resuelto, anotado**) | El candado de altas es el índice único `compras_altas (plataforma, sku)` sobre el SKU tal cual; la comparación contra el catálogo usa `claveSku` (sin guiones, puntos ni espacios), pero solo contra lo que ya existía al armar la vista | Si dos confirmaciones simultáneas dan de alta `SAM-A36-256` y `SAM A36.256`, las dos pasan y quedan dos productos que el resto del sistema ve como el mismo. Es raro (dos personas, misma ventana de segundos, SKU casi iguales) y la próxima vista previa los muestra como SKU repetido. Arreglo posible más adelante: tomar el candado sobre `claveSku` (columna o índice nuevo, requiere migración) |
| Dos pestañas confirman la misma lista con decisiones distintas a la vez (revisión M1 del paso 3b, **anotado**) | Son dos importaciones (id por decisiones) | El costo queda bien (las dos escriben el mismo valor), pero el historial registra el mismo cambio dos veces, una por importación. Se acepta |
| Reintento con otro costo (revisión M2 del paso 3b, **anotado**) | Un intento a medias escribió el historial y se cortó antes de `compras_precios`; al reanudar, el costo recalculado es otro (`distintos`) | No se pisa con uno distinto y se avisa; ese historial queda con un `costo_nuevo` que no llegó a `compras_precios`. Corregirlo sin borrar historial pide comparar contra `compras_precios` y decidir cuál vale: no es simple, queda para cuando pase |
| Plazo leído antes de escribir (revisión M3 del paso 3b, **anotado**) | El plazo se lee de `compras_precios` antes del upsert | Si alguien cambia el plazo en Modelos y Precios en ese instante, el importador lo pisa con el leído. Ventana chica; se acepta |
| `leerAlicuota` lee «1.21» como 1,21% (revisión M5 del paso 3b, **anotado, preexistente**) | `lib/compras-import/normalizacion.ts`: la columna de alícuota del archivo acepta 0,21 (fracción → 21%) o 21, pero «1.21» (multiplicador) queda en 1,21% | Una fila con precio con IVA y esa alícuota daría un neto casi sin descontar IVA (el freno de ±30% o el aviso global no lo detectan: la diferencia es ~17%). Queda para el paso que toque la lectura |
| Base falsa de los tests con empate de fechas (revisión M4 del paso 3b) | `aplicada_at` sale del reloj sin desempate | Documentado en `__tests__/helpers/supabase-falso.ts`: los tests de varias importaciones avanzan el reloj |

**Lo que sigue sin saberse** (no bloquea los pasos 1 a 5): la regla de color de Pedro, el retraso de la réplica, si `device_models.default_price` es costo o venta, y el payload a Andreani. Están como preguntas abiertas en `docs/REQUERIMIENTOS_TERCEROS.md`. El retraso de la réplica solo afecta cuánto tarda un alta en pasar a "confirmada".

---

## 7. Plan de implementación en pasos chicos

Cada paso se puede revisar y usar por separado. La pantalla nueva se habilita con el sistema de permisos que ya existe (un subítem nuevo "Importar lista" en Compras **[Código: `lib/permisos-catalogo.ts`]**): al principio la ves solo vos.

| # | Paso | Qué podés probar al terminar | Toca algo existente | Flag |
|---|---|---|---|---|
| 0 | Tablas nuevas (migraciones versionadas), subítem de permiso, **red de seguridad** (tests de `setPrecio`, `getPrecios` y `guardarPedido`, 5.11) y lectura de los códigos de celular reales de `compras_productos` para el test del código interno (5.4) | Nada visible | No (solo agrega tablas y tests) | — |
| 1 | Lectura de Excel, mapeo de columnas guardado, normalización, cruce y **vista previa en solo lectura** | Subís una lista real y ves nuevos / cambiados / sin cambios / errores. No escribe nada | No | Permiso |
| 2a | Clasificación por capas 1 a 4, corrección desde la vista previa, reglas guardadas, script de medición | Ves categorías y colores de confianza; corregís y la segunda importación ya acierta. Te muestro los números de la medición | No | Permiso |
| 2b | (Solo si la medición lo justifica, decisión 4) IA para las dudosas | Menos amarillas | No | `COMPRAS_CLASIF_IA` apagado por defecto |
| 3a | **Confirmar sin tocar costos**: registro de la lista del proveedor, alta local de celulares y addons de GoCelular que comprás, altas pendientes de kits en `compras_altas` y, **[Cambio del 12/12/2026 a pedido de Emiliano]**, productos de GoMarket comprados en 360 con su alta pendiente de crear en GoMarket; conciliación, planilla "altas pendientes", auditoría | Aplicás una lista real; ves los productos nuevos, las altas pendientes y el historial de importaciones | Escribe en `compras_productos`, igual que la carga manual (nunca filas de kits; GoMarket sí desde el 12/12/2026); toca `planSyncGomarket` solo para no ocultar los de alta pendiente | Permiso |
| 3b | **Aplicar costos**: escribir `compras_precios` + historial por modelo, con comparación por color y en moneda original, interruptor de cotización y **aviso de modelos con bono** (**[Cambio del 12/12/2026 a pedido de Emiliano]**: ya no es bloqueo) (5.3) | Aplicás una lista real; ves los costos en Modelos y el historial | Escribe en `compras_precios`, igual que la carga manual | **`COMPRAS_IMPORT_APLICAR_COSTOS`** (apagado por defecto; se enciende después de probar con una lista real, idealmente con un modelo con bono mirando la vista previa del cron, `?dry=1`) |
| 4 | Filtros Celulares/Addons y categoría GoMarket (vista previa, Modelos y Precios, notas) y pantalla "Revisar catálogo" | Filtrás en los tres lugares | Sí, mínimo: opciones nuevas en el filtro de Modelos (solo lectura) | — |
| 5 | Nota acumulada: tablas, pantalla, estados, exportación Excel y PDF, puente al Gestor con id determinístico y test de contrato contra pedidos manuales (5.7) | Armás una nota desde dos importaciones, la exportás, la enviás y aparece en el Gestor; un segundo "Enviar" no duplica | No (usa `guardarPedido` solo para crear) | Permiso |
| 6 | Colores: agrupado por modelo en vista previa y nota (colores leídos de la réplica), panel "Stock por color", diferencia por color entre lo pedido y lo recibido | Ves la nota con sublíneas por color, el stock por color y la diferencia 5/5 → 7/3 | No | Permiso |
| 7 | Cliente del endpoint de altas (preview + apply) contra un simulador con el contrato de `docs/REQUERIMIENTOS_TERCEROS.md`; estados pendiente/enviada/confirmada; referencia `ALTA-<importación>-<n>` con `payload_hash` (5.6) | Con el simulador, ves el flujo completo, incluido un rechazo corregido con `n + 1`; en producción queda apagado | No | `COMPRAS_ALTA_GOCELULAR` y `COMPRAS_ALTA_GOMARKET`, apagados hasta que Pedro entregue |
| 8 | (Cuando Pedro responda) ajustar al contrato real, probar en preview, encender | Alta automática | No | Se encienden |

Notas:
- **Orden respecto del tuyo:** es el que sugeriste, con dos ajustes: el paso 0 para dejar las tablas versionadas y la red de tests sobre lo existente, y el 2 partido en 2a/2b para no pagar IA antes de saber si hace falta.
- **Lo que queda detrás de flag:** IA (2b), escritura de costos (3b) y altas automáticas (7 y 8). Todo lo demás se habilita por permiso.
- **Tests en cada paso:** los de la tabla 5.11 que correspondan, más la suite completa existente antes de dar el paso por terminado.
- **Flujo manual:** en ningún paso deja de funcionar. Los pasos 3 y 4 son los únicos que rozan datos o pantallas compartidas, y lo hacen de la misma forma que el flujo manual.
- **Documento para Pedro:** `docs/REQUERIMIENTOS_TERCEROS.md` queda listo, pero **todavía no está decidido mandárselo** (decisión 10, pendiente). Cuando se mande, sus respuestas no bloquean los pasos 1 a 6.

---

## 8. Requerimientos para terceros

Se movieron a un archivo aparte que se lee solo, sin este diseño: `docs/REQUERIMIENTOS_TERCEROS.md` (Pedro: imprescindible I1 a I4, deseable D1 a D4; Andreani: AN1 y consultas C1 a C6; preguntas abiertas P1 a P18). Está listo, pero todavía no se decidió mandarlo (decisión 10).

---

## 9. Decisiones tomadas

Cerradas por Emiliano el 12/12/2026. El resto del documento ya está escrito según estas decisiones.

| # | Decisión | Qué se decidió | Dónde impacta |
|---|---|---|---|
| 1 | Enfoque | **A**: pantalla nueva, puente al Gestor | 1, 2 |
| 2 | Qué se da de alta | **Solo lo que se compra** (cantidad > 0 o tildado a mano) | 5.4 |
| 3 | Tablets de GoCelular en el filtro | **Addons**. Siguen tratándose técnicamente como equipo con número de serie | S5, 5.5 |
| 4 | IA para las filas dudosas | **Medir primero y decidir**; flag `COMPRAS_CLASIF_IA` apagado | 5.5, 7 (paso 2b) |
| 5 | Costo del modelo cuando los colores difieren | **El más alto** | 5.3 |
| 6 | Tolerancia para "sin cambios" | **Menos de $1 o 0,05%** | 5.3 |
| 7 | Aviso por cambio grande | **±30%** | 5.3 |
| 8 | Regla de color a proponerle a Pedro | **Mayor stock, desempate por más antiguo** | 5.8, D3 |
| 9 | Historial de precios para cambios manuales | **Después** (no en este proyecto); queda especificado cómo hacerlo | 5.9 |
| 10 | ¿Mandarle el documento a Pedro? | **Pendiente.** `docs/REQUERIMIENTOS_TERCEROS.md` queda listo, sin enviar | 7, 8 |
| 11 | Plataforma por defecto de los tipos que existen en los dos catálogos (tablets, parlantes, auriculares, smartwatches) | **La elegís vos la primera vez que aparece cada tipo**; mientras tanto salen en amarillo | 5.5 |
| 12 | Cotización del dólar | **Los costos en pesos solo se recalculan si el proveedor cambió el precio**; interruptor de recálculo apagado por defecto | 5.3 |

Decisiones previas que siguen vigentes: GoCelular y GoMarket son catálogos distintos (GoCelular: Celulares vs Addons; GoMarket: solo sus categorías existentes); lista típica de ~70 filas con ~10 compradas; el alta se carga en 360 y se le pide a Pedro un endpoint nuevo estilo el de precios de tienda (preview + apply, atómico, idempotente, HMAC), detrás de flag hasta que exista.

---

## 10. Verificación: cada pedido tuyo, dónde está resuelto

| Lo que pediste | Sección |
|---|---|
| SKU existente: comparar precio, actualizar si cambió | 5.3 |
| SKU nuevo: alta | 5.4 |
| Vista previa con nuevos / cambiado (anterior → nuevo, %) / sin cambios / error con motivo; se aplica al confirmar, sin otra aprobación | 4.2, 4.3 |
| Nota de pedido desde la misma pantalla, acumulada por proveedor | 4.2 a 4.4, 5.7 |
| Clasificación automática solo con categorías existentes de GoMarket | 5.5 |
| Celulares / Addons en GoCelular (tu decisión 1) | 5.5 |
| Marcar baja confianza, corregir ahí mismo, guardar correcciones | 5.5 |
| Filtros en vista previa, listado de SKU/precios y notas | 5.5 (Filtros) |
| Colores: agrupar, quién decide y cuándo, qué va a Andreani, sin stock, impacto en compras y en la nota | 5.8 |
| Lectura de Excel y mapeo guardado por proveedor | 5.1 |
| Normalización, ceros, mayúsculas, duplicados | 5.2 |
| Moneda, decimales, IVA, tolerancia | 5.3 |
| Datos que faltan en la lista y producto padre de cada color | 5.4 |
| Método, confianza, umbral, aprendizaje, costo y velocidad, SKU sin categoría | 5.5 |
| Propagación, fallas a mitad de camino, reintentos, reimportar sin duplicar | 5.6 |
| Estados de la nota, edición, exportación Excel/PDF | 5.7 |
| Auditoría e historial de precio y de categoría | 5.9 |
| Performance con miles de filas | 5.10 |
| Tests y medición de la clasificación | 5.11 |
| Comparación de 2 a 3 enfoques con tus criterios y recomendación | 2, 9 |
| Requerimientos para terceros (Pedro, Andreani, preguntas abiertas; imprescindible vs deseable) | `docs/REQUERIMIENTOS_TERCEROS.md` (8) |
| Plan de pasos chicos, con flags, sin tocar el flujo manual | 7 |
| Volumen 70 filas / 10 compras (tu decisión 2) | 1, 5.4, 5.5 |
| Alta cargada en 360 + endpoint de Pedro estilo precios, con flag (tu decisión 3) | 5.4, 5.6, 7, 8 |

Con las decisiones de la sección 9 cerradas, el próximo paso es el plan de implementación detallado del paso 0.
