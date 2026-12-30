# Genesio genera sus propias etiquetas — diseño

Fecha: 29/12/2026 · Pedido por Emiliano · Continúa `2026-12-26-portal-genesio-design.md`.

## Para qué

Hoy Genesio solo ve un pedido cuando Yami generó la etiqueta en el admin de GoMarket y subió el PDF en «Etiquetas de Genesio». Yami es un paso intermedio que no agrega nada y atrasa: el pedido puede estar listo desde la medianoche y Genesio no lo ve hasta que ella lo carga.

El 29/12 Pedro publicó el endpoint `local-labels` (novedad `6c1d37e4`, respuesta a nuestra `61cefd0b`): el 360 puede pedir la etiqueta de un despacho local y bajar el PDF. No hizo la generación automática a propósito: **generar la etiqueta le dice a GoMarket que el paquete está preparado y libera la factura**, así que la tiene que pedir quien tiene el paquete en la mano.

Queremos que el operador de Genesio genere la etiqueta desde su portal, y que Yami solo intervenga cuando algo se traba.

## Decisiones de Emiliano (29/12)

1. A Genesio solo le aparecen los pedidos que **ya cumplieron la espera**.
2. Si Genesio genera una etiqueta por error, tiene un **botón que dispara una tarea para Yami**.
3. **No hay límite** de etiquetas: puede generar todas las que quiera, de a una o por tanda.
4. Los pedidos trabados **se le muestran a Genesio**, para que sepa que existen.
5. Criterio general: en la normalidad todo fluye sin que Yami toque nada; ella entra solo cuando algo no anda.

## Objetivos

1. El portal lista los pedidos de Genesio listos para preparar aunque no tengan etiqueta.
2. Botón «Generar etiqueta» por pedido y por producto (tanda).
3. Botón «La generé por error» que avisa a Yami.
4. «No lo tengo» disponible antes de generar, para no liberar la factura de algo que no está.
5. Los tableros (portal y 360) siguen funcionando y miden la demora de Genesio desde que el pedido quedó listo, no desde que apareció la etiqueta.
6. Las etiquetas generadas por fuera (admin de GoMarket) entran solas al portal, sin subir PDFs.
7. Yami deja de recibir la lista diaria de Genesio; recibe solo excepciones.

## No objetivos

- Cargar peso y medidas desde el 360: se siguen cargando en el admin de GoMarket.
- Anular una etiqueta desde el portal: Pedro no expone esa operación. El botón de error solo avisa.
- Pedidos mixtos (Go + Genesio) y del depósito de Go: siguen como hoy.
- Cuentas reales por operador de Genesio: tema aparte, pendiente de los nombres.

## Anti-objetivos

- Que Genesio pueda generar la etiqueta de un pedido que no es suyo, que no cumplió la espera o que está trabado.
- Que un clic repetido o un reintento cree dos envíos en Andreani.
- Que un pedido recién etiquetado desaparezca o se anule solo porque la réplica todavía no se enteró.
- Que un pedido trabado quede en silencio: siempre le llega a alguien.

## Enfoques considerados

| | Qué es | Contra |
|---|---|---|
| A. **Una fila por pedido listo** (elegido) | El sincronizador da de alta en `despachos_preparacion` cada pedido de Genesio cuando cumple la espera, todavía sin etiqueta. La etiqueta se agrega a esa fila al generarla. | Dos columnas pasan a aceptar vacío; hay que revisar cada lugar que asumía «fila = etiqueta». |
| B. Fila solo al generar | El portal mezcla pedidos de la réplica (sin fila) con filas (con etiqueta). | No queda historia de cuándo quedó listo cada pedido: el tablero no puede contar recibidos ni demora, y «No lo tengo» antes de generar necesitaría otro lugar donde guardarse. |
| C. Generar automáticamente al cumplir la espera | Un cron pide todas las etiquetas. | Libera facturas de paquetes que nadie preparó; es justo lo que Pedro evitó. |

