# Egresos automáticos desde las facturas de proveedor

Fecha: 28 dic 2026 · Pedido de Emiliano

## Para qué

Hoy los pagos a proveedores entran al flujo de fondos solo a mano
(`flujo_egresos`). Emiliano ya sube la factura del proveedor a cada pedido
enviado del Gestor, pero esa factura es un archivo: no se guarda ni su fecha ni
su monto, y nada la lee.

Queremos que, al subir el comprobante, el sistema lo lea y cargue solo el
egreso en el flujo de fondos, en la fecha real de pago y en la columna de la
unidad de negocio del pedido (GOcelular o GOmarket).

## Objetivos

- Subir una factura a un pedido enviado genera sus egresos sin más pasos.
- La fecha del egreso respeta la condición de pago del pedido (contado o plazo
  del proveedor).
- Nada se duplica: ni al subir una proforma y después su factura, ni al volver
  a subir un archivo, ni contra lo cargado a mano.
- Lo que el sistema no puede resolver con seguridad no entra al flujo: queda
  "para revisar".
- Sumar un proveedor o un plazo nuevo no requiere tocar código.

## Fuera de alcance

- Facturas ya subidas antes de este cambio: no generan egresos solas.
- Conciliar el egreso contra el pago real (cheques de `cheques_proveedor`,
  transferencias). El egreso es la proyección del pago, no su comprobante.
- Facturas de Andreani (`facturas_warehouse`): son otro circuito.
- Cambiar el cálculo de IVA del flujo (`calcularIVAMensual`).

## Lo que haría de esto un fracaso

- Un egreso duplicado o con monto equivocado que entre al flujo en silencio.
- Que un fallo de lectura impida subir la factura (subir tiene que seguir
  funcionando siempre, como hoy).
- Que Emiliano tenga que confirmar cada factura: el caso normal no pide nada.

## Cómo funciona hoy (lo que este cambio toca)

- **Pedidos**: JSON en `flujo_config`, key `pedido_<id>` (`Pedido` en
  `lib/actions/compras.ts`). Estados `borrador | confirmado | enviado`.
  `plataforma: 'gocelular' | 'gomarket'` (si falta, gocelular). Un pedido nunca
  mezcla unidades. Los precios de los items son netos; el total con IVA es
  `Σ precio × cantidad × 1,21`.
- **Facturas**: archivo en el bucket privado `facturas-pedidos`; en el pedido
  queda `facturas: {path, nombre, subidaAt}[]` (hasta 6) y el legacy `factura`.
  Alta en `subirFacturaPedido`, baja en `eliminarFacturaPedido`, lógica pura en
  `lib/facturas-pedido.ts`.
- **Plazo**: por item (`PedidoItem.plazo`, texto: Contado, 24hs, 48hs, 72hs,
  1 semana, 2 semanas, 30 dias) y, aparte, en el proveedor dentro de
  `compras_proveedores.notas` como JSON `{plazos: "30 y 60 días"}`.
- **Egresos**: `flujo_egresos (flujo_dia, concepto, medio_de_pago, cuotas,
  monto)`. Concepto `GOcelulares` → columna GOcelular; `GOmarket` → columna
  GOmarket (`CONCEPTO_COLUMNS`, `armarFlujoPorCanal`). No guardan origen.
- **Lectura con IA**: existe `app/api/extraer-pago/route.ts` (Anthropic SDK,
  acepta PDF o imagen, devuelve JSON con confianza). Es el patrón a reutilizar.

## Alternativas consideradas

- **A. Lectura automática con control de coherencia (elegida por Emiliano).**
  Lee el comprobante y carga el egreso solo; si algo no cierra, no carga y lo
  deja para revisar. El caso normal no pide nada y los raros no entran mal.
- **B. Lectura con confirmación siempre.** Nada entra sin verlo, pero hay que
  tocar cada factura: no automatiza.
- **C. Sin leer la factura.** Egreso con el monto del pedido y fecha cargada a
  mano. Lo más simple, pero el monto no coincide con lo que se paga y sigue
  habiendo carga manual.

## Reglas de negocio (decididas con Emiliano)

