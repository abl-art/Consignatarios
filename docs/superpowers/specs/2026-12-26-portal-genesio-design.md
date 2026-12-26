# Portal de despachos para Genesio — diseño

Fecha: 26/12/2026 · Pedido por Emiliano · Continúa `2026-12-24-warehouses-locales-design.md`.

## Para qué

Genesio Hogar es un proveedor externo que despacha desde su depósito los pedidos de GoMarket cuyos productos le compramos. Hoy Yami genera cada etiqueta de Andreani en el admin de GoMarket (de Pedro) y se la manda a Genesio por mail. Queremos:

- que el operador de Genesio entre a una pantalla propia, vea lo que tiene que preparar, imprima la etiqueta y tilde «preparado»;
- sumar ese tilde como un estado más del proceso, para saber cuánto tarda Genesio;
- darle a Genesio un tablero con su desempeño, que miremos juntos, como primer paso de la relación;
- dejar el trabajo de Yami en generar la etiqueta (y ni eso cuando Pedro la automatice), sin mails.

## Objetivos

1. Portal con login para los operadores de Genesio (entre 2 y 5 personas, lunes a viernes de 8 a 18, PC o celular).
2. Lista de pedidos para preparar con etiqueta imprimible y tilde «preparado».
3. Estado nuevo en el proceso: a preparar (sin etiqueta) → etiqueta lista → **preparado por Genesio** → retirado por Andreani → entregado.
4. Tablero del depósito, atado al corte diario.
5. Carga masiva de etiquetas por Yami mientras Pedro no entregue el endpoint del PDF.
6. Elegir el depósito local (Go o Genesio) en la nota de pedido, en lugar de deducirlo por proveedor.

## No objetivos (por ahora)

- Marcar pedidos como «atrasados» ni fijar un objetivo de horas. Se guardan los tiempos desde el día uno para sumarlo después.
- Ranking por operador visible para Genesio.
- Pedidos mixtos (ítems de Go y de Genesio) en el portal: los gestiona Yami.
- Órdenes de GOcelular: son siempre del depósito de Go.
- Generar la etiqueta desde el 360 (lo hace el admin de Pedro; se le pidió automatizarlo, novedad `61cefd0b`).

## Anti-objetivos

- Que Genesio vea algo que no sea suyo: pedidos del depósito de Go, precios, otros proveedores, datos del cliente más allá de lo necesario.
- Un link sin login que se pueda reenviar (expone nombres y domicilios).
- Que un pedido cancelado o con arrepentimiento siga apareciendo como «para preparar».
- Que una lista vacía por un error se confunda con «no hay nada para preparar».

## Enfoques considerados

| | Acceso | De dónde lee | Resultado |
|---|---|---|---|
| A | Link con token (`/share/…`, patrón del control de ASN) | GoMarket en vivo | Descartado: sin identidad de quién tilda y el link reenviado expone datos personales |
| **B** | Login Supabase con rol propio (patrón consignatario) | GoMarket en vivo (misma lógica que Warehouses locales); el tilde y las etiquetas en Supabase | **Elegido** (Emiliano, 26/12) |
| C | Login | Tabla propia sincronizada por cron cada 5–10 min | Descartado: un proceso más y un arrepentimiento tardaría un ciclo en ocultarse; sobra para ~60 pedidos |

Análisis del agente arquitecto (26/12): los tokens de `/proveedor` y `/partner` están escritos en el código; los de `/share` son rotables pero sin identidad; el login por rol de `app/(consignatario)/layout.tsx` es el único con identidad por persona y baja individual.

## Acceso y seguridad

