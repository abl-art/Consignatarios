# Conteo de inventario — diseño

Fecha: 2/1/2027. Pedido de Emiliano. Primer uso: conteo físico del lunes 4/1/2027.

## Para qué

Andreani no hace ingresos ni salidas hasta que se tome inventario el lunes 4/1. Ese
día se cuenta físicamente el stock y hay que poder ver, por SKU, tres números lado a
lado: lo que decimos nosotros, lo que dice Andreani y lo contado, con la explicación
de cada diferencia. El resultado cierra la existencia final que se informa a
contabilidad.

Hoy hay dos controles que no se hablan y ninguno sirve para esto:

- **Inventario > Gestión > Control de Inventario** (`auditorias_stock_propio`): por
  modelo, teórico nuestro mezclando todos los depósitos, "Real" a mano, firmas. Sin
  columna Andreani, sin seriales, sin GOmarket.
- **Envíos > Control Stock** (`control_stock_cortes`): Andreani vs nosotros por SKU,
  cuatro cortes diarios, sin conteo físico. Depende de `wh_stock_readings`, que mide
  solo unos 21 SKU por corrida y devuelve 503 desde el 31/12.

El conteo nuevo reemplaza a los dos y queda como rutina mensual (a futuro se le pide
el conteo a Andreani una vez por mes con el mismo link).

## Objetivos

1. Dos planillas de conteo: **Andreani** y **Locales** (esta última con Go y Genesio
   separados por depósito dentro de la misma planilla, sin columna Andreani).
2. Por SKU: Nosotros, Andreani, Contado, diferencias y explicación.
3. Celulares agrupados por modelo usando el alias (`device_model_skus` →
   `device_models.name`), con subtotal por modelo: un cruce de color entre SKU del
   mismo modelo no es faltante.
4. Filtro por negocio: Total / GOcelular / GOmarket.
5. Muestra de seriales escaneada con lector en los modelos que más pesan; el resto,
   solo cantidades.
6. Usable el lunes 4/1 en tablets y computadoras, con unas 4 horas de conteo.

## Fuera de alcance (etapa 1)

- La sección **Ajustes y pase a contabilidad** (etapa 2, martes 5/1; ver al final).
- Retirar los dos controles viejos: siguen como están hasta después del lunes.
- Corregir el sistema de GOcelular con el resultado (la réplica es solo lectura; las
  correcciones se piden a Pedro).
- Llamar nosotros a la API de stock de Andreani o tocar el job de Pedro: solo se lee
  lo que ese job ya deja en `wh_stock_readings`.

## Lo que sería un fracaso aunque funcione

- Que un IMEI 2 leído por el lector aparezca como "no es nuestro" y frene el conteo.
- Sobrantes o faltantes falsos por comparar contra un "Nosotros" mal armado.
- Una pantalla que el lunes no aguante varias tablets cargando a la vez.

## Restricciones

- Base de GOcelular (réplica): solo `SELECT`.
- `inventory_items.imei2` y `serial_number` están vacíos en todo el stock: solo
  conocemos el IMEI 1.
- El dato de Andreani se lee de `wh_stock_readings` (job de Pedro contra la API de
  Andreani). Hoy mide solo parte de los SKU por corrida y devuelve 503 desde el
  31/12: lo que no se pueda leer se carga a mano el lunes.
- Tablas nuevas en Supabase, script SQL en `scripts/` como el resto.
- Antes de cada deploy: `npm test`, `npx tsc --noEmit`, `npm run lint`. El deploy a
  producción requiere el OK explícito de Emiliano.

## Caminos considerados

- **A. Pantalla nueva «Conteo de inventario», en dos etapas (elegido por Emiliano).**
  Lunes: control físico. Martes: ajustes y pase a contabilidad.
- **B. Ampliar la auditoría actual.** Más rápido, pero es por modelo, guarda el detalle
  en un JSON, no tiene depósitos, seriales ni GOmarket. No llega a lo pedido.
- **C. Planilla de Google Sheets para el lunes.** Lo más seguro contra el reloj, pero
  sin validación de seriales en vivo y hay que rehacer todo después.

## Diseño — etapa 1: Control físico

### Dónde vive

- **Admin:** `Inventario > Conteo` (`/inventario/conteo`). Lista de conteos, botón
  «Nuevo conteo» (elige depósito), vista de resultado.
- **Pantalla de conteo:** link por token sin login (`/share/conteo/[token]`), mismo
  patrón que el control de ingreso de ASN (`app/share/asn`). Es lo que se abre en las
  tablets, y lo que se le mandará a Andreani cada mes. (Decisión de Claude.)