1. **Condición de pago**: se conoce al cargar el pedido y es una sola por
   pedido: **Contado** o **Plazo del proveedor**. Sale siempre del pedido,
   nunca de lo que diga la factura (la lectura no extrae condición ni
   vencimiento).
2. **Columna**: la del pedido. `plataforma` gomarket → concepto `GOmarket`;
   si no → `GOcelulares`.
3. **Monto**: el total del comprobante leído (con impuestos y percepciones).
   **No se compara contra el importe del pedido** (decisión de Emiliano: los
   precios cambian entre el pedido y la factura). Manda la factura.
4. **Fecha, a plazo**: fecha de la factura + los días del plazo del proveedor.
   Plazos partidos ("30 y 60 días") generan un egreso por tramo, en partes
   iguales (la diferencia de redondeo va al último tramo).
5. **Fecha, contado**: el martes de pago a proveedores **posterior** a la fecha
   del comprobante. Si el comprobante es de un martes, es el martes de la
   semana siguiente.
6. **Proformas**: en contado, la proforma ya genera el egreso. Cuando después
   llega la factura del mismo pedido con total coincidente, **no** se crea otro
   egreso: la factura se ata al existente, la fecha no se mueve y el monto pasa
   a ser el de la factura.
7. **Sin duplicados**: cada egreso automático queda atado a su comprobante. Si
   se borra el comprobante se borran sus egresos; re-subirlo no duplica.
8. **Alcance**: solo comprobantes subidos desde que esto esté en producción.
9. **Carga manual**: desde la salida a producción Emiliano deja de cargar a
   mano los pagos a proveedores. Para la transición, si al procesar un
   comprobante existe un egreso manual del mismo concepto con monto parecido
   (±2%) y fecha cercana a la que se iba a cargar, no se carga: queda para
   revisar como "posible duplicado de un egreso cargado a mano".
10. **Una factura, un pedido**: un pedido puede tener varias facturas, pero una
    factura nunca cubre más de un pedido. No hay reparto de montos entre
    pedidos ni entre columnas.

## Decisiones mías (Emiliano puede corregirlas)

- **Martes ya pasado**: si el martes de la regla 5 es anterior a hoy (hora
  Argentina) al momento de subir, se usa el martes posterior a hoy.
- **Feriados y fines de semana**: martes feriado → día hábil siguiente. Las
  fechas a plazo que caen sábado o domingo pasan al lunes
  (`aDiaHabilSiguiente` de `lib/dias-habiles.ts`, misma regla que ya usa el
  flujo). No hay hoy una tabla de feriados completa: ver "Queda para quien lo
  construya".
- **Control de coherencia** (cuándo NO se carga y queda para revisar):
  - el CUIT del emisor no coincide con el del proveedor del pedido (si el
    proveedor no tiene CUIT cargado, este control no aplica);
  - ya existe un comprobante con el mismo CUIT, tipo y número (el mismo archivo
    subido dos veces, o en otro pedido): no genera egreso y queda para revisar
    como "comprobante ya cargado";
  - no se pudo leer la fecha o el total, o la confianza de la lectura es baja;
  - el comprobante no es factura ni proforma (nota de crédito, remito, otro) o
    está en otra moneda que no sea pesos;
  - pedido a plazo y el proveedor no tiene plazo en días cargado;
  - factura de contado cuyo total no coincide (±2%) con ninguna proforma sin
    factura del mismo pedido, habiendo proformas: puede ser su reemplazo o un
    pago aparte, lo decide una persona.
- **Proforma en pedido a plazo**: no genera egreso ni queda para revisar; se
  guarda leída y espera la factura.
- **Egreso editado a mano**: un egreso automático se puede editar desde el
  flujo; queda marcado como editado y el sistema ya no le pisa el monto (por
  ejemplo al atar la factura de una proforma). Borrar el comprobante lo borra
  igual.
- **Borrar una proforma ya reemplazada por su factura**: el egreso se conserva
  y queda colgado de la factura.
