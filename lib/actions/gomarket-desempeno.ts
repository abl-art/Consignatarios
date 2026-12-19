'use server'

// Desempeño de la tienda GOmarket: pedidos de commerce_orders (storefront
// go-market) por día argentino de inicio. Lógica en lib/gomarket-desempeno.ts.

import { getPool } from '@/lib/db-pool'
import { sqlDiaAr } from '@/lib/fecha-ar'
import {
  DESEMPENO_GOMARKET_VACIO,
  armarDesempenoGomarket,
  rangoValido,
  type DesempenoGomarket,
  type DiaGomarket,
  type ProductoGomarket,
} from '@/lib/gomarket-desempeno'

export type ResultadoDesempenoGomarket = { ok: true; data: DesempenoGomarket } | { ok: false; error: string; data: DesempenoGomarket }

const TZ = `'America/Argentina/Buenos_Aires'`
// Pedidos de GOmarket iniciados entre dos días argentinos ($1 y $2, inclusive)
const DESDE_ORDENES = `
  FROM commerce_orders o
  JOIN commerce_storefronts sf ON sf.id = o.storefront_id AND sf.slug = 'go-market'
  WHERE o.created_at >= ($1::date::timestamp AT TIME ZONE ${TZ})
    AND o.created_at < (($2::date + 1)::timestamp AT TIME ZONE ${TZ})`
// Misma regla que las ventas GOmarket del Dashboard (lib/gocelular.ts)
const PAGADO = `o.paid_at IS NOT NULL`
const ANULADO = `o.status IN ('cancelled', 'returned', 'payment_expired')`

export async function fetchDesempenoGomarket(desde: string, hasta: string): Promise<ResultadoDesempenoGomarket> {
  const falla = (error: string): ResultadoDesempenoGomarket => ({ ok: false, error, data: DESEMPENO_GOMARKET_VACIO })
  if (!rangoValido(desde, hasta)) return falla('Elegí un período de hasta un año, con la fecha de inicio antes que la de fin.')
  const pool = getPool()
  if (!pool) return falla('No hay conexión configurada con GOmarket.')

  try {
    const n = (v: string | null) => Number(v ?? 0)
    const [dias, clientes, productos] = await Promise.all([
      pool.query<Record<string, string>>(
        `SELECT to_char(${sqlDiaAr('o.created_at')}, 'YYYY-MM-DD') AS fecha,
           COUNT(*) AS iniciados,
           COUNT(*) FILTER (WHERE ${PAGADO}) AS pagados,
           COUNT(*) FILTER (WHERE ${PAGADO} AND ${ANULADO}) AS anulados,
           COUNT(*) FILTER (WHERE ${PAGADO} AND o.status = 'fulfilled') AS entregados,
           COUNT(*) FILTER (WHERE ${PAGADO} AND o.status = 'paid_on_hold') AS en_espera,
           COUNT(*) FILTER (WHERE ${PAGADO} AND o.status = 'fulfilling') AS en_curso,
           COUNT(*) FILTER (WHERE ${PAGADO} AND o.status = 'requires_attention') AS atencion,
           COALESCE(SUM(o.total) FILTER (WHERE ${PAGADO} AND NOT ${ANULADO}), 0) AS facturacion
         ${DESDE_ORDENES}
         GROUP BY 1`,
        [desde, hasta],
      ),
      pool.query<{ clientes: string; pagaron: string }>(
        `SELECT COUNT(DISTINCT o.customer_dni) AS clientes,
           COUNT(DISTINCT o.customer_dni) FILTER (WHERE ${PAGADO}) AS pagaron
         ${DESDE_ORDENES}`,
        [desde, hasta],
      ),
      pool.query<{ sku: string; nombre: string; unidades: string; monto: string }>(
        `SELECT i.sku_code AS sku, MAX(i.title) AS nombre, SUM(i.quantity) AS unidades, SUM(i.line_total) AS monto
         FROM commerce_order_items i
         JOIN (SELECT o.id ${DESDE_ORDENES} AND ${PAGADO} AND NOT ${ANULADO}) v ON v.id = i.order_id
         GROUP BY i.sku_code
         ORDER BY SUM(i.quantity) DESC, SUM(i.line_total) DESC
         LIMIT 15`,
        [desde, hasta],
      ),
    ])

    const filasDia: DiaGomarket[] = dias.rows.map(r => ({
      fecha: r.fecha,
      iniciados: n(r.iniciados),
      pagados: n(r.pagados),
      anulados: n(r.anulados),
      entregados: n(r.entregados),
      enEspera: n(r.en_espera),
      enCurso: n(r.en_curso),
      atencion: n(r.atencion),
      facturacion: n(r.facturacion),
    }))
    const filasProd: ProductoGomarket[] = productos.rows.map(r => ({ sku: r.sku, nombre: r.nombre, unidades: n(r.unidades), monto: n(r.monto) }))
    const c = clientes.rows[0]
    return { ok: true, data: armarDesempenoGomarket(filasDia, { clientes: n(c?.clientes ?? null), clientesPagaron: n(c?.pagaron ?? null) }, filasProd) }
  } catch (e) {
    console.error('[desempeno-gm]', e instanceof Error ? e.message : 'error')
    return falla('No se pudieron leer los pedidos de GOmarket. Probá de nuevo en un momento.')
  }
}
