import type { PoolClient } from 'pg'
import { getPool } from '@/lib/db-pool'
import type { RecepcionAccesorio } from '@/lib/existencia-final'

// Consultas de la existencia final contra la base de GOcelular. Todas reconstruyen
// el stock AL CORTE con los movimientos, así el reporte da lo mismo cuando se mire.

export interface DatosExistencia {
  gomarket: { sku: string; nombre: string; unidades: number; costo: number | null }[]
  accesorios: { sku: string; nombre: string; unidades: number }[]
  /** Celulares/tablets pagos, con equipo asignado y sin factura al corte */
  sinFacturar: { modelo: string; unidades: number }[]
}

// Solo movimientos físicos: reserve/release/commit son reservas de carrito.
// in_transit queda afuera: el tránsito se elige a mano en la pantalla.
const SQL_GOMARKET = `
  SELECT s.sku, p.name AS nombre, SUM(m.quantity)::int AS unidades,
         (SELECT l.unit_cost FROM commerce_inventory_lots l
          WHERE l.sku_id = s.id AND l.unit_cost > 0 AND l.created_at <= $1
          ORDER BY l.created_at DESC LIMIT 1)::float AS costo
  FROM commerce_inventory_movements m
  JOIN commerce_skus s ON s.id = m.sku_id
  JOIN commerce_products p ON p.id = s.product_id
  WHERE m.created_at <= $1
    AND m.disposition::text <> 'in_transit'
    AND m.kind::text NOT IN ('reserve', 'release', 'commit')
  GROUP BY s.id, s.sku, p.name
  HAVING SUM(m.quantity) > 0
  ORDER BY p.name`

// Los kits de seguridad tienen su propio cierre (stock_cierre_mensual)
const SQL_ACCESORIOS = `
  SELECT COALESCE(p.sku, p.id::text) AS sku, p.display_name AS nombre, SUM(m.delta)::int AS unidades
  FROM addon_stock_movements m
  JOIN store_products p ON p.id = m.product_id
  WHERE m.created_at <= $1
    AND m.location::text <> 'in_transit_andreani'
    AND COALESCE(p.sku, '') NOT LIKE 'KS-%'
  GROUP BY p.id, p.sku, p.display_name
  HAVING SUM(m.delta) > 0
  ORDER BY p.display_name`

// La planilla de celulares cuenta los 'available'. Una orden paga SIN equipo
// asignado todavía está ahí adentro: acá solo van las que ya tenían equipo asignado
// al generarla ($2), que son las que la planilla no ve. Ventana de 60 días porque
// hasta julio 2026 se facturaba por cuota y esas ventas no tienen factura del equipo.
const SQL_SIN_FACTURAR = `
  SELECT COALESCE(dm.name, ii.model_code) AS modelo, COUNT(*)::int AS unidades
  FROM inventory_items ii
  JOIN store_orders o ON o.gocuotas_order_id = ii.assigned_to_order_id
  LEFT JOIN device_models dm ON dm.model_code = ii.model_code
  WHERE ii.assigned_at <= $2
    AND o.paid_at <= $1
    AND o.paid_at > $1::timestamptz - interval '60 days'
    AND (o.cancelled_at IS NULL OR o.cancelled_at > $1)
    AND NOT EXISTS (
      SELECT 1 FROM invoices v
      WHERE v.gocuotas_order_id = ii.assigned_to_order_id
        AND v.invoice_scope IN ('device', 'order')
        AND v.type::text LIKE 'factura%'
        AND v.authorized_at <= $1)
  GROUP BY 1
  ORDER BY 1`

/** `planillaAt`: cuándo se generó la planilla de celulares; sin planilla no hay contra qué completar. */
export async function fetchDatosExistencia(corte: string, planillaAt: string | null): Promise<DatosExistencia | null> {
  const pool = getPool()
  if (!pool) return null
  let client: PoolClient | undefined
  try {
    client = await pool.connect()
    const gomarket = await client.query<DatosExistencia['gomarket'][number]>(SQL_GOMARKET, [corte])
    const accesorios = await client.query<DatosExistencia['accesorios'][number]>(SQL_ACCESORIOS, [corte])
    const sinFacturar = planillaAt
      ? (await client.query<DatosExistencia['sinFacturar'][number]>(SQL_SIN_FACTURAR, [corte, planillaAt])).rows
      : []
    return { gomarket: gomarket.rows, accesorios: accesorios.rows, sinFacturar }
  } catch (e) {
    console.error('fetchDatosExistencia:', e instanceof Error ? e.message : e)
    return null
  } finally {
    client?.release()
  }
}

export interface YaContados {
  /** Referencias de compra con equipos que la planilla ya cuenta (los cuenta aunque sigan en tránsito) */
  enPlanilla: Set<string>
  recepciones: RecepcionAccesorio[]
}

/** Qué compras ya están dentro de las otras líneas; null si no se pudo consultar. */
export async function fetchYaContados(refs: string[], corte: string, planillaAt: string | null): Promise<YaContados | null> {
  const pool = getPool()
  if (!pool) return null
  let client: PoolClient | undefined
  try {
    client = await pool.connect()
    const equipos = planillaAt && refs.length > 0
      ? (await client.query<{ ref: string }>(
          `SELECT DISTINCT x.ref
           FROM (
             SELECT pi.purchase_reference AS ref,
                    jsonb_array_elements_text(COALESCE(l->'imeis', '[]'::jsonb) || COALESCE(l->'serials', '[]'::jsonb)) AS imei
             FROM purchase_intakes pi, jsonb_array_elements(pi.source_payload->'lines') l
             WHERE pi.purchase_reference = ANY($1)
           ) x
           JOIN inventory_items ii ON ii.imei = x.imei
           WHERE ii.created_at <= $2`,
          [refs, planillaAt])).rows
      : []
    const recepciones = await client.query<{ sku: string; cantidad: number; recibido_at: Date }>(
      `SELECT sp.sku, ai.quantity AS cantidad, ai.received_at AS recibido_at
       FROM inventory_intake_addon_items ai
       JOIN store_products sp ON sp.id = ai.addon_product_id
       WHERE sp.sku IS NOT NULL AND ai.received_at <= $1 AND ai.received_quantity >= ai.quantity`,
      [corte])
    return {
      enPlanilla: new Set(equipos.map(e => e.ref)),
      recepciones: recepciones.rows.map(r => ({ sku: r.sku, cantidad: r.cantidad, recibidoAt: r.recibido_at.toISOString() })),
    }
  } catch (e) {
    console.error('fetchYaContados:', e instanceof Error ? e.message : e)
    return null
  } finally {
    client?.release()
  }
}