- **Pedidos sin condición de pago** (los anteriores a este cambio): se deduce
  de los items — cualquier plazo expresado en días en algún item (`30 dias`,
  `60 días`, `30 y 60 días`) → plazo del proveedor; el resto (`Contado`,
  24hs, 48hs, 72hs, 1 semana, 2 semanas) → contado.
- **Plazos cortos**: 24hs, 48hs, 72hs, 1 semana y 2 semanas dejan de ofrecerse
  al armar pedidos nuevos; solo quedan Contado y Plazo del proveedor.
- **"Fecha cercana"** del posible duplicado manual (regla 9): ±10 días.
- **Medio de pago** del egreso automático: `Transferencia`, `cuotas = 1`.
- **Permisos**: el egreso lo crea el sistema al subir, con el permiso que ya
  exige subir facturas. Confirmar o corregir un "para revisar" y editar egresos
  exige `finanzas/egresos/operar`, como hoy.

## Diseño

### Datos

**Tabla nueva `pedido_comprobantes`** — una fila por archivo subido y leído:

| columna | qué guarda |
|---|---|
| `id` uuid PK | |
| `pedido_id` text | id del pedido (`flujo_config` key sin el prefijo) |
| `factura_path` text UNIQUE | path en el bucket; es la llave contra el pedido |
| `tipo` text | `factura`, `proforma`, `nota_credito`, `otro` |
| `numero`, `cuit_emisor` text | leídos |
| `fecha_documento` date, `total` numeric, `moneda` text | leídos |
| `confianza` numeric | de la lectura |
| `estado` text | `con_egreso`, `sin_egreso`, `para_revisar`, `error_lectura`, `reemplazada` |
| `motivo_revision` text | por qué quedó para revisar, en lenguaje de usuario |
| `reemplaza_a` uuid | en una factura: la proforma cuyo egreso heredó |
| `lectura` jsonb | respuesta cruda de la lectura, para auditar |
| `created_at`, `updated_at` | |

**`flujo_egresos`** suma: `origen text NOT NULL DEFAULT 'manual'`
(`manual` | `comprobante`), `comprobante_id uuid REFERENCES
pedido_comprobantes ON DELETE CASCADE`, `tramo int`, `editado_manual boolean
DEFAULT false`. Índice único `(comprobante_id, tramo)`: es lo que impide
duplicar aunque el proceso corra dos veces. Las lecturas del flujo
(`fetchEgresosFromSupabase`) no cambian: los egresos automáticos son filas
comunes.

**`compras_proveedores.plazo_dias int[]`** — el plazo en días (`{30}`,
`{30,60}`). La migración lo completa a partir del texto actual de
`notas.plazos`; la pantalla de proveedores escribe los dos mientras el texto
siga en uso. Es lo que hace escalable sumar plazos.

**`Pedido.condicionPago?: 'contado' | 'plazo_proveedor'`** — se elige al armar
el pedido en el Gestor (y en Importar lista, donde hoy existe `plazo_default`).
Reemplaza la elección de plazo por item como fuente de verdad; `PedidoItem.plazo`
se sigue guardando para no romper lo que ya lo muestra.

### Piezas

1. **Lectura** (`lib/comprobantes/lectura.ts`): recibe el archivo, devuelve
   `{tipo, numero, cuit_emisor, fecha_documento, total, moneda, confianza}`.
   Mismo patrón que `extraer-pago` (PDF o imagen). Única pieza que habla con
   la IA.
2. **Fechas de pago** (`lib/comprobantes/fechas-pago.ts`, pura): dada la
   condición, la fecha del comprobante, `plazo_dias` y "hoy", devuelve la lista
   de `{fecha, proporcion}`. Acá viven el martes posterior, el martes ya
   pasado, feriados y fin de semana.
3. **Decisión** (`lib/comprobantes/decision.ts`, pura): dado el comprobante
   leído, el pedido, el proveedor y los comprobantes previos del pedido,
   devuelve una de: generar egresos (cuáles), atar a proforma (cuál), sin
   egreso, o para revisar (motivo). Acá vive todo el control de coherencia.