Se elige A: el tablero, el «No lo tengo», los eventos y el 360 ya leen de esa tabla; con la fila desde el momento en que el pedido queda listo, todo eso sigue andando con cambios chicos.

## Cómo queda el recorrido de un pedido

```
cumple la espera ──► PARA PREPARAR (sin etiqueta) ──► «Generar etiqueta» ──► PARA PREPARAR (con etiqueta)
                          │                                  │                        │
                          │ «No lo tengo»                    │ no se pudo             ├─ «Marcar como preparado» ──► LISTOS ──► retirado
                          ▼                                  ▼                        └─ «La generé por error» ──► AVISADAS POR ERROR
                       SIN STOCK                          TRABADOS
```

### Qué ve Genesio

Un pedido aparece en el portal cuando, leído en vivo de GoMarket, cumple todo esto:

- es de GoMarket, del depósito de Genesio, sin conflicto de depósito;
- su estado es «a preparar» según la regla del 360 (`estadoDe`): la orden está en preparación, o paga en espera con la espera cumplida;
- si está marcado «requiere atención» en GoMarket aparece igual, pero en el bloque «Trabados» y sin botón de generar (decisión de Emiliano: que Genesio sepa que existen).

Los que ya tienen etiqueta siguen la regla de hoy (etiqueta vigente, sin retirar).

Bloques de la pantalla:

| Bloque | Qué contiene | Acciones |
|---|---|---|
| Para preparar | Sin etiqueta y con etiqueta, lo más viejo arriba. Cada tarjeta dice «Falta generar la etiqueta» o «Etiqueta impresa. Cuando el paquete esté listo, marcalo como preparado.» | Sin etiqueta: «Generar etiqueta», «No lo tengo». Con etiqueta: «Reimprimir», «Marcar como preparado», «La generé por error». |
| Trabados | No se pudo generar, o GoMarket lo marcó «requiere atención». Muestra el motivo y «Ya avisamos a GOcelular». | «Reintentar» solo en los que se trabaron al generar. |
| Avisadas por error | Etiquetas que el operador marcó como generadas por error. | «Era correcta, la preparo». |
| Sin stock, Listos, No entregar, Despachados | Igual que hoy. | Igual que hoy. |

El filtro por producto y la tanda siguen: «Generar las N etiquetas de este producto» reemplaza a «Descargar las N etiquetas de este producto» cuando hay pedidos sin etiqueta. La tanda pide confirmación («Vas a generar N etiquetas. Generalas solo si vas a armar esos paquetes ahora.»); de a una no.

### Generar una etiqueta

Acción de servidor, con sesión de operador de Genesio. Pasos:

1. Leer el pedido en vivo y comprobar que es uno de los que Genesio ve (regla de arriba). Si no, «Este pedido ya no está para preparar».
2. Marcar la fila como «generando» con una escritura condicional (solo si no tiene etiqueta ni está generando). Si no escribe nada, otro operador ya la pidió: se le dice y no se manda nada.
3. `POST local-labels` con `{"group_id": ...}`, firmado como la etiqueta de devoluciones (`signWebhook`, `GOCELULAR_WEBHOOK_SECRET`). Sin `Idempotency-Key`.
4. Según la respuesta:

| Respuesta | Qué hacemos |
|---|---|
| 200 | Guardamos el seguimiento (el primero de `trackings`; en dos cajas el segundo va en el evento) y vamos al paso 5. |
| 409 `no_generable` | Trabado, tarea a Yami. |
| 409 `requiere_atencion` | Trabado, tarea a Yami («faltan peso o medidas, o la orden espera a un operador»). |
| 503 `reintentar` con motivo pasajero | Se libera el «generando» y se le muestra «GoMarket no respondió, probá de nuevo». Sin tarea. |
| 503 `reintentar` con orden en `requires_attention` o cancelada | Trabado, tarea a Yami. |
| 500, sin respuesta o tiempo agotado | **No se repite el POST.** Se consulta el GET por `group_id` y se sigue la tabla de Pedro: 200 → se guarda; `generando` → queda «generando» y el sincronizador vuelve a consultar; `sin_etiqueta` con `paid_on_hold` u `orden fulfilling` → se libera para reintentar; cualquier otro → trabado, tarea a Yami. |
| 400, 401 | Error nuestro: se libera, se loguea el código y se le muestra «No pudimos generar la etiqueta, avisanos». |