### Al crear un conteo: la foto

Se guarda una foto de «Nosotros» por SKU en ese momento. La foto no se recalcula sola;
el admin puede regenerarla mientras no haya nada contado.

| Planilla | Celulares / tablets | Accesorios GOcelular | GOmarket |
|---|---|---|---|
| Andreani | `inventory_items` `available` en `andreani_wh` | saldo de `addon_stock_movements` en `andreani_wh` | saldo de `commerce_inventory_movements` en la ubicación `andreani-wh` |
| Locales · Go | `inventory_items` `available` en `local` | — | saldo en ubicación `local`, SKU que no son de Genesio |
| Locales · Genesio | — | — | saldo en ubicación `local`, SKU de Genesio |

- **«Nosotros» = solo lo disponible** (decisión de Emiliano, 2/1). Lo pickeado ya no
  está en su ubicación. Verificado en la réplica: el equipo pasa a `assigned` cuando
  Andreani informa el IMEI al pickear; los pedidos `queued` / `sent` todavía no se
  pickearon y siguen dentro de `available`. Al 2/1 no hay ningún equipo pickeado
  esperando despacho (último expedido: 31/12 07:38 ARG).
- **A verificar (informativo, fuera del conteo):** equipos `assigned` en `andreani_wh`
  cuyo pedido no está expedido ni cancelado (hoy 47, casi todos en
  `requires_attention`). Se listan con IMEI y pedido para preguntarle a Andreani
  dónde están; no suman a Nosotros ni a Contado.
- **Devueltos, fallados y en tránsito no entran al conteo** (decisión de Emiliano):
  si se resolvieron ya están ingresados como disponibles; si no, siguen en tránsito.
  Lo que esté en tránsito con factura se informa a contabilidad en la etapa 2.
- **Go vs Genesio:** con la regla existente `skusGenesio` / `leerDepositosNotas`. Un
  SKU informado en los dos depósitos tiene una fila en cada sección para cargar su
  contado; «Nosotros» y la diferencia se muestran una sola vez, sobre la suma.
- **Segundo depósito de Andreani (voluminosos):** se visita el lunes pero no tiene
  stock ingresado: ahí va solo el pedido de BGH, todavía no entregado. No lleva
  planilla; se informa a contabilidad como compra en tránsito con factura (etapa 2).
- GOmarket: mismo filtro que la existencia final (`SQL_GOMARKET`): sin `in_transit`
  ni reservas de carrito, agrupado por ubicación.
- **Negocio por SKU:** Andreani no distingue GOcelular de GOmarket; lo decidimos
  nosotros por SKU (está en `commerce_skus` → GOmarket). Hoy ningún SKU está en los
  dos catálogos.

### La planilla

Una fila por SKU, agrupada por modelo (alias) con subtotal, y secciones GOcelular
celulares / GOcelular accesorios / GOmarket. Filtro Total / GOcelular / GOmarket.

```
Modelo / SKU            Nosotros  Andreani  Contado  Dif vs nos.  Dif vs And.  Explicación
Moto G06 64gb               821       819      820        −1           +1      [subtotal]
  853496  negro             400       400      402        +2           +2      cruce de color
  853498  azul              421       419      418        −3           −1      1 despacho sin IMEI…
Seriales: 60/60 validados
```

- **Nosotros:** la foto.
- **Andreani:** solo en el conteo de Andreani (pedido de Emiliano, 2/1). Tres
  fuentes, en este orden:
  1. **Lectura de Andreani:** se toma de `wh_stock_readings` la última lectura
     medida de cada SKU, de GOcelular y de GOmarket por igual, y se muestra con su
     fecha y hora. El número es `and_disponible` (lo que Andreani tiene sin pickear,
     comparable con nuestro disponible); si su total físico es distinto, se muestra
     al lado como dato. Botón «Actualizar desde Andreani»
     para volver a traerla mientras el conteo esté abierto. Una lectura anterior al
     congelamiento se marca como vieja.
  2. **A mano por fila:** todo SKU sin lectura, con error o con lectura vieja queda
     marcado «cargar a mano» y el campo se puede editar en la pantalla, mirando el
     sistema de Andreani en el depósito. Un valor cargado a mano no lo pisa una
     actualización posterior.
  3. **Pegado de dos columnas** (SKU, cantidad) desde el export del portal, para
     cargar muchos juntos. Los SKU pegados que no están en la planilla se agregan
     con Nosotros = 0.
  Cada fila muestra de dónde salió el número (lectura / a mano / pegado).
- **Contado:** número cargado en la tablet. Cada fila guarda sola al salir del campo,
  con quién y cuándo. Vacío = sin contar (distinto de 0).
