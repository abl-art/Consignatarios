import type { PedidoLocalRaw } from '@/lib/despachos-locales'
import { unstable_cache } from 'next/cache'
import { getPool, getGocuotasPool } from './db-pool'
import { conReintento } from './reintento-conexion'
import type { VentaMensualDim, PuntoMensual } from './proyeccion-ventas'
import { CLIENT_IDS_PROPIOS, CLIENT_ID_GOMARKET, SQL_IDS_TODOS, SQL_IDS_PROPIOS, SQL_IDS_NUESTROS, SQL_SIN_GOMARKET, esTercero as esTerceroClient, CLIENTES_TODOS, sqlCondicionClientes, type FiltroClientes } from './client-ids'
import { sqlDiaAr, sqlMesAr, sqlDesdeUtc, sqlInicioMesAr, SQL_HOY_AR, hoyArgentina } from './fecha-ar'
import type { OrdenDeDni } from './arrepentimientos'
import type { VentaAsegurable } from './seguros'

export { CLIENT_IDS_PROPIOS }

// ---------------------------------------------------------------------------
// Cache de lecturas analíticas (audit de performance, novedad de Pedro
// 31/10/2026): un TTL por familia según cuán fresco necesita verse el dato.
// unstable_cache incluye los argumentos en la clave, así que las funciones
// parametrizadas cachean por combinación de args. Un error dentro de la
// función NO se cachea: si GOcelular no responde, el próximo request reintenta.
// ---------------------------------------------------------------------------
const UNA_HORA = 3600
const MEDIA_HORA = 1800
const DIEZ_MIN = 600
const CINCO_MIN = 300

function cachear<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  clave: string,
  segundos: number,
  tags?: string[],
): (...args: A) => Promise<R> {
  // Con reintento: si la renovación falla, unstable_cache sigue sirviendo la copia vieja
  return unstable_cache(conReintento(fn), ['gocelular', clave], { revalidate: segundos, ...(tags && { tags }) })
}

// ---------------------------------------------------------------------------
// Ventas por geografía (solo ventas propias)
// ---------------------------------------------------------------------------

export interface VentasPorProvincia {
  provincia: string
  ordenes: number
}

export interface VentasPorCiudad {
  ciudad: string
  provincia: string
  ordenes: number
}

export interface GeografiaData {
  provincias: VentasPorProvincia[]
  ciudades: VentasPorCiudad[]
  totalOrdenes: number
  retirosSucursal: number
  pctRetiros: number
}

async function fetchVentasGeografiaLive(): Promise<GeografiaData> {
  const empty: GeografiaData = { provincias: [], ciudades: [], totalOrdenes: 0, retirosSucursal: 0, pctRetiros: 0 }
  const pool = getPool()
  if (!pool) return empty

  const client = await pool.connect()
  try {
    const [provRes, cityRes, statsRes] = await Promise.all([
      client.query<{ provincia: string; ordenes: string }>(
        `SELECT UPPER(TRIM(so.shipping_province)) AS provincia, COUNT(*)::text AS ordenes
         FROM store_orders so
         JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
         WHERE go.order_delivered_at IS NOT NULL AND go.order_discarded_at IS NULL
           AND go.client_id::text IN (${SQL_IDS_PROPIOS})
           AND so.shipping_province IS NOT NULL AND TRIM(so.shipping_province) != ''
         GROUP BY 1 ORDER BY COUNT(*) DESC`
      ),
      // Normalizar ciudades: agrupar "CORDOBA - BARRIO" como "CORDOBA"
      client.query<{ ciudad: string; provincia: string; ordenes: string }>(
        `SELECT ciudad, provincia, SUM(qty)::text AS ordenes FROM (
           SELECT
             CASE WHEN UPPER(TRIM(so.shipping_city)) LIKE '%-%'
               THEN UPPER(TRIM(SPLIT_PART(so.shipping_city, '-', 1)))
               ELSE UPPER(TRIM(so.shipping_city))
             END AS ciudad,
             UPPER(TRIM(so.shipping_province)) AS provincia,
             COUNT(*) AS qty
           FROM store_orders so
           JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
           WHERE go.order_delivered_at IS NOT NULL AND go.order_discarded_at IS NULL
             AND go.client_id::text IN (${SQL_IDS_PROPIOS})
             AND so.shipping_city IS NOT NULL AND TRIM(so.shipping_city) != ''
           GROUP BY 1, 2
         ) sub
         GROUP BY 1, 2 ORDER BY SUM(qty) DESC LIMIT 8`
      ),
      // Retiros en sucursal
      client.query<{ total: string; sucursal: string }>(
        `SELECT COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE so.shipping_method::text = 'sucursal')::text AS sucursal
         FROM store_orders so
         JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
         WHERE go.order_delivered_at IS NOT NULL AND go.order_discarded_at IS NULL
           AND go.client_id::text IN (${SQL_IDS_PROPIOS})`
      ),
    ])
    const totalOrdenes = Number(statsRes.rows[0].total)
    const retirosSucursal = Number(statsRes.rows[0].sucursal)
    return {
      provincias: provRes.rows.map(r => ({ provincia: r.provincia, ordenes: Number(r.ordenes) })),
      ciudades: cityRes.rows.map(r => ({ ciudad: r.ciudad, provincia: r.provincia, ordenes: Number(r.ordenes) })),
      totalOrdenes,
      retirosSucursal,
      pctRetiros: totalOrdenes > 0 ? Math.round((retirosSucursal / totalOrdenes) * 1000) / 10 : 0,
    }
  } finally {
    client.release()
  }
}

export interface VentaDiaria {
  store_name: string
  client_id: string
  ventas: number
  monto: number
}

/**
 * Ventas de hoy (día argentino) agrupadas por store_name (para el dashboard admin).
 * Mismo criterio que fetchVentasPorModelo (/inventario, píldora Hoy): órdenes
 * confirmadas y no descartadas, por order_created_at. Si cambia uno, cambia el otro.
 */
export async function fetchVentasHoy(): Promise<VentaDiaria[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ store_name: string; client_id: string; ventas: string; monto: string }>(
      `SELECT go.store_name, go.client_id::text, COUNT(*)::text AS ventas, COALESCE(SUM(CASE WHEN go.total_order_amount > 5000000 THEN go.total_order_amount / 100.0 ELSE go.total_order_amount END), 0)::text AS monto
       FROM gocuotas_orders go
       WHERE go.order_delivered_at IS NOT NULL
         AND go.order_discarded_at IS NULL
         AND ${sqlDiaAr('go.order_created_at')} = ${SQL_HOY_AR}
         AND ${SQL_SIN_GOMARKET('go.client_id::text')} -- GOmarket sale de commerce_orders (evita doble conteo)
       GROUP BY go.store_name, go.client_id
       ORDER BY ventas DESC`
    )
    return res.rows.map((r) => ({
      store_name: r.store_name,
      client_id: r.client_id,
      ventas: Number(r.ventas),
      monto: Number(r.monto),
    }))
  } finally {
    client.release()
  }
}

/**
 * Ventas de los últimos 30 días calendario cerrados (sin contar hoy),
 * agrupadas por store_name. Misma base que fetchVentasHoy para que los promedios sean comparables con el día.
 */
async function fetchVentasUlt30dLive(): Promise<VentaDiaria[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ store_name: string; client_id: string; ventas: string; monto: string }>(
      `SELECT go.store_name, go.client_id::text, COUNT(*)::text AS ventas, COALESCE(SUM(CASE WHEN go.total_order_amount > 5000000 THEN go.total_order_amount / 100.0 ELSE go.total_order_amount END), 0)::text AS monto
       FROM gocuotas_orders go
       WHERE go.order_delivered_at IS NOT NULL
         AND go.order_discarded_at IS NULL
         AND ${sqlDiaAr('go.order_created_at')} >= ${SQL_HOY_AR} - 30
         AND ${sqlDiaAr('go.order_created_at')} < ${SQL_HOY_AR}
         AND ${SQL_SIN_GOMARKET('go.client_id::text')} -- GOmarket sale de commerce_orders (evita doble conteo)
       GROUP BY go.store_name, go.client_id`
    )
    return res.rows.map((r) => ({
      store_name: r.store_name,
      client_id: r.client_id,
      ventas: Number(r.ventas),
      monto: Number(r.monto),
    }))
  } finally {
    client.release()
  }
}

export interface VentasGomarket {
  hoy: { ventas: number; monto: number }
  total30d: { ventas: number; monto: number }
}