5. `GET local-labels?group_id=...` para bajar el PDF, guardarlo en el bucket (`rutaEtiqueta`, igual que hoy) y devolvérselo al navegador para imprimir. La etiqueta queda como impresa en ese momento. Si el GET falla, la fila queda con seguimiento y sin PDF: la tarjeta muestra «Bajar etiqueta» y el sincronizador también lo reintenta.

Un envío de dos cajas (aires) devuelve un solo PDF con las dos etiquetas; se guarda como uno. Si el GET responde `etiquetas_separadas`, se piden las dos por seguimiento y se guardan como dos archivos que el portal entrega juntos.

**Tanda:** el navegador llama a la misma acción pedido por pedido y muestra «7 de 20». Un pedido que se traba no frena al resto. Al terminar entrega los PDF como hoy «Descargar todas». No hay tope de cantidad. Va de a uno a propósito: así una función no se queda sin tiempo a mitad de la tanda y cada pedido queda en un estado claro.

### «La generé por error»

Disponible en cualquier pedido con etiqueta que no esté marcado como preparado ni retirado. Pide un motivo en una línea.

- Crea una tarea **urgente** para Yami (con copia a Emiliano, como todas): «Genesio generó por error la etiqueta de GM-XXXX», con pedido, productos, seguimiento, operador, motivo, y la aclaración de que la factura ya se liberó y hay que resolverlo con GoMarket.
- El pedido pasa al bloque «Avisadas por error» y deja de contar como pendiente.
- Si la tarea no se puede crear, la marca se deshace y se le pide que reintente (igual que «No lo tengo»).
- «Era correcta, la preparo» lo devuelve a «Para preparar». No avisa de nuevo; queda en el historial.
- Cuando GoMarket cancela o regenera el envío, el sincronizador anula la fila como hoy.

### «No lo tengo» antes de generar

Misma acción de hoy, pero ya no exige etiqueta. La tarea a Yami dice si el pedido tenía etiqueta o no.

### Trabados

Una fila queda trabada por dos caminos: al generar (motivo = `errors[0].message` de Pedro) o porque el sincronizador ve la orden en «requiere atención» (motivo = el de GoMarket). En el segundo caso se destraba sola cuando GoMarket resuelve la atención. La tarea a Yami se crea una sola vez por trabada. Se destraba sola cuando el sincronizador ve que el pedido ya tiene etiqueta en GoMarket (la importa) o cuando un reintento sale bien.

## Sincronizador

Corre cada 15 minutos en horario de Genesio y antes de cada lectura del portal, como hoy. Se le suman tres trabajos:

1. **Alta:** por cada pedido que Genesio debe ver y no tiene fila abierta, crea la fila con `listo_at` = momento en que cumplió la espera (`liberadoAt`, o `estadoDesde` si no hay) y `corte` = día hábil de ese momento.
2. **Importar:** si GoMarket ya tiene etiqueta (estado «preparado» con seguimiento) y la fila no, baja el PDF con el GET y lo guarda. Cubre las etiquetas generadas desde el admin de GoMarket y las que quedaron «generando». Los pedidos etiquetados por fuera que nunca tuvieron fila entran igual (alta + importar).
3. **Baja sin ruido:** una fila sin etiqueta cuyo pedido se canceló o tuvo arrepentimiento se anula sin aviso «NO ENTREGAR» (nadie lo había preparado).

Las anulaciones y retiros de hoy no cambian, salvo una **gracia de 15 minutos**: una fila cuya etiqueta se generó hace menos de 15 minutos no se anula por «la etiqueta cambió» aunque la réplica todavía muestre el pedido sin seguimiento. En ese lapso el portal la muestra con los datos de la fila. Supuesto a verificar al implementar: cuánto tarda la réplica en reflejar una etiqueta nueva; si es más de un par de minutos se ajusta la gracia.