- **Diferencias:** Contado − Nosotros y Contado − Andreani. El subtotal del modelo
  netea los cruces de color.
- **Explicación:** texto libre por fila, más sugerencias automáticas cuando hay
  diferencia: despachos sin IMEI conocidos (`control_stock_ajustes` vigentes),
  en tránsito a Andreani del mismo SKU, cruce de color (el modelo da cero).
- Se puede agregar a mano una fila para algo encontrado que no está en la planilla.
- Varias tablets a la vez: cada fila se guarda por separado; la pantalla refresca.

### Muestra de seriales

**Objetivo por modelo**, calculado al crear el conteo y editable por el admin:

- **60 seriales** en: los 7 modelos con más ventas en 30 días que tengan stock en el
  depósito, más todo modelo con 5% o más de las unidades del depósito.
- **Todos** en modelos con 20 unidades o menos.
- **0** en el resto (solo cantidades). Accesorios y GOmarket: solo cantidades.

Con el stock de hoy en Andreani eso da 9 modelos de 60 (G06 64, G06 128, Nubia
Music 2, A17 4/128, G17 128, Nubia Air, G17 256, A07 4/64, A18) y unos 100 equipos de
modelos chicos: unos 640 escaneos, cerca de 2 horas con un lector. 60 validados sin
alertas en un modelo dan 95% de confianza de que menos del 5% de ese modelo está mal;
los 540 juntos, 99% de que el error global es menor al 1%.

Indicación operativa (texto en pantalla): tomar los equipos de al menos 3 pallets o
posiciones distintas por modelo.

**Cómo se escanea** (pedido de Emiliano): se escanea el piso de corrido y el modelo se
da por validado cuando llega a su objetivo de seriales reconocidos.

Cada lectura se busca en `inventory_items.imei` y cae en uno de tres resultados:

- **Validado:** es nuestro, está en este depósito y en estado disponible. Suma al contador de su modelo (el modelo lo dice el sistema, no el
  operario).
- **No reconocido:** no está en nuestra base. Casi siempre es el IMEI 2 u otro código
  de la caja. **No es error ni frena nada:** un aviso corto («no reconocido, probá el
  otro código»), no suma, y queda guardado en una lista aparte. Solo cuenta lo que
  parece IMEI (14 a 16 dígitos, `esImeiPlausible`); el resto se descarta.
- **Alerta:** es nuestro pero no debería estar acá: figura asignado, entregado,
  devuelto, perdido, dado de baja, vendido mayorista, en tránsito o en otro depósito. Este es el hallazgo real de la muestra.
  Se guarda con el motivo y se muestra en rojo.

Repetidos: un serial ya leído no suma dos veces. Progreso visible por modelo
(«G06 64: 42/60») y total. Un modelo con alertas se marca para revisar; la regla
sugerida es escanearlo completo, pero lo decide quien supervisa.

Se reusa de `lib/asn-control.ts`: `normalizarScan`, `esImeiPlausible` y el criterio de
unir lecturas de varios dispositivos.

### Precisiones (decisiones de Claude tras la revisión del diseño)

- **Lectura de GOmarket:** no está en `wh_stock_readings` sino en
  `commerce_inventory_balances.andreani_disponible` (ubicación `andreani-wh`,
  disposición `sellable`), con su fecha en `andreani_applied_at` y el error en
  `andreani_last_error`. La columna Andreani de GOmarket sale de ahí. El saldo de
  GOmarket no se copia de esa lectura: se calcula con movimientos (recepción
  confirmada por Andreani − despachos). Suelen coincidir porque los dos nacen de los
  avisos de Andreani (hoy 26 de 28 SKU dan igual), así que la coincidencia no prueba
  existencia física: en GOmarket de Andreani se cuenta todo, sin muestra.
- **Alcance de GOmarket** (catálogo de 103 SKU): 19 SKU con saldo en Andreani (742 u),
  45 con saldo en locales (506 u). Hay además 17 SKU (527 u) enviados a Andreani que
  Andreani todavía no recibió: son tránsito, fuera del conteo, y van a contabilidad.
  La planilla lista los SKU con saldo; los demás se agregan a mano si aparecen.
- **Seriales:** valida solo un serial `available` en este depósito. Cualquier otro
  serial nuestro (asignado, entregado, devuelto, en tránsito, otro depósito) es
  alerta con su estado.
- **Link:** un token por conteo. La pantalla del link es **a ciegas**: muestra SKU,
  nombre, Contado y el avance de seriales, nunca Nosotros ni Andreani. La comparación
  se ve solo en el admin.