// Ventas GOmarket desde commerce_orders (su tabla de órdenes propia). Una sola
// pasada con FILTER: cifras de hoy + acumulado 30 días. Venta = orden PAGA y no
// anulada (paid_at marca el momento de la venta). OJO: `total` se asume en PESOS
// — verificar con la primera venta real (hoy la tabla está vacía, GOmarket no
// arrancó). Si viniera en centavos, dividir por 100 acá.
async function fetchVentasGomarketLive(): Promise<VentasGomarket> {
  const pool = getPool()
  const vacio = { hoy: { ventas: 0, monto: 0 }, total30d: { ventas: 0, monto: 0 } }
  if (!pool) return vacio
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ hoy_v: string; hoy_m: string; d30_v: string; d30_m: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE ${sqlDiaAr('paid_at')} = ${SQL_HOY_AR})::text AS hoy_v,
         COALESCE(SUM(total) FILTER (WHERE ${sqlDiaAr('paid_at')} = ${SQL_HOY_AR}), 0)::text AS hoy_m,
         COUNT(*) FILTER (WHERE ${sqlDiaAr('paid_at')} >= ${SQL_HOY_AR} - 30 AND ${sqlDiaAr('paid_at')} < ${SQL_HOY_AR})::text AS d30_v,
         COALESCE(SUM(total) FILTER (WHERE ${sqlDiaAr('paid_at')} >= ${SQL_HOY_AR} - 30 AND ${sqlDiaAr('paid_at')} < ${SQL_HOY_AR}), 0)::text AS d30_m
       FROM commerce_orders
       WHERE paid_at IS NOT NULL AND status NOT IN ('cancelled', 'returned', 'payment_expired')`
    )
    const r = rows[0]
    return {
      hoy: { ventas: Number(r.hoy_v), monto: Number(r.hoy_m) },
      total30d: { ventas: Number(r.d30_v), monto: Number(r.d30_m) },
    }
  } finally {
    client.release()
  }
}

export interface VentaGomarketProducto {
  fecha: string
  producto: string
  ventas: number
  monto: number
}

// Ventas GOmarket por producto y día (commerce_order_items de órdenes pagas no
// anuladas), fechas en hora ART. GOmarket vende desde dic 2026: se trae todo el
// historial y el gráfico de /inventario filtra el rango en el cliente.
async function fetchVentasGomarketPorProductoLive(): Promise<VentaGomarketProducto[]> {
  const pool = getPool()
  if (!pool) return []
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ fecha: string; producto: string; ventas: string; monto: string }>(
      `SELECT to_char(o.paid_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS fecha,
              i.title AS producto,
              SUM(i.quantity)::text AS ventas,
              SUM(i.line_total)::text AS monto
       FROM commerce_orders o
       JOIN commerce_order_items i ON i.order_id = o.id
       WHERE o.paid_at IS NOT NULL AND o.status NOT IN ('cancelled', 'returned', 'payment_expired')
       GROUP BY 1, 2
       ORDER BY 1`
    )
    return rows.map(r => ({ fecha: r.fecha, producto: r.producto, ventas: Number(r.ventas), monto: Number(r.monto) }))
  } finally {
    client.release()
  }
}

export interface OrdenesGomarketDia {
  fecha: string
  ordenes: number
}

// Órdenes GOmarket por día argentino. Una orden puede llevar varios productos:
// esto es lo que compara contra "Ventas del día" (la serie por producto cuenta unidades).
export async function fetchOrdenesGomarketPorDia(): Promise<OrdenesGomarketDia[]> {
  const pool = getPool()
  if (!pool) return []
  const { rows } = await pool.query<{ fecha: string; ordenes: string }>(
    `SELECT ${sqlDiaAr('paid_at')}::text AS fecha, COUNT(*)::text AS ordenes
     FROM commerce_orders
     WHERE paid_at IS NOT NULL AND status NOT IN ('cancelled', 'returned', 'payment_expired')
     GROUP BY 1`
  )
  return rows.map(r => ({ fecha: r.fecha, ordenes: Number(r.ordenes) }))
}

import { armarAsns, armarAsnsGomarket, unirAsns, type AsnResumen } from './asn'
import { armarPedidosGomarket, type PedidoGomarket, type PedidoGomarketRaw } from './envios-gomarket'
import { armarAlertasEnvios, type AlertaEnvio, type AlertaEnvioRaw } from './alertas-envios'
import { armarComprasMismoDia, type CasoMismoDia, type StoreMismoDia } from './compras-mismo-dia'
import { armarRescates, type Rescate, type RescateRaw, type SeguimientoRescate } from './rescates'
import { armarDemoras, type DemoraEntrega, type DemoraRaw } from './demoras'
import { armarSiniestros, type SeguimientoSiniestro, type Siniestro, type SiniestroRaw } from './siniestros'
import type { DispositivoStock } from './siniestros-stock'
import { calcularStockAccesorio, calcularStockKit } from './stock-accesorios'
import { normalizarMarca } from './marca'

export type { AsnResumen, AlertaEnvio, Rescate, Siniestro }

/**
 * Pedidos a Andreani que necesitan intervención, para la pestaña Alertas de
 * /compras/envios: requires_attention (con la razón del WH) y expedidos sin
 * IMEI asignado (salió mercadería sin registrar qué equipo — stock inflado).
 */
export async function fetchAlertasEnvios(
  ahora: Date = new Date(),
): Promise<{ requierenAtencion: AlertaEnvio[]; expedidosSinImei: AlertaEnvio[] }> {
  const rows = await fetchAlertasEnviosRaw()
  if (!rows) return { requierenAtencion: [], expedidosSinImei: [] }
  return armarAlertasEnvios(rows, ahora)
}

// Solo la query se cachea: `ahora` cambia en cada llamada y rompería la clave
const fetchAlertasEnviosRaw = cachear(async (): Promise<AlertaEnvioRaw[] | null> => {
  const pool = getPool()
  if (!pool) return null

  const client = await pool.connect()
  try {
    const res = await client.query<AlertaEnvioRaw>(
      `SELECT p.estado, so.order_number AS "orderNumber",
              so.customer_name AS "clienteNombre", so.customer_dni AS "clienteDni",
              so.customer_phone AS "clienteTelefono", so.product_name AS producto,
              so.shipping_city AS ciudad, so.shipping_province AS provincia,
              so.paid_at::text AS "paidAt", p.sent_at::text AS "sentAt",
              p.orden_wh AS "ordenWh", p.razon,
              s.tracking_number AS tracking, s.status AS "shipmentStatus",
              s.error_message AS "shipmentError", s.admitted_at::text AS "admittedAt"
       FROM andreani_wh_pedidos p
       JOIN store_orders so ON so.id = p.store_order_id
       LEFT JOIN LATERAL (
         SELECT s.tracking_number, s.status, s.error_message, s.admitted_at
         FROM shipments s
         WHERE s.store_order_id = so.id AND s.type = 'outbound' AND s.status <> 'cancelled'
         ORDER BY s.created_at DESC LIMIT 1
       ) s ON true
       WHERE p.estado IN ('requires_attention', 'expedido')
         AND so.paid_at IS NOT NULL
         AND so.cancelled_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM shipments sh
           WHERE sh.store_order_id = so.id AND sh.type = 'outbound' AND sh.status <> 'cancelled'
             AND (sh.imei IS NOT NULL OR sh.delivered_at IS NOT NULL))
         AND (p.estado <> 'expedido' OR NOT EXISTS (
           -- GOcelular asigna el equipo contra la orden de GOcuotas, no la de la tienda:
           -- con dispositivo vinculado el expedido ya no es alerta
           SELECT 1 FROM inventory_items ii
           WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text))`
    )
    return res.rows
  } finally {
    client.release()
  }
}, 'alertas-envios-raw', CINCO_MIN)

/**
 * Envíos con rescate solicitado a Andreani para la pestaña Rescates de
 * /compras/envios. El rescate no es un envío nuevo: es el pedido de que un
 * outbound sin entregar vuelva al depósito, y se lee de shipments.traces.
 */
export async function fetchRescates(ahora: Date = new Date(), seguimientos: SeguimientoRescate[] = []): Promise<Rescate[]> {
  const rows = await fetchRescatesRaw()
  return armarRescates(rows, ahora, seguimientos)
}

const fetchRescatesRaw = cachear(async (): Promise<RescateRaw[]> => {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<RescateRaw>(
      `SELECT so.order_number AS "orderNumber",
              so.customer_name AS "clienteNombre", so.customer_dni AS "clienteDni",
              so.customer_phone AS "clienteTelefono", so.product_name AS producto,
              so.shipping_city AS ciudad, so.shipping_province AS provincia,
              s.tracking_number AS tracking, s.traces,
              go.order_id::text AS "gocuotasOrderId", go.order_status AS "gocuotasStatus",
              go.order_discarded_at::text AS "gocuotasDiscardedAt"
       FROM shipments s
       JOIN store_orders so ON so.id = s.store_order_id
       LEFT JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
       WHERE s.type = 'outbound'
         AND s.traces @> '[{"evento":"SolicitudDeRescate"}]'`
    )
    return res.rows
  } finally {
    client.release()
  }
}, 'rescates-raw', DIEZ_MIN)

/**
 * Pestaña Demoras de entrega: envíos despachados sin EnvioEntregado cuya orden
 * confirmada (paid_at) superó el umbral de su método (domicilio 7 días,
 * sucursal 14). Solo envíos CON traces: los anteriores a ago 2026 no tienen
 * tracking sincronizado y serían falsos positivos. Siniestros y rescates se
 * filtran acá; los rescates cargados a mano se excluyen en armarDemoras.
 */
export async function fetchDemorasEntrega(
  ahora: Date = new Date(),
  excluirTrackings: Set<string> = new Set()
): Promise<DemoraEntrega[]> {
  const rows = await fetchDemorasRaw()
  return armarDemoras(rows, ahora, excluirTrackings)
}

// La query más cara del 360 contra GOcelular (escanea los traces jsonb de
// todos los envíos): solo las filas crudas se cachean — `ahora` y el set de
// exclusiones cambian por llamada y se aplican en armarDemoras.
const fetchDemorasRaw = cachear(async (): Promise<DemoraRaw[]> => {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<DemoraRaw>(
      `SELECT so.order_number AS "orderNumber",
              so.customer_name AS "clienteNombre", so.customer_dni AS "clienteDni",
              so.customer_phone AS "clienteTelefono", so.product_name AS producto,
              so.shipping_city AS ciudad, so.shipping_province AS provincia,
              so.shipping_method AS metodo, so.paid_at::text AS "confirmadaAt",
              s.created_at::text AS "envioCreadoAt",
              s.tracking_number AS tracking, s.traces,
              d.trustonic_status::text AS "trustonicStatus",
              d.updated_at::text AS "trustonicUpdatedAt",
              go.order_id::text AS "gocuotasOrderId", go.order_status AS "gocuotasStatus",
              go.order_discarded_at::text AS "gocuotasDiscardedAt"
       FROM shipments s
       JOIN store_orders so ON so.id = s.store_order_id
       LEFT JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
       LEFT JOIN devices d ON d.imei = s.imei
       WHERE s.type = 'outbound'
         AND jsonb_array_length(COALESCE(s.traces, '[]'::jsonb)) > 0
         AND NOT s.traces @> '[{"evento":"EnvioEntregado"}]'
         AND NOT s.traces @> '[{"evento":"SolicitudDeRescate"}]'
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(s.traces) t
           WHERE t->>'evento' ILIKE '%siniestr%'
              OR t->>'descripcion' ILIKE '%siniestr%'
              OR t->>'descripcion' ILIKE '%extrav%'
              -- entregas registradas solo en la descripción (Visita → "Entregado")
              OR (t->>'descripcion' ~* 'entregado' AND t->>'descripcion' !~* 'no entregado')
              -- ciclo de rendición: el paquete vuelve al depósito, ya no es demora
              OR t->>'evento' IN ('EnvioRendido', 'InicioCicloDeRendicion', 'EnvioEnInformeDeRendicion'))
         AND so.paid_at IS NOT NULL
         -- Prefiltro (superset): el umbral fino (14 días desde la creación del tracking)
         -- lo aplica armarDemoras; paid_at siempre es anterior, así que esto no recorta de más
         AND so.paid_at < now() - interval '14 days'
         -- Orden anulada en GOcuotas: el envío nunca va a ingresar, no es demora
         AND (go.order_id IS NULL
           OR (go.order_discarded_at IS NULL AND COALESCE(go.order_status, '') NOT IN ('discarded', 'cancel')))
         -- Tracking "API…" = identificador provisorio de la API de Andreani; si la
         -- orden tiene otro envío con tracking real, el API es un duplicado huérfano
         AND NOT (s.tracking_number LIKE 'API%' AND EXISTS (
           SELECT 1 FROM shipments s2
           WHERE s2.store_order_id = s.store_order_id AND s2.id <> s.id
             AND s2.type = 'outbound' AND s2.tracking_number NOT LIKE 'API%'))
         -- Si OTRO envío de la misma orden ya se resolvió (entregado, rendido o en
         -- rescate), este es una etiqueta re-generada muerta: la orden no está demorada
         AND NOT EXISTS (
           SELECT 1 FROM shipments s2
           WHERE s2.store_order_id = s.store_order_id AND s2.id <> s.id
             AND s2.type = 'outbound'
             AND (s2.traces @> '[{"evento":"EnvioEntregado"}]'
               OR s2.traces @> '[{"evento":"SolicitudDeRescate"}]'
               OR EXISTS (
                 SELECT 1 FROM jsonb_array_elements(COALESCE(s2.traces, '[]'::jsonb)) t2
                 WHERE (t2->>'descripcion' ~* 'entregado' AND t2->>'descripcion' !~* 'no entregado')
                    OR t2->>'evento' IN ('EnvioRendido', 'InicioCicloDeRendicion', 'EnvioEnInformeDeRendicion'))))
         -- Entre varios envíos vigentes de la misma orden, mostrar solo el más nuevo
         AND NOT EXISTS (
           SELECT 1 FROM shipments s3
           WHERE s3.store_order_id = s.store_order_id AND s3.id <> s.id
             AND s3.type = 'outbound' AND s3.tracking_number NOT LIKE 'API%'
             AND s3.created_at > s.created_at)`
    )
    return res.rows
  } finally {
    client.release()
  }
}, 'demoras-raw', DIEZ_MIN)

/**
 * Envíos declarados siniestrados/extraviados por Andreani para la pestaña
 * Siniestros de /compras/envios. Se detectan por el evento Siniestro o por
 * descripciones tipo "Siniestrado / Extravío" en shipments.traces, en envíos
 * de cualquier tipo (outbound o return).
 */
const SELECT_SINIESTRO_RAW = `
  SELECT so.order_number AS "orderNumber",
         so.customer_name AS "clienteNombre", so.customer_dni AS "clienteDni",
         so.customer_phone AS "clienteTelefono", so.product_name AS producto,
         so.shipping_city AS ciudad, so.shipping_province AS provincia,
         s.tracking_number AS tracking, s.imei, s.traces,
         s.created_at::text AS "envioAt",
         d.trustonic_status::text AS "trustonicStatus",
         go.order_id::text AS "gocuotasOrderId", go.order_status AS "gocuotasStatus",
         go.order_discarded_at::text AS "gocuotasDiscardedAt"
  FROM shipments s
  JOIN store_orders so ON so.id = s.store_order_id
  LEFT JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
  LEFT JOIN devices d ON d.imei = s.imei`

export async function fetchSiniestros(
  ahora: Date = new Date(),
  seguimientos: SeguimientoSiniestro[] = [],
): Promise<Siniestro[]> {
  const rows = await fetchSiniestrosRaw()
  return armarSiniestros(rows, ahora, seguimientos)
}

const fetchSiniestrosRaw = cachear(async (): Promise<SiniestroRaw[]> => {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<SiniestroRaw>(
      `${SELECT_SINIESTRO_RAW}
       WHERE EXISTS (
         SELECT 1 FROM jsonb_array_elements(s.traces) t
         WHERE t->>'evento' ILIKE '%siniestr%'
            OR t->>'descripcion' ILIKE '%siniestr%'
            OR t->>'descripcion' ILIKE '%extrav%')`
    )
    return res.rows
  } finally {
    client.release()
  }
}, 'siniestros-raw', DIEZ_MIN)

/**
 * Datos completos de envíos por número de tracking, para los siniestros
 * cargados a mano en la pestaña Siniestros.
 */
export async function fetchEnviosPorTracking(trackings: string[]): Promise<SiniestroRaw[]> {
  const pool = getPool()
  if (!pool || trackings.length === 0) return []

  const client = await pool.connect()
  try {
    const res = await client.query<SiniestroRaw>(
      `${SELECT_SINIESTRO_RAW}
       WHERE s.tracking_number = ANY($1)`,
      [trackings]
    )
    return res.rows
  } finally {
    client.release()
  }
}

export interface ProductoStock {
  sku: string
  nombre: string
  tipo: 'celular' | 'accesorio'
}

/**
 * Catálogo completo de productos almacenables (celulares por model_code +
 * accesorios/kits de la tienda) para el desplegable de carga de siniestros de
 * stock. Incluye modelos inactivos: un equipo viejo también puede extraviarse.
 */
async function fetchProductosStockLive(): Promise<ProductoStock[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<ProductoStock>(
      `SELECT dm.model_code AS sku, dm.name AS nombre, 'celular' AS tipo
       FROM device_models dm
       UNION ALL
       SELECT sp.sku, sp.display_name AS nombre, 'accesorio' AS tipo
       FROM store_products sp
       WHERE sp.is_addon = true
         AND (sp.status = 'active' OR sp.sku ILIKE 'KS-%')
         AND sp.display_name NOT ILIKE '%E2E%'
       ORDER BY nombre`
    )
    return res.rows
  } finally {
    client.release()
  }
}

/**
 * Datos del equipo en GOcelular por IMEI, para enriquecer los siniestros de
 * stock cargados con IMEI (ubicación física, status y bloqueo Trustonic).
 */
export async function fetchDispositivosPorImei(imeis: string[]): Promise<DispositivoStock[]> {
  const pool = getPool()
  if (!pool || imeis.length === 0) return []

  const client = await pool.connect()
  try {
    const res = await client.query<DispositivoStock>(
      `SELECT ii.imei,
              COALESCE(dm.name, ii.model_code) AS modelo,
              ii.physical_location AS ubicacion,
              ii.status,
              d.trustonic_status::text AS "trustonicStatus"
       FROM inventory_items ii
       LEFT JOIN device_models dm ON dm.model_code = ii.model_code
       LEFT JOIN devices d ON d.imei = ii.imei
       WHERE ii.imei = ANY($1)`,
      [imeis]
    )
    return res.rows
  } finally {
    client.release()
  }
}

/**
 * ASN (abastecimientos a Andreani) con su avance de ingreso, para la pestaña
 * ASN de /compras/envios. Un celular cuenta como ingresado cuando ya no está
 * in_transit_andreani; un accesorio, por received_quantity.
 */
async function fetchAsnsLive(): Promise<AsnResumen[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const [txRes, celRes, accRes] = await Promise.all([
      client.query<{ id: string; id_transaccion: string; numero_orden_externa: string; estado: string; fecha: string }>(
        `SELECT id::text, COALESCE(id_transaccion, '—') AS id_transaccion,
                COALESCE(numero_orden_externa, '—') AS numero_orden_externa,
                estado::text, created_at::date::text AS fecha
         FROM andreani_wh_transactions
         WHERE tipo = 'abastecimiento'`
      ),
      client.query<{ asn_transaction_id: string; modelo: string; unidades: string; en_transito: string }>(
        `SELECT iii.asn_transaction_id::text,
                COALESCE(dm.name, ii.model_code, '—') AS modelo,
                COUNT(*)::text AS unidades,
                COUNT(*) FILTER (WHERE ii.physical_location = 'in_transit_andreani')::text AS en_transito
         FROM inventory_intake_items iii
         JOIN inventory_items ii ON ii.imei = COALESCE(iii.inventory_item_imei, iii.imei)
         LEFT JOIN device_models dm ON dm.model_code = ii.model_code
         WHERE iii.asn_transaction_id IS NOT NULL
         GROUP BY 1, 2`
      ),
      client.query<{ asn_transaction_id: string; sku: string; cantidad: string; recibidas: string }>(
        `SELECT ai.asn_transaction_id::text, sp.sku,
                SUM(ai.quantity)::text AS cantidad,
                SUM(LEAST(ai.received_quantity, ai.quantity))::text AS recibidas
         FROM inventory_intake_addon_items ai
         JOIN store_products sp ON sp.id = ai.addon_product_id
         WHERE ai.asn_transaction_id IS NOT NULL
         GROUP BY 1, 2`
      ),
    ])

    const gocelular = armarAsns(
      txRes.rows,
      celRes.rows.map((r) => ({ ...r, unidades: Number(r.unidades), en_transito: Number(r.en_transito) })),
      accRes.rows.map((r) => ({ ...r, cantidad: Number(r.cantidad), recibidas: Number(r.recibidas) }))
    )

    // ASN de GOmarket: sus abastecimientos van por el circuito commerce
    // (commerce_inbound_shipments, orden GMA-*) y nunca tocan
    // andreani_wh_transactions — por eso la pestaña no las mostraba (11/12/2026).
    // Si esta lectura falla, las ASN GOcelular se muestran igual.
    const gomarket = await client
      .query<{
        id: string; id_transaccion: string; numero_orden_externa: string; estado: string; fecha: string
        lotes: { sku: string; nombre: string | null; cantidad: number; recibidas: number }[] | null
      }>(
        `SELECT i.id::text, COALESCE(i.id_transaccion, '—') AS id_transaccion,
                COALESCE(i.numero_orden_externa, '—') AS numero_orden_externa,
                i.status::text AS estado, i.created_at::date::text AS fecha,
                (SELECT json_agg(json_build_object(
                          'sku', s.sku, 'nombre', p.name,
                          'cantidad', l.quantity, 'recibidas', COALESCE(l.received_quantity, 0))
                        ORDER BY s.sku)
                 FROM commerce_inventory_lots l
                 JOIN commerce_skus s ON s.id = l.sku_id
                 JOIN commerce_products p ON p.id = s.product_id
                 WHERE l.inbound_shipment_id = i.id) AS lotes
         FROM commerce_inbound_shipments i
         WHERE i.purpose = 'supply'`
      )
      .then((res) => armarAsnsGomarket(res.rows.map((r) => ({ ...r, lotes: r.lotes ?? [] }))))
      .catch((err) => {
        console.error('ASN GOmarket:', err instanceof Error ? err.message : err)
        return [] as AsnResumen[]
      })

    return unirAsns(gocelular, gomarket)
  } finally {
    client.release()
  }
}

/**
 * Unidades pendientes de picking por depósito, agrupadas por clave de fila de
 * stock (model_code para celulares, sku para accesorios). Pendiente = orden
 * paga sin entregar y sin IMEI asignado (con IMEI la unidad ya está 'assigned'
 * y salió del stock: restarla de nuevo sería doble descuento). El lado GOcuotas
 * se acota a órdenes de los últimos 30 días para no arrastrar backlog viejo.
 */
async function fetchPendientesPickingLive(): Promise<{ gocuotas: Record<string, number>; andreani: Record<string, number> }> {
  const vacio = { gocuotas: {}, andreani: {} }
  const pool = getPool()
  if (!pool) return vacio

  const client = await pool.connect()
  try {
    const res = await client.query<{ via: 'andreani' | 'gocuotas'; clave: string | null; unidades: string }>(
      `SELECT CASE WHEN p.id IS NOT NULL THEN 'andreani' ELSE 'gocuotas' END AS via,
              CASE WHEN sp.is_addon THEN sp.sku ELSE sp.model_code END AS clave,
              SUM(soi.quantity)::text AS unidades
       FROM store_orders so
       JOIN store_order_items soi ON soi.order_id = so.id
       JOIN store_products sp ON sp.id = soi.product_id
       LEFT JOIN andreani_wh_pedidos p ON p.store_order_id = so.id AND p.estado <> 'cancelled'
       WHERE so.paid_at IS NOT NULL
         AND so.cancelled_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM shipments s
           WHERE s.store_order_id = so.id AND s.type = 'outbound' AND s.status <> 'cancelled'
             AND (s.imei IS NOT NULL OR s.delivered_at IS NOT NULL))
         AND NOT EXISTS (
           -- El IMEI se informa al pickear: GOcelular asigna el equipo contra la
           -- orden de GOcuotas y la unidad pasa a 'assigned' (sale del stock).
           -- Seguir restándola como pendiente sería doble descuento.
           SELECT 1 FROM inventory_items ii
           WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text)
         AND (p.id IS NOT NULL OR so.paid_at > now() - INTERVAL '30 days')
       GROUP BY 1, 2`
    )
    const out: { gocuotas: Record<string, number>; andreani: Record<string, number> } = { gocuotas: {}, andreani: {} }
    for (const r of res.rows) {
      if (!r.clave) continue
      out[r.via][r.clave] = (out[r.via][r.clave] ?? 0) + Number(r.unidades)
    }
    return out
  } finally {
    client.release()
  }
}

/**
 * Ventas mensuales de los últimos 13 meses agrupadas por mes, store y
 * client (réplica; órdenes creadas, no anuladas) — alimentan la proyección
 * del dashboard y de /canales/proyeccion en todas sus dimensiones.
 */
// Serie mensual 13m de una MARCA dentro de un canal (para el filtro por marca
// de /canales/proyeccion): por mes, el total del canal y lo de la marca.
// La marca sale de devices.brand (MIN por orden, mismo criterio que bloqueo).
export interface VentaMensualMarca {
  mes: string
  totalVentas: number
  totalMonto: number
  marcaVentas: number
  marcaMonto: number
}

const PATRONES_MARCA: Record<string, string> = {
  samsung: '%samsung%',
  motorola: '%motorola%',
  xiaomi: '%xiaomi%',
}

async function fetchVentasMensualesMarca13mLive(
  marca: 'samsung' | 'motorola' | 'xiaomi' | 'otras',
  clientIds: FiltroClientes | null
): Promise<VentaMensualMarca[]> {
  const pool = getPool()
  if (!pool) return []

  // 'otras' = cualquier marca que no sea una de las tres grandes (incluye
  // órdenes sin device vinculado, que igual suman al total del canal)
  const condMarca =
    marca === 'otras'
      ? `(COALESCE(d.marca, '') NOT ILIKE '${PATRONES_MARCA.samsung}' AND COALESCE(d.marca, '') NOT ILIKE '${PATRONES_MARCA.motorola}' AND COALESCE(d.marca, '') NOT ILIKE '${PATRONES_MARCA.xiaomi}')`
      : `d.marca ILIKE '${PATRONES_MARCA[marca]}'`
  const condClientes = clientIds ? sqlCondicionClientes(clientIds, 'go.client_id') : null
  const condCanal = condClientes ? `AND ${condClientes}` : ''

  const client = await pool.connect()
  try {
    const res = await client.query<{ mes: string; total_v: string; total_m: string; marca_v: string; marca_m: string }>(
      `SELECT ${sqlMesAr('go.order_created_at')} AS mes,
              COUNT(*)::text AS total_v,
              COALESCE(SUM(CASE WHEN go.total_order_amount > 5000000 THEN go.total_order_amount / 100.0 ELSE go.total_order_amount END), 0)::text AS total_m,
              COUNT(*) FILTER (WHERE ${condMarca})::text AS marca_v,
              COALESCE(SUM(CASE WHEN go.total_order_amount > 5000000 THEN go.total_order_amount / 100.0 ELSE go.total_order_amount END) FILTER (WHERE ${condMarca}), 0)::text AS marca_m
       FROM gocuotas_orders go
       LEFT JOIN LATERAL (
         SELECT MIN(brand) AS marca FROM devices d2 WHERE d2.order_id = go.order_id
       ) d ON true
       WHERE go.order_delivered_at IS NOT NULL
         AND go.order_discarded_at IS NULL
         AND go.order_created_at >= ${sqlInicioMesAr(13)}
         ${condCanal}
       GROUP BY 1 ORDER BY 1`
    )
    return res.rows.map((r) => ({
      mes: r.mes,
      totalVentas: Number(r.total_v),
      totalMonto: Number(r.total_m),
      marcaVentas: Number(r.marca_v),
      marcaMonto: Number(r.marca_m),
    }))
  } finally {
    client.release()
  }
}

async function fetchVentasMensuales13mLive(): Promise<VentaMensualDim[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ mes: string; store_name: string; client_id: string; store_id: string | null; ventas: string; monto: string }>(
      `SELECT ${sqlMesAr('go.order_created_at')} AS mes, go.store_name, go.client_id::text, go.store_id::text, COUNT(*)::text AS ventas, COALESCE(SUM(CASE WHEN go.total_order_amount > 5000000 THEN go.total_order_amount / 100.0 ELSE go.total_order_amount END), 0)::text AS monto
       FROM gocuotas_orders go
       WHERE go.order_delivered_at IS NOT NULL
         AND go.order_discarded_at IS NULL
         AND go.order_created_at >= ${sqlInicioMesAr(13)}
       GROUP BY 1, go.store_name, go.client_id, go.store_id`
    )
    return res.rows.map((r) => ({
      mes: r.mes,
      store_name: r.store_name,
      client_id: r.client_id,
      store_id: r.store_id,
      ventas: Number(r.ventas),
      monto: Number(r.monto),
    }))
  } finally {
    client.release()
  }
}

/**
 * Serie mensual de órdenes de TODA la plataforma GOcuotas (base directa),
 * últimos 26 meses — insumo del índice estacional y de los ratios del
 * método "gocuotas". SOLO la usa el cron mensual de congelado: una única
 * pasada agregada con timeout, sin exclusiones (regla de la base directa).
 */
export async function fetchSerieMensualGocuotas(): Promise<PuntoMensual[]> {
  const pool = getGocuotasPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    await client.query(`SET statement_timeout = '50s'`)
    const res = await client.query<{ mes: string; n: string }>(
      `SELECT ${sqlMesAr(sqlDesdeUtc('created_at'))} AS mes, COUNT(*)::text AS n
       FROM orders
       WHERE created_at >= ${sqlInicioMesAr(26)} AT TIME ZONE 'UTC'
       GROUP BY 1
       ORDER BY 1`
    )
    // El mes en curso está incompleto: no sirve ni para el índice ni como ratio
    const mesActual = hoyArgentina().slice(0, 7)
    return res.rows.filter((r) => r.mes < mesActual).map((r) => ({ mes: r.mes, n: Number(r.n) }))
  } finally {
    client.release()
  }
}

/**
 * Dado un array de order_ids ya sincronizados, devuelve los que fueron
 * anulados en GOcelular (order_discarded_at IS NOT NULL).
 */
export async function fetchAnuladas(orderIds: string[]): Promise<string[]> {
  const pool = getPool()
  if (!pool || orderIds.length === 0) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ order_id: string }>(
      `SELECT order_id FROM gocuotas_orders
       WHERE order_id = ANY($1) AND order_discarded_at IS NOT NULL`,
      [orderIds]
    )
    return res.rows.map((r) => r.order_id)
  } finally {
    client.release()
  }
}

export interface GocelularSale {
  imei: string
  price: number | null
  default_price: number | null
  total_order_amount: number | null
  assigned_at: string
  assigned_to_order_id: string
  store_name: string
  order_created_at: string
}

/**
 * Busca ventas en GOcelular para los IMEIs que tenemos en consignacion-app.
 *
 * GOcelular registra la relación pedido → IMEI en dos tablas:
 *   1. `inventory_items` (stock propio de GOcelular para ecommerce)
 *   2. `devices` (ventas de consignatarios — IMEIs cargados al momento de vender)
 *
 * Esta query hace UNION de ambas fuentes para no perder ventas.
 */
export async function fetchNewSales(params: {
  ourImeis: string[]
  alreadySyncedSaleIds: string[]
}): Promise<GocelularSale[]> {
  const pool = getPool()
  if (!pool) throw new Error('GOCELULAR_DB_URL no configurada')

  if (params.ourImeis.length === 0) return []

  const client = await pool.connect()
  try {
    const exclude = params.alreadySyncedSaleIds.length > 0
      ? 'AND go.order_id != ALL($2)'
      : ''

    const sql = `
      SELECT * FROM (
        -- Fuente 1: inventory_items (ecommerce / stock propio)
        SELECT ii.imei,
               ii.price,
               dm.default_price,
               go.total_order_amount AS total_order_amount,
               COALESCE(ii.assigned_at, go.order_delivered_at, go.created_at)::text AS assigned_at,
               go.order_id AS assigned_to_order_id,
               go.store_name,
               COALESCE(go.order_created_at, go.created_at)::text AS order_created_at
        FROM inventory_items ii
        JOIN gocuotas_orders go ON go.order_id = ii.assigned_to_order_id
        LEFT JOIN device_models dm ON dm.model_code = ii.model_code
        WHERE ii.status = 'assigned'
          AND go.order_discarded_at IS NULL
          AND ii.imei = ANY($1)
          ${exclude}

        UNION

        -- Fuente 2: devices (consignación — el IMEI se linkea al order en esta tabla)
        SELECT d.imei,
               NULL::numeric AS price,
               NULL::numeric AS default_price,
               go.total_order_amount AS total_order_amount,
               COALESCE(d.enrollment_date, d.created_at, go.order_delivered_at, go.created_at)::text AS assigned_at,
               go.order_id AS assigned_to_order_id,
               go.store_name,
               COALESCE(go.order_created_at, go.created_at)::text AS order_created_at
        FROM devices d
        JOIN gocuotas_orders go ON go.order_id = d.order_id
        WHERE go.order_discarded_at IS NULL
          AND d.imei = ANY($1)
          ${exclude}
      ) AS ventas
    `

    const values = params.alreadySyncedSaleIds.length > 0
      ? [params.ourImeis, params.alreadySyncedSaleIds]
      : [params.ourImeis]

    const res = await client.query<GocelularSale>(sql, values)
    return res.rows
  } finally {
    client.release()
  }
}

export interface ContracargosData {
  monto_contracargos: number
  monto_total_ventas: number
  porcentaje: number
  cantidad: number
  ordenes_afectadas: number
}

async function fetchContracargosLive(clientes?: FiltroClientes): Promise<ContracargosData> {
  const gocuotasPool = getGocuotasPool()
  const gocelularPool = getPool()
  if (!gocuotasPool) return { monto_contracargos: 0, monto_total_ventas: 0, porcentaje: 0, cantidad: 0, ordenes_afectadas: 0 }

  // Filtro opcional por canal (propia = lista, terceros = NOT IN nuestros (propios + GOmarket));
  // sin argumento = todos los clients
  const numeros = (ids: string[]) => ids.filter(id => /^\d+$/.test(id))
  let clientFilter = ''
  if (clientes) {
    if (Array.isArray(clientes)) {
      const s = numeros(clientes)
      if (s.length > 0) clientFilter = `AND %ALIAS%.client_id IN (${s.join(',')})`
    } else {
      const s = numeros(clientes.notIn)
      if (s.length > 0) clientFilter = `AND %ALIAS%.client_id NOT IN (${s.join(',')})`
    }
  }

  const gocuotasClient = await gocuotasPool.connect()
  try {
    // Get GOcelular store IDs from GOcuotas. GOmarket se suma por los stores de su
    // client_id (la tienda se llama "GOmarket 2.2" y no matchea '%gocelular%'); se evita
    // el OR sobre orders porque duplicaba el tiempo de la consulta (medido 11/12/2026).
    const storesRes = await gocuotasClient.query<{ id: string }>(
      "SELECT id FROM stores WHERE LOWER(name) LIKE '%gocelular%' UNION SELECT DISTINCT store_id AS id FROM orders WHERE client_id = $1",
      [Number(CLIENT_ID_GOMARKET)]
    )
    const storeIds = storesRes.rows.map(r => Number(r.id))
    if (storeIds.length === 0) return { monto_contracargos: 0, monto_total_ventas: 0, porcentaje: 0, cantidad: 0, ordenes_afectadas: 0 }

    const placeholders = storeIds.map((_, i) => '$' + (i + 1)).join(',')

    // 1. Get chargeback counts
    const cbRes = await gocuotasClient.query<{ ordenes: string; cantidad: string; monto_cb: string }>(
      `SELECT COUNT(DISTINCT o.id) AS ordenes, COUNT(c.id) AS cantidad, SUM(c.amount_in_cents) AS monto_cb
       FROM chargebacks c
       JOIN installments i ON c.chargebackeable_id = i.id AND c.chargebackeable_type = 'Installment'
       JOIN orders o ON i.order_id = o.id
       WHERE o.store_id IN (${placeholders})
       ${clientFilter.replace('%ALIAS%', 'o')}`,
      storeIds
    )

    // 2. Get total order amounts for affected orders
    const moRes = await gocuotasClient.query<{ monto: string }>(
      `SELECT COALESCE(SUM(o.amount_in_cents), 0) AS monto
       FROM orders o
       WHERE o.id IN (
         SELECT DISTINCT o2.id FROM chargebacks c
         JOIN installments i ON c.chargebackeable_id = i.id AND c.chargebackeable_type = 'Installment'
         JOIN orders o2 ON i.order_id = o2.id
         WHERE o2.store_id IN (${placeholders})
         ${clientFilter.replace('%ALIAS%', 'o2')}
       )`,
      storeIds
    )

    const r = cbRes.rows[0]
    const montoOrdenes = Number(moRes.rows[0]?.monto || 0) / 100

    // 3. Get total ventas from GOcelular DB for % calculation
    let montoTotalVentas = montoOrdenes
    if (gocelularPool) {
      const gocelClient = await gocelularPool.connect()
      try {
        const condVentas = sqlCondicionClientes(clientes ?? CLIENTES_TODOS, 'go.client_id::text') ?? 'FALSE'
        const ventasRes = await gocelClient.query<{ total: string }>(`
          SELECT COALESCE(SUM(go.total_order_amount), 0) AS total
          FROM gocuotas_orders go
          WHERE go.order_delivered_at IS NOT NULL
            AND go.order_discarded_at IS NULL
            AND ${condVentas}
        `)
        montoTotalVentas = Number(ventasRes.rows[0].total)
      } finally {
        gocelClient.release()
      }
    }

    return {
      monto_contracargos: montoOrdenes,
      monto_total_ventas: montoTotalVentas,
      porcentaje: montoTotalVentas > 0 ? Math.round((montoOrdenes / montoTotalVentas) * 10000) / 100 : 0,
      cantidad: Number(r.cantidad || 0),
      ordenes_afectadas: Number(r.ordenes || 0),
    }
  } finally {
    gocuotasClient.release()
  }
}

// ---------------------------------------------------------------------------
// Order IDs con contracargo (para marcar como incobrable en Vintage/DPD)
// ---------------------------------------------------------------------------

// GOmarket se suma por los stores de su client_id (la tienda se llama "GOmarket 2.2" y
// no matchea '%gocelular%'); se evita el OR sobre orders porque duplicaba el tiempo de
// la consulta (medido 11/12/2026).
async function fetchOrderIdsConContracargoLive(): Promise<string[]> {
  const gocuotasPool = getGocuotasPool()
  if (!gocuotasPool) return []

  const client = await gocuotasPool.connect()
  try {
    const res = await client.query<{ order_id: string }>(
      `SELECT DISTINCT o.id AS order_id
       FROM chargebacks c
       JOIN installments i ON c.chargebackeable_id = i.id AND c.chargebackeable_type = 'Installment'
       JOIN orders o ON i.order_id = o.id
       WHERE o.store_id IN (SELECT id FROM stores WHERE LOWER(name) LIKE '%gocelular%' UNION SELECT DISTINCT store_id FROM orders WHERE client_id = $1)`,
      [Number(CLIENT_ID_GOMARKET)]
    )
    return res.rows.map(r => String(r.order_id))
  } finally {
    client.release()
  }
}

/**
 * Órdenes con equipo "en transición a bloqueado" hace 30+ días: en mora
 * (cuota vencida >4 días, igual que Bloqueados vs Mora), estado Trustonic
 * distinto de locked/idle/ready_for_use, y el último intento de bloqueo
 * exitoso fue hace 30+ días sin confirmarse. Regla de Emiliano (26/8): esos
 * equipos no vuelven a conectarse — la orden completa se castiga incobrable.
 */
async function fetchOrderIdsTransicion30dLive(): Promise<string[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ order_id: string }>(
      `SELECT DISTINCT d.order_id::text AS order_id
       FROM devices d
       JOIN gocuotas_orders o ON o.order_id = d.order_id
       JOIN gocuotas_installments i ON i.order_id::text = o.order_id
       WHERE i.installment_collected_at IS NULL
         AND i.installment_discarded_at IS NULL
         AND o.order_discarded_at IS NULL
         AND i.installment_due_at < NOW() - INTERVAL '4 days'
         AND (d.is_test_device = false OR d.is_test_device IS NULL)
         AND d.trustonic_status::text NOT IN ('locked', 'idle', 'ready_for_use')
         AND (SELECT MAX(dal.created_at) FROM device_actions_log dal
              WHERE dal.device_imei = d.imei
                AND dal.action_type::text = 'lock'
                AND dal.result::text = 'success')
             < NOW() - INTERVAL '30 days'`
    )
    return res.rows.map(r => r.order_id)
  } finally {
    client.release()
  }
}

/**
 * Conjunto único de órdenes incobrables: contracargos ∪ transición 30d,
 * deduplicado. Fuente única para Finanzas (Indicadores, DPD, PD, Vintage)
 * y la tarjeta del Dashboard — cada orden se castiga una sola vez.
 */
export async function fetchOrdenesIncobrables(): Promise<string[]> {
  const [cb, transicion] = await Promise.all([
    fetchOrderIdsConContracargo().catch(() => []),
    fetchOrderIdsTransicion30d().catch(() => []),
  ])
  return [...new Set([...cb, ...transicion])]
}

export interface VentaHistorica {
  fecha: string // YYYY-MM-DD
  store_name: string
  client_id: string
  ventas: number
  monto: number
  /** Unidad de negocio: GOcelular (réplica gocuotas_orders, todos los canales)
   *  o GOmarket (tienda GM-* vía commerce_orders — su client de GOcuotas no
   *  está en la réplica, por eso sale de la tabla commerce). */
  negocio: 'gocelular' | 'gomarket'
}

/**
 * Ventas historicas agrupadas por fecha y store_name.
 * Devuelve store_name crudo para que el consumidor clasifique por canal.
 */
async function fetchVentasHistoricasLive(): Promise<VentaHistorica[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      fecha: string
      store_name: string
      client_id: string
      ventas: number
      monto: string
    }>(
      `SELECT
        ${sqlDiaAr('o.order_created_at')}::text AS fecha,
        o.store_name,
        o.client_id::text,
        COUNT(*)::int AS ventas,
        COALESCE(SUM(CASE WHEN o.total_order_amount > 5000000 THEN o.total_order_amount / 100.0 ELSE o.total_order_amount END), 0) AS monto
      FROM gocuotas_orders o
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND ${SQL_SIN_GOMARKET('o.client_id::text')} -- GOmarket sale de commerce_orders (evita doble conteo)
      GROUP BY 1, 2, 3
      ORDER BY 1`
    )
    // GOmarket: la tienda GM-* paga con su propio client de GOcuotas que NO
    // está en la réplica — sus ventas salen de commerce_orders (pagas y no
    // canceladas; total ya viene en pesos).
    const gm = await client.query<{ fecha: string; ventas: number; monto: string }>(
      `SELECT ${sqlDiaAr('co.paid_at')}::text AS fecha, COUNT(*)::int AS ventas, COALESCE(SUM(co.total), 0) AS monto
       FROM commerce_orders co
       WHERE co.paid_at IS NOT NULL AND co.status NOT IN ('cancelled', 'returned', 'payment_expired')
       GROUP BY 1
       ORDER BY 1`
    )
    return [
      ...res.rows.map((r) => ({
        fecha: r.fecha,
        store_name: r.store_name,
        client_id: r.client_id,
        ventas: r.ventas,
        monto: Number(r.monto),
        negocio: 'gocelular' as const,
      })),
      ...gm.rows.map((r) => ({
        fecha: r.fecha,
        store_name: 'GOmarket',
        client_id: CLIENT_ID_GOMARKET,
        ventas: r.ventas,
        monto: Number(r.monto),
        negocio: 'gomarket' as const,
      })),
    ]
  } finally {
    client.release()
  }
}

export interface InventoryItem {
  imei: string
  model_code: string
  brand: string
  model_name: string
  precio_costo: number
}

export async function fetchInventarioDisponible(): Promise<InventoryItem[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      imei: string
      model_code: string
      brand: string
      model_name: string
      precio_costo: string
    }>(
      `SELECT ii.imei, ii.model_code, COALESCE(dm.brand, 'Desconocido') AS brand, COALESCE(dm.name, ii.model_code) AS model_name, COALESCE(dm.default_price, 0) AS precio_costo
       FROM inventory_items ii
       LEFT JOIN device_models dm ON dm.model_code = ii.model_code
       WHERE ii.status = 'available'
       ORDER BY dm.brand, dm.name, ii.imei`
    )
    return res.rows.map((r) => ({
      imei: r.imei,
      model_code: r.model_code,
      brand: r.brand,
      model_name: r.model_name,
      precio_costo: Number(r.precio_costo),
    }))
  } finally {
    client.release()
  }
}

async function fetchStockPropioDetalleLive(): Promise<{model_code: string; model_name: string; qty: number}[]> {
  const pool = getPool()
  if (!pool) return []
  const client = await pool.connect()
  try {
    const res = await client.query<{model_code: string; model_name: string; qty: string}>(
      `SELECT ii.model_code, COALESCE(dm.name, ii.model_code) AS model_name, COUNT(*)::text AS qty
       FROM inventory_items ii
       LEFT JOIN device_models dm ON dm.model_code = ii.model_code
       WHERE ii.status = 'available'
         AND ii.physical_location IS DISTINCT FROM 'in_transit_andreani'
       GROUP BY ii.model_code, dm.name`
    )
    return res.rows.map(r => ({ model_code: r.model_code, model_name: r.model_name, qty: Number(r.qty) }))
  } finally {
    client.release()
  }
}

async function fetchStockPropioLive(): Promise<number> {
  const pool = getPool()
  if (!pool) return 0

  const client = await pool.connect()
  try {
    const [dispRes, pendRes] = await Promise.all([
      client.query<{ qty: string }>(
        `SELECT COUNT(*)::text AS qty FROM inventory_items
         WHERE status = 'available'
           AND physical_location IS DISTINCT FROM 'in_transit_andreani'`
      ),
      client.query<{ qty: string }>(`
        SELECT COUNT(*)::text AS qty
        FROM store_orders so
        JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
        WHERE go.order_status = 'approved'
          AND go.order_discarded_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.order_id = go.order_id)
      `),
    ])
    const disponibles = Number(dispRes.rows[0].qty)
    const pendientes = Number(pendRes.rows[0].qty)
    return Math.max(0, disponibles - pendientes)
  } finally {
    client.release()
  }
}

export interface VentaPorModelo {
  fecha: string // YYYY-MM-DD
  store_name: string
  modelo: string // this will be the store_name from the order which contains the model name
  ventas: number
}

/**
 * Ventas agrupadas por fecha, store_name y modelo.
 * Intenta obtener el modelo desde inventory_items/device_models (ecommerce)
 * o desde devices (consignación). Si no se encuentra, usa 'Desconocido'.
 */
async function fetchVentasPorModeloLive(): Promise<VentaPorModelo[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      fecha: string
      store_name: string
      modelo: string
      ventas: number
    }>(
      `SELECT
        ${sqlDiaAr('o.order_created_at')}::text AS fecha,
        o.store_name,
        so.product_name AS modelo,
        COUNT(*)::int AS ventas
      FROM gocuotas_orders o
      JOIN store_orders so ON so.id::text = o.store_order_id
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND o.client_id::text IN (${SQL_IDS_TODOS})
        AND o.order_created_at >= '2026-03-23'
        AND so.product_name IS NOT NULL
      GROUP BY 1, 2, 3
      ORDER BY 1`
    )
    return res.rows.map((r) => ({
      fecha: r.fecha,
      store_name: r.store_name,
      modelo: r.modelo,
      ventas: r.ventas,
    }))
  } finally {
    client.release()
  }
}

/**
 * Ventas propias (tienda GOcelular) por día y modelo — para contar unidades
 * contra el cupo de los bonos. Mismo criterio que fetchVentasPorModelo pero
 * solo client_ids propios.
 */
async function fetchVentasPropiasPorModeloLive(): Promise<{ fecha: string; modelo: string; ventas: number }[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ fecha: Date; modelo: string; ventas: number }>(
      `SELECT o.order_created_at::date AS fecha, so.product_name AS modelo, COUNT(*)::int AS ventas
       FROM gocuotas_orders o
       JOIN store_orders so ON so.id::text = o.store_order_id
       WHERE o.order_delivered_at IS NOT NULL
         AND o.order_discarded_at IS NULL
         AND o.client_id::text IN (${SQL_IDS_PROPIOS})
         AND o.order_created_at >= '2026-03-23'
         AND so.product_name IS NOT NULL
       GROUP BY 1, 2`
    )
    return res.rows.map((r) => ({
      fecha: r.fecha instanceof Date ? r.fecha.toISOString().slice(0, 10) : String(r.fecha),
      modelo: r.modelo,
      ventas: r.ventas,
    }))
  } finally {
    client.release()
  }
}

export interface VentaConFactura {
  fecha: string
  imei: string
  modelo: string
  factura: string | null // null = factura aún no emitida (demora ~3-7 días)
}

/**
 * Detalle de ventas propias en un rango de fechas con IMEI y nro de factura —
 * la prueba de unidades vendidas que piden las marcas para las NC de bonos.
 * IMEI desde inventory_items (ecommerce) y devices (union, como fetchNewSales);
 * factura autorizada desde invoices por gocuotas_order_id (scope device/order,
 * las de addon y las notas de crédito no cuentan).
 */
export async function fetchVentasPropiasConFactura(desde: string, hasta: string): Promise<VentaConFactura[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ fecha: string; imei: string; modelo: string; factura: string | null }>(
      `SELECT ventas.fecha, ventas.imei, ventas.modelo, i.invoice_number AS factura
       FROM (
         SELECT go.order_id, go.order_created_at::date::text AS fecha, ii.imei, so.product_name AS modelo
         FROM gocuotas_orders go
         JOIN store_orders so ON so.id::text = go.store_order_id
         JOIN inventory_items ii ON ii.assigned_to_order_id = go.order_id
         WHERE go.order_delivered_at IS NOT NULL
           AND go.order_discarded_at IS NULL
           AND go.client_id::text IN (${SQL_IDS_PROPIOS})
           AND go.order_created_at::date BETWEEN $1 AND $2
           AND so.product_name IS NOT NULL

         UNION

         SELECT go.order_id, go.order_created_at::date::text AS fecha, d.imei, so.product_name AS modelo
         FROM devices d
         JOIN gocuotas_orders go ON go.order_id = d.order_id
         JOIN store_orders so ON so.id::text = go.store_order_id
         WHERE go.order_delivered_at IS NOT NULL
           AND go.order_discarded_at IS NULL
           AND go.client_id::text IN (${SQL_IDS_PROPIOS})
           AND go.order_created_at::date BETWEEN $1 AND $2
           AND so.product_name IS NOT NULL
       ) AS ventas
       LEFT JOIN LATERAL (
         SELECT inv.invoice_number
         FROM invoices inv
         WHERE inv.gocuotas_order_id = ventas.order_id
           AND inv.status::text = 'authorized'
           AND inv.type::text LIKE 'factura%'
           AND inv.invoice_scope IN ('device', 'order')
         ORDER BY inv.authorized_at NULLS LAST
         LIMIT 1
       ) i ON true
       ORDER BY ventas.fecha, ventas.imei`,
      [desde, hasta]
    )
    return res.rows
  } finally {
    client.release()
  }
}

export type VentaPorAsegurarRow = {
  order_number: string
  product_name: string | null
  customer_name: string | null
  paid_at: string
  gocuotas_order_id: string | null
  linked_at: string | null
}

/**
 * Ventas PAGAS que todavía no son asegurables (sin vincular a GOcuotas, o
 * vinculadas pero sin equipo en ready_for_control con IMEI): el "en camino"
 * de la pestaña Certificados. El caller pasa la activación del seguro como
 * `desdeISO` — la regla de emisión es pagadas desde la activación.
 */
export async function fetchVentasPorAsegurar(desdeISO: string): Promise<VentaPorAsegurarRow[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<VentaPorAsegurarRow>(
      `SELECT so.order_number,
              so.product_name,
              so.customer_name,
              so.paid_at::text AS paid_at,
              so.gocuotas_order_id::text AS gocuotas_order_id,
              oda.linked_at::text AS linked_at
       FROM store_orders so
       LEFT JOIN order_device_assignments oda
         ON oda.order_id = so.gocuotas_order_id AND oda.unlinked_at IS NULL
       WHERE so.paid_at IS NOT NULL
         AND so.paid_at >= $1
         AND (oda.order_id IS NULL OR oda.state <> 'ready_for_control' OR length(oda.imei) <> 15)
       ORDER BY so.paid_at DESC`,
      [desdeISO]
    )
    return res.rows
  } finally {
    client.release()
  }
}

/** Precio de venta publicado en la tienda (store_products.price en centavos) por celular activo. */
export async function fetchPreciosTiendaCelulares(): Promise<Record<string, number>> {
  const pool = getPool()
  if (!pool) return {}

  const client = await pool.connect()
  try {
    const res = await client.query<{ nombre: string; price: string }>(
      `SELECT display_name AS nombre, price
       FROM store_products
       WHERE is_addon = false AND status = 'active' AND display_name NOT ILIKE '%E2E%'`
    )
    const result: Record<string, number> = {}
    for (const r of res.rows) {
      if (r.price !== null && Number(r.price) > 0) result[r.nombre] = Number(r.price) / 100
    }
    return result
  } finally {
    client.release()
  }
}

/**
 * Precio activo de la tienda (en pesos) por SKU, addons incluidos — para
 * matchear accesorios/tablets de la Lista de Precios por compras_productos.codigo
 * (sus display_name no coinciden con los nombres del gestor de Compras).
 */
export async function fetchPreciosTiendaPorSku(): Promise<Record<string, number>> {
  const pool = getPool()
  if (!pool) return {}

  const client = await pool.connect()
  try {
    const res = await client.query<{ sku: string; price: string }>(
      `SELECT sku, price
       FROM store_products
       WHERE status = 'active' AND sku IS NOT NULL AND display_name NOT ILIKE '%E2E%'`
    )
    const result: Record<string, number> = {}
    for (const r of res.rows) {
      if (r.price !== null && Number(r.price) > 0) result[r.sku] = Number(r.price) / 100
    }
    return result
  } finally {
    client.release()
  }
}

/** Precio de venta (default_price, en pesos) por modelo activo de la tienda GOcelular. */
export async function fetchPreciosVentaCelulares(): Promise<Record<string, number>> {
  const pool = getPool()
  if (!pool) return {}

  const client = await pool.connect()
  try {
    const res = await client.query<{ name: string; default_price: string | null }>(
      `SELECT name, default_price FROM device_models WHERE active = true`
    )
    const result: Record<string, number> = {}
    for (const r of res.rows) {
      if (r.default_price !== null && Number(r.default_price) > 0) {
        result[r.name] = Number(r.default_price)
      }
    }
    return result
  } finally {
    client.release()
  }
}

/**
 * Salidas diarias de kits de seguridad: órdenes entregadas de la tienda propia
 * cuyo producto incluye el kit de regalo. El kit no se cobra, así que no hay monto.
 */
async function fetchSalidasKitsDiariasLive(): Promise<{ fecha: string; cantidad: number }[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ fecha: string; cantidad: string }>(
      `SELECT ${sqlDiaAr('o.order_created_at')}::text AS fecha, COUNT(*)::text AS cantidad
       FROM gocuotas_orders o
       JOIN store_orders so ON so.id::text = o.store_order_id
       WHERE o.order_delivered_at IS NOT NULL
         AND o.order_discarded_at IS NULL
         AND o.client_id::text IN (${SQL_IDS_PROPIOS})
         AND so.product_name ILIKE '%kit%'
       GROUP BY 1
       ORDER BY 1`
    )
    return res.rows.map((r) => ({
      fecha: r.fecha,
      cantidad: Number(r.cantidad),
    }))
  } finally {
    client.release()
  }
}

export interface VentaTercero {
  store_name: string
  client_id: string
  fecha: string // YYYY-MM-DD
  ventas: number
  monto: number
}

/**
 * Ventas de todas las tiendas, agrupadas por día y store.
 * El filtrado por "terceros" se hace en el consumidor.
 */
async function fetchVentasTercerosLive(): Promise<VentaTercero[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ store_name: string; client_id: string; fecha: Date; ventas: string; monto: string }>(
      `SELECT o.store_name,
              o.client_id::text,
              o.order_created_at::date AS fecha,
              COUNT(*)::text AS ventas,
              COALESCE(SUM(CASE WHEN o.total_order_amount > 5000000 THEN o.total_order_amount / 100.0 ELSE o.total_order_amount END), 0)::text AS monto
       FROM gocuotas_orders o
       WHERE o.order_delivered_at IS NOT NULL
         AND o.order_discarded_at IS NULL
         AND ${SQL_SIN_GOMARKET('o.client_id::text')} -- GOmarket sale de commerce_orders (evita doble conteo)
       GROUP BY o.store_name, o.client_id, fecha
       ORDER BY fecha DESC`
    )
    return res.rows.map(r => ({
      store_name: r.store_name,
      client_id: r.client_id,
      fecha: r.fecha instanceof Date ? r.fecha.toISOString().slice(0, 10) : String(r.fecha),
      ventas: Number(r.ventas),
      monto: Number(r.monto),
    }))
  } finally {
    client.release()
  }
}

export interface TrustonicStats {
  bloqueados: number
  activos: number
  total: number
  pctBloqueados: number
  tasaActivacion: number
  tiempoPromActivacionDias: number
}

async function fetchTrustonicStatsLive(): Promise<TrustonicStats> {
  const pool = getPool()
  if (!pool) return { bloqueados: 0, activos: 0, total: 0, pctBloqueados: 0, tasaActivacion: 0, tiempoPromActivacionDias: 0 }

  const client = await pool.connect()
  try {
    const res = await client.query<{ bloqueados: string; activos: string; total: string; total_sin_idle: string; mediana_dias: string }>(
      `WITH stats AS (
        SELECT
          COUNT(*) FILTER (WHERE trustonic_status::text = 'locked') AS bloqueados,
          COUNT(*) FILTER (WHERE trustonic_status::text = 'active') AS activos,
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE trustonic_status::text != 'idle') AS total_sin_idle
        FROM devices
        WHERE is_test_device = false OR is_test_device IS NULL
      ),
      dias AS (
        SELECT EXTRACT(EPOCH FROM (last_action_date - created_at)) / 86400 AS d
        FROM devices
        WHERE (is_test_device = false OR is_test_device IS NULL)
          AND trustonic_status::text IN ('active', 'locked')
          AND last_action_date IS NOT NULL
          AND last_action_date > created_at
          AND EXTRACT(EPOCH FROM (last_action_date - created_at)) / 86400 <= 40
      )
      SELECT
        s.bloqueados::text, s.activos::text, s.total::text, s.total_sin_idle::text,
        COALESCE(ROUND((SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY d.d) FROM dias d)::numeric, 1), 0)::text AS mediana_dias
      FROM stats s`
    )
    const r = res.rows[0]
    const bloqueados = Number(r.bloqueados)
    const activos = Number(r.activos)
    const activados = activos + bloqueados
    const total = Number(r.total)
    const totalSinIdle = Number(r.total_sin_idle)
    return {
      bloqueados,
      activos,
      total,
      pctBloqueados: activados > 0 ? Math.round((bloqueados / activados) * 10000) / 100 : 0,
      tasaActivacion: totalSinIdle > 0 ? Math.round((activados / totalSinIdle) * 1000) / 10 : 0,
      tiempoPromActivacionDias: Number(r.mediana_dias),
    }
  } finally {
    client.release()
  }
}

export interface KnoxGuardDevice {
  imei: string
  brand: string
  model: string
  user_name: string
  user_dni: string
  store_name: string
  cuotas_vencidas: number
  monto_adeudado: number
  max_dias_atraso: number
  debe_bloquear: boolean
}

/**
 * Dispositivos sin Trustonic con cuotas vencidas no cobradas y >3 días de atraso.
 */
async function fetchKnoxGuardDevicesLive(): Promise<KnoxGuardDevice[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      imei: string
      brand: string
      model: string
      user_name: string
      user_dni: string
      store_name: string
      cuotas_vencidas: string
      monto_adeudado: string
      max_dias_atraso: string
    }>(
      `SELECT d.imei, d.brand, d.model,
              o.user_name, o.user_dni::text,
              o.store_name,
              COUNT(i.installment_id)::text AS cuotas_vencidas,
              COALESCE(SUM(i.installment_amount), 0)::text AS monto_adeudado,
              MAX(EXTRACT(DAY FROM NOW() - i.installment_due_at))::text AS max_dias_atraso
       FROM devices d
       JOIN gocuotas_orders o ON o.order_id = d.order_id
       JOIN gocuotas_installments i ON i.order_id::text = o.order_id
       WHERE (d.trustonic_excluded = true OR d.trustonic_status::text = 'NOT_ENROLLED')
         AND i.installment_due_at < NOW()
         AND i.installment_collected_at IS NULL
         AND i.installment_discarded_at IS NULL
         AND o.order_discarded_at IS NULL
       GROUP BY d.imei, d.brand, d.model, o.user_name, o.user_dni, o.store_name
       HAVING MAX(EXTRACT(DAY FROM NOW() - i.installment_due_at)) >= 3
       ORDER BY max_dias_atraso DESC`
    )
    return res.rows.map(r => ({
      imei: r.imei,
      brand: r.brand,
      model: r.model,
      user_name: r.user_name || '—',
      user_dni: r.user_dni || '—',
      store_name: r.store_name || '—',
      cuotas_vencidas: Number(r.cuotas_vencidas),
      monto_adeudado: Number(r.monto_adeudado),
      max_dias_atraso: Math.round(Number(r.max_dias_atraso)),
      debe_bloquear: true,
    }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Ventas por marca (para gráfico de torta)
// ---------------------------------------------------------------------------

export interface VentasPorMarca {
  marca: string
  ventas: number
}

async function fetchVentasPorMarcaLive(desde: string, hasta: string): Promise<VentasPorMarca[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ marca: string; ventas: string }>(
      `SELECT
        SPLIT_PART(so.product_name, ' ', 1) AS marca,
        COUNT(*)::text AS ventas
      FROM gocuotas_orders o
      JOIN store_orders so ON so.gocuotas_order_id = o.order_id
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND o.client_id::text IN (${SQL_IDS_PROPIOS})
        AND so.product_name IS NOT NULL
        AND ${sqlDiaAr('o.order_created_at')} BETWEEN $1::date AND $2::date
      GROUP BY marca
      ORDER BY ventas DESC`,
      [desde, hasta]
    )
    return res.rows.map(r => ({ marca: r.marca, ventas: Number(r.ventas) }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Bloqueados vs Órdenes con cuotas atrasadas >3 días
// ---------------------------------------------------------------------------

export interface BloqueadosVsMoraData {
  bloqueados: number
  enTransicion: number
  idle: number
  readyForUse: number
  ordenesMora: number
  sinBloquear: number
}

async function fetchBloqueadosVsMoraLive(): Promise<BloqueadosVsMoraData> {
  const pool = getPool()
  if (!pool) return { bloqueados: 0, enTransicion: 0, idle: 0, readyForUse: 0, ordenesMora: 0, sinBloquear: 0 }

  const client = await pool.connect()
  try {
    const res = await client.query<{ bloqueados: string; en_transicion: string; idle: string; ready_for_use: string; ordenes_mora: string }>(`
      WITH mora AS (
        SELECT DISTINCT d.imei, d.trustonic_status::text AS status
        FROM devices d
        JOIN gocuotas_orders o ON o.order_id = d.order_id
        JOIN gocuotas_installments i ON i.order_id::text = o.order_id
        WHERE i.installment_collected_at IS NULL
          AND i.installment_discarded_at IS NULL
          AND o.order_discarded_at IS NULL
          AND i.installment_due_at < NOW() - INTERVAL '4 days'
          AND (d.is_test_device = false OR d.is_test_device IS NULL)
      )
      SELECT
        (SELECT COUNT(*) FROM mora WHERE status = 'locked')::text AS bloqueados,
        (SELECT COUNT(*) FROM mora m2
         WHERE m2.status NOT IN ('locked', 'idle', 'ready_for_use')
           AND EXISTS (
             SELECT 1 FROM device_actions_log dal
             WHERE dal.device_imei = m2.imei
               AND dal.action_type::text = 'lock'
               AND dal.result::text = 'success'
           )
        )::text AS en_transicion,
        (SELECT COUNT(*) FROM mora WHERE status = 'idle')::text AS idle,
        (SELECT COUNT(*) FROM mora WHERE status = 'ready_for_use')::text AS ready_for_use,
        (SELECT COUNT(*) FROM mora)::text AS ordenes_mora
    `)
    const bloqueados = Number(res.rows[0].bloqueados)
    const enTransicion = Number(res.rows[0].en_transicion)
    const idle = Number(res.rows[0].idle)
    const readyForUse = Number(res.rows[0].ready_for_use)
    const ordenesMora = Number(res.rows[0].ordenes_mora)
    return {
      bloqueados,
      enTransicion,
      idle,
      readyForUse,
      ordenesMora,
      sinBloquear: ordenesMora - bloqueados - enTransicion - idle - readyForUse,
    }
  } finally {
    client.release()
  }
}

export interface ConversionPunto {
  fecha: string // YYYY-MM-DD (serie diaria) o YYYY-MM (serie mensual)
  /** Unidad de negocio del punto: 'todos' se calcula con DISTINCT propio en la
   *  query (un usuario que intentó en ambas tiendas no se cuenta dos veces). */
  negocio: 'todos' | 'gocelular' | 'gomarket'
  total: number
  delivered: number
  usuarios: number
  usuariosConf: number
}

export interface ConversionGocuotas {
  diaria: ConversionPunto[]
  mensual: ConversionPunto[]
  /** Órdenes creadas por usuario único (30 días) — señal de fricción del checkout. */
  ordenesPorUsuario30d: number | null
}

/**
 * Conversión del checkout desde la tabla `orders` de GOcuotas directa, por
 * creación de la orden. Dos denominadores (análisis de Emiliano 3/11/2026):
 * por USUARIO único (la tasa principal — el rebote al checkout crea ~1,6
 * órdenes por usuario y a nivel orden la conversión se subestima) y por
 * ORDEN (termómetro de fricción). La serie mensual se calcula con DISTINCT
 * real por mes: sumar los distintos diarios contaría dos veces al usuario
 * que reintenta en días distintos.
 */
async function fetchConversionGocuotasLive(): Promise<ConversionGocuotas> {
  const vacio: ConversionGocuotas = { diaria: [], mensual: [], ordenesPorUsuario30d: null }
  const pool = getGocuotasPool()
  if (!pool) return vacio

  const client = await pool.connect()
  try {
    await client.query(`SET statement_timeout = '50s'`)
    // GROUPING SETS: cada punto sale por unidad de negocio (GOcelular propio
    // vs GOmarket) Y agregado total — los DISTINCT de usuarios no se pueden
    // sumar entre negocios, el total necesita su propio pase.
    const selectConv = (bucket: string) => `
      SELECT ${bucket} AS fecha,
        CASE WHEN client_id::text = '${CLIENT_ID_GOMARKET}' THEN 'gomarket' ELSE 'gocelular' END AS negocio,
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE delivered_at IS NOT NULL)::text AS delivered,
        COUNT(DISTINCT user_id)::text AS usuarios,
        COUNT(DISTINCT user_id) FILTER (WHERE delivered_at IS NOT NULL)::text AS usuarios_conf
      FROM orders
      WHERE client_id::text IN (${SQL_IDS_PROPIOS}, '${CLIENT_ID_GOMARKET}')
        AND discarded_at IS NULL
        AND created_at >= '2026-01-01 03:00' -- 1/1 00:00 de Argentina, en UTC
      GROUP BY GROUPING SETS ((1, 2), (1))
      ORDER BY 1`
    type Fila = { fecha: string; negocio: string | null; total: string; delivered: string; usuarios: string; usuarios_conf: string }
    const diaRes = await client.query<Fila>(selectConv(`${sqlDiaAr(sqlDesdeUtc('created_at'))}::text`))
    const mesRes = await client.query<Fila>(selectConv(sqlMesAr(sqlDesdeUtc('created_at'))))
    const ratioRes = await client.query<{ ratio: string | null }>(
      `SELECT ROUND(COUNT(*)::numeric / NULLIF(COUNT(DISTINCT user_id), 0), 2)::text AS ratio
       FROM orders
       WHERE client_id::text IN (${SQL_IDS_PROPIOS}, '${CLIENT_ID_GOMARKET}')
         AND discarded_at IS NULL
         AND created_at >= now() - interval '30 days'`
    )
    const mapear = (rows: Fila[]): ConversionPunto[] =>
      rows.map(r => ({
        fecha: r.fecha,
        // negocio NULL = la fila agregada del GROUPING SET (todas las tiendas)
        negocio: (r.negocio ?? 'todos') as ConversionPunto['negocio'],
        total: Number(r.total),
        delivered: Number(r.delivered),
        usuarios: Number(r.usuarios),
        usuariosConf: Number(r.usuarios_conf),
      }))
    return {
      diaria: mapear(diaRes.rows),
      mensual: mapear(mesRes.rows),
      ordenesPorUsuario30d: ratioRes.rows[0]?.ratio ? Number(ratioRes.rows[0].ratio) : null,
    }
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Addon / Accesorios stock (store_products con is_addon = true)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Stock por warehouse (SKU + physical_location)
// ---------------------------------------------------------------------------

export interface StockWarehouseRow {
  sku: string
  nombre: string
  whAndreani: number
  whGocuotas: number
  // Unidades informadas a GOcelular que Andreani todavia no recibio (no suman al total)
  enTransito: number
  // Fecha de alta de la unidad mas vieja que sigue en transito (ISO) — sirve para detectar
  // lotes trabados: si Andreani nunca los recibe, quedan invisibles para el total de stock
  enTransitoDesde: string | null
  total: number
  tipo: 'celular' | 'accesorio'
  marca: string | null
}

async function fetchStockPorWarehouseLive(): Promise<StockWarehouseRow[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const [celRes, accRes, abastRes, pedidoRes, transitoAddonRes, pendAceptadoRes] = await Promise.all([
      client.query<{ sku: string; nombre: string; wh_andreani: string; wh_gocuotas: string; en_transito: string; en_transito_desde: Date | null; total: string; marca: string | null }>(
        `SELECT
          COALESCE(ii.model_code, '—') AS sku,
          COALESCE(dm.name, ii.model_code) AS nombre,
          COUNT(*) FILTER (WHERE ii.physical_location = 'andreani_wh')::text AS wh_andreani,
          COUNT(*) FILTER (WHERE ii.physical_location = 'local')::text AS wh_gocuotas,
          COUNT(*) FILTER (WHERE ii.physical_location = 'in_transit_andreani')::text AS en_transito,
          MIN(ii.created_at) FILTER (WHERE ii.physical_location = 'in_transit_andreani') AS en_transito_desde,
          COUNT(*) FILTER (WHERE ii.physical_location IS DISTINCT FROM 'in_transit_andreani')::text AS total,
          MAX(dm.brand) AS marca
        FROM inventory_items ii
        LEFT JOIN device_models dm ON dm.model_code = ii.model_code
        WHERE ii.status = 'available'
        GROUP BY ii.model_code, COALESCE(dm.name, ii.model_code)
        ORDER BY COALESCE(dm.name, ii.model_code)`
      ),
      client.query<{ sku: string; nombre: string; stock: string; marca: string | null }>(
        // Inventario ≠ catálogo: un accesorio recién ingresado nace en 'draft'
        // hasta que se publica en la tienda, pero su stock es real y tiene que
        // verse acá (caso JBL Go 5, oct 2026). Solo 'archived' queda afuera.
        `SELECT COALESCE(sku, '—') AS sku, display_name AS nombre, COALESCE(stock, 0)::text AS stock, brand AS marca
         FROM store_products
         WHERE is_addon = true
           AND status <> 'archived'
           AND (status = 'active' OR sku ILIKE 'KS-%' OR COALESCE(stock, 0) > 0)
           AND display_name NOT ILIKE '%E2E%'
         ORDER BY display_name`
      ),
      // Qty ingested to Andreani per addon SKU — agregado en SQL: bajar los
      // payloads completos y sumarlos en JS transfería megas por carga
      // (hallazgo del audit de performance de Pedro, 31/10)
      client.query<{ sku: string | null; unidades: string }>(
        `SELECT l->'articulo'->>'codigo' AS sku,
                SUM(COALESCE((l->>'cantidadPedida')::int, 0))::text AS unidades
         FROM andreani_wh_transactions t
         CROSS JOIN LATERAL jsonb_array_elements(t.payload->'abastecimiento'->'lineas') l
         WHERE t.tipo = 'abastecimiento' AND t.estado = 'accepted'
           AND jsonb_typeof(t.payload->'abastecimiento'->'lineas') = 'array'
         GROUP BY 1`
      ),
      // Qty dispatched from Andreani per addon SKU (cantidad ausente = 1,
      // mismo default que tenía la suma en JS)
      client.query<{ sku: string | null; unidades: string }>(
        `SELECT l->'articulo'->>'codigo' AS sku,
                SUM(COALESCE((l->'articulo'->>'cantidad')::int, 1))::text AS unidades
         FROM andreani_wh_transactions t
         CROSS JOIN LATERAL jsonb_array_elements(t.payload->'pedido'->'lineas') l
         WHERE t.tipo = 'pedido' AND t.estado = 'accepted'
           AND jsonb_typeof(t.payload->'pedido'->'lineas') = 'array'
         GROUP BY 1`
      ),
      // Accesorios informados a GOcelular que Andreani aun no recibio
      client.query<{ sku: string; pendiente: string; desde: Date | null }>(
        `SELECT sp.sku,
                SUM(ai.quantity - LEAST(ai.received_quantity, ai.quantity))::text AS pendiente,
                MIN(ai.created_at) AS desde
         FROM inventory_intake_addon_items ai
         JOIN store_products sp ON sp.id = ai.addon_product_id
         WHERE ai.quantity > ai.received_quantity
         GROUP BY sp.sku`
      ),
      // De eso pendiente, lo que pertenece a un ASN ya aceptado: esta contado en
      // el payload como "informado" pero Andreani todavia no lo recibio
      client.query<{ sku: string; pendiente: string }>(
        `SELECT sp.sku,
                SUM(ai.quantity - LEAST(ai.received_quantity, ai.quantity))::text AS pendiente
         FROM inventory_intake_addon_items ai
         JOIN store_products sp ON sp.id = ai.addon_product_id
         JOIN andreani_wh_transactions t ON t.id = ai.asn_transaction_id
         WHERE ai.quantity > ai.received_quantity
           AND t.tipo = 'abastecimiento' AND t.estado = 'accepted'
         GROUP BY sp.sku`
      ),
    ])

    // Build set of addon SKUs
    const addonSkus = new Set(accRes.rows.map(r => r.sku))

    // Calculate Andreani stock per addon SKU: ingested - dispatched
    const ingested: Record<string, number> = {}
    for (const r of abastRes.rows) {
      if (r.sku && addonSkus.has(r.sku)) ingested[r.sku] = Number(r.unidades)
    }
    const dispatched: Record<string, number> = {}
    for (const r of pedidoRes.rows) {
      if (r.sku && addonSkus.has(r.sku)) dispatched[r.sku] = Number(r.unidades)
    }

    const rows: StockWarehouseRow[] = []

    const transitoAddons: Record<string, number> = {}
    const transitoAddonsDesde: Record<string, string> = {}
    for (const r of transitoAddonRes.rows) {
      transitoAddons[r.sku] = Number(r.pendiente)
      if (r.desde) transitoAddonsDesde[r.sku] = new Date(r.desde).toISOString()
    }

    for (const r of celRes.rows) {
      rows.push({
        sku: r.sku,
        nombre: r.nombre,
        whAndreani: Number(r.wh_andreani),
        whGocuotas: Number(r.wh_gocuotas),
        enTransito: Number(r.en_transito),
        enTransitoDesde: r.en_transito_desde ? new Date(r.en_transito_desde).toISOString() : null,
        total: Number(r.total),
        tipo: 'celular',
        marca: normalizarMarca(r.marca),
      })
    }

    const pendientesAceptadas: Record<string, number> = {}
    for (const r of pendAceptadoRes.rows) {
      pendientesAceptadas[r.sku] = Number(r.pendiente)
    }

    for (const r of accRes.rows) {
      const enTransito = transitoAddons[r.sku] ?? 0
      const movimientos = {
        informadas: ingested[r.sku] ?? 0,
        pendientesAceptadas: pendientesAceptadas[r.sku] ?? 0,
        despachadas: dispatched[r.sku] ?? 0,
      }
      const { whAndreani, whGocuotas, total } = r.sku.startsWith('KS-')
        ? calcularStockKit(movimientos)
        : calcularStockAccesorio({ ...movimientos, stock: Number(r.stock), enTransito })
      rows.push({
        sku: r.sku,
        nombre: r.nombre,
        whAndreani,
        whGocuotas,
        enTransito,
        enTransitoDesde: transitoAddonsDesde[r.sku] ?? null,
        total,
        tipo: 'accesorio',
        marca: normalizarMarca(r.marca),
      })
    }

    return rows
  } finally {
    client.release()
  }
}

export interface AddonStock {
  id: string
  displayName: string
  stock: number
  price: number // en pesos (centavos / 100)
}

async function fetchAddonStockLive(): Promise<AddonStock[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ id: string; display_name: string; stock: string; price: string }>(
      `SELECT id, display_name, COALESCE(stock, 0)::text AS stock, price
       FROM store_products
       WHERE is_addon = true
         AND display_name NOT ILIKE '%E2E%'
         AND status = 'active'
       ORDER BY display_name`
    )
    return res.rows.map(r => ({
      id: r.id,
      displayName: r.display_name,
      stock: Number(r.stock),
      price: Number(r.price) / 100, // centavos → pesos
    }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Tasa de activación por mes de originación / merchant / tienda
// ---------------------------------------------------------------------------

export interface ActivacionRow {
  mesOriginacion: string
  storeName: string
  clientId: string
  asignados: number
  activos: number
  ready: number
  bloqueados: number
  devueltos: number
  tasaActivacion: number
  promDias: number
}

async function fetchActivacionPorMesLive(): Promise<ActivacionRow[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      mes_originacion: string
      store_name: string
      client_id: string
      asignados: string
      activos: string
      ready: string
      bloqueados: string
      devueltos: string
      tasa_activacion: string
      prom_dias: string
    }>(
      `SELECT
        TO_CHAR(go.order_created_at, 'YYYY-MM') AS mes_originacion,
        go.store_name,
        go.client_id::text AS client_id,
        COUNT(*) FILTER (WHERE d.trustonic_status::text != 'idle')::text AS asignados,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'active')::text AS activos,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'ready_for_use')::text AS ready,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'locked')::text AS bloqueados,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'returned')::text AS devueltos,
        COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE d.trustonic_status::text IN ('active', 'locked')) /
          NULLIF(COUNT(*) FILTER (WHERE d.trustonic_status::text != 'idle'), 0), 1), 0)::text AS tasa_activacion,
        COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (
          ORDER BY CASE
            WHEN d.trustonic_status::text IN ('active', 'locked')
              AND d.last_action_date IS NOT NULL
              AND d.last_action_date > d.created_at
              AND EXTRACT(EPOCH FROM (d.last_action_date - d.created_at)) / 86400 <= 40
            THEN EXTRACT(EPOCH FROM (d.last_action_date - d.created_at)) / 86400
            ELSE NULL END
        )::numeric, 1), 0)::text AS prom_dias
      FROM devices d
      JOIN gocuotas_orders go ON go.order_id = d.order_id
      WHERE (d.is_test_device = false OR d.is_test_device IS NULL)
        AND d.trustonic_status::text != 'idle'
      GROUP BY mes_originacion, go.store_name, go.client_id
      ORDER BY mes_originacion DESC, asignados DESC`
    )
    return res.rows.filter(r => r.mes_originacion !== null).map(r => ({
      mesOriginacion: r.mes_originacion,
      storeName: r.store_name,
      clientId: r.client_id,
      asignados: Number(r.asignados),
      activos: Number(r.activos),
      ready: Number(r.ready),
      bloqueados: Number(r.bloqueados),
      devueltos: Number(r.devueltos),
      tasaActivacion: Number(r.tasa_activacion),
      promDias: Number(r.prom_dias),
    }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// PD Hard cuota 2 por mes de originación / merchant / tienda
// ---------------------------------------------------------------------------

export interface PDHardRow {
  mes: string
  storeName: string
  clientId: string
  denHard: number
  numHard: number
  pdHard: number
}

async function fetchPDHardCuota2Live(): Promise<PDHardRow[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      mes: string; store_name: string; client_id: string; den_hard: string; num_hard: string
    }>(
      `SELECT
        ${sqlMesAr('o.order_delivered_at')} AS mes,
        o.store_name,
        o.client_id::text AS client_id,
        SUM(CASE WHEN ${sqlDiaAr('i.installment_due_at')} < ${SQL_HOY_AR} THEN i.installment_amount ELSE 0 END)::text AS den_hard,
        SUM(CASE WHEN ${sqlDiaAr('i.installment_due_at')} < ${SQL_HOY_AR}
          AND (
            (i.installment_collected_at IS NULL AND i.installment_discarded_at IS NULL)
            OR ${sqlDiaAr('i.installment_collected_at')} > ${sqlDiaAr('i.installment_due_at')} + 1
          ) THEN i.installment_amount ELSE 0 END)::text AS num_hard
      FROM gocuotas_installments i
      JOIN gocuotas_orders o ON o.order_id::text = i.order_id::text
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND i.installment_number = 2
      GROUP BY 1, 2, 3
      ORDER BY 1 DESC`
    )
    return res.rows.filter(r => r.mes !== null).map(r => {
      const den = Number(r.den_hard)
      const num = Number(r.num_hard)
      return {
        mes: r.mes,
        storeName: r.store_name,
        clientId: r.client_id,
        denHard: den,
        numHard: num,
        pdHard: den > 0 ? Math.round((num / den) * 1000) / 10 : 0,
      }
    })
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Alertas de fraude: sucursales sospechosas y cuota 1 alta
// ---------------------------------------------------------------------------

export interface AlertaSucursalOrden {
  orderId: string
  userDni: string
  userName: string
  fecha: string
  monto: number
  bloqueado: boolean
  deviceStatus: string
}

export interface AlertaSucursal {
  storeName: string
  clientId: string
  ordenes: number
  pdHard: number
  asignados: number
  activados: number
  tasaActivacion: number
  detalleOrdenes: AlertaSucursalOrden[]
}

async function fetchAlertasSucursalesLive(): Promise<AlertaSucursal[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    // PD Hard cuota 2 por store (ordenes >20 dias)
    const pdRes = await client.query<{
      store_name: string; client_id: string; ordenes: string; den: string; num: string
    }>(
      `SELECT o.store_name, o.client_id::text AS client_id,
        COUNT(DISTINCT o.order_id)::text AS ordenes,
        SUM(CASE WHEN ${sqlDiaAr('i.installment_due_at')} < ${SQL_HOY_AR} THEN i.installment_amount ELSE 0 END)::text AS den,
        SUM(CASE WHEN ${sqlDiaAr('i.installment_due_at')} < ${SQL_HOY_AR}
          AND ((i.installment_collected_at IS NULL AND i.installment_discarded_at IS NULL)
            OR ${sqlDiaAr('i.installment_collected_at')} > ${sqlDiaAr('i.installment_due_at')} + 1)
          THEN i.installment_amount ELSE 0 END)::text AS num
      FROM gocuotas_installments i
      JOIN gocuotas_orders o ON o.order_id::text = i.order_id::text
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND i.installment_number = 2
        AND ${sqlDiaAr('o.order_created_at')} < ${SQL_HOY_AR} - 20
      GROUP BY 1, 2`
    )

    // Tasa activación por store (ordenes >20 dias)
    const actRes = await client.query<{
      store_name: string; client_id: string; asignados: string; activados: string
    }>(
      `SELECT go.store_name, go.client_id::text AS client_id,
        COUNT(*) FILTER (WHERE d.trustonic_status::text != 'idle')::text AS asignados,
        COUNT(*) FILTER (WHERE d.trustonic_status::text IN ('active', 'locked'))::text AS activados
      FROM devices d
      JOIN gocuotas_orders go ON go.order_id = d.order_id
      WHERE (d.is_test_device = false OR d.is_test_device IS NULL)
        AND d.trustonic_status::text != 'idle'
        AND ${sqlDiaAr('go.order_created_at')} < ${SQL_HOY_AR} - 20
      GROUP BY 1, 2`
    )

    // Merge: join PD + activación por store
    const actMap = new Map<string, { asignados: number; activados: number }>()
    for (const r of actRes.rows) {
      actMap.set(r.store_name, { asignados: Number(r.asignados), activados: Number(r.activados) })
    }

    // Identificar stores alertadas
    const alertStores: string[] = []
    const tempResult: Omit<AlertaSucursal, 'detalleOrdenes'>[] = []
    for (const r of pdRes.rows) {
      const den = Number(r.den)
      const num = Number(r.num)
      const pd = den > 0 ? Math.round((num / den) * 1000) / 10 : 0
      const act = actMap.get(r.store_name)
      const asignados = act?.asignados ?? 0
      const activados = act?.activados ?? 0
      const tasa = asignados > 0 ? Math.round((activados / asignados) * 1000) / 10 : 100

      if (pd > 50 || tasa < 90) {
        alertStores.push(r.store_name)
        tempResult.push({
          storeName: r.store_name,
          clientId: r.client_id,
          ordenes: Number(r.ordenes),
          pdHard: pd,
          asignados,
          activados,
          tasaActivacion: tasa,
        })
      }
    }

    // Traer detalle de órdenes (DNI, bloqueado) de las sucursales alertadas
    const ordenesMap = new Map<string, AlertaSucursalOrden[]>()
    if (alertStores.length > 0) {
      const detRes = await client.query<{
        store_name: string; order_id: string; user_dni: string; user_name: string;
        fecha: string; monto: string; device_status: string | null
      }>(
        `SELECT o.store_name, o.order_id::text AS order_id,
          COALESCE(o.user_dni::text, '') AS user_dni, COALESCE(o.user_name, 'Sin nombre') AS user_name,
          o.order_created_at::date::text AS fecha,
          o.total_order_amount::text AS monto,
          d.trustonic_status::text AS device_status
        FROM gocuotas_orders o
        LEFT JOIN devices d ON d.order_id = o.order_id::text
        WHERE o.order_delivered_at IS NOT NULL
          AND o.order_discarded_at IS NULL
          AND ${sqlDiaAr('o.order_created_at')} < ${SQL_HOY_AR} - 20
          AND o.store_name = ANY($1)
        ORDER BY o.store_name, o.order_created_at DESC`,
        [alertStores]
      )
      for (const r of detRes.rows) {
        let monto = Number(r.monto)
        if (monto > 5000000) monto = monto / 100
        const arr = ordenesMap.get(r.store_name) ?? []
        arr.push({
          orderId: r.order_id,
          userDni: r.user_dni,
          userName: r.user_name,
          fecha: r.fecha,
          monto,
          bloqueado: r.device_status === 'locked',
          deviceStatus: r.device_status || 'sin device',
        })
        ordenesMap.set(r.store_name, arr)
      }
    }

    const result: AlertaSucursal[] = tempResult.map(s => ({
      ...s,
      detalleOrdenes: ordenesMap.get(s.storeName) ?? [],
    }))

    return result.sort((a, b) => b.pdHard - a.pdHard)
  } finally {
    client.release()
  }
}

export interface AlertaCuota1 {
  orderId: string
  storeName: string
  clientId: string
  fecha: string
  totalOrden: number
  cuota1: number
  pctCuota1: number
  bloqueado: boolean
}

async function fetchAlertasCuota1Live(): Promise<AlertaCuota1[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      order_id: string; store_name: string; client_id: string; fecha: string;
      total_order_amount: string; installment_amount: string; pct: string; device_status: string | null
    }>(
      `SELECT o.order_id::text, o.store_name, o.client_id::text AS client_id,
        o.order_created_at::date::text AS fecha,
        o.total_order_amount::text,
        i.installment_amount::text,
        ROUND(100.0 * i.installment_amount / NULLIF(o.total_order_amount, 0), 1)::text AS pct,
        d.trustonic_status::text AS device_status
      FROM gocuotas_installments i
      JOIN gocuotas_orders o ON o.order_id::text = i.order_id::text
      LEFT JOIN devices d ON d.order_id = o.order_id::text
      WHERE i.installment_number = 1
        AND o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND o.total_order_amount > 0
        AND i.installment_amount > o.total_order_amount * 0.5
      ORDER BY pct DESC`
    )
    return res.rows.map(r => {
      let total = Number(r.total_order_amount)
      if (total > 5000000) total = total / 100
      return {
        orderId: r.order_id,
        storeName: r.store_name,
        clientId: r.client_id,
        fecha: r.fecha,
        totalOrden: total,
        cuota1: Number(r.installment_amount),
        pctCuota1: Number(r.pct),
        bloqueado: r.device_status === 'locked',
      }
    })
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Alertas DNI: usuarios con 2+ órdenes y tiendas con usuarios multi-orden
// ---------------------------------------------------------------------------

export interface AlertaDNIDetalle {
  orderId: string
  storeName: string
  clientId: string
  fecha: string
  monto: number
  bloqueado: boolean
}

export interface AlertaDNI {
  userDni: string
  userName: string
  ordenes: number
  bloqueados: number
  primera: string
  ultima: string
  cantTiendas: number
  detalles: AlertaDNIDetalle[]
}

async function fetchAlertasDNILive(): Promise<AlertaDNI[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    // Usuarios con 2+ ordenes
    const users = await client.query<{
      user_dni: string; user_name: string; ordenes: string; primera: string; ultima: string; cant_tiendas: string
    }>(
      `SELECT o.user_dni::text AS user_dni, o.user_name,
        COUNT(*)::text AS ordenes,
        MIN(o.order_created_at::date)::text AS primera,
        MAX(o.order_created_at::date)::text AS ultima,
        COUNT(DISTINCT o.store_name)::text AS cant_tiendas
      FROM gocuotas_orders o
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND o.user_dni IS NOT NULL
      GROUP BY o.user_dni, o.user_name
      HAVING COUNT(*) >= 2
      ORDER BY COUNT(*) DESC`
    )

    // Detalle de ordenes de esos usuarios
    const dnis = users.rows.map(r => r.user_dni)
    if (dnis.length === 0) return []

    const details = await client.query<{
      user_dni: string; order_id: string; store_name: string; client_id: string; fecha: string; monto: string; device_status: string | null
    }>(
      `SELECT o.user_dni::text AS user_dni, o.order_id::text AS order_id,
        o.store_name, o.client_id::text AS client_id,
        o.order_created_at::date::text AS fecha,
        o.total_order_amount::text AS monto,
        d.trustonic_status::text AS device_status
      FROM gocuotas_orders o
      LEFT JOIN devices d ON d.order_id = o.order_id::text
      WHERE o.order_delivered_at IS NOT NULL
        AND o.order_discarded_at IS NULL
        AND o.user_dni = ANY($1::int[])
      ORDER BY o.user_dni, o.order_created_at`,
      [dnis.map(Number)]
    )

    const detailMap = new Map<string, AlertaDNIDetalle[]>()
    for (const d of details.rows) {
      let monto = Number(d.monto)
      if (monto > 5000000) monto = monto / 100
      const arr = detailMap.get(d.user_dni) ?? []
      arr.push({ orderId: d.order_id, storeName: d.store_name, clientId: d.client_id, fecha: d.fecha, monto, bloqueado: d.device_status === 'locked' })
      detailMap.set(d.user_dni, arr)
    }

    return users.rows.map(r => {
      const det = detailMap.get(r.user_dni) ?? []
      return {
        userDni: r.user_dni,
        userName: r.user_name || 'Sin nombre',
        ordenes: Number(r.ordenes),
        bloqueados: det.filter(d => d.bloqueado).length,
        primera: r.primera,
        ultima: r.ultima,
        cantTiendas: Number(r.cant_tiendas),
        detalles: det,
      }
    })
  } finally {
    client.release()
  }
}

export interface AlertaTiendaDNIUser {
  userDni: string
  userName: string
  ordenes: number
  bloqueados: number
}

export interface AlertaTiendaDNI {
  storeName: string
  clientId: string
  usuariosMulti: number
  ordenesDeMulti: number
  bloqueadosTotal: number
  usuarios: AlertaTiendaDNIUser[]
}

async function fetchAlertasTiendaDNILive(): Promise<AlertaTiendaDNI[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    // Solo terceros (excluir client_ids nuestros: GOcelular y GOmarket)
    const res = await client.query<{
      store_name: string; client_id: string; user_dni: string; user_name: string; ordenes: string; bloqueados: string
    }>(
      `WITH multi AS (
        SELECT user_dni FROM gocuotas_orders
        WHERE order_delivered_at IS NOT NULL AND order_discarded_at IS NULL AND user_dni IS NOT NULL
          AND client_id::text NOT IN (${SQL_IDS_NUESTROS})
        GROUP BY user_dni HAVING COUNT(*) >= 2
      )
      SELECT o.store_name, o.client_id::text AS client_id,
        o.user_dni::text AS user_dni, o.user_name,
        COUNT(*)::text AS ordenes,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'locked')::text AS bloqueados
      FROM gocuotas_orders o
      JOIN multi m ON o.user_dni = m.user_dni
      LEFT JOIN devices d ON d.order_id = o.order_id::text
      WHERE o.order_delivered_at IS NOT NULL AND o.order_discarded_at IS NULL
        AND o.client_id::text NOT IN (${SQL_IDS_NUESTROS})
      GROUP BY o.store_name, o.client_id, o.user_dni, o.user_name
      ORDER BY o.store_name, COUNT(*) DESC`
    )

    const map = new Map<string, AlertaTiendaDNI>()
    for (const r of res.rows) {
      const key = r.store_name
      const existing = map.get(key)
      const user: AlertaTiendaDNIUser = {
        userDni: r.user_dni,
        userName: r.user_name || 'Sin nombre',
        ordenes: Number(r.ordenes),
        bloqueados: Number(r.bloqueados),
      }
      if (existing) {
        existing.usuarios.push(user)
        existing.usuariosMulti = new Set(existing.usuarios.map(u => u.userDni)).size
        existing.ordenesDeMulti += Number(r.ordenes)
        existing.bloqueadosTotal += Number(r.bloqueados)
      } else {
        map.set(key, {
          storeName: r.store_name,
          clientId: r.client_id,
          usuariosMulti: 1,
          ordenesDeMulti: Number(r.ordenes),
          bloqueadosTotal: Number(r.bloqueados),
          usuarios: [user],
        })
      }
    }

    return Array.from(map.values()).sort((a, b) => b.usuariosMulti - a.usuariosMulti)
  } finally {
    client.release()
  }
}

/**
 * Compras múltiples el mismo día por sucursal (solo terceros): un DNI con 2+
 * órdenes confirmadas el mismo día en la misma tienda. La clasificación por
 * ritmo (pico vs ruido de fondo) vive en lib/compras-mismo-dia.ts.
 */
async function fetchComprasMismoDiaLive(): Promise<StoreMismoDia[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      store_name: string; client_id: string; user_dni: string; user_name: string | null
      fecha: string; ordenes: string; monto: string; sin_activar: string; bloqueados: string
      primera_venta_store: string
    }>(
      `WITH dev AS (
        SELECT order_id, MIN(trustonic_status::text) AS ts FROM devices GROUP BY order_id
      ), base AS (
        SELECT o.store_name, o.client_id::text AS client_id, o.user_dni::text AS user_dni,
          o.user_name, o.order_created_at::date AS fecha, o.order_id,
          CASE WHEN o.total_order_amount > 5000000 THEN o.total_order_amount / 100.0
               ELSE o.total_order_amount END AS monto,
          d.ts,
          MIN(o.order_created_at::date) OVER (PARTITION BY o.store_name) AS primera_venta
        FROM gocuotas_orders o
        LEFT JOIN dev d ON d.order_id = o.order_id::text
        WHERE o.order_delivered_at IS NOT NULL AND o.order_discarded_at IS NULL
          AND o.user_dni IS NOT NULL AND o.store_name IS NOT NULL
          AND o.client_id::text NOT IN (${SQL_IDS_NUESTROS})
      )
      SELECT store_name, client_id, user_dni, MAX(user_name) AS user_name, fecha::text AS fecha,
        COUNT(DISTINCT order_id)::text AS ordenes, ROUND(SUM(monto))::text AS monto,
        COUNT(*) FILTER (WHERE ts = 'ready_for_use')::text AS sin_activar,
        COUNT(*) FILTER (WHERE ts = 'locked')::text AS bloqueados,
        MAX(primera_venta)::text AS primera_venta_store
      FROM base
      GROUP BY store_name, client_id, user_dni, fecha
      HAVING COUNT(DISTINCT order_id) > 1
      ORDER BY fecha DESC`
    )

    const casos: CasoMismoDia[] = res.rows.map(r => ({
      storeName: r.store_name,
      clientId: r.client_id,
      userDni: r.user_dni,
      userName: r.user_name || 'Sin nombre',
      fecha: r.fecha,
      ordenes: Number(r.ordenes),
      monto: Number(r.monto),
      sinActivar: Number(r.sin_activar),
      bloqueados: Number(r.bloqueados),
      primeraVentaStore: r.primera_venta_store,
    }))
    return armarComprasMismoDia(casos, new Date())
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Alerta 5: Órdenes de terceros sin IMEI asignado
// ---------------------------------------------------------------------------

export interface AlertaSinImeiOrden {
  orderId: string
  userDni: string
  userName: string
  fecha: string
  monto: number
}

export interface AlertaSinImeiTienda {
  storeName: string
  clientId: string
  sinImei: number
  total: number
  ordenes: AlertaSinImeiOrden[]
}

async function fetchAlertasSinImeiLive(): Promise<AlertaSinImeiTienda[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      store_name: string; client_id: string; order_id: string;
      user_dni: string; user_name: string; fecha: string; monto: string
    }>(
      `SELECT o.store_name, o.client_id::text AS client_id,
        o.order_id::text AS order_id,
        COALESCE(o.user_dni::text, '') AS user_dni,
        COALESCE(o.user_name, 'Sin nombre') AS user_name,
        o.order_created_at::date::text AS fecha,
        o.total_order_amount::text AS monto
      FROM gocuotas_orders o
      LEFT JOIN devices d ON d.order_id = o.order_id::text
      WHERE (o.order_delivered_at IS NOT NULL
          OR EXISTS (SELECT 1 FROM gocuotas_installments gi
                     WHERE gi.order_id = o.order_id
                       AND gi.installment_collected_at IS NOT NULL))
        AND o.order_discarded_at IS NULL
        AND o.client_id::text NOT IN (${SQL_IDS_NUESTROS})
        AND d.imei IS NULL
      ORDER BY o.store_name, o.order_created_at DESC`
    )

    const map = new Map<string, AlertaSinImeiTienda>()
    for (const r of res.rows) {
      let monto = Number(r.monto)
      if (monto > 5000000) monto = monto / 100
      const key = r.store_name
      const orden: AlertaSinImeiOrden = {
        orderId: r.order_id, userDni: r.user_dni, userName: r.user_name,
        fecha: r.fecha, monto,
      }
      const existing = map.get(key)
      if (existing) {
        existing.sinImei++
        existing.ordenes.push(orden)
      } else {
        map.set(key, {
          storeName: r.store_name, clientId: r.client_id,
          sinImei: 1, total: 0, ordenes: [orden],
        })
      }
    }

    // Traer totales por tienda para contexto
    const totRes = await client.query<{ store_name: string; total: string }>(
      `SELECT o.store_name, COUNT(*)::text AS total
       FROM gocuotas_orders o
       WHERE (o.order_delivered_at IS NOT NULL
           OR EXISTS (SELECT 1 FROM gocuotas_installments gi
                      WHERE gi.order_id = o.order_id
                        AND gi.installment_collected_at IS NOT NULL))
         AND o.order_discarded_at IS NULL
         AND o.client_id::text NOT IN (${SQL_IDS_NUESTROS})
       GROUP BY o.store_name`
    )
    for (const r of totRes.rows) {
      const t = map.get(r.store_name)
      if (t) t.total = Number(r.total)
    }

    return Array.from(map.values()).sort((a, b) => b.sinImei - a.sinImei)
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Alerta: equipos con todas las cuotas pagadas (posible adelanto sospechoso)
// ---------------------------------------------------------------------------

export interface AlertaCuotasPagadasDetalle {
  orderId: string
  userDni: string
  userName: string
  storeName: string
  clientId: string
  esTercero: boolean
  totalCuotas: number
  fechaOrden: string
  fechaUltimoPago: string
  diasAdelanto: number // dias entre orden y ultimo pago
}

export interface AlertaCuotasPagadas {
  total: number
  promedioAdelanto: number // dias promedio entre creacion y ultimo pago
  detalle: AlertaCuotasPagadasDetalle[]
}

async function fetchAlertaCuotasPagadasLive(): Promise<AlertaCuotasPagadas> {
  const pool = getPool()
  if (!pool) return { total: 0, promedioAdelanto: 0, detalle: [] }

  const client = await pool.connect()
  try {
    const res = await client.query<{
      order_id: string
      user_dni: string
      user_name: string
      store_name: string
      client_id: string
      total_cuotas: string
      fecha_orden: string
      fecha_ultimo_pago: string
      dias_adelanto: string
    }>(`
      WITH pagadas AS (
        SELECT go.order_id, go.user_dni, go.user_name, go.store_name, go.client_id,
          go.order_created_at AS fecha_orden,
          COUNT(i.installment_id)::text AS total_cuotas,
          MAX(i.installment_collected_at)::text AS fecha_ultimo_pago,
          EXTRACT(DAY FROM MAX(i.installment_due_at) - go.order_created_at)::text AS dias_adelanto
        FROM gocuotas_orders go
        JOIN gocuotas_installments i ON i.order_id::text = go.order_id::text
        WHERE go.order_discarded_at IS NULL
          AND go.order_created_at IS NOT NULL
        GROUP BY go.order_id, go.user_dni, go.user_name, go.store_name, go.client_id, go.order_created_at
        HAVING COUNT(i.installment_id) = COUNT(i.installment_collected_at)
          AND COUNT(i.installment_id) > 1
      )
      SELECT * FROM pagadas ORDER BY dias_adelanto ASC
    `)

    const detalle: AlertaCuotasPagadasDetalle[] = res.rows.map(r => ({
      orderId: r.order_id,
      userDni: r.user_dni ?? '',
      userName: r.user_name ?? '',
      storeName: r.store_name,
      clientId: r.client_id,
      // Regla de canales: todo client que no es nuestro (GOcelular ni GOmarket) es tercero
      esTercero: esTerceroClient(r.client_id),
      totalCuotas: Number(r.total_cuotas),
      fechaOrden: r.fecha_orden?.slice(0, 10) ?? '',
      fechaUltimoPago: r.fecha_ultimo_pago?.slice(0, 10) ?? '',
      diasAdelanto: Number(r.dias_adelanto),
    }))

    const promedioAdelanto = detalle.length > 0
      ? Math.round(detalle.reduce((s, d) => s + d.diasAdelanto, 0) / detalle.length)
      : 0

    return { total: detalle.length, promedioAdelanto, detalle }
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Tiempo promedio de entrega: orden confirmada → tracking Andreani creado
// ---------------------------------------------------------------------------

export interface TiempoEntregaData {
  promedioDias: number
  medianaDias: number
  totalEnvios: number
  promedio30d: number
  mediana30d: number
  envios30d: number
  // Orden confirmada → entregado por Andreani (delivered_at)
  promedioEntrega30d: number
  medianaEntrega30d: number
  entregas30d: number
}

async function fetchTiempoEntregaLive(): Promise<TiempoEntregaData> {
  const pool = getPool()
  if (!pool) return { promedioDias: 0, medianaDias: 0, totalEnvios: 0, promedio30d: 0, mediana30d: 0, envios30d: 0, promedioEntrega30d: 0, medianaEntrega30d: 0, entregas30d: 0 }

  const client = await pool.connect()
  try {
    const [allRes, recentRes, entregaRes] = await Promise.all([
      client.query<{ prom: string; mediana: string; total: string }>(
        `SELECT
          ROUND(AVG(EXTRACT(EPOCH FROM (s.created_at - go.order_created_at)) / 86400)::numeric, 1)::text AS prom,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (s.created_at - go.order_created_at)) / 86400)::numeric, 1)::text AS mediana,
          COUNT(*)::text AS total
        FROM shipments s
        JOIN store_orders so ON so.id = s.store_order_id
        JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
        WHERE s.tracking_number IS NOT NULL
          AND go.order_discarded_at IS NULL
          AND go.order_created_at IS NOT NULL
          AND s.created_at > go.order_created_at`
      ),
      client.query<{ prom: string; mediana: string; total: string }>(
        `SELECT
          ROUND(AVG(EXTRACT(EPOCH FROM (s.created_at - go.order_created_at)) / 86400)::numeric, 1)::text AS prom,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (s.created_at - go.order_created_at)) / 86400)::numeric, 1)::text AS mediana,
          COUNT(*)::text AS total
        FROM shipments s
        JOIN store_orders so ON so.id = s.store_order_id
        JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
        WHERE s.tracking_number IS NOT NULL
          AND go.order_discarded_at IS NULL
          AND go.order_created_at IS NOT NULL
          AND s.created_at > go.order_created_at
          AND go.order_created_at >= CURRENT_DATE - 30`
      ),
      // Orden confirmada → entregado (delivered_at de Andreani), últimos 30 días
      client.query<{ prom: string; mediana: string; total: string }>(
        `SELECT
          ROUND(AVG(EXTRACT(EPOCH FROM (s.delivered_at - go.order_created_at)) / 86400)::numeric, 1)::text AS prom,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (s.delivered_at - go.order_created_at)) / 86400)::numeric, 1)::text AS mediana,
          COUNT(*)::text AS total
        FROM shipments s
        JOIN store_orders so ON so.id = s.store_order_id
        JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
        WHERE s.delivered_at IS NOT NULL
          AND go.order_discarded_at IS NULL
          AND go.order_created_at IS NOT NULL
          AND s.delivered_at > go.order_created_at
          AND go.order_created_at >= CURRENT_DATE - 30`
      ),
    ])
    const all = allRes.rows[0]
    const recent = recentRes.rows[0]
    const entrega = entregaRes.rows[0]
    return {
      promedioDias: Number(all.prom),
      medianaDias: Number(all.mediana),
      totalEnvios: Number(all.total),
      promedio30d: Number(recent.prom),
      mediana30d: Number(recent.mediana),
      envios30d: Number(recent.total),
      promedioEntrega30d: Number(entrega.prom ?? 0),
      medianaEntrega30d: Number(entrega.mediana ?? 0),
      entregas30d: Number(entrega.total),
    }
  } finally {
    client.release()
  }
}

/**
 * Accesorios en órdenes pagas de la tienda propia, últimos 30 días corridos
 * (paid_at): cuántas órdenes llevan ≥1 ítem addon y cuánto se facturó de
 * accesorios (unit_price × quantity, EN CENTAVOS — el llamador divide ÷100).
 * Los kits de regalo de los bundles no son ítems addon, no inflan la métrica.
 */
async function fetchAccesoriosVentas30dLive(): Promise<{ ordenes: number; conAccesorios: number; montoCentavos: number }> {
  const pool = getPool()
  if (!pool) return { ordenes: 0, conAccesorios: 0, montoCentavos: 0 }

  const client = await pool.connect()
  try {
    const res = await client.query<{ ordenes: string; con_acc: string; monto: string }>(
      `SELECT
        COUNT(*)::text AS ordenes,
        COUNT(*) FILTER (WHERE a.n > 0)::text AS con_acc,
        COALESCE(SUM(a.monto), 0)::text AS monto
      FROM store_orders o
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS n, SUM(i.unit_price * i.quantity) AS monto
        FROM store_order_items i
        WHERE i.order_id = o.id AND i.kind = 'addon'
      ) a ON true
      WHERE o.paid_at >= now() - interval '30 days'`
    )
    const r = res.rows[0]
    return { ordenes: Number(r.ordenes), conAccesorios: Number(r.con_acc), montoCentavos: Number(r.monto) }
  } finally {
    client.release()
  }
}

// Productos vendidos por la tienda propia en 30 días (ítems device + addon de
// órdenes pagas; los kits de regalo no son ítems y quedan afuera) con el precio
// actual publicado — alimenta la tarjeta "Productos por precio" del Dashboard 360
async function fetchProductosVentas30dLive(): Promise<import('@/lib/productos-precio').ProductoVenta30d[]> {
  const pool = getPool()
  if (!pool) return []
  const client = await pool.connect()
  try {
    const res = await client.query<{ nombre: string; kind: string; precio_cents: string | null; unidades: string; monto_cents: string }>(
      `SELECT
        COALESCE(sp.display_name, i.display_name) AS nombre,
        i.kind,
        MAX(sp.price) FILTER (WHERE sp.status = 'active') AS precio_cents,
        SUM(i.quantity)::text AS unidades,
        SUM(i.unit_price * i.quantity)::text AS monto_cents
      FROM store_order_items i
      JOIN store_orders o ON o.id = i.order_id
      LEFT JOIN store_products sp ON sp.id = i.product_id
      WHERE o.paid_at >= now() - interval '30 days'
      GROUP BY 1, 2`
    )
    return res.rows.map(r => ({
      nombre: r.nombre,
      categoria: (r.kind === 'addon' ? 'accesorio' : 'celular') as 'celular' | 'accesorio',
      precioTienda: r.precio_cents !== null ? Number(r.precio_cents) / 100 : null,
      unidades: Number(r.unidades),
      monto: Number(r.monto_cents) / 100,
    }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Tiempo hasta asignación IMEI por tienda (terceros)
// ---------------------------------------------------------------------------

export interface TiempoAsignacionTienda {
  storeName: string
  clientId: string
  total: number
  dentro5min: number
  dentro30min: number
  entre30y60: number
  mas1h: number
  minMin: number
  maxMin: number
  activos: number
  bloqueados: number
  idle: number
  readyForUse: number
  sinTrustonic: number
}

async function fetchTiempoAsignacionLive(): Promise<TiempoAsignacionTienda[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      store_name: string; client_id: string; total: string
      dentro_5min: string; dentro_30min: string; entre_30_60: string; mas_1h: string
      min_min: string; max_min: string
      activos: string; bloqueados: string; idle: string; ready_for_use: string; sin_trustonic: string
    }>(
      `SELECT
        go.store_name,
        go.client_id::text AS client_id,
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60 <= 5)::text AS dentro_5min,
        COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60 <= 30)::text AS dentro_30min,
        COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60 > 30
          AND EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60 <= 60)::text AS entre_30_60,
        COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60 > 60)::text AS mas_1h,
        ROUND(MIN(EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60)::numeric, 1)::text AS min_min,
        ROUND(MAX(EXTRACT(EPOCH FROM (d.created_at - go.order_delivered_at)) / 60)::numeric, 1)::text AS max_min,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'active')::text AS activos,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'locked')::text AS bloqueados,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'idle')::text AS idle,
        COUNT(*) FILTER (WHERE d.trustonic_status::text = 'ready_for_use')::text AS ready_for_use,
        COUNT(*) FILTER (WHERE d.trustonic_status IS NULL OR d.trustonic_status::text = 'NOT_ENROLLED')::text AS sin_trustonic
      FROM devices d
      JOIN gocuotas_orders go ON go.order_id = d.order_id
      WHERE go.order_discarded_at IS NULL
        AND go.order_delivered_at IS NOT NULL
        AND d.created_at > go.order_delivered_at
        AND (d.is_test_device = false OR d.is_test_device IS NULL)
        AND go.client_id::text NOT IN (${SQL_IDS_NUESTROS})
        AND go.order_delivered_at >= CURRENT_DATE - 90
      GROUP BY go.store_name, go.client_id
      ORDER BY COUNT(*) DESC`
    )
    return res.rows.map(r => ({
      storeName: r.store_name,
      clientId: r.client_id,
      total: Number(r.total),
      dentro5min: Number(r.dentro_5min),
      dentro30min: Number(r.dentro_30min),
      entre30y60: Number(r.entre_30_60),
      mas1h: Number(r.mas_1h),
      minMin: Number(r.min_min),
      maxMin: Number(r.max_min),
      activos: Number(r.activos),
      bloqueados: Number(r.bloqueados),
      idle: Number(r.idle),
      readyForUse: Number(r.ready_for_use),
      sinTrustonic: Number(r.sin_trustonic),
    }))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Órdenes de terceros con IMEI asignado (para control de facturación)
// ---------------------------------------------------------------------------

export interface OrdenConImei {
  orderId: string
  storeName: string
  clientId: string
  fecha: string
  monto: number
  imei: string
  userDni: string
  userName: string
}

async function fetchOrdenesConImeiLive(): Promise<OrdenConImei[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      order_id: string; store_name: string; client_id: string
      fecha: string; monto: string; imei: string
      user_dni: string; user_name: string
    }>(
      `SELECT
        go.order_id::text AS order_id,
        go.store_name,
        go.client_id::text AS client_id,
        COALESCE(go.order_delivered_at, go.order_created_at)::date::text AS fecha,
        go.total_order_amount::text AS monto,
        d.imei,
        COALESCE(go.user_dni::text, '') AS user_dni,
        COALESCE(go.user_name, '') AS user_name
      FROM devices d
      JOIN gocuotas_orders go ON go.order_id = d.order_id
      WHERE (go.order_delivered_at IS NOT NULL
          OR EXISTS (SELECT 1 FROM gocuotas_installments gi
                     WHERE gi.order_id = go.order_id
                       AND gi.installment_collected_at IS NOT NULL))
        AND go.order_discarded_at IS NULL
        AND go.client_id::text NOT IN (${SQL_IDS_NUESTROS})
        AND (d.is_test_device = false OR d.is_test_device IS NULL)
      ORDER BY COALESCE(go.order_delivered_at, go.order_created_at) DESC`
    )
    return res.rows.map(r => {
      let monto = Number(r.monto)
      if (monto > 5000000) monto = monto / 100
      return {
        orderId: r.order_id,
        storeName: r.store_name,
        clientId: r.client_id,
        fecha: r.fecha,
        monto,
        imei: r.imei,
        userDni: r.user_dni,
        userName: r.user_name,
      }
    })
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Control de stock Andreani vs GOcelular (tabla wh_stock_readings)
// ---------------------------------------------------------------------------
// GOcelular corre un job cada 6 horas (00:44/06:44/12:44/18:44 UTC) que
// consulta la API de Andreani por SKU y guarda su stock contra el disponible
// propio. La corrida de las 00:44 falla siempre (ventana de mantenimiento de
// Andreani) — por eso la "última corrida" es la última CON mediciones.
//
// OJO: nuestro_disponible (lo guarda el job) cuenta los available SIN filtrar
// ubicación — incluye lo en tránsito y el depósito propio de GOcuotas
// (verificado 16/9: PBAT0006AR contó 1 WH Andreani + 1 en tránsito). Para el
// control contra Andreani el lado GOcelular se recalcula EN VIVO solo con
// physical_location='andreani_wh'; local y tránsito van aparte como contexto.
//
// Semántica verificada (16/9, hipótesis de Emiliano, 18/29 SKUs exactos y el
// resto explicado por corrimiento horario): and_disponible = stock físico de
// Andreani − pedidos que le ENVIAMOS y aún no pickeó. Nuestro available no
// descuenta esos pedidos (el IMEI se asigna recién al pickear), así que el
// lado GOcelular comparable = available en andreani_wh − enviados sin pickear.
// Los pedidos EN COLA Andreani no los conoce, pero están dentro de ambos
// lados de la comparación (no la distorsionan) y NO tienen color-SKU asignado
// todavía — solo se pueden restar a nivel MODELO, como "disponible real".

export interface ControlStockFila {
  sku: string
  nombre: string
  andTotal: number
  andDisponible: number
  andAsignada: number
  /** Disponibles en el WH de Andreani según GOcelular (en vivo, solo andreani_wh) */
  goAndreani: number
  /** Unidades de pedidos enviados a Andreani sin pickear — CONTEXTO, ya no entra
   * en la dif: Andreani no descuenta esta cola de su disponible (verificado
   * contra el portal 17/9), restarla del lado GO fabricaba positivos falsos */
  goEnviados: number
  /** Disponibles en el depósito propio de GOcuotas (contexto, no entra en la dif) */
  goLocal: number
  /** Disponibles en tránsito a Andreani (contexto, no entra en la dif) */
  goTransito: number
  /** Andreani disponible (corrida) − GOcelular WH Andreani (available) */
  dif: number
  medido: boolean
  error: string | null
}

export interface LecturaControlStock {
  runAt: string | null
  filas: ControlStockFila[]
  /** Unidades vendidas EN COLA (aún sin enviar a Andreani), por nombre de modelo —
   * sin color-SKU asignado todavía; solo restables a nivel modelo */
  enColaPorModelo: { nombre: string; unidades: number }[]
  /** Unidades recibidas en el WH Andreani en las últimas 48h, por modelo —
   * contexto de putaway para las difs negativas (andreani_received_at viene
   * retrodatado: sirve como señal de recepción reciente, no para reconstruir
   * el estado exacto al corte) */
  recepciones48h: { nombre: string; unidades: number }[]
}

/**
 * Lectura EN VIVO del control de stock: última corrida medida de
 * wh_stock_readings + el comparable GO calculado en este instante. La usa
 * SOLO el cron de cortes (/api/cron/control-stock) que corre a los :50,
 * 6 minutos después de cada corrida del job — la UI lee los cortes guardados,
 * nunca esta lectura (Andreani no es tiempo real, comparar en vivo mezcla
 * momentos distintos).
 */
export async function fetchLecturaControlStock(): Promise<LecturaControlStock> {
  const vacio: LecturaControlStock = { runAt: null, filas: [], enColaPorModelo: [], recepciones48h: [] }
  const pool = getPool()
  if (!pool) return vacio

  const client = await pool.connect()
  try {
    const [filasRes, enColaRes, recepcionesRes] = await Promise.all([
      client.query<{
        sku: string
        nombre: string | null
        and_total: number
        and_disponible: number
        and_asignada: number
        go_andreani: number
        go_enviados: number
        go_local: number
        go_transito: number
        medido: boolean
        error: string | null
        run_at: Date
      }>(
        `SELECT r.sku,
                COALESCE(
                  (SELECT dm.name FROM device_model_skus dms
                   JOIN device_models dm ON dm.model_code = dms.model_code
                   WHERE dms.sku = r.sku LIMIT 1),
                  (SELECT sp.display_name FROM store_products sp WHERE sp.sku = r.sku LIMIT 1)
                ) AS nombre,
                r.and_total, r.and_disponible, r.and_asignada,
                COALESCE(inv.wh, 0) AS go_andreani,
                COALESCE(env.unidades, 0) AS go_enviados,
                COALESCE(inv.local, 0) AS go_local,
                COALESCE(inv.transito, 0) AS go_transito,
                r.medido, r.error, r.run_at
         FROM wh_stock_readings r
         LEFT JOIN (
           SELECT sku,
                  COUNT(*) FILTER (WHERE physical_location = 'andreani_wh')::int AS wh,
                  COUNT(*) FILTER (WHERE physical_location = 'local')::int AS local,
                  COUNT(*) FILTER (WHERE physical_location = 'in_transit_andreani')::int AS transito
           FROM inventory_items
           WHERE status = 'available'
           GROUP BY sku
         ) inv ON inv.sku = r.sku
         LEFT JOIN (
           -- Unidades de pedidos enviados a Andreani sin pickear, por color-SKU:
           -- el SKU viaja en las líneas del payload del pedido (la columna
           -- numero_orden_externa está siempre vacía, el SO-* también va en el payload).
           -- Con equipo YA ASIGNADO (pickeado) la unidad salió de available:
           -- volver a restarla sería doble descuento (caso real SO-NDKKGE, +1
           -- fantasma en el primer corte) — misma regla que fetchPendientesPicking.
           SELECT l->'articulo'->>'codigo' AS sku, SUM((l->'articulo'->>'cantidad')::int)::int AS unidades
           FROM andreani_wh_transactions t
           CROSS JOIN LATERAL jsonb_array_elements(t.payload->'pedido'->'lineas') l
           JOIN store_orders so ON so.order_number = t.payload->'pedido'->>'numeroOrdenExterna'
           JOIN andreani_wh_pedidos p ON p.store_order_id = so.id
           WHERE t.tipo = 'pedido' AND t.estado = 'accepted' AND t.superseded_at IS NULL
             AND p.estado IN ('sent', 'picking')
             AND NOT EXISTS (
               SELECT 1 FROM shipments s
               WHERE s.store_order_id = so.id AND s.type = 'outbound' AND s.status <> 'cancelled'
                 AND (s.imei IS NOT NULL OR s.delivered_at IS NOT NULL))
             AND NOT EXISTS (
               SELECT 1 FROM inventory_items ii
               WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text)
           GROUP BY 1
         ) env ON env.sku = r.sku
         WHERE r.run_at = (SELECT MAX(run_at) FROM wh_stock_readings WHERE medido)
           AND (r.medido OR r.error IS NOT NULL OR r.and_total > 0 OR r.nuestro_disponible > 0
                OR COALESCE(inv.wh, 0) > 0)`
      ),
      // Vendido EN COLA (queued/sending): Andreani no lo conoce y el color-SKU
      // aún no está asignado — solo agrupable por modelo
      client.query<{ nombre: string; unidades: string }>(
        `SELECT COALESCE(dm.name, sp.model_code, sp.display_name) AS nombre,
                SUM(soi.quantity)::text AS unidades
         FROM andreani_wh_pedidos p
         JOIN store_orders so ON so.id = p.store_order_id
         JOIN store_order_items soi ON soi.order_id = so.id
         JOIN store_products sp ON sp.id = soi.product_id
         LEFT JOIN device_models dm ON dm.model_code = sp.model_code
         WHERE p.estado IN ('queued', 'sending') AND sp.is_addon = false
         GROUP BY 1`
      ),
      // Recepciones de las últimas 48h por modelo: contexto de putaway para
      // las difs negativas (Andreani puede tardar en reflejar lo recién
      // ingresado). Señal heurística — received_at viene retrodatado.
      client.query<{ nombre: string; unidades: string }>(
        `SELECT COALESCE(
                  (SELECT dm.name FROM device_model_skus dms
                   JOIN device_models dm ON dm.model_code = dms.model_code
                   WHERE dms.sku = ii.sku LIMIT 1),
                  (SELECT sp.display_name FROM store_products sp WHERE sp.sku = ii.sku LIMIT 1),
                  ii.sku
                ) AS nombre,
                COUNT(*)::text AS unidades
         FROM inventory_items ii
         WHERE ii.status = 'available' AND ii.physical_location = 'andreani_wh'
           AND ii.andreani_received_at >= now() - interval '48 hours'
         GROUP BY 1`
      ),
    ])

    const filas: ControlStockFila[] = filasRes.rows
      .map(r => ({
        sku: r.sku,
        nombre: r.nombre ?? r.sku,
        andTotal: Number(r.and_total),
        andDisponible: Number(r.and_disponible),
        andAsignada: Number(r.and_asignada),
        goAndreani: Number(r.go_andreani),
        goEnviados: Number(r.go_enviados),
        goLocal: Number(r.go_local),
        goTransito: Number(r.go_transito),
        dif: Number(r.and_disponible) - Number(r.go_andreani),
        medido: r.medido,
        error: r.error,
      }))
      .sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif) || a.nombre.localeCompare(b.nombre))

    return {
      runAt: filasRes.rows[0]?.run_at ? new Date(filasRes.rows[0].run_at).toISOString() : null,
      filas,
      enColaPorModelo: enColaRes.rows
        .map(r => ({ nombre: r.nombre, unidades: Number(r.unidades) }))
        .sort((a, b) => b.unidades - a.unidades),
      recepciones48h: recepcionesRes.rows
        .map(r => ({ nombre: r.nombre, unidades: Number(r.unidades) }))
        .sort((a, b) => b.unidades - a.unidades),
    }
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Arrepentimientos: cruce DNI → orden propia más reciente (ver spec
// docs/superpowers/specs/2026-10-05-arrepentimientos-design.md)
// ---------------------------------------------------------------------------

export async function fetchOrdenPorDni(dni: string): Promise<OrdenDeDni | null> {
  const pool = getPool()
  if (!pool || !/^\d{6,9}$/.test(dni)) return null
  const client = await pool.connect()
  try {
    const res = await client.query<{
      order_number: string | null
      gocuotas_order_id: string
      gocuotas_status: string | null
      delivered_at: string | null
      producto: string | null
      tracking: string | null
      wh_estado: string | null
      pickeado: boolean
      total: string
    }>(
      `SELECT so.order_number,
              go.order_id::text AS gocuotas_order_id,
              go.order_status AS gocuotas_status,
              go.order_delivered_at::text AS delivered_at,
              so.product_name AS producto,
              (SELECT s.tracking_number FROM shipments s
                WHERE s.store_order_id = so.id
                ORDER BY s.created_at DESC LIMIT 1) AS tracking,
              (SELECT p.estado FROM andreani_wh_pedidos p
                WHERE p.store_order_id = so.id
                ORDER BY p.created_at DESC LIMIT 1) AS wh_estado,
              (EXISTS (SELECT 1 FROM shipments s2
                 WHERE s2.store_order_id = so.id AND s2.type = 'outbound'
                   AND s2.status <> 'cancelled' AND s2.imei IS NOT NULL)
               OR EXISTS (SELECT 1 FROM inventory_items ii
                 WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text)) AS pickeado,
              count(*) OVER ()::text AS total
       FROM gocuotas_orders go
       LEFT JOIN store_orders so ON so.gocuotas_order_id::text = go.order_id::text
       WHERE go.user_dni = $1
         AND go.order_discarded_at IS NULL
         AND go.client_id::text IN (${SQL_IDS_PROPIOS})
       ORDER BY go.order_created_at DESC
       LIMIT 1`,
      [dni]
    )
    const r = res.rows[0]
    if (!r) return null
    return {
      orderNumber: r.order_number,
      gocuotasOrderId: r.gocuotas_order_id,
      gocuotasStatus: r.gocuotas_status,
      deliveredAt: r.delivered_at,
      producto: r.producto,
      tracking: r.tracking,
      otrasOrdenes: Number(r.total) - 1,
      whEstado: r.wh_estado,
      pickeado: r.pickeado,
    }
  } finally {
    client.release()
  }
}

/**
 * Pipeline de fulfillment de un pedido (por order_number SO-…): estado del
 * pedido warehouse + si el equipo ya fue pickeado — el refresh del cron de
 * arrepentimientos lo usa para que Yamila sepa si hay que frenar el picking.
 */
export async function fetchFulfillmentPedido(orderNumber: string): Promise<{ whEstado: string | null; pickeado: boolean } | null> {
  const pool = getPool()
  if (!pool) return null
  const client = await pool.connect()
  try {
    const res = await client.query<{ wh_estado: string | null; pickeado: boolean }>(
      `SELECT (SELECT p.estado FROM andreani_wh_pedidos p
                WHERE p.store_order_id = so.id
                ORDER BY p.created_at DESC LIMIT 1) AS wh_estado,
              (EXISTS (SELECT 1 FROM shipments s2
                 WHERE s2.store_order_id = so.id AND s2.type = 'outbound'
                   AND s2.status <> 'cancelled' AND s2.imei IS NOT NULL)
               OR EXISTS (SELECT 1 FROM inventory_items ii
                 WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text)) AS pickeado
       FROM store_orders so
       WHERE so.order_number = $1
       LIMIT 1`,
      [orderNumber]
    )
    const r = res.rows[0]
    return r ? { whEstado: r.wh_estado, pickeado: r.pickeado } : null
  } finally {
    client.release()
  }
}

/**
 * Estado actual de una orden GOcuotas por order_id, SIN filtrar descartadas:
 * el refresh del cron de arrepentimientos lo usa para que la fila muestre
 * "anulada" cuando Yamila anula la orden (fetchOrdenPorDni excluye discarded).
 */
export async function fetchEstadoOrdenGocuotas(orderId: string): Promise<string | null> {
  const pool = getPool()
  if (!pool) return null
  const client = await pool.connect()
  try {
    const res = await client.query<{ order_status: string | null }>(
      `SELECT order_status FROM gocuotas_orders WHERE order_id::text = $1 LIMIT 1`,
      [orderId]
    )
    return res.rows[0]?.order_status ?? null
  } finally {
    client.release()
  }
}

/** ¿El envío ya tiene SolicitudDeRescate en el tracking de Andreani? */
export async function fetchRescateYaSolicitado(tracking: string): Promise<boolean> {
  const pool = getPool()
  if (!pool) return false
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT 1 FROM shipments s
       WHERE s.tracking_number = $1 AND s.traces::text ILIKE '%SolicitudDeRescate%'
       LIMIT 1`,
      [tracking]
    )
    return res.rows.length > 0
  } finally {
    client.release()
  }
}