## Datos

Migración sobre `despachos_preparacion`:

| Cambio | Para qué |
|---|---|
| `listo_at timestamptz` | Cuándo quedó listo para preparar. En las filas existentes se completa con `etiqueta_cargada_at`. |
| `tracking` y `etiqueta_cargada_at` aceptan vacío | Fila sin etiqueta. |
| `generando_at` | Candado mientras se pide la etiqueta; se libera solo a los 10 minutos si quedó colgado y el GET confirma que no hay envío. |
| `trabado_at`, `trabado_motivo` | Bloque «Trabados». |
| `error_etiqueta_at`, `error_etiqueta_por`, `error_etiqueta_motivo` | Bloque «Avisadas por error». |

Tipos de evento nuevos: `listo`, `etiqueta_generada`, `etiqueta_importada`, `trabado`, `etiqueta_error`, `etiqueta_error_revertido`. `etiqueta_cargada` queda para la carga manual mientras exista.

Los permisos de la tabla no cambian: el portal escribe con la clave de servicio desde el servidor, y el rol `despacho` sigue sin acceso directo.

## Tableros

**Portal (tablero del depósito):**

- «Recibidos» de un día = pedidos que quedaron listos ese día hábil (antes: etiquetas cargadas ese día).
- «Pendientes» y «de días anteriores» incluyen los que no tienen etiqueta; excluyen sin stock, trabados y avisados por error.
- «Preparados hoy» no cambia.
- «En el día» = preparado el mismo día hábil en que quedó listo.
- La mediana de horas pasa a medirse de `listo_at` a `preparado_at`.
- Dato nuevo: «Etiquetas por error este mes».

Las 164 filas existentes conservan sus fechas (su `listo_at` es la carga de la etiqueta), así que la serie histórica no se mueve.

**360 (Warehouses locales):**

- Etapa de un pedido de Genesio: sin etiqueta → «a preparar»; con etiqueta sin tildar → «en preparación»; tildado → «preparado». Sale de la fila, igual que hoy.
- Desaparece la marca «falta subir etiqueta».
- Marcas nuevas en la fila: «Trabado: motivo» y «Etiqueta por error». «Sin stock» se muestra también para pedidos sin etiqueta.

## Qué recibe Yami

**Tareas inmediatas (urgentes), una por caso:** pedido trabado al generar, etiqueta generada por error, «No lo tengo», «NO ENTREGAR» (ya existe).

**Mail diario (lunes a viernes):** los pedidos de Genesio salen de la lista «a preparar». Queda una sección corta «Genesio — para mirar» con los trabados abiertos y la cantidad de pedidos listos hace más de dos días hábiles sin preparar. Si no hay nada de eso ni pedidos del depósito de Go, no se manda tarea. La lista del depósito de Go no cambia.

## Qué se elimina

**Al publicar:**

- La sección «Etiquetas generadas que falta subir a Genesio» y el sufijo del título en la tarea diaria (`porSubir`, `faltaSubirEtiqueta`).
- Los pedidos de Genesio de la lista diaria «a preparar».
- La tarea de backlog para que el Claude de Yami genere etiquetas: se da por realizada con una nota.
- Se le manda a Yami una tarea nueva y corta explicando el cambio (reemplaza a la urgente del lunes 28).

**Dos semanas después, si no hizo falta el respaldo:**

- La pantalla «Etiquetas de Genesio» (`EtiquetasGenesio.tsx`, `lib/actions/despacho-etiquetas.ts`).
- `asignarEtiquetas`, `trackingsEnTexto`, `candidatosEtiqueta`, `registrarEtiquetas`, `leerCandidatos` y sus tests.
- La dependencia `unpdf`.

**Fuera del repo (a mano):** los scripts de navegador en `AppData\Local\Temp\nav-scripts` y la ventana de Chrome con el puerto de depuración.

## Seguridad

