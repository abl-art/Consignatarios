import { NextResponse } from 'next/server'
import { getPool } from '@/lib/db-pool'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  SMARTWATCHES_CONFIG,
  PARLANTES_CONFIG,
  AURICULARES_CONFIG,
  type CategoriaConfig,
} from '@/lib/actions/accesorios-ventas'
import { categoriaAccesorio } from '@/lib/categoria-accesorio'
import { valuarStock } from '@/lib/valuacion-stock'
import { getUltimosCostos } from '@/lib/actions/compras'
import { fetchKitsStockAndreani } from '@/lib/gocelular-kits'

export const dynamic = 'force-dynamic'

const CONFIGS = [SMARTWATCHES_CONFIG, PARLANTES_CONFIG, AURICULARES_CONFIG]

async function getStockForConfig(config: CategoriaConfig): Promise<{
  stock: number
  precio: number
  valuacion: number
}> {
  const pool = getPool()
  if (!pool) return { stock: 0, precio: 0, valuacion: 0 }

  const client = await pool.connect()
  try {
    const res = await client.query<{ display_name: string; stock: string; price: string }>(
      `SELECT display_name, COALESCE(stock, 0)::text AS stock, price
       FROM store_products
       WHERE is_addon = true AND (status = 'active' OR stock > 0) AND display_name NOT ILIKE '%E2E%' -- pausado con stock también vale`
    )
    const items = res.rows.filter(r => categoriaAccesorio('', r.display_name) === config.subcategoria)
    const { stock, valuacion, precioPromedio } = valuarStock(
      items.map(r => ({ stock: Number(r.stock), precio: Number(r.price) / 100 })),
    )
    return { stock, precio: Math.round(precioPromedio * 100) / 100, valuacion }
  } finally {
    client.release()
  }
}

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Período = mes anterior (el cron corre el día 1 a las 02:59 UTC = 23:59 AR del último día)
  const now = new Date()
  const mesAnterior = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const periodo = `${mesAnterior.getFullYear()}-${String(mesAnterior.getMonth() + 1).padStart(2, '0')}`

  const admin = createAdminClient()
  const results: string[] = []

  for (const config of CONFIGS) {
    // Verificar si ya existe cierre para este período y categoría
    const { data: existing } = await admin
      .from('stock_cierre_mensual')
      .select('id')
      .eq('periodo', periodo)
      .eq('categoria', config.categoria)
      .maybeSingle()

    if (existing) {
      results.push(`${config.categoria}: ya existe cierre para ${periodo}`)
      continue
    }

    const { stock, precio, valuacion } = await getStockForConfig(config)

    const { error } = await admin.from('stock_cierre_mensual').insert({
      periodo,
      categoria: config.categoria,
      producto: config.nombreUnificado,
      stock_final: stock,
      precio_unitario: precio,
      valuacion,
    })

    if (error) {
      results.push(`${config.categoria}: ERROR ${error.message}`)
    } else {
      results.push(`${config.categoria}: stock=${stock}, precio=${precio}, valuacion=${valuacion}`)
    }
  }

  // --- Kits de Seguridad ---
  const kitsCategoria = 'kits-seguridad'
  const { data: kitsExisting } = await admin
    .from('stock_cierre_mensual')
    .select('id')
    .eq('periodo', periodo)
    .eq('categoria', kitsCategoria)
    .maybeSingle()

  if (kitsExisting) {
    results.push(`${kitsCategoria}: ya existe cierre para ${periodo}`)
  } else {
    // Stock físico según movimientos aceptados por Andreani (calcularStockKit),
    // la única fuente confiable para kits — el cruce compras − ventas mezclaba
    // ventas de celulares y podía dar negativo
    const kitsStock = await fetchKitsStockAndreani()
    const totalDisponible = Object.values(kitsStock).reduce((s, k) => s + k.stockAndreani, 0)
    const costosKits = (await getUltimosCostos())
      .filter(c => c.categoria === 'Kits de Seguridad')
      .map(c => c.precio)
    const precioUnitario = costosKits.length > 0 ? Math.min(...costosKits) : 0
    const totalValuacion = totalDisponible * precioUnitario

    const { error: kitsError } = await admin.from('stock_cierre_mensual').insert({
      periodo,
      categoria: kitsCategoria,
      producto: 'Kits de Seguridad',
      stock_final: totalDisponible,
      precio_unitario: precioUnitario,
      valuacion: totalValuacion,
    })

    if (kitsError) {
      results.push(`${kitsCategoria}: ERROR ${kitsError.message}`)
    } else {
      results.push(`${kitsCategoria}: stock=${totalDisponible}, valuacion=${totalValuacion}`)
    }
  }

  return NextResponse.json({ periodo, results })
}