/**
 * Stock de GOmarket: inventario del sistema commerce de GOcelular (las compras
 * gomarket van por el webhook Commerce v1 y NUNCA tocan inventory_items ni
 * store_products). sellable = disponible por depósito; in_transit = informado
 * y todavía no recibido por Andreani.
 */
async function fetchStockGomarketLive(): Promise<StockWarehouseRow[]> {
  const pool = getPool()
  if (!pool) return []

  const { rows } = await pool.query<{
    sku: string
    nombre: string
    wh_andreani: string
    wh_gocuotas: string
    en_transito: string
    en_transito_desde: Date | null
  }>(
    `SELECT
      s.sku,
      p.name AS nombre,
      COALESCE(SUM(b.ledger_on_hand) FILTER (WHERE l.kind = 'andreani_wh' AND b.disposition = 'sellable'), 0)::text AS wh_andreani,
      COALESCE(SUM(b.ledger_on_hand) FILTER (WHERE l.kind = 'local' AND b.disposition = 'sellable'), 0)::text AS wh_gocuotas,
      COALESCE(SUM(b.ledger_on_hand) FILTER (WHERE b.disposition = 'in_transit'), 0)::text AS en_transito,
      MIN(b.created_at) FILTER (WHERE b.disposition = 'in_transit' AND b.ledger_on_hand > 0) AS en_transito_desde
    FROM commerce_skus s
    JOIN commerce_products p ON p.id = s.product_id
    LEFT JOIN commerce_inventory_balances b ON b.sku_id = s.id
    LEFT JOIN commerce_inventory_locations l ON l.id = b.location_id
    WHERE s.is_active
    GROUP BY s.sku, p.name
    ORDER BY p.name`,
  )

  return rows.map((r) => {
    const whAndreani = Number(r.wh_andreani)
    const whGocuotas = Number(r.wh_gocuotas)
    return {
      sku: r.sku,
      nombre: r.nombre,
      whAndreani,
      whGocuotas,
      enTransito: Number(r.en_transito),
      enTransitoDesde: r.en_transito_desde ? r.en_transito_desde.toISOString() : null,
      total: whAndreani + whGocuotas,
      tipo: 'accesorio' as const,
      marca: null,
    }
  })
}