- El endpoint de Pedro se llama solo desde el servidor; el secreto no viaja al navegador.
- La acción valida sesión con rol `despacho` y comprueba en vivo que el pedido es de Genesio y cumplió la espera antes de pedir nada: un operador no puede generar la etiqueta de un `group_id` arbitrario.
- El navegador sigue recibiendo solo lo de `PedidoPortal` (sin precios, DNI, teléfono ni domicilio).
- No se loguean filas ni respuestas completas: solo número de pedido y código de error.

## Pruebas

Lógica pura (`lib/despacho-genesio.ts`):

- Un pedido con la espera sin cumplir, mixto o del depósito de Go no aparece; uno «requiere atención» aparece en «Trabados» sin botón de generar.
- Un pedido listo sin etiqueta aparece en «Para preparar» con la acción de generar.
- Fila recién etiquetada con la réplica atrasada: no se anula dentro de la gracia y sí después.
- Alta, importación y baja sin aviso del sincronizador.
- Tablero: recibidos por `listo_at`, pendientes con y sin etiqueta, exclusiones, mediana desde `listo_at`.

Acciones (`lib/actions/despacho-genesio.ts`), con el endpoint simulado:

- Cada fila de la tabla de respuestas del POST, incluido «500 → GET 200», «500 → generando» y «500 → sin etiqueta reintentable».
- Dos operadores piden la misma etiqueta a la vez: sale un solo POST.
- POST 200 y GET caído: queda con seguimiento, sin PDF, y «Bajar etiqueta» lo completa.
- Dos cajas: un PDF; `etiquetas_separadas`: dos archivos.
- «La generé por error»: crea la tarea, saca el pedido de pendientes, se deshace si la tarea falla, y se revierte.
- «No lo tengo» sin etiqueta.

Tarea diaria: sin pedidos de Genesio en la lista, con la sección «para mirar», y sin tarea cuando no hay nada.

Antes de publicar: una generación real con un pedido de Genesio elegido por Emiliano, comparando seguimiento y PDF con lo que muestra el admin de GoMarket.

## Preguntas abiertas (no frenan el desarrollo)

- **Para Pedro:** cuando una etiqueta se generó por error, ¿qué tiene que hacer Yami de su lado (anular el envío, revertir la factura)? Define el texto de la tarea.
- **Para Pedro:** ¿el POST rechaza una orden con la espera sin cumplir? Nosotros filtramos igual; es para saber si hay doble control.

## Ajustes hechos al implementar (30/12)

- **Nunca un segundo pedido a ciegas.** Un candado vencido solo se suelta si GOcelular confirma que el envío no salió. Un corte intermedio (502, 504, 503 sin el cuerpo del contrato) se trata como dudoso y se consulta. Con tiempo agotado no se suelta en el acto aunque el GET diga que no hay envío: lo decide la sincronización a los 10 minutos.
- **Trabado «dudoso».** Si no se pudo saber si el envío se creó, el pedido queda trabado sin «Reintentar» y la tarea a Yami lo dice. Se destraba cuando GoMarket muestra la etiqueta (la importa la sincronización) o a mano.
- **Réplica atrasada más de 15 minutos.** Antes de anular una fila con etiqueta porque la réplica muestra el pedido sin seguimiento, se le pregunta a GOcelular; si el envío existe no se anula.
- **Motivo al operador.** Genesio ve un texto fijo por tipo de traba; el motivo real (texto libre de GoMarket) va solo en la tarea de Yami.
- **Imprimir.** Después de generar, el operador toca «Imprimir etiqueta»: el navegador bloquea un PDF que se abre solo.
- **Dos cajas por separado** (`etiquetas_separadas`): el portal no une los PDF; se crea una tarea urgente para que le pasen las dos etiquetas a Genesio.
- **Fila sin etiqueta que deja de ser de Genesio** (pasa a Go, queda mixta): se cierra con motivo `ya_no_corresponde`, sin aviso.
- **Carga del portal liviana:** al abrir la pantalla se importan como mucho 3 etiquetas y no se revisan candados; el resto lo hace el cron cada 15 minutos.
