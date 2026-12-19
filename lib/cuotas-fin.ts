// ─── Órdenes y cuotas "financieras" unificadas (réplica de GOcelular) ───────
// La réplica guarda las cuotas en DOS juegos de tablas:
//   - gocuotas_orders + gocuotas_installments: GOcelular y terceros.
//   - commerce_orders + commerce_installments: GOmarket (commerce de Pedro,
//     sincronizado desde el 18 dic 2026). Sus órdenes NO están en
//     gocuotas_orders; la cuota se une por commerce_orders.gocuotas_order_id.
// Estos dos fragmentos las presentan con la forma de las tablas gocuotas_*,
// para usarlos en el FROM de las queries de cuotas (estado de cuotas, PD, DPD,
// Vintage, Cosechas):  FROM ${SQL_CUOTAS_CON_ORDEN}   (alias i = cuota, o = orden)
//
// Equivalencias de GOmarket (verificadas contra la base directa de GOcuotas el
// 18 dic 2026: 511 órdenes vigentes, 4.455 cuotas, $116.054.157,28, diferencia 0):
//   - order_delivered_at = commerce_orders.paid_at (coincide con delivered_at).
//   - order_discarded_at = última baja de cuota cuando la orden no tiene
//     ninguna cuota viva (coincide con discarded_at). commerce_orders no trae
//     la baja a nivel orden.
//   - client_id / store_id = los del storefront (commerce_storefronts).
//   - user_id = NULL: commerce no trae el usuario de GOcuotas, así que los
//     filtros por segmento de clientes no alcanzan a GOmarket.
// Una orden de commerce sin cuotas sincronizadas todavía no aparece.
//
// Cada fila lleva su `fuente` y la unión cuota↔orden la exige igual: si algún
// día la réplica también carga GOmarket en las tablas gocuotas_*, esas filas
// quedan afuera (la rama gocuotas excluye su client) y nada se duplica.
// Las ramas son SELECT simples a propósito: con un anti-join adentro Postgres
// no baja el filtro por orden y la consulta de GOmarket pasaba de 0,1 a 10 s.
// NO usar en queries de VENTAS: esas cuentan GOmarket desde commerce_orders.

import { CLIENT_ID_GOMARKET } from '@/lib/client-ids'

const SQL_ORDENES_FIN = `(
  SELECT g.order_id::text AS order_id, g.client_id::text AS client_id, g.store_id::text AS store_id,
         g.user_id::text AS user_id, g.order_created_at, g.order_delivered_at, g.order_discarded_at,
         'gocuotas'::text AS fuente
  FROM gocuotas_orders g
  WHERE g.client_id::text IS DISTINCT FROM '${CLIENT_ID_GOMARKET}'
  UNION ALL
  SELECT co.gocuotas_order_id::text, sf.gocuotas_client_id::text, sf.gocuotas_store_id::text,
         NULL::text, co.created_at, co.paid_at, cu.descartada_at, 'commerce'::text
  FROM commerce_orders co
  JOIN commerce_storefronts sf ON sf.id = co.storefront_id
  JOIN (
    SELECT order_id::text AS order_id,
           CASE WHEN COUNT(*) FILTER (WHERE installment_discarded_at IS NULL) = 0
                THEN MAX(installment_discarded_at) END AS descartada_at
    FROM commerce_installments
    GROUP BY 1
  ) cu ON cu.order_id = co.gocuotas_order_id::text
  WHERE co.gocuotas_order_id IS NOT NULL
)`

const SQL_CUOTAS_FIN = `(
  SELECT gi.order_id::text AS order_id, gi.installment_number, gi.installment_due_at,
         gi.installment_collected_at, gi.installment_discarded_at, gi.installment_amount,
         'gocuotas'::text AS fuente
  FROM gocuotas_installments gi
  UNION ALL
  SELECT ci.order_id::text, ci.installment_number, ci.installment_due_at,
         ci.installment_collected_at, ci.installment_discarded_at, ci.installment_amount,
         'commerce'::text
  FROM commerce_installments ci
)`

/** Solo órdenes (alias `o`), para queries que no miran cuotas. */
export const SQL_ORDENES_FIN_O = `${SQL_ORDENES_FIN} o`

/** Cuotas (alias `i`) unidas a su orden (alias `o`). Va después de FROM. */
export const SQL_CUOTAS_CON_ORDEN = `${SQL_CUOTAS_FIN} i
  JOIN ${SQL_ORDENES_FIN} o ON o.order_id = i.order_id AND o.fuente = i.fuente`