/**
 * Pendientes de entrega de GOmarket por SKU y depósito: reservas en 'firm' =
 * orden PAGA que todavía no se despachó. Las otras dos NO cuentan, por la
 * misma regla anti doble descuento de los pendientes GOcelular:
 *  - 'temporary': carritos sin pagar, expiran solos.
 *  - 'committed': al despachar, el sistema de Pedro hace el movimiento 'ship'
 *    (ledger_on_hand −1) y pasa la reserva a committed EN EL MISMO instante
 *    (verificado con el trail de movements, caso Lavarropas Enova 8kg
 *    GM-Q8PU8K 3/12) — la unidad ya salió del físico, restarla de nuevo
 *    daba Disponible real −1.
 * Alimenta las columnas Pend. GO / Pend. Andreani y el Disponible real de las
 * filas gomarket en /inventario/stock — sin esto el stock físico reservado se
 * mostraba como vendible (bug 5/12/2026, LMPH21132BN 9 físicas/9 reservadas
 * figuraba 9 disponibles).
 */
async function fetchPendientesGomarketLive(): Promise<{ gocuotas: Record<string, number>; andreani: Record<string, number> }> {
  const vacio = { gocuotas: {}, andreani: {} }
  const pool = getPool()
  if (!pool) return vacio

  const { rows } = await pool.query<{ via: 'andreani' | 'gocuotas'; sku: string; unidades: string }>(
    `SELECT CASE WHEN l.kind = 'andreani_wh' THEN 'andreani' ELSE 'gocuotas' END AS via,
            s.sku,
            SUM(res.quantity)::text AS unidades
     FROM commerce_inventory_reservations res
     JOIN commerce_skus s ON s.id = res.sku_id
     JOIN commerce_inventory_locations l ON l.id = res.location_id
     WHERE res.status = 'firm'
     GROUP BY 1, 2`,
  )
  const out: { gocuotas: Record<string, number>; andreani: Record<string, number> } = { gocuotas: {}, andreani: {} }
  for (const r of rows) out[r.via][r.sku] = Number(r.unidades)
  return out
}

