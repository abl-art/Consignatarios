import { getPool } from '@/lib/db-pool'
import type { ItemSerial, Negocio, Planilla, TipoLinea } from '@/lib/conteo-inventario'

// Lecturas de la réplica de GOcelular para el conteo de inventario (solo SELECT).
// Todas devuelven null si la base no responde: quien llama decide qué mostrar,
// nunca se confunde «no se pudo leer» con «no hay stock».

export interface FilaFoto {
  ubicacion: 'andreani_wh' | 'local'
  negocio: Negocio
  tipo: TipoLinea
  sku: string
  modelo: string
  nombre: string
  nosotros: number
}

async function consultar<T>(etiqueta: string, sql: string, params: unknown[] = []): Promise<T[] | null> {
  const pool = getPool()
  if (!pool) return null
  try {
    const { rows } = await pool.query(sql, params)
    return rows as T[]
  } catch (e) {
    console.error(`conteo-inventario ${etiqueta}:`, e instanceof Error ? e.message : e)
    return null
  }
}

// «Nosotros» = solo lo disponible. El equipo pasa a 'assigned' cuando Andreani
// informa el IMEI al pickear, así que lo pickeado ya no está acá; los pedidos
// en cola o enviados sin pickear siguen dentro de 'available', en su ubicación.
const SQL_CELULARES = `
  SELECT ii.physical_location::text AS ubicacion,
         COALESCE(ii.sku, ii.model_code) AS sku,
         COALESCE(dm.name, ii.model_code) AS modelo,
         COALESCE((SELECT sp.display_name FROM store_products sp WHERE sp.sku = ii.sku LIMIT 1),
                  dm.name, ii.model_code) AS nombre,
         COUNT(*)::int AS nosotros
  FROM inventory_items ii
  LEFT JOIN device_models dm ON dm.model_code = ii.model_code
  WHERE ii.status = 'available' AND ii.physical_location::text = $1
  GROUP BY 1, 2, 3, 4`

// Incluye los kits de seguridad (KS-*): la existencia final los cierra aparte,
// pero están físicamente en el depósito y se cuentan.
const SQL_ACCESORIOS = `
  SELECT COALESCE(p.sku, p.id::text) AS sku, p.display_name AS nombre, SUM(m.delta)::int AS nosotros
  FROM addon_stock_movements m
  JOIN store_products p ON p.id = m.product_id
  WHERE m.location::text = 'andreani_wh'
  GROUP BY p.id, p.sku, p.display_name
  HAVING SUM(m.delta) > 0`

// Solo movimientos físicos de lo vendible: sin tránsito ni reservas de carrito.
const SQL_GOMARKET = `
  SELECT s.sku, p.name AS nombre, SUM(m.quantity)::int AS nosotros
  FROM commerce_inventory_movements m
  JOIN commerce_inventory_locations l ON l.id = m.location_id
  JOIN commerce_skus s ON s.id = m.sku_id
  JOIN commerce_products p ON p.id = s.product_id
  WHERE l.slug = $1
    AND m.disposition::text = 'sellable'
    AND m.kind::text NOT IN ('reserve', 'release', 'commit')
  GROUP BY s.id, s.sku, p.name
  HAVING SUM(m.quantity) > 0`

/** Stock disponible por SKU en la ubicación de la planilla. */
export async function fetchFoto(planilla: Planilla): Promise<FilaFoto[] | null> {
  const ubicacion = planilla === 'andreani' ? 'andreani_wh' as const : 'local' as const
  const [celulares, accesorios, gomarket] = await Promise.all([
    consultar<{ sku: string; modelo: string; nombre: string; nosotros: number }>('celulares', SQL_CELULARES, [ubicacion]),
    planilla === 'andreani'
      ? consultar<{ sku: string; nombre: string; nosotros: number }>('accesorios', SQL_ACCESORIOS)
      : Promise.resolve([]),
    consultar<{ sku: string; nombre: string; nosotros: number }>('gomarket', SQL_GOMARKET, [planilla === 'andreani' ? 'andreani-wh' : 'local']),
  ])
  if (!celulares || !accesorios || !gomarket) return null
  return [
    ...celulares.map(c => ({ ubicacion, negocio: 'gocelular' as const, tipo: 'celular' as const, sku: c.sku, modelo: c.modelo, nombre: c.nombre, nosotros: Number(c.nosotros) })),
    ...accesorios.map(a => ({ ubicacion, negocio: 'gocelular' as const, tipo: 'accesorio' as const, sku: a.sku, modelo: a.nombre, nombre: a.nombre, nosotros: Number(a.nosotros) })),
    ...gomarket.map(g => ({ ubicacion, negocio: 'gomarket' as const, tipo: 'gomarket' as const, sku: g.sku, modelo: g.nombre, nombre: g.nombre, nosotros: Number(g.nosotros) })),
  ]
}

export interface LecturaAndreani { sku: string; disponible: number; total: number | null; leidoAt: string }

// GOcelular: job de Pedro (wh_stock_readings). Mide parte de los SKU por corrida,
// por eso se toma la última lectura MEDIDA de cada uno.
const SQL_LECTURA_GOCELULAR = `
  SELECT DISTINCT ON (sku) sku, and_disponible AS disponible, and_total AS total, run_at AS leido_at
  FROM wh_stock_readings
  WHERE medido
  ORDER BY sku, run_at DESC`