- Rol nuevo `despacho` en `app_metadata.rol`, con `app_metadata.proveedor = 'genesio'`. Una cuenta por operador; las crea un admin nuestro (pantalla mínima en el 360, o script: a criterio del constructor) y se dan de baja de a una.
- Grupo de rutas nuevo `app/(despacho)/despacho/…` con layout propio que exige ese rol, igual que el de consignatarios.
- `middleware.ts`: el rol `despacho` solo puede entrar a `/despacho` (y a login/logout). Cualquier otra ruta lo redirige a `/despacho`. Los demás roles no entran a `/despacho`, salvo `admin`, que puede verlo en modo lectura (para mirarlo juntos).
- Toda lectura y escritura pasa por server actions/route handlers que revalidan sesión, rol y proveedor. Tablas con RLS habilitado y sin políticas (solo service role), como el resto del módulo.
- Al cliente va un DTO mínimo, nunca `PedidoLocal` entero: id del grupo, número de pedido, ítems (título, SKU, cantidad), nombre del cliente, tipo de entrega, tracking, fechas y estado. Sin precios, sin DNI, sin teléfono, sin domicilio (el domicilio está en la etiqueta).
- El PDF de la etiqueta nunca tiene URL pública: lo sirve `GET /api/despacho/etiqueta/[groupId]`, que valida sesión y que el pedido sea del proveedor y siga vigente.
- No se loguean filas ni nombres de clientes.

## Qué pedidos ve Genesio

Un pedido local de GoMarket aparece en el portal si:

- su depósito es **íntegramente** `genesio` (no `mixto`, no `go`),
- no está cancelado ni tiene arrepentimiento pendiente,
- tiene etiqueta **disponible para imprimir** (cargada por Yami o, más adelante, traída del endpoint de Pedro),
- Andreani todavía no lo retiró (los retirados pasan al historial del portal).

La lista sale de `getLocales()` (réplica con caché de 5 min) cruzada con las tablas nuevas. En el momento de tildar, de marcar «no lo tengo» y de bajar la etiqueta se revalida contra la réplica **sin caché** (`fetchPedidosLocalesRawVivo`) que el pedido siga vigente.

## Depósito en la nota de pedido

- Campo nuevo en la nota (`Pedido` en `flujo_config`): `depositoLocal: 'go' | 'genesio'`, visible solo cuando `plataforma === 'gomarket'` y `destino === 'local'`. Por defecto `genesio` si el proveedor es Genesio, si no `go`.
- **No viaja a GOcelular**: Pedro sigue recibiendo `destination: 'local'`. Su contrato no cambia.
- `skusGenesio` pasa a usar `depositoLocal === 'genesio'`; las notas viejas sin el campo conservan la regla actual (proveedor Genesio, informada a GoMarket).
- **Conflicto de SKU**: solo lo generan notas con `depositoLocal` explícito. Una nota vieja sin el campo nunca cuenta como «depósito Go», así que lo que hoy se trata como de Genesio (ej. `HDR280F50B`, comprado también a otro proveedor) sigue igual. Se resuelve editando el `depositoLocal` de la nota; no hay pantalla aparte. Para los pedidos ya registrados manda el depósito fijado en `despachos_locales`, como hoy.
- El stock local de GoMarket es una sola bolsa por SKU: si un SKU figura en notas informadas de los dos depósitos no se puede saber de cuál sale una venta. La nota avisa (no bloquea) al cargar un SKU que ya está informado para el otro depósito, y esos pedidos **no** se muestran en el portal (se tratan como no íntegramente de Genesio) hasta que alguien lo resuelva; aparecen señalados en Warehouses locales.

## Etiquetas

Interfaz única `obtenerEtiqueta(groupId): { ok: true, pdf: Buffer } | { ok: false, code }` en `lib/etiqueta-local.ts`, con dos implementaciones:

1. **Provisoria — carga de Yami.** Bucket privado de Supabase Storage `etiquetas-despacho`, un PDF por grupo de despacho.
2. **Definitiva — endpoint de Pedro** (pedido en la novedad `61cefd0b`, todavía no existe). Cuando esté, se cambia la implementación y la carga manual queda como respaldo.

### Carga masiva (provisoria)