/**
 * Pedidos GOmarket para la sección Envíos: una fila por grupo de despacho
 * (o por orden paga sin grupo todavía). Historia completa: GOmarket vende desde
 * el 14/11/2026 y la serie de expedidos necesita todo. Solo lectura.
 * Cuando el volumen crezca (decenas de miles de grupos), mover los agregados
 * del reporte a SQL en vez de traer todas las filas.
 */
export async function fetchPedidosGomarket(ahora: Date = new Date()): Promise<PedidoGomarket[]> {
  const rows = await fetchPedidosGomarketRaw()
  return armarPedidosGomarket(rows, ahora.toISOString())
}

// Solo la query se cachea: `ahora` cambia en cada llamada y rompería la clave
export const fetchPedidosGomarketRaw = cachear(async (): Promise<PedidoGomarketRaw[]> => {
  const pool = getPool()
  if (!pool) return []

  type Fila = Omit<PedidoGomarketRaw, 'resendCount' | 'items' | 'productos'> & {
    resendCount: number | string | null
    items: { titulo: string; cantidad: number | string }[] | null
  }
  const client = await pool.connect()
  try {
    const { rows } = await client.query<Fila>(
      `SELECT o.order_number AS "orderNumber", o.status::text AS "orderStatus",
              o.attention_previous_status::text AS "attentionPreviousStatus",
              o.attention_reason AS "attentionReason",
              o.customer_name AS "clienteNombre", o.customer_dni AS "clienteDni",
              o.delivery_type::text AS "deliveryType",
              o.paid_at::text AS "paidAt", o.hold_released_at::text AS "holdReleasedAt",
              o.gocuotas_order_id::text AS "gocuotasOrderId",
              o.withdrawal_requested_at::text AS "withdrawalRequestedAt",
              o.withdrawal_cleared_at::text AS "withdrawalClearedAt",
              g.id::text AS "groupId", g.status::text AS "groupStatus",
              g.resend_count AS "resendCount", l.kind::text AS deposito,
              a.orden_wh AS "ordenWh", a.tracking,
              a.sent_at::text AS "sentAt", a.accepted_at::text AS "acceptedAt",
              a.picking_at::text AS "pickingAt", a.expedido_at::text AS "expedidoAt",
              a.admitted_at::text AS "admittedAt", a.delivered_at::text AS "deliveredAt",
              g.status_changed_at::text AS "statusChangedAt",
              COALESCE(gr.items, od.items, '[]'::jsonb) AS items
       FROM commerce_orders o
       LEFT JOIN commerce_fulfillment_groups g ON g.order_id = o.id
       LEFT JOIN commerce_fulfillment_attempts a ON a.id = g.current_attempt_id
       LEFT JOIN commerce_inventory_locations l ON l.id = g.location_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('titulo', oi.title, 'cantidad', gi.quantity)) AS items
         FROM commerce_fulfillment_group_items gi
         JOIN commerce_order_items oi ON oi.id = gi.order_item_id
         WHERE gi.group_id = g.id
       ) gr ON true
       LEFT JOIN LATERAL (
         -- orden paga sin grupo de despacho todavía: sus ítems salen de la orden
         SELECT jsonb_agg(jsonb_build_object('titulo', oi.title, 'cantidad', oi.quantity)) AS items
         FROM commerce_order_items oi
         WHERE g.id IS NULL AND oi.order_id = o.id
       ) od ON true
       WHERE o.paid_at IS NOT NULL`
    )
    return rows.map(r => ({
      ...r,
      resendCount: Number(r.resendCount ?? 0),
      items: (r.items ?? []).map(i => ({ titulo: i.titulo, cantidad: Number(i.cantidad) })),
      productos: null,
    }))
  } finally {
    client.release()
  }
}, 'pedidos-gomarket', CINCO_MIN)