// GOmarket guarda su propia lectura al lado del saldo.
const SQL_LECTURA_GOMARKET = `
  SELECT s.sku, b.andreani_disponible AS disponible, NULL::int AS total, b.andreani_applied_at AS leido_at
  FROM commerce_inventory_balances b
  JOIN commerce_inventory_locations l ON l.id = b.location_id
  JOIN commerce_skus s ON s.id = b.sku_id
  WHERE l.slug = 'andreani-wh' AND b.disposition::text = 'sellable'
    AND b.andreani_disponible IS NOT NULL AND b.andreani_applied_at IS NOT NULL`

/** Lo que Andreani dice tener disponible por SKU, con la fecha de cada lectura. */
export async function fetchLecturaAndreani(): Promise<LecturaAndreani[] | null> {
  type Fila = { sku: string; disponible: number; total: number | null; leido_at: Date }
  const [gocelular, gomarket] = await Promise.all([
    consultar<Fila>('lectura gocelular', SQL_LECTURA_GOCELULAR),
    consultar<Fila>('lectura gomarket', SQL_LECTURA_GOMARKET),
  ])
  if (!gocelular || !gomarket) return null
  return [...gocelular, ...gomarket].map(f => ({
    sku: f.sku,
    disponible: Number(f.disponible),
    total: f.total === null ? null : Number(f.total),
    leidoAt: new Date(f.leido_at).toISOString(),
  }))
}

/** Equipos asignados en los últimos 30 días por modelo: para elegir la muestra. */
export async function fetchVentas30PorModelo(): Promise<Map<string, number> | null> {
  const filas = await consultar<{ modelo: string; n: number }>('ventas30', `
    SELECT COALESCE(dm.name, ii.model_code) AS modelo, COUNT(*)::int AS n
    FROM inventory_items ii
    LEFT JOIN device_models dm ON dm.model_code = ii.model_code
    WHERE ii.status = 'assigned' AND ii.assigned_at >= now() - interval '30 days'
    GROUP BY 1`)
  return filas && new Map(filas.map(f => [f.modelo, Number(f.n)]))
}

export interface EquipoAVerificar { imei: string; modelo: string; pedido: string; estado: string }

/**
 * Equipos asignados que figuran en Andreani con un pedido que no se expidió ni
 * se canceló: no se sabe dónde están. Informativo, fuera del conteo.
 */
export async function fetchAVerificar(): Promise<EquipoAVerificar[] | null> {
  return consultar<EquipoAVerificar>('a verificar', `
    SELECT ii.imei, COALESCE(dm.name, ii.model_code) AS modelo, so.order_number AS pedido, p.estado::text AS estado
    FROM inventory_items ii
    JOIN store_orders so ON so.gocuotas_order_id::text = ii.assigned_to_order_id
    JOIN andreani_wh_pedidos p ON p.store_order_id = so.id
    LEFT JOIN device_models dm ON dm.model_code = ii.model_code
    WHERE ii.status = 'assigned' AND ii.physical_location = 'andreani_wh'
      AND p.estado::text NOT IN ('expedido', 'cancelled')
    ORDER BY 2, 1`)
}

/** Disponibles en tránsito a Andreani por SKU: contexto para un sobrante. */
export async function fetchTransitoPorSku(): Promise<Map<string, number> | null> {
  const filas = await consultar<{ sku: string; n: number }>('tránsito', `
    SELECT COALESCE(sku, model_code) AS sku, COUNT(*)::int AS n
    FROM inventory_items
    WHERE status = 'available' AND physical_location = 'in_transit_andreani'
    GROUP BY 1`)
  return filas && new Map(filas.map(f => [f.sku, Number(f.n)]))
}

/** Busca lecturas del lector en el IMEI 1 de nuestro inventario. */
export async function buscarSeriales(codigos: string[]): Promise<Map<string, ItemSerial> | null> {
  if (codigos.length === 0) return new Map()
  const filas = await consultar<ItemSerial>('seriales', `
    SELECT ii.imei, COALESCE(ii.sku, ii.model_code) AS sku, COALESCE(dm.name, ii.model_code) AS modelo,
           ii.status::text AS status, ii.physical_location::text AS ubicacion
    FROM inventory_items ii
    LEFT JOIN device_models dm ON dm.model_code = ii.model_code
    WHERE ii.imei = ANY($1::text[])`, [codigos])
  return filas && new Map(filas.map(f => [f.imei, f]))
}

export interface DatosSku { sku: string; negocio: Negocio; tipo: TipoLinea; modelo: string; nombre: string }

/**
 * Identifica SKU que no están en la foto (Andreani los informa y nosotros no
 * tenemos disponible): el negocio lo decidimos nosotros, Andreani no lo sabe.
 */
export async function fetchDatosSku(skus: string[]): Promise<Map<string, DatosSku> | null> {
  if (skus.length === 0) return new Map()
  const filas = await consultar<DatosSku>('datos sku', `
    SELECT s.sku, 'gomarket' AS negocio, 'gomarket' AS tipo, p.name AS modelo, p.name AS nombre
    FROM commerce_skus s JOIN commerce_products p ON p.id = s.product_id
    WHERE s.sku = ANY($1::text[])
    UNION ALL
    SELECT dms.sku, 'gocelular', 'celular', dm.name, dm.name
    FROM device_model_skus dms JOIN device_models dm ON dm.model_code = dms.model_code
    WHERE dms.sku = ANY($1::text[])
    UNION ALL
    SELECT sp.sku, 'gocelular', CASE WHEN sp.is_addon THEN 'accesorio' ELSE 'celular' END, sp.display_name, sp.display_name
    FROM store_products sp
    WHERE sp.sku = ANY($1::text[])`, [skus])
  if (!filas) return null
  const out = new Map<string, DatosSku>()
  for (const f of filas) if (!out.has(f.sku)) out.set(f.sku, f)
  return out
}