Panel nuevo dentro de Warehouses locales, «Etiquetas de Genesio», con permiso `compras/envios`:

1. Yami genera las etiquetas en el admin de Pedro y las descarga: **un PDF por pedido**.
2. Arrastra todos los PDF juntos (o un `.zip`; `jszip` ya está en el proyecto).
3. El servidor extrae el texto de cada PDF y busca un número de tracking que coincida con el tracking de un pedido de Genesio con etiqueta generada y sin PDF cargado. También prueba con el nombre del archivo (tracking o número de pedido).
4. Resultado en pantalla, antes de confirmar nada: **asignadas** (archivo → pedido), **no reconocidas** (Yami elige el pedido de una lista o las descarta), **repetidas** (ya había PDF para ese pedido: reemplazar o dejar) y **pedidos con tracking que quedaron sin PDF**.
5. Al confirmar se guardan en el bucket y los pedidos aparecen en el portal.

Supuesto a verificar con la primera etiqueta real: que el PDF trae el tracking como texto (Emiliano cree que sí, 26/12). Si fuera solo imagen/código de barras, la asignación automática no funciona y queda la manual del paso 4 hasta que llegue el endpoint; el diseño no cambia.

Requiere sumar una librería para leer texto de PDF (ej. `pdfjs-dist` o `unpdf`): **pedir autorización a Emiliano antes de instalar.** Límites: solo `application/pdf`, tamaño máximo por archivo y por carga a criterio del constructor (orden de 2 MB por archivo, 100 archivos).

Si el tracking de un pedido cambia (etiqueta regenerada) el PDF cargado deja de valer: el pedido sale del portal hasta que se cargue la etiqueta nueva y, si ya estaba tildado, el tilde se anula (ver casos borde).

## Datos nuevos (Supabase)

Sin tocar `despachos_locales` ni el upsert del corte.

**`despachos_preparacion`** — una fila por grupo de despacho con etiqueta. PK `group_id`.
`proveedor`, `order_number`, `tracking` (el de la etiqueta cargada), `etiqueta_path`, `etiqueta_cargada_at`, `etiqueta_cargada_por`, `etiqueta_impresa_at` (primera descarga del operador), `preparado_at`, `preparado_por` (user id), `preparado_nombre`, `sin_stock_at`, `sin_stock_por`, `sin_stock_motivo`, `anulado_at`, `anulado_motivo` (`cancelado` | `arrepentimiento` | `etiqueta_regenerada`), `aviso_visto_at`, `aviso_visto_por`, `corte` (fecha del corte diario al que pertenece), `creado_at`, `actualizado_at`.

**`despachos_preparacion_eventos`** — solo inserta, auditoría. `group_id`, `tipo` (`etiqueta_cargada` | `etiqueta_descargada` | `preparado` | `deshecho` | `sin_stock` | `anulado` | `aviso_visto`), `user_id`, `nombre`, `tracking`, `nota`, `creado_at`.

Reglas:

- **Tildar** es un `update … where group_id = $1 and preparado_at is null and anulado_at is null returning`. Si no devuelve fila, se responde «ya lo marcó {nombre} a las HH:MM» (gana el primero, sin locks).
- **Deshacer**: solo quien tildó, dentro de los 30 minutos y si Andreani no retiró. Fuera de eso lo hace un admin desde Warehouses locales.
- **«No lo tengo»**: pide un motivo corto, crea una tarea en el Backlog de Operaciones (`crearTareaYAvisar`, prioridad urgente) y saca el pedido de «para preparar» (queda en un bloque «Avisados sin stock»). No es terminal: cualquier operador puede tocar «Ya lo tengo» y el pedido vuelve a «para preparar» (evento `sin_stock_revertido`); la etiqueta sigue disponible. Si no se revierte, lo resuelve Yami por fuera (cancelación o reposición); pasar el pedido al depósito de Go queda fuera de alcance.
- `corte` *(decisión de diseño, a confirmar por Emiliano)*: el **día hábil de trabajo** al que pertenece el pedido para Genesio = el día (AR) en que la etiqueta quedó disponible en el portal; si quedó disponible después de las 18 hs, un sábado o un domingo, es el siguiente día hábil. «Recibidos hoy» = pedidos con `corte` = hoy. «Preparado en el día» = tildado antes de terminar ese mismo día hábil. Los feriados no se contemplan en esta versión.
- **Fecha de arranque**: clave `despacho_genesio_desde` en `flujo_config`. Solo entran al portal, al aviso de «tracking sin PDF» y a los indicadores los pedidos cuya etiqueta se generó desde esa fecha. Lo anterior (ya enviado por mail) se ignora.