- **Quién contó:** nombre tipeado una vez por dispositivo al abrir el link; se guarda
  en cada fila y lectura.

### Ajustes hechos al construir (2/1)

- **Muestra:** el top 7 se arma sin los modelos de 20 unidades o menos (ya se escanean
  enteros) y el peso mínimo es 4%, no 5%. Con el stock real, la regla original dejaba
  afuera Nubia Air y A18. Hoy da 10 modelos de hasta 60 y 12 modelos chicos: 664
  seriales.
- **Kits de seguridad (KS-\*):** entran como accesorios. Están físicamente en Andreani.
- **Lectura vieja:** más de 5 días antes de la foto. Una del 31/12 vale para el 4/1.
- **Filas solo de Andreani:** un SKU que Andreani informa con disponible y nosotros no
  tenemos entra con Nosotros = 0.
- **Lectura de accesorios:** `wh_stock_readings` no mide accesorios ni kits; esa
  columna se carga a mano o pegada.
- **Explicación:** se puede completar con el conteo cerrado. Lo demás, no.
- **Permisos de las tablas:** el rol se lee de `app_metadata`.

### Cierre

El admin cierra el conteo: queda de solo lectura, con resumen por negocio (unidades
Nosotros / Andreani / Contado, filas con diferencia, filas sin contar, seriales
validados, alertas y no reconocidos). No se puede cerrar con filas sin contar salvo
confirmación explícita. Exportar a Excel el detalle.

### Datos (Supabase)

- `conteos_inventario`: planilla (andreani / locales), estado (abierto / cerrado), token, cuándo se sacó la
  foto, quién cerró y cuándo.
- `conteos_inventario_lineas`: conteo, depósito (andreani / go / genesio), negocio,
  tipo (celular / accesorio / gomarket), SKU, modelo, nombre, nosotros, andreani y su
  origen, contado, explicación, objetivo de seriales, quién y cuándo.
- `conteos_inventario_seriales`: conteo, código leído, resultado (validado / no
  reconocido / alerta), SKU, modelo, motivo, cuándo. Único por conteo y código.

### Pruebas

Lógica pura con vitest: armado de la planilla y subtotales por modelo, cálculo del
objetivo de muestra, clasificación de una lectura (los tres resultados, repetidos,
IMEI 2), sugerencias de explicación, parseo del pegado de Andreani.

### Queda a criterio de quien construye

Nombres de archivos y componentes, forma exacta de las consultas, si la validación de
seriales consulta la réplica en vivo o contra una copia tomada con la foto, detalle
visual siguiendo las pantallas existentes.

## Etapa 2 (martes 5/1): Ajustes y pase a contabilidad

Se diseña en detalle el martes, con el conteo ya hecho. **El cierre es al 31/12/2026,
fin del período fiscal:** todo lo que sigue se expresa a esa fecha. Lo que tiene que informar a
contabilidad, como punto de partida:

1. **Existencia física contada** al día del conteo, por depósito, negocio y categoría:
   unidades y valor al costo de la última compra sin IVA (mismo criterio del pase
   actual).
2. **Ajuste de fecha al cierre del 31/12:** contado + salidas − entradas entre el
   cierre y el conteo. En Andreani es cero por el congelamiento; en Go y Genesio hay
   que reconstruirlo.
3. **Compras en tránsito con factura del proveedor:** proveedor, factura, pedido,
   unidades, valor. Incluye el pedido de BGH del segundo depósito de Andreani y los
   celulares en tránsito a Andreani. Ya existe con tilde manual en el pase actual; se reusa, sin
   duplicar lo ya contado.
4. **Devueltos y fallados sin reingresar:** línea aparte, valuada.
5. **Vendido sin facturar:** lo que está físicamente en el depósito ya entra por el
   conteo; la línea actual se ajusta para no sumarlo dos veces.
6. **Diferencias de inventario:** faltantes y sobrantes por depósito, en unidades y
   valor, cada una con su explicación. Las no explicadas son el ajuste contable
   (merma) o el reclamo al depósito (Andreani / Genesio).
7. **Resultado de la muestra de seriales** y acta firmada.
9. **Control documental de GOmarket:** por SKU, comprado según facturas de proveedor
   − facturado y despachado a clientes, contra el saldo y contra lo contado. Es el
   único respaldo que no depende de los avisos de Andreani.
8. **Correcciones a pedir en el sistema de GOcelular** para que «Nosotros» quede igual
   a lo contado.

En esa etapa también se retiran la pestaña «Control de Inventario» de Gestión y la
pestaña «Control Stock» de Envíos.