/**
 * Grupos de despacho del «Depósito local» de GoMarket, con el SKU de cada
 * ítem. Sin DNI. Sin caché y SIN tragarse
 * el error: la usa el corte diario, que no puede confundir «réplica caída» con
 * «nada para preparar».
 */
export async function fetchPedidosLocalesRawVivo(): Promise<PedidoLocalRaw[]> {
  const pool = getPool()
  if (!pool) throw new Error('GOCELULAR_DB_URL sin configurar')
  const client = await pool.connect()
  try {
    const { rows } = await client.query<Omit<PedidoLocalRaw, 'items'> & { items: { sku: string | null; titulo: string; cantidad: number | string; dosCajas?: boolean | null }[] | null }>(
      `SELECT g.id::text AS "groupId", o.order_number AS "orderNumber",
              o.status::text AS "orderStatus", o.attention_previous_status::text AS "attentionPreviousStatus",
              o.attention_reason AS "attentionReason",
              g.status::text AS "groupStatus",
              o.customer_name AS "clienteNombre", o.delivery_type::text AS "deliveryType",
              o.paid_at::text AS "paidAt", o.hold_released_at::text AS "holdReleasedAt", o.hold_until::text AS "holdUntil",
              o.withdrawal_requested_at::text AS "withdrawalRequestedAt", o.withdrawal_cleared_at::text AS "withdrawalClearedAt",
              a.tracking, a.sent_at::text AS "sentAt", a.accepted_at::text AS "acceptedAt",
              a.admitted_at::text AS "admittedAt", a.delivered_at::text AS "deliveredAt",
              g.status_changed_at::text AS "statusChangedAt",
              -- Envío en dos cajas (aires split): el seguimiento de cada una, la caja 1 primero
              (SELECT array_agg(b.tracking ORDER BY b.box) FROM commerce_fulfillment_attempt_boxes b WHERE b.attempt_id = a.id AND b.tracking IS NOT NULL) AS "trackingsCajas",
              COALESCE(gr.items, '[]'::jsonb) AS items
       FROM commerce_fulfillment_groups g
       JOIN commerce_orders o ON o.id = g.order_id
       JOIN commerce_inventory_locations l ON l.id = g.location_id AND l.kind = 'local'
       LEFT JOIN commerce_fulfillment_attempts a ON a.id = g.current_attempt_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('sku', COALESCE(s.sku, oi.sku_code), 'titulo', oi.title, 'cantidad', gi.quantity, 'dosCajas', s.second_weight_kg IS NOT NULL)) AS items
         FROM commerce_fulfillment_group_items gi
         JOIN commerce_order_items oi ON oi.id = gi.order_item_id
         LEFT JOIN commerce_skus s ON s.id = oi.sku_id
         WHERE gi.group_id = g.id
       ) gr ON true
       WHERE o.paid_at IS NOT NULL`
    )
    // Órdenes de GOcelular que despacha el depósito de Go, según lo que indica
    // GOcelular: orden «paid» con pago registrado y sin cancelar, compra
    // confirmada en GOcuotas (últimos 45 días) sin descartar ni anular a mano,
    // sin reembolso y que NUNCA tuvo pedido al warehouse de Andreani (uno
    // cancelado es casi siempre un arrepentimiento). Sin etiqueta = a preparar.
    // El arrepentimiento registrado en el 360 lo cruza lib/actions/despachos-locales.ts.
    const celulares = await client.query<Omit<PedidoLocalRaw, 'items' | 'origen'> & { producto: string | null }>(
      `SELECT 'cel-' || so.id::text AS "groupId", so.order_number::text AS "orderNumber",
              so.status::text AS "orderStatus", NULL AS "attentionPreviousStatus",
              COALESCE(sh.status::text, 'queued') AS "groupStatus",
              so.customer_name AS "clienteNombre",
              CASE WHEN so.shipping_branch_id IS NOT NULL THEN 'branch' ELSE 'home' END AS "deliveryType",
              so.paid_at::text AS "paidAt", NULL AS "holdReleasedAt",
              sh.tracking_number AS tracking, sh.created_at::text AS "sentAt", NULL AS "acceptedAt",
              sh.admitted_at::text AS "admittedAt", sh.delivered_at::text AS "deliveredAt",
              sh.updated_at::text AS "statusChangedAt",
              so.product_name AS producto
       FROM store_orders so
       JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
       LEFT JOIN LATERAL (
         SELECT s.status, s.tracking_number, s.created_at, s.updated_at, s.admitted_at, s.delivered_at
         FROM shipments s
         WHERE s.store_order_id = so.id AND s.type = 'outbound'
           AND s.status <> 'cancelled' AND s.tracking_number IS NOT NULL
         ORDER BY s.created_at DESC LIMIT 1
       ) sh ON true
       WHERE so.status = 'paid' AND so.paid_at IS NOT NULL AND so.cancelled_at IS NULL
         AND go.order_delivered_at IS NOT NULL
         AND go.order_delivered_at > now() - interval '45 days'
         AND go.order_status <> 'discarded'
         AND go.manually_cancelled_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM gocuotas_order_refunds r WHERE r.store_order_id = so.id)
         AND NOT EXISTS (SELECT 1 FROM andreani_wh_pedidos p WHERE p.store_order_id = so.id)`
    )
    return [
      ...rows.map(r => ({ ...r, items: (r.items ?? []).map(i => ({ sku: i.sku, titulo: i.titulo, cantidad: Number(i.cantidad), ...(i.dosCajas && { dosCajas: true }) })) })),
      ...celulares.rows.map(({ producto, ...r }) => ({ ...r, origen: 'gocelular' as const, items: [{ sku: null, titulo: producto ?? 'Celular', cantidad: 1 }] })),
    ]
  } finally {
    client.release()
  }
}