## Sincronización: quién detecta lo que pasa sin que nadie toque un botón

Una función `sincronizarPreparacion()` compara las filas abiertas de `despachos_preparacion` con la réplica en vivo y escribe, cada cosa una sola vez:

- pedido cancelado, con arrepentimiento o con tracking distinto al de la etiqueta cargada → `anulado_at` + motivo; si estaba tildado, además crea la tarea de backlog «NO ENTREGAR»;
- retirado por Andreani sin tilde → se cierra como «retirado sin marcar».

Cada escritura es un `update … where anulado_at is null … returning`: la tarea se crea solo si el update devolvió fila, así dos ejecuciones simultáneas no duplican nada.

Se ejecuta en tres lugares: un cron nuevo cada 15 minutos de lunes a viernes de 8 a 18 (AR), el corte diario de las 0 hs, y al entrar al portal (para que el operador nunca vea un «para preparar» ya cancelado). Si la réplica no responde, no escribe nada.

## Pantallas del portal (`/despacho`)

Encabezado: «Genesio Hogar · Despachos», nombre del operador, salir. Tres pestañas.

**1. Para preparar** (inicio)

```
 [ 12 Para preparar ]  [ 9 Listos, esperan a Andreani ]  [ 21 Preparados hoy ]

 ⚠ NO ENTREGAR (1)  GM-AB12CD · 1× Ventilador 20" · el cliente canceló   [ Ya lo aparté ]

 PARA PREPARAR — el más viejo arriba                 [ Imprimir todas las etiquetas ]
 ┌────────────────────────────────────────────────────────────────────┐
 │ GM-QTU4B6       1 ×  Aire Split 3180 TCL                           │
 │ etiqueta de hoy TACA3700FCSD-BR · Juan P. · Domicilio              │
 │                 [ Imprimir etiqueta ]   [ ✓ Preparado ]   No lo tengo │
 └────────────────────────────────────────────────────────────────────┘
```

Reglas de la pantalla, pensadas para minimizar errores:

- «Preparado» se habilita recién después de imprimir/bajar la etiqueta de ese pedido (alcanza con que cualquier operador la haya bajado).
- La cantidad va destacada cuando es más de una unidad o más de un ítem, y en ese caso «Preparado» pide confirmar («Son 2 productos: …»).
- Tras tildar, el pedido pasa a «Listos» con un «Deshacer» visible 30 minutos.
- «Imprimir todas» arma un solo PDF con las etiquetas pendientes en el orden de la lista (a criterio del constructor si se resuelve con la misma librería de PDF o abriendo cada una).
- El bloque rojo «NO ENTREGAR» muestra los pedidos que ya estaban tildados y después se cancelaron, tuvieron arrepentimiento o cambiaron de etiqueta. Queda fijo hasta que alguien toca «Ya lo aparté». Además nos crea una tarea en el backlog.
- Si la réplica no responde: cartel «No pudimos actualizar la lista» y los botones deshabilitados; nunca lista vacía sin explicación.
- Funciona en celular (una tarjeta por pedido, botones grandes) y en PC.
- La lista se refresca sola cada pocos minutos y al volver a la pestaña.

**2. Listos y despachados** — los tildados que esperan a Andreani y, abajo, los retirados de los últimos 30 días, con buscador por número de pedido o tracking.