4. **Aplicación** (`lib/actions/comprobantes.ts`): orquesta lectura → decisión
   → escritura en `pedido_comprobantes` y `flujo_egresos`. Se llama desde
   `subirFacturaPedido` después de guardar el archivo; si falla, la factura
   queda subida y el comprobante en `error_lectura`. `eliminarFacturaPedido`
   borra la fila del comprobante (y por cascada sus egresos), salvo el caso de
   proforma reemplazada.
5. **Resolución manual**: acción para un comprobante `para_revisar` o
   `error_lectura`: corregir los datos leídos y elegir entre generar el egreso,
   atarlo a una proforma del pedido, o marcarlo sin egreso.

### Lo que ve el usuario

- **Gestor, pedido enviado**: al lado de cada factura subida, su estado:
  `Egreso cargado · mar 05/01 · $ 1.250.000`, `Sin egreso (proforma a plazo)`,
  `Reemplazó a la proforma`, o `Para revisar: <motivo>`.
- **Gestor, armado del pedido**: selector de condición de pago, "Contado" o
  "Plazo del proveedor (30 y 60 días)".
- **Finanzas › Flujo**: un aviso "N comprobantes para revisar" que abre la
  lista con los datos leídos, el motivo y las acciones de resolución. En la
  lista de egresos, los automáticos se distinguen (etiqueta "Factura" con link
  al pedido) y se pueden editar.

```
Comprobantes para revisar (2)
┌────────────────────────────────────────────────────────────────────────┐
│ NP-1234-gm · Proveedor X · Factura A 0003-00012345 · 22/12 · $ 980.000 │
│ Motivo: el CUIT de la factura no es el del proveedor del pedido        │
│ [Corregir datos] [Cargar egreso] [Atar a proforma] [Sin egreso]        │
└────────────────────────────────────────────────────────────────────────┘
```

## Pruebas

- Unitarias de `fechas-pago` (martes posterior desde cada día de la semana,
  comprobante de martes, martes pasado, feriado, plazos simples y partidos,
  fin de semana) y de `decision` (cada motivo de revisión, proforma → factura,
  varias facturas en un pedido, pedido legacy sin condición, comprobante repetido,
  posible duplicado manual).
- De aplicación con Supabase falso: re-procesar no duplica; borrar comprobante
  borra egresos; egreso editado no se pisa; fallo de lectura no rompe la subida.
- Manual en producción con un pedido de contado (proforma y luego factura) y
  uno a plazo partido, verificando columnas GOcelular y GOmarket del flujo.

## Queda para quien lo construya

- Modelo de IA a usar y el texto exacto del prompt de lectura (definir el
  umbral de "confianza baja").
- Fuente de feriados: `lib/dias-habiles.ts` solo tiene tres fijos. Una lista
  anual configurable alcanza; si no está el año, se trata como hábil.
- Si la lectura corre dentro de la misma subida o diferida (lo que mantenga la
  subida rápida y dentro del límite de tiempo de la función).
- Detalle visual de los estados en el Gestor y de la lista en Flujo.
- Cómo se mapea cada texto actual de `notas.plazos` a `plazo_dias` en la
  migración (los seis valores de `PLAZOS_OPTIONS`).

## Agregados de la revisión final (28/12)

Reglas sumadas al cerrar la implementación, todas del lado seguro (dejan el
comprobante "para revisar" en vez de cargar un egreso dudoso):

- **Comprobante repetido con el número leído distinto**: el número se compara
  por punto de venta y número, sin letra ni ceros a la izquierda. Además, si
  ya hay un comprobante con egreso del mismo CUIT, misma fecha e importe
  (±0,5%), el nuevo queda para revisar.
- **Proforma de contado subida después de su factura** (importe ±2%): queda
  para revisar, no genera otro egreso.
- **Factura a plazo fechada hace más de 90 días**: queda para revisar.
- **Borrar la factura que heredó el egreso de su proforma**: el egreso vuelve
  a la proforma (no se pierde el pago).
- **Para revisar**: el tipo de un comprobante no leído hay que elegirlo a
  mano; un comprobante ya resuelto no se vuelve a resolver.
- **Permisos**: subir o borrar la factura de un pedido y cambiar su condición
  de pago exigen permiso de operar el Gestor de compras.