/** La misma consulta, cacheada 5 min, para la pestaña Warehouses locales. */
/** Etiqueta de la copia guardada: quien cambia algo que la pestaña muestra la descarta con revalidateTag */
export const TAG_PEDIDOS_LOCALES = 'pedidos-locales'
export const fetchPedidosLocalesRaw = cachear(fetchPedidosLocalesRawVivo, 'pedidos-locales', CINCO_MIN, [TAG_PEDIDOS_LOCALES])

/**
 * Precio y tachado publicados en GOmarket por SKU (commerce_listing_skus, EN
 * PESOS — verificado 11/11/2026: JBL Charge 6 = 521100 ✓). Solo la tienda
 * go-market, filas activas de listings published; si un SKU tuviera varios
 * listings gana el más reciente (hoy no hay duplicados).
 *
 * SIN cache (17/12/2026): es lo que viaja como expected_* al publicar precios
 * (lib/gomarket-prices.ts) — un dato de hace una hora rebota con price_drift —
 * y lo que muestra la columna «Tienda GOmarket» apenas se publica.
 * Los montos salen como texto, tal cual están en la base.
 */
export async function fetchListingsGomarketVivo(): Promise<Record<string, { price: string; compareAt: string | null }>> {
  const pool = getPool()
  if (!pool) throw new Error('GOCELULAR_DB_URL sin configurar')
  const { rows } = await pool.query<{ sku: string; price: string; compare_at_price: string | null }>(
    `SELECT DISTINCT ON (cs.sku) cs.sku, cls.price::text AS price, cls.compare_at_price::text AS compare_at_price
     FROM commerce_listing_skus cls
     JOIN commerce_skus cs ON cs.id = cls.sku_id
     JOIN commerce_listings cl ON cl.id = cls.listing_id
     JOIN commerce_storefronts sf ON sf.id = cl.storefront_id
     WHERE cls.is_active AND cl.status = 'published' AND sf.slug = 'go-market'
     ORDER BY cs.sku, cls.created_at DESC`,
  )
  const out: Record<string, { price: string; compareAt: string | null }> = {}
  for (const r of rows) out[r.sku] = { price: r.price, compareAt: r.compare_at_price }
  return out
}

/**
 * Fecha de confirmación de compra (gocuotas_orders.order_delivered_at — es la
 * confirmación, no la entrega física) por order_number de la tienda. Solo
 * órdenes con confirmación conocida.
 */
export async function fetchConfirmacionOrdenes(orderNumbers: string[]): Promise<Record<string, string>> {
  const pool = getPool()
  if (!pool || orderNumbers.length === 0) return {}
  const { rows } = await pool.query<{ order_number: string; confirmada: Date }>(
    `SELECT so.order_number::text AS order_number, go.order_delivered_at AS confirmada
     FROM store_orders so
     JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
     WHERE so.order_number::text = ANY($1) AND go.order_delivered_at IS NOT NULL`,
    [orderNumbers],
  )
  return Object.fromEntries(rows.map((r) => [r.order_number, r.confirmada.toISOString()]))
}

export interface OrdenPreparacionCruda {
  orderNumber: string
  cliente: string
  dni: string
  producto: string
  confirmadaAt: string
  tracking: string | null
  whEstado: string | null
  whRazon: string | null
  stockDisponible: number | null
  imeiAsignado: string | null
  gocuotasOrderId: string | null
  gocuotasStatus: string | null
  trustonicStatus: string | null
  trustonicUpdatedAt: string | null
}

/**
 * Universo para Demoras de PREPARACIÓN: órdenes propias confirmadas en GOcuotas
 * (order_delivered_at, últimos 45 días) y NO anuladas, con su tracking
 * outbound (si existe), el último pedido de warehouse y el stock disponible
 * del modelo (match por nombre normalizado, se resuelve en el caller).
 */