**3. Tablero del depósito** — atado al corte diario:

- Hoy: recibidos en el corte de hoy, preparados, pendientes; y pendientes de cortes anteriores.
- Últimos 14 días hábiles: barras de recibidos y preparados por día.
- % preparado el mismo día del corte (semana actual contra la anterior).
- Retirados por Andreani sin tildar (disciplina de uso).
- Avisos de «no lo tengo» del mes.
- Tiempo de etiqueta disponible a tilde, en horas hábiles (lunes a viernes de 8 a 18): se guarda y se muestra como dato (mediana de la semana), **sin semáforo ni «atrasado»**.

Genesio ve los números del depósito completo. El detalle por operador lo vemos nosotros en Warehouses locales.

## Cambios en el 360 interno

- **Warehouses locales**: los pedidos de Genesio muestran un estado más, «Preparado por Genesio» (con quién y cuándo), entre «Preparado» (etiqueta generada) y el retiro; tarjeta nueva con esa cantidad. Panel «Etiquetas de Genesio» (carga masiva) y aviso de pedidos con tracking sin PDF.
- **Historial**: el corte diario copia `preparado_at` a `despachos_locales` (columna nueva `preparado_genesio_at`).
- **Tarea diaria de Yami**: la sección de Genesio sigue igual mientras ella genere etiquetas; la instrucción cambia de «mandásela a Genesio» a «subila en Etiquetas de Genesio».
- **Nota de pedido**: campo `depositoLocal`.

## Casos borde

| Caso | Qué pasa |
|---|---|
| Etiqueta regenerada (cambia el tracking) | El PDF viejo deja de valer; el pedido sale del portal hasta cargar la nueva. Si estaba tildado: tilde anulado y bloque «NO ENTREGAR — reimprimir» |
| Tildado y después cancelado o arrepentido | Sale de la lista, entra en «NO ENTREGAR» y crea tarea en nuestro backlog |
| Andreani retira sin tilde | Se cierra como «retirado sin marcar»; cuenta en disciplina, no en tiempos |
| Dos operadores tildan a la vez | Gana el primero; al otro se le informa quién y cuándo |
| Pedido mixto o SKU en los dos depósitos | No aparece en el portal; señalado en Warehouses locales |
| Genesio no tiene el producto | «No lo tengo» → tarea urgente en el backlog |
| Réplica de GoMarket caída | Portal en modo «sin conexión», sin acciones |
| PDF que no se reconoce | Asignación manual por Yami en el panel de carga |

## Indicadores: qué es confiable

Confiables: pendientes, preparados por día, % del corte preparado en el día, retirados sin tildar, avisos de sin stock, tiempo de tilde a retiro. No confiables: el tiempo real de armado (el tilde es declarado; pueden tildar en lote) y nada anterior al lanzamiento. La entrega al cliente no depende de Genesio y no va en su tablero.

## Lanzamiento

Se construye completo ahora, con la carga de etiquetas de Yami como fuente. Se le abre a Genesio cuando Emiliano lo decida; el cambio al endpoint de Pedro es un reemplazo de la implementación de `obtenerEtiqueta`.

## A criterio del constructor

Nombres de archivos y componentes, librería de PDF (previa autorización), cómo se crean las cuentas, límites exactos de la carga, intervalo de refresco, y el diseño visual dentro del estilo del 360 (Tailwind, tarjetas blancas, el mismo lenguaje de chips y tarjetas de Warehouses locales).

## Orden sugerido

1. Migración, rol `despacho`, layout y gate del middleware.
2. `depositoLocal` en la nota de pedido.
3. Etiquetas: interfaz, bucket, panel de carga masiva.
4. Portal: lista, imprimir, tildar, deshacer, «no lo tengo», «NO ENTREGAR».
5. Estado «Preparado por Genesio» en Warehouses locales e historial.
6. Tablero.
