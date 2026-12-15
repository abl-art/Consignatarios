'use server'

import { getPool } from '@/lib/db-pool'
import { createAdminClient } from '@/lib/supabase/admin'
import { evaluarIngreso, ingresosGomarket, necesitaSyncIngreso, type IngresoProducto, type LoteGomarket } from '@/lib/ingreso-stock'
import type { Pedido } from '@/lib/actions/compras'

interface IngresoRow {
  purchase_reference: string
  imeis_totales: string
  imeis_ingresados: string
  fecha_devices: Date | null
  detalle_devices: { clave: string; ingresadas: number; totales: number }[] | null
  addons_totales: string | null
  addons_ingresados: string | null
  fecha_addons: Date | null
  detalle_addons: { clave: string; ingresadas: number; totales: number }[] | null
}

// Cruza los pedidos informados a GOcelular contra su DB: los IMEIs del intake que ya
// aparecen en inventory_items (celulares) y las cantidades recibidas por Andreani en
// inventory_intake_addon_items (accesorios). Cuando el ingreso esta completo marca el
// pedido como recibido e ingresado al stock con la fecha real del deposito; si es
// parcial guarda el progreso para mostrarlo en el gestor. Incluye los pedidos marcados
// a mano como ingresados mientras el deposito no lo confirme (ver necesitaSyncIngreso):
// el marcado manual puede adelantarse al ingreso real y la fecha del deposito lo corrige.
// Best-effort al cargar la pagina, como syncKitsGocelular: cualquier error se loguea y
// no rompe la carga.
export async function sincronizarIngresosGocelular(): Promise<void> {
  try {
    const supabase = createAdminClient()
    const { data } = await supabase.from('flujo_config').select('key, value').like('key', 'pedido_%')
    if (!data) return

    const pendientes: Pedido[] = []
    for (const row of data) {
      try {
        const p = JSON.parse(row.value) as Pedido
        if (necesitaSyncIngreso(p)) pendientes.push(p)
      } catch {
        // JSON invalido: lo ignoramos aca, no es responsabilidad de este sync
      }
    }
    if (pendientes.length === 0) return

    const pool = getPool()
    if (!pool) return
    const client = await pool.connect()
    let rows: IngresoRow[]
    let lotesGomarket: LoteGomarket[] = []
    try {
      // GOmarket: sus compras no tienen purchase_intake, son lotes commerce (ver
      // ingresosGomarket). Si esta lectura falla, el cruce de GOcelular sigue igual.
      try {
        const refs = pendientes.map(p => p.gocelular?.purchaseReference ?? p.id)
        const gm = await client.query<{ external_ref: string; sku: string; quantity: number; received_quantity: number | null; deposito: string | null; recibido_at: Date | null }>(
          `SELECT l.external_ref, s.sku, l.quantity, l.received_quantity, loc.kind::text AS deposito,
                  CASE WHEN i.status::text IN ('received', 'received_with_shortfall') THEN i.updated_at END AS recibido_at
           FROM commerce_inventory_lots l
           JOIN commerce_skus s ON s.id = l.sku_id
           LEFT JOIN commerce_inventory_locations loc ON loc.id = l.location_id
           LEFT JOIN commerce_inbound_shipments i ON i.id = l.inbound_shipment_id
           WHERE split_part(l.external_ref, ':', 1) = ANY($1)`,
          [refs]
        )
        lotesGomarket = gm.rows.map(r => ({
          externalRef: r.external_ref, sku: r.sku, quantity: Number(r.quantity),
          receivedQuantity: r.received_quantity === null ? null : Number(r.received_quantity),
          deposito: r.deposito, recibidoAt: r.recibido_at ? r.recibido_at.toISOString() : null,
        }))
      } catch (e) {
        console.error('sincronizarIngresosGocelular: lotes de GOmarket:', e instanceof Error ? e.message : e)
      }

      const res = await client.query<IngresoRow>(
        `SELECT pi.purchase_reference,
                COALESCE(d.total, 0) AS imeis_totales,
                COALESCE(d.ingresados, 0) AS imeis_ingresados,
                d.ultimo AS fecha_devices,
                d.detalle AS detalle_devices,
                a.total AS addons_totales,
                a.ingresados AS addons_ingresados,
                a.ultimo AS fecha_addons,
                a.detalle AS detalle_addons
         FROM purchase_intakes pi
         LEFT JOIN LATERAL (
           -- Ingresado = la fila existe y ya no esta en transito: GOcelular crea los items
           -- como in_transit_andreani al confirmar la compra y los pasa a andreani_wh (con
           -- andreani_received_at) recien cuando Andreani los recibe; destino local nace en 'local'.
           -- Se agrupa por modelo (alias de la linea → device_models.name) para poder
           -- descontar ingresos PARCIALES por producto en el "en tránsito" del stock.
           SELECT sum(t.total) AS total,
                  sum(t.ingresados) AS ingresados,
                  max(t.ultimo) AS ultimo,
                  jsonb_agg(jsonb_build_object('clave', t.nombre, 'ingresadas', t.ingresados, 'totales', t.total)) AS detalle
           FROM (
             SELECT COALESCE(dm.name, x.sku) AS nombre,
                    count(*) AS total,
                    count(inv.imei) FILTER (WHERE inv.physical_location IS DISTINCT FROM 'in_transit_andreani') AS ingresados,
                    max(COALESCE(inv.andreani_received_at, inv.created_at))
                      FILTER (WHERE inv.physical_location IS DISTINCT FROM 'in_transit_andreani') AS ultimo
             FROM (
               -- Las tablets se identifican por numero de serie (l->'serials'), que GOcelular
               -- guarda en la MISMA columna imei de inventory_items — el join sirve para ambos
               SELECT l->>'sku' AS sku,
                      jsonb_array_elements_text(
                        COALESCE(l->'imeis', '[]'::jsonb) || COALESCE(l->'serials', '[]'::jsonb)
                      ) AS imei
               FROM jsonb_array_elements(pi.source_payload->'lines') l
             ) x
             LEFT JOIN inventory_items inv ON inv.imei = x.imei
             LEFT JOIN device_model_skus dms ON dms.sku = x.sku
             LEFT JOIN device_models dm ON dm.model_code = dms.model_code
             GROUP BY 1
           ) t
         ) d ON true
         LEFT JOIN LATERAL (
           SELECT sum(ai.quantity) AS total,
                  sum(LEAST(ai.received_quantity, ai.quantity)) AS ingresados,
                  max(ai.received_at) AS ultimo,
                  jsonb_agg(jsonb_build_object('clave', COALESCE(sp.sku, ai.addon_product_id::text),
                                               'ingresadas', LEAST(ai.received_quantity, ai.quantity),
                                               'totales', ai.quantity)) AS detalle
           FROM inventory_intake_addon_items ai
           LEFT JOIN store_products sp ON sp.id = ai.addon_product_id
           WHERE ai.batch_id = pi.addon_batch_id
         ) a ON true
         WHERE pi.purchase_reference = ANY($1)
         ORDER BY pi.created_at DESC`,
        // purchaseReference pisa al id cuando la compra vive en GOcelular con otra
        // referencia (ej. ingresada por ellos como NP-...-SERIALES)
        [pendientes.map(p => p.gocelular?.purchaseReference ?? p.id)]
      )
      rows = res.rows
    } finally {
      client.release()
    }

    // Con intakes duplicados por referencia (no deberia pasar) gana el mas reciente
    const porRef = new Map<string, IngresoRow>()
    for (const r of rows) {
      if (!porRef.has(r.purchase_reference)) porRef.set(r.purchase_reference, r)
    }

    const porRefGomarket = ingresosGomarket(lotesGomarket)

    for (const pedido of pendientes) {
      const ref = pedido.gocelular?.purchaseReference ?? pedido.id
      const r = porRef.get(ref)
      const gm = r ? undefined : porRefGomarket.get(ref)
      if (!r && !gm) continue

      const ev = evaluarIngreso(r
        ? {
            imeisTotales: Number(r.imeis_totales),
            imeisIngresados: Number(r.imeis_ingresados),
            addonsTotales: Number(r.addons_totales ?? 0),
            addonsIngresados: Number(r.addons_ingresados ?? 0),
          }
        : { imeisTotales: 0, imeisIngresados: 0, addonsTotales: gm!.totales, addonsIngresados: gm!.ingresadas })

      // Detalle por producto para descontar parciales del "en tránsito"; los
      // numeros de jsonb llegan como number, pero se normaliza por las dudas
      const ingresoPorProducto: IngresoProducto[] = r
        ? [
            ...(r.detalle_devices ?? []).map(e => ({ clave: e.clave, tipo: 'device' as const, ingresadas: Number(e.ingresadas), totales: Number(e.totales) })),
            ...(r.detalle_addons ?? []).map(e => ({ clave: e.clave, tipo: 'addon' as const, ingresadas: Number(e.ingresadas), totales: Number(e.totales) })),
          ]
        : gm!.detalle

      const g = pedido.gocelular!
      const progresoCambio =
        g.unidadesIngresadas !== ev.unidadesIngresadas ||
        g.unidadesTotales !== ev.unidadesTotales ||
        JSON.stringify(g.ingresoPorProducto ?? []) !== JSON.stringify(ingresoPorProducto)
      if (!ev.completo && !progresoCambio) continue

      g.unidadesIngresadas = ev.unidadesIngresadas
      g.unidadesTotales = ev.unidadesTotales
      g.ingresoPorProducto = ingresoPorProducto
      if (ev.completo) {
        const fechas = r
          ? [r.fecha_devices, r.fecha_addons].filter((f): f is Date => f != null)
          : gm!.ultimo ? [new Date(gm!.ultimo)] : []
        const fecha = fechas.length > 0
          ? new Date(Math.max(...fechas.map(f => f.getTime()))).toISOString()
          : new Date().toISOString()
        g.ingresoDetectadoAt = fecha
        if (!pedido.entregadoAt) pedido.entregadoAt = fecha
        pedido.ingresoStockAt = fecha
      }

      // Upsert directo sin revalidatePath: este sync corre durante el render de la
      // pagina del gestor (force-dynamic), que ya lee los pedidos despues del sync
      const { error } = await supabase.from('flujo_config').upsert({
        key: `pedido_${pedido.id}`,
        value: JSON.stringify(pedido),
        updated_at: new Date().toISOString(),
      })
      if (error) console.error(`sincronizarIngresosGocelular: fallo el upsert de pedido_${pedido.id}`, error)
    }
  } catch (e) {
    console.error('sincronizarIngresosGocelular:', e)
  }
}