async function fetchOrdenesPreparacionLive(): Promise<{ ordenes: OrdenPreparacionCruda[]; disponiblesPorNombre: { nombre: string; disponibles: number }[] }> {
  const pool = getPool()
  if (!pool) return { ordenes: [], disponiblesPorNombre: [] }
  const client = await pool.connect()
  try {
    const [ordenesRes, stockRes] = await Promise.all([
      client.query<{
        order_number: string
        cliente: string | null
        dni: string | null
        producto: string | null
        confirmada: Date
        tracking: string | null
        wh_estado: string | null
        wh_razon: string | null
        imei_asignado: string | null
        gocuotas_order_id: string | null
        gocuotas_status: string | null
        trustonic_status: string | null
        trustonic_updated_at: string | null
      }>(
        `SELECT
          so.order_number::text AS order_number,
          so.customer_name AS cliente,
          so.customer_dni AS dni,
          so.product_name AS producto,
          go.order_delivered_at AS confirmada,
          (SELECT s.tracking_number FROM shipments s
            WHERE s.store_order_id = so.id AND s.type = 'outbound'
              AND s.status <> 'cancelled' AND s.tracking_number IS NOT NULL
            ORDER BY s.created_at DESC LIMIT 1) AS tracking,
          (SELECT p.estado FROM andreani_wh_pedidos p
            WHERE p.store_order_id = so.id
            ORDER BY p.created_at DESC LIMIT 1) AS wh_estado,
          (SELECT p.razon FROM andreani_wh_pedidos p
            WHERE p.store_order_id = so.id
            ORDER BY p.created_at DESC LIMIT 1) AS wh_razon,
          asig.imei AS imei_asignado,
          go.order_id::text AS gocuotas_order_id,
          go.order_status AS gocuotas_status,
          d.trustonic_status::text AS trustonic_status,
          d.updated_at::text AS trustonic_updated_at
        FROM store_orders so
        JOIN gocuotas_orders go ON go.order_id::text = so.gocuotas_order_id::text
        LEFT JOIN LATERAL (
          SELECT ii.imei FROM inventory_items ii
          WHERE ii.assigned_to_order_id::text = so.gocuotas_order_id::text
          LIMIT 1
        ) asig ON true
        LEFT JOIN devices d ON d.imei = asig.imei
        WHERE go.order_delivered_at IS NOT NULL
          AND go.order_delivered_at > now() - interval '45 days'
          AND go.order_status <> 'discarded'
          AND so.status <> 'cancelled'`,
      ),
      client.query<{ nombre: string; disponibles: string }>(
        `SELECT COALESCE(dm.name, ii.model_code) AS nombre, COUNT(*)::text AS disponibles
         FROM inventory_items ii
         LEFT JOIN device_models dm ON dm.model_code = ii.model_code
         WHERE ii.status = 'available' AND ii.physical_location IS DISTINCT FROM 'in_transit_andreani'
         GROUP BY 1`,
      ),
    ])
    return {
      ordenes: ordenesRes.rows.map((r) => ({
        orderNumber: r.order_number,
        cliente: r.cliente ?? '—',
        dni: r.dni ?? '—',
        producto: r.producto ?? '—',
        confirmadaAt: r.confirmada.toISOString(),
        tracking: r.tracking,
        whEstado: r.wh_estado,
        whRazon: r.wh_razon,
        stockDisponible: null,
        imeiAsignado: r.imei_asignado,
        gocuotasOrderId: r.gocuotas_order_id,
        gocuotasStatus: r.gocuotas_status,
        trustonicStatus: r.trustonic_status,
        trustonicUpdatedAt: r.trustonic_updated_at,
      })),
      disponiblesPorNombre: stockRes.rows.map((r) => ({ nombre: r.nombre, disponibles: Number(r.disponibles) })),
    }
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// --- Seguros ---
// Seguro por robo: ventas asegurables (link GOcelular↔GOcuotas) y novedades
// de ciclo de vida de los certificados ya emitidos. Lógica pura en
// lib/seguros.ts; estos fetchers solo traen datos crudos de la réplica
// (`getPool()`) y de la base directa de GOcuotas (`getGocuotasPool()`).
// ---------------------------------------------------------------------------

/**
 * Ventas con asignación de IMEI vigente y lista para control (listas para
 * asegurar), vinculadas desde `desdeISO` en adelante. El JOIN a
 * `store_orders` ya limita el universo a tienda propia (las órdenes de
 * terceros/consignación no tienen fila en `store_orders`).
 */
export async function fetchVentasAsegurables(desdeISO: string): Promise<VentaAsegurable[]> {
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{
      gocuotas_order_id: string
      store_order_id: string
      pedido_numero: string
      paid_at: string
      order_created_at: string
      imei: string
      dni: string | null
      cliente: string | null
      shipping_street: string | null
      shipping_number: string | null
      shipping_floor: string | null
      shipping_apartment: string | null
      branch_address: string | null
      cp: string | null
      localidad: string | null
      articulo: string
    }>(
      `SELECT oda.order_id AS gocuotas_order_id,
              so.id::text AS store_order_id,
              so.order_number AS pedido_numero,
              so.paid_at::text AS paid_at,
              go.order_created_at::text AS order_created_at,
              oda.imei AS imei,
              so.customer_dni AS dni,
              so.customer_name AS cliente,
              so.shipping_street AS shipping_street,
              so.shipping_number AS shipping_number,
              so.shipping_floor AS shipping_floor,
              so.shipping_apartment AS shipping_apartment,
              so.shipping_branch_address AS branch_address,
              so.shipping_postal_code AS cp,
              so.shipping_city AS localidad,
              so.product_name AS articulo
       FROM order_device_assignments oda
       JOIN gocuotas_orders go ON go.order_id = oda.order_id
       JOIN store_orders so ON so.gocuotas_order_id = oda.order_id
       WHERE oda.state = 'ready_for_control'
         AND oda.unlinked_at IS NULL
         AND length(oda.imei) = 15
         AND so.paid_at IS NOT NULL
         AND so.paid_at >= $1`,
      [desdeISO]
    )
    return res.rows.map((r) => ({
      gocuotasOrderId: r.gocuotas_order_id,
      storeOrderId: r.store_order_id,
      pedidoNumero: r.pedido_numero,
      paidAt: r.paid_at,
      orderCreatedAt: r.order_created_at,
      imei: r.imei,
      dni: r.dni,
      cliente: r.cliente,
      shippingStreet: r.shipping_street,
      shippingNumber: r.shipping_number,
      shippingFloor: r.shipping_floor,
      shippingApartment: r.shipping_apartment,
      branchAddress: r.branch_address,
      cp: r.cp,
      localidad: r.localidad,
      articulo: r.articulo,
    }))
  } finally {
    client.release()
  }
}

/**
 * Email del cliente por store_order_id (para el mail de bienvenida del seguro).
 * Solo devuelve entradas con email no vacío — un pedido sin email simplemente
 * no aparece en el mapa y el caller lo saltea.
 */
export async function fetchEmailsPorStoreOrder(storeOrderIds: string[]): Promise<Map<string, string>> {
  const pool = getPool()
  if (!pool || storeOrderIds.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ id: string; email: string | null }>(
      `SELECT id::text AS id, customer_email AS email
       FROM store_orders
       WHERE id::text = ANY($1)`,
      [storeOrderIds]
    )
    const map = new Map<string, string>()
    for (const r of res.rows) {
      const email = (r.email ?? '').trim()
      if (email) map.set(r.id, email)
    }
    return map
  } finally {
    client.release()
  }
}

/**
 * IMEI de la asignación vigente (no desvinculada) por order_id. Si una orden
 * tuviera más de una asignación vigente (no debería pasar en operación
 * normal), gana la de `linked_at` más reciente.
 */
export async function fetchImeiActualPorOrden(orderIds: string[]): Promise<Map<string, string>> {
  const pool = getPool()
  if (!pool || orderIds.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ order_id: string; imei: string }>(
      `SELECT DISTINCT ON (order_id) order_id, imei
       FROM order_device_assignments
       WHERE order_id = ANY($1) AND unlinked_at IS NULL
       ORDER BY order_id, linked_at DESC`,
      [orderIds]
    )
    return new Map(res.rows.map((r) => [r.order_id, r.imei]))
  } finally {
    client.release()
  }
}

/** Órdenes descartadas (de las dadas) con la fecha de descarte. */
export async function fetchOrdenesDescartadas(orderIds: string[]): Promise<Map<string, string>> {
  const pool = getPool()
  if (!pool || orderIds.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ order_id: string; fecha: string }>(
      `SELECT order_id, order_discarded_at::date::text AS fecha
       FROM gocuotas_orders
       WHERE order_id = ANY($1) AND order_discarded_at IS NOT NULL`,
      [orderIds]
    )
    return new Map(res.rows.map((r) => [r.order_id, r.fecha]))
  } finally {
    client.release()
  }
}

/**
 * Órdenes de GOcelular con contracargo, con la fecha del primer chargeback.
 * Misma base/joins que `fetchOrderIdsConContracargo` (base directa de
 * GOcuotas, tiendas `LIKE '%gocelular%'`), agregando `MIN(created_at)`.
 */
export async function fetchContracargosConFecha(): Promise<Map<string, string>> {
  const gocuotasPool = getGocuotasPool()
  if (!gocuotasPool) return new Map()

  const client = await gocuotasPool.connect()
  try {
    const res = await client.query<{ order_id: string; fecha: string }>(
      `SELECT o.id AS order_id, MIN(c.created_at)::date::text AS fecha
       FROM chargebacks c
       JOIN installments i ON c.chargebackeable_id = i.id AND c.chargebackeable_type = 'Installment'
       JOIN orders o ON i.order_id = o.id
       WHERE o.store_id IN (SELECT id FROM stores WHERE LOWER(name) LIKE '%gocelular%')
       GROUP BY o.id`
    )
    return new Map(res.rows.map((r) => [String(r.order_id), r.fecha]))
  } finally {
    client.release()
  }
}

/**
 * Factura B autorizada por orden (una por orden, la más vieja). Prefiere
 * `invoice_scope = 'device'` sobre `'order'` cuando existen las dos.
 */
export async function fetchFacturasBPorOrden(
  orderIds: string[]
): Promise<Map<string, { numero: string; fecha: string }>> {
  const pool = getPool()
  if (!pool || orderIds.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ gocuotas_order_id: string; numero: string; fecha: string }>(
      `SELECT DISTINCT ON (gocuotas_order_id)
              gocuotas_order_id,
              invoice_number AS numero,
              authorized_at::date::text AS fecha
       FROM invoices
       WHERE type::text = 'factura_b'
         AND status::text = 'authorized'
         AND gocuotas_order_id = ANY($1)
         AND invoice_scope IN ('device', 'order')
       ORDER BY gocuotas_order_id,
                (CASE WHEN invoice_scope = 'device' THEN 0 ELSE 1 END),
                authorized_at ASC`,
      [orderIds]
    )
    return new Map(res.rows.map((r) => [r.gocuotas_order_id, { numero: r.numero, fecha: r.fecha }]))
  } finally {
    client.release()
  }
}

/**
 * Estado de mora de una orden: hay mora si existe una cuota vencida, no
 * cobrada y no descartada. `diasMaximos` es el peor atraso entre esas cuotas.
 */
export async function fetchCuotasMora(orderId: string): Promise<{ enMora: boolean; diasMaximos: number }> {
  const pool = getPool()
  if (!pool) return { enMora: false, diasMaximos: 0 }

  const client = await pool.connect()
  try {
    const res = await client.query<{ dias_maximos: number | null }>(
      `SELECT MAX(days_overdue) AS dias_maximos
       FROM gocuotas_installments
       WHERE order_id = $1
         AND installment_due_at < now()
         AND installment_collected_at IS NULL
         AND installment_discarded_at IS NULL`,
      [orderId]
    )
    const diasMaximos = res.rows[0]?.dias_maximos
    if (diasMaximos === null || diasMaximos === undefined) return { enMora: false, diasMaximos: 0 }
    return { enMora: true, diasMaximos: Number(diasMaximos) }
  } finally {
    client.release()
  }
}

export type MoraOrden = { diasMora: number; deudaTotal: number }

/**
 * Mora por orden en batch (réplica GOcuotas), para la tabla de Certificados
 * de /seguros y los casos de Siniestros: diasMora = días de atraso de la
 * cuota VENCIDA impaga más vieja (0 = al día), deudaTotal = $ de TODAS las
 * cuotas impagas no descartadas (vencidas + por vencer — lo que falta cobrar
 * de la orden). Órdenes sin cuotas impagas no aparecen en el Map (= al día
 * sin deuda).
 */
export async function fetchMoraPorOrdenes(orderIds: string[]): Promise<Map<string, MoraOrden>> {
  const pool = getPool()
  if (!pool || orderIds.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ order_id: string; dias_mora: number | null; deuda_total: string }>(
      `SELECT order_id,
              MAX(CASE WHEN installment_due_at < now() THEN days_overdue END) AS dias_mora,
              COALESCE(SUM(installment_amount), 0)::text AS deuda_total
       FROM gocuotas_installments
       WHERE order_id = ANY($1)
         AND installment_collected_at IS NULL
         AND installment_discarded_at IS NULL
       GROUP BY order_id`,
      [orderIds]
    )
    return new Map(
      res.rows.map((r) => [
        r.order_id,
        { diasMora: r.dias_mora !== null ? Number(r.dias_mora) : 0, deudaTotal: Number(r.deuda_total) },
      ])
    )
  } finally {
    client.release()
  }
}

/** Costo (`inventory_items.price`, sin IVA) por IMEI — fallback cuando no hay costo por modelo. */
export async function fetchCostoPorImei(imeis: string[]): Promise<Map<string, number>> {
  const pool = getPool()
  if (!pool || imeis.length === 0) return new Map()

  const client = await pool.connect()
  try {
    const res = await client.query<{ imei: string; price: string | null }>(
      `SELECT imei, price
       FROM inventory_items
       WHERE imei = ANY($1) AND price IS NOT NULL`,
      [imeis]
    )
    return new Map(res.rows.filter((r) => r.price !== null).map((r) => [r.imei, Number(r.price)]))
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Versiones cacheadas (audit de performance, novedad de Pedro 31/10/2026):
// estas lecturas son agregaciones analíticas — servirlas con TTL evita
// re-ejecutarlas contra la base de GOcelular en cada visita. Lo operativo
// (ventas de hoy, lookups por orden/IMEI/tracking, crons de sync) NO se
// cachea y sigue en vivo más arriba.
// ---------------------------------------------------------------------------
export const fetchVentasGeografia = cachear(fetchVentasGeografiaLive, 'ventas-geografia', UNA_HORA)
export const fetchVentasUlt30d = cachear(fetchVentasUlt30dLive, 'ventas-ult30d-ar', UNA_HORA)
// Sin caché: "Ventas del día" y la píldora Hoy de /inventario muestran el mismo
// número, y con TTL distintos se desfasan. Son consultas de menos de 0,5 s.
export const fetchVentasGomarket = fetchVentasGomarketLive
export const fetchVentasGomarketPorProducto = fetchVentasGomarketPorProductoLive
export const fetchVentasPorModelo = fetchVentasPorModeloLive
export const fetchVentasMensualesMarca13m = cachear(fetchVentasMensualesMarca13mLive, 'ventas-mensuales-marca13m-ar', UNA_HORA)
export const fetchVentasMensuales13m = cachear(fetchVentasMensuales13mLive, 'ventas-mensuales13m-ar', UNA_HORA)
export const fetchVentasHistoricas = cachear(fetchVentasHistoricasLive, 'ventas-historicas-v3', UNA_HORA)
export const fetchContracargos = cachear(fetchContracargosLive, 'contracargos', UNA_HORA)
export const fetchOrderIdsConContracargo = cachear(fetchOrderIdsConContracargoLive, 'order-ids-con-contracargo', UNA_HORA)
export const fetchOrderIdsTransicion30d = cachear(fetchOrderIdsTransicion30dLive, 'order-ids-transicion30d', UNA_HORA)
export const fetchVentasPropiasPorModelo = cachear(fetchVentasPropiasPorModeloLive, 'ventas-propias-por-modelo', UNA_HORA)
export const fetchSalidasKitsDiarias = cachear(fetchSalidasKitsDiariasLive, 'salidas-kits-diarias-ar', UNA_HORA)
export const fetchVentasTerceros = cachear(fetchVentasTercerosLive, 'ventas-terceros', UNA_HORA)
export const fetchTrustonicStats = cachear(fetchTrustonicStatsLive, 'trustonic-stats', UNA_HORA)
export const fetchVentasPorMarca = cachear(fetchVentasPorMarcaLive, 'ventas-por-marca-ar', UNA_HORA)
export const fetchBloqueadosVsMora = cachear(fetchBloqueadosVsMoraLive, 'bloqueados-vs-mora', UNA_HORA)
export const fetchConversionGocuotas = cachear(fetchConversionGocuotasLive, 'conversion-gocuotas-v3', UNA_HORA)
export const fetchActivacionPorMes = cachear(fetchActivacionPorMesLive, 'activacion-por-mes', UNA_HORA)
export const fetchPDHardCuota2 = cachear(fetchPDHardCuota2Live, 'pdhard-cuota2-ar', UNA_HORA)
export const fetchAlertasSucursales = cachear(fetchAlertasSucursalesLive, 'alertas-sucursales-ar', UNA_HORA)
export const fetchAlertasCuota1 = cachear(fetchAlertasCuota1Live, 'alertas-cuota1', UNA_HORA)
export const fetchAlertasDNI = cachear(fetchAlertasDNILive, 'alertas-dni', UNA_HORA)
export const fetchAlertasTiendaDNI = cachear(fetchAlertasTiendaDNILive, 'alertas-tienda-dni', UNA_HORA)
export const fetchComprasMismoDia = cachear(fetchComprasMismoDiaLive, 'compras-mismo-dia', UNA_HORA)
export const fetchAlertasSinImei = cachear(fetchAlertasSinImeiLive, 'alertas-sin-imei', UNA_HORA)
export const fetchAlertaCuotasPagadas = cachear(fetchAlertaCuotasPagadasLive, 'alerta-cuotas-pagadas', UNA_HORA)
export const fetchTiempoEntrega = cachear(fetchTiempoEntregaLive, 'tiempo-entrega', UNA_HORA)
export const fetchAccesoriosVentas30d = cachear(fetchAccesoriosVentas30dLive, 'accesorios-ventas30d', UNA_HORA)
// clave -v2: el shape sumó `categoria` y el data cache de Vercel sobrevive deploys
export const fetchProductosVentas30d = cachear(fetchProductosVentas30dLive, 'productos-ventas30d-v2', UNA_HORA)
export const fetchTiempoAsignacion = cachear(fetchTiempoAsignacionLive, 'tiempo-asignacion', UNA_HORA)
export const fetchOrdenesConImei = cachear(fetchOrdenesConImeiLive, 'ordenes-con-imei', UNA_HORA)
export const fetchProductosStock = cachear(fetchProductosStockLive, 'productos-stock', UNA_HORA)
export const fetchKnoxGuardDevices = cachear(fetchKnoxGuardDevicesLive, 'knox-guard-devices', MEDIA_HORA)
export const fetchStockPorWarehouse = cachear(fetchStockPorWarehouseLive, 'stock-por-warehouse', CINCO_MIN)
export const fetchPendientesPicking = cachear(fetchPendientesPickingLive, 'pendientes-picking', CINCO_MIN)
export const fetchStockPropioDetalle = cachear(fetchStockPropioDetalleLive, 'stock-propio-detalle', CINCO_MIN)
export const fetchStockPropio = cachear(fetchStockPropioLive, 'stock-propio', CINCO_MIN)
export const fetchAddonStock = cachear(fetchAddonStockLive, 'addon-stock', CINCO_MIN)
export const fetchStockGomarket = cachear(fetchStockGomarketLive, 'stock-gomarket', CINCO_MIN)
export const fetchPendientesGomarket = cachear(fetchPendientesGomarketLive, 'pendientes-gomarket', CINCO_MIN)

// Sin copia guardada, para /inventario/stock: unstable_cache entrega primero la
// copia vencida y renueva después, así que un ingreso recién registrado tardaba
// una visita más en verse (y si la renovación fallaba, no se veía nunca).
export const fetchStockPorWarehouseVivo = conReintento(fetchStockPorWarehouseLive)
export const fetchPendientesPickingVivo = conReintento(fetchPendientesPickingLive)
export const fetchStockGomarketVivo = conReintento(fetchStockGomarketLive)
export const fetchPendientesGomarketVivo = conReintento(fetchPendientesGomarketLive)
export const fetchAsns = cachear(fetchAsnsLive, 'asns', CINCO_MIN)
export const fetchOrdenesPreparacion = cachear(fetchOrdenesPreparacionLive, 'ordenes-preparacion', CINCO_MIN)

// ---------------------------------------------------------------------------
// Compras > Importar lista: catálogo de la réplica para el cruce de SKU (5.2).
// Una consulta por tabla, solo lectura, cacheado 10 minutos. null = sin réplica
// configurada. Los SKU van todos (activos o no: un SKU dado de baja sigue
// identificando al mismo modelo); los modelos, solo activos.
// ---------------------------------------------------------------------------
export interface CatalogoReplicaCompras {
  modelos: { model_code: string; name: string }[]
  skusColor: { sku: string; ean: string | null; model_code: string }[]
  skusComercio: { sku: string; ean: string | null }[]
}

async function fetchCatalogoReplicaComprasLive(): Promise<CatalogoReplicaCompras | null> {
  const pool = getPool()
  if (!pool) return null
  const [modelos, skusColor, skusComercio] = await Promise.all([
    pool.query<{ model_code: string; name: string }>(
      `SELECT model_code, name FROM device_models WHERE active = true AND model_code IS NOT NULL`,
    ),
    pool.query<{ sku: string; ean: string | null; model_code: string }>(
      `SELECT sku, ean, model_code FROM device_model_skus WHERE sku IS NOT NULL AND model_code IS NOT NULL`,
    ),
    pool.query<{ sku: string; ean: string | null }>(
      `SELECT sku, ean FROM commerce_skus WHERE sku IS NOT NULL`,
    ),
  ])
  return { modelos: modelos.rows, skusColor: skusColor.rows, skusComercio: skusComercio.rows }
}

export const fetchCatalogoReplicaCompras = cachear(fetchCatalogoReplicaComprasLive, 'catalogo-replica-compras', DIEZ_MIN)

// ---------------------------------------------------------------------------
// Compras > Importar lista: categorías activas de GoMarket con su id (5.5).
// Misma consulta que getCategoriasGomarket (lib/actions/sync-gomarket.ts, que
// devuelve solo los nombres y no se toca) más el id, que es lo que guarda la
// clasificación. null = sin réplica configurada; un error de la consulta se
// propaga (quien llama decide el aviso). Cacheado 10 minutos.
// ---------------------------------------------------------------------------
export interface CategoriaGomarketConId {
  id: string
  name: string
}

async function getCategoriasGomarketConIdLive(): Promise<CategoriaGomarketConId[] | null> {
  const pool = getPool()
  if (!pool) return null
  const res = await pool.query<{ id: string | number | null; name: string | null }>(
    `SELECT id, name FROM commerce_categories WHERE is_active = true ORDER BY sort_order, name`,
  )
  return res.rows
    .filter(r => r.id !== null && r.id !== undefined && typeof r.name === 'string' && r.name !== '')
    .map(r => ({ id: String(r.id), name: r.name as string }))
}

export const getCategoriasGomarketConId = cachear(getCategoriasGomarketConIdLive, 'categorias-gomarket-con-id', DIEZ_MIN)
