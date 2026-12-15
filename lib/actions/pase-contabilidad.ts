'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { getPedidos } from './compras'
import { getMejorPrecio } from './compras'
import { buscarPrecio } from '@/lib/utils'
import { revalidatePath } from 'next/cache'
import {
  accesoriosYaRecibidos, CATEGORIA_DEVUELTOS, codigoCompras, corteDelPeriodo, costosUltimaCompra, MARCA_SIN_PRECIO, precioPorModelo,
  ultimaCompraPorModelo, usaFuentesNuevas,
  valuarPorCategoria, yaEnStockGomarket, type LineaValuada,
} from '@/lib/existencia-final'
import { fetchDatosExistencia, fetchYaContados } from '@/lib/existencia-final-datos'

export interface LineaReporte {
  categoria: string
  stockFinal: number | null
  valuacion: number | null
  estado: 'ok' | 'pendiente' | 'sin_datos'
  nota: string | null
}

export interface ReporteContabilidad {
  periodo: string
  lineas: LineaReporte[]
  totalStock: number
  totalValuacion: number
  completo: boolean
}

export interface PedidoTransito {
  id: string
  proveedorNombre: string
  categoria: string
  fecha: string
  items: { productoNombre: string; cantidad: number; precioUnit: number; subtotal: number }[]
  unidades: number
  valuacion: number
  seleccionado: boolean
  tipo: 'en_transito' | 'recibido_sin_ingreso'
  /** Motivo por el que no se puede tildar (ya está sumado en otra línea); null = se puede */
  yaContado: string | null
}

export async function fetchPeriodosDisponibles(): Promise<string[]> {
  const sb = createAdminClient()

  const { data: cierres } = await sb
    .from('stock_cierre_mensual')
    .select('periodo')
    .order('periodo', { ascending: false })

  const { data: auditorias } = await sb
    .from('auditorias_stock_propio')
    .select('fecha_corte')

  const periodos = new Set<string>()
  for (const c of cierres ?? []) periodos.add(c.periodo)
  for (const a of auditorias ?? []) {
    if (a.fecha_corte) periodos.add(a.fecha_corte.slice(0, 7))
  }

  return Array.from(periodos).sort().reverse()
}

export async function fetchReporteContabilidad(periodo: string): Promise<ReporteContabilidad> {
  const sb = createAdminClient()

  const { data: cierres } = await sb
    .from('stock_cierre_mensual')
    .select('categoria, producto, stock_final, valuacion')
    .eq('periodo', periodo)

  const cierreMap = new Map<string, { producto: string; stock_final: number; valuacion: number }>()
  for (const c of cierres ?? []) {
    cierreMap.set(c.categoria, { producto: c.producto, stock_final: c.stock_final, valuacion: Number(c.valuacion) })
  }

  const [anio, mes] = periodo.split('-').map(Number)
  const ultimoDia = new Date(anio, mes, 0).toISOString().slice(0, 10)

  const { data: auditoria } = await sb
    .from('auditorias_stock_propio')
    .select('estado, detalle, valor_existencia_final, created_at')
    .eq('fecha_corte', ultimoDia)
    .single()

  const lineas: LineaReporte[] = []

  if (!auditoria) {
    lineas.push({ categoria: 'Celulares', stockFinal: null, valuacion: null, estado: 'sin_datos', nota: 'Sin auditoria para este periodo' })
  } else if (auditoria.estado !== 'firmada') {
    lineas.push({ categoria: 'Celulares', stockFinal: null, valuacion: null, estado: 'pendiente', nota: `Auditoria en estado: ${auditoria.estado}` })
  } else {
    const detalle = typeof auditoria.detalle === 'string' ? JSON.parse(auditoria.detalle) : auditoria.detalle
    const unidades = (detalle as { real: number }[]).reduce((s: number, d: { real: number }) => s + d.real, 0)
    lineas.push({ categoria: 'Celulares', stockFinal: unidades, valuacion: Number(auditoria.valor_existencia_final), estado: 'ok', nota: null })
  }

  const fuentesNuevas = usaFuentesNuevas(periodo)
  if (fuentesNuevas) {
    const dev = cierreMap.get(CATEGORIA_DEVUELTOS)
    lineas.push(dev
      ? {
          categoria: LABEL_DEVUELTOS, stockFinal: dev.stock_final, valuacion: dev.valuacion,
          estado: dev.producto.includes(MARCA_SIN_PRECIO) ? 'pendiente' : 'ok', nota: dev.producto,
        }
      : { categoria: LABEL_DEVUELTOS, stockFinal: null, valuacion: null, estado: 'sin_datos', nota: 'Sin foto de devueltos para este periodo' })
    lineas.push(...await lineasAlCorte(periodo, auditoria))
  }

  // Desde PERIODO_DESDE los accesorios salen de lineasAlCorte (a costo, por producto)
  const accesorios: { key: string; label: string }[] = [
    ...(fuentesNuevas ? [] : [
      { key: 'smartwatches', label: 'Smartwatches' },
      { key: 'parlantes', label: 'Parlantes' },
      { key: 'auriculares', label: 'Auriculares' },
    ]),
    { key: 'kits-seguridad', label: 'Kits de Seguridad' },
  ]

  for (const acc of accesorios) {
    const cierre = cierreMap.get(acc.key)
    if (cierre) {
      lineas.push({ categoria: acc.label, stockFinal: cierre.stock_final, valuacion: cierre.valuacion, estado: 'ok', nota: null })
    } else {
      lineas.push({ categoria: acc.label, stockFinal: null, valuacion: null, estado: 'sin_datos', nota: 'Sin cierre para este periodo' })
    }
  }

  // Agregar lineas de transito facturado
  const { data: transito } = await sb
    .from('pase_contabilidad_transito')
    .select('categoria, unidades, valuacion')
    .eq('periodo', periodo)

  if (transito && transito.length > 0) {
    const transitoPorCat: Record<string, { unidades: number; valuacion: number }> = {}
    for (const t of transito) {
      if (!transitoPorCat[t.categoria]) transitoPorCat[t.categoria] = { unidades: 0, valuacion: 0 }
      transitoPorCat[t.categoria].unidades += t.unidades
      transitoPorCat[t.categoria].valuacion += Number(t.valuacion)
    }
    for (const [cat, vals] of Object.entries(transitoPorCat)) {
      lineas.push({
        categoria: `${cat} - En transito facturados`,
        stockFinal: vals.unidades,
        valuacion: vals.valuacion,
        estado: 'ok',
        nota: null,
      })
    }
  }

  const completo = lineas.every(l => l.estado === 'ok')
  const totalStock = lineas.reduce((s, l) => s + (l.stockFinal ?? 0), 0)
  const totalValuacion = lineas.reduce((s, l) => s + (l.valuacion ?? 0), 0)

  return { periodo, lineas, totalStock, totalValuacion, completo }
}

const LABEL_DEVUELTOS = 'Celulares - Devueltos y fallados (sin reingresar)'
const LABEL_SIN_FACTURAR = 'Celulares - Vendidos sin facturar'
const CATEGORIAS_ACCESORIOS = ['Smartwatches', 'Parlantes', 'Auriculares']

function aLineaReporte(l: LineaValuada): LineaReporte {
  return l.sinCosto.length > 0
    ? { categoria: l.categoria, stockFinal: l.unidades, valuacion: l.valuacion, estado: 'pendiente', nota: `Falta el costo de: ${l.sinCosto.join(', ')}` }
    : { categoria: l.categoria, stockFinal: l.unidades, valuacion: l.valuacion, estado: 'ok', nota: null }
}

// GOmarket, accesorios y celulares vendidos sin facturar, reconstruidos al cierre del mes
async function lineasAlCorte(
  periodo: string,
  auditoria: { detalle: unknown; created_at: string } | null,
): Promise<LineaReporte[]> {
  const corte = corteDelPeriodo(periodo)
  const datos = await fetchDatosExistencia(corte, auditoria?.created_at ?? null)
  if (!datos) {
    return ['GOmarket', 'Accesorios', LABEL_SIN_FACTURAR].map(categoria => (
      { categoria, stockFinal: null, valuacion: null, estado: 'sin_datos' as const, nota: 'No se pudo leer la base de GOcelular, reintentá' }
    ))
  }

  const sb = createAdminClient()
  const [pedidos, precios, { data: productos }] = await Promise.all([
    getPedidos(),
    getMejorPrecio(),
    sb.from('compras_productos').select('nombre, codigo, categoria'),
  ])
  const costos = costosUltimaCompra(pedidos, corte)
  const porCodigo = new Map((productos ?? []).filter(p => p.codigo).map(p => [codigoCompras(p.codigo as string), p]))

  // El precio de la planilla manda, para valuar igual un equipo contado y uno sin facturar
  const detalle = (typeof auditoria?.detalle === 'string' ? JSON.parse(auditoria.detalle) : auditoria?.detalle ?? []) as { modelo: string; precio_unit: number }[]
  const precioPlanilla = new Map(detalle.map(d => [d.modelo, d.precio_unit]))

  const sinFacturar = datos.sinFacturar.map(s => ({
    categoria: LABEL_SIN_FACTURAR,
    nombre: s.modelo,
    unidades: s.unidades,
    costo: precioPlanilla.get(s.modelo) || ultimaCompraPorModelo(pedidos, corte, s.modelo) || buscarPrecio(precios, s.modelo) || precioPorModelo(precios, s.modelo) || null,
  }))
  const accesorios = datos.accesorios.map(a => {
    const prod = porCodigo.get(codigoCompras(a.sku))
    const categoria = CATEGORIAS_ACCESORIOS.includes(prod?.categoria) ? prod!.categoria as string : 'Otros accesorios'
    const costo = costos.get(codigoCompras(a.sku)) ?? (prod ? buscarPrecio(precios, prod.nombre) || null : null)
    return { categoria, nombre: a.nombre, unidades: a.unidades, costo }
  })
  const gomarket = datos.gomarket.map(g => ({ categoria: 'GOmarket', ...g }))

  return valuarPorCategoria([...sinFacturar, ...gomarket, ...accesorios]).map(aLineaReporte)
}

export async function fetchPedidosEnTransito(periodo: string): Promise<PedidoTransito[]> {
  const [anio, mes] = periodo.split('-').map(Number)
  const ultimoDia = new Date(anio, mes, 0)
  const ultimoDiaStr = ultimoDia.toISOString().slice(0, 10) + 'T23:59:59'

  const pedidos = await getPedidos()
  const precios = await getMejorPrecio()

  const sb = createAdminClient()
  const { data: seleccionados } = await sb
    .from('pase_contabilidad_transito')
    .select('pedido_id')
    .eq('periodo', periodo)
  const idsSeleccionados = new Set((seleccionados ?? []).map(s => s.pedido_id))

  // En tránsito: confirmado antes del cierre, no entregado aún al cierre
  const enTransito = pedidos.filter(p => {
    if (p.estado !== 'enviado') return false
    if (!p.confirmadoAt || p.confirmadoAt > ultimoDiaStr) return false
    if (p.entregadoAt && p.entregadoAt <= ultimoDiaStr) return false
    return true
  })

  // Recibido pero no ingresado al stock: entregado antes del cierre, sin ingreso al stock al cierre
  const recibidosSinIngreso = pedidos.filter(p => {
    if (!p.entregadoAt || p.entregadoAt > ultimoDiaStr) return false
    if (p.ingresoStockAt && p.ingresoStockAt <= ultimoDiaStr) return false
    return true
  })

  // Evita sumar dos veces lo que ya entra por la planilla o por las líneas al corte
  const motivoYaContado = new Map<string, string>()
  if (usaFuentesNuevas(periodo)) {
    const corte = corteDelPeriodo(periodo)
    const { data: auditoria } = await sb
      .from('auditorias_stock_propio')
      .select('created_at')
      .eq('fecha_corte', ultimoDiaStr.slice(0, 10))
      .maybeSingle()
    const candidatos = [...enTransito, ...recibidosSinIngreso]
    const refDe = (p: typeof pedidos[0]) => p.gocelular?.purchaseReference ?? p.id
    const contados = await fetchYaContados(candidatos.map(refDe), corte, auditoria?.created_at ?? null)
    for (const p of candidatos) {
      if (!contados) motivoYaContado.set(p.id, 'No se pudo verificar si ya está contado, reintentá')
      else if (p.plataforma === 'gomarket' && yaEnStockGomarket(p, corte)) motivoYaContado.set(p.id, 'Ya está en la línea GOmarket')
      else if (contados.enPlanilla.has(refDe(p))) motivoYaContado.set(p.id, 'Ya está en la planilla de celulares')
      else if (accesoriosYaRecibidos(p, contados.recepciones)) motivoYaContado.set(p.id, 'Ya está en las líneas de accesorios')
    }
  }

  function mapPedido(p: typeof pedidos[0], tipo: 'en_transito' | 'recibido_sin_ingreso'): PedidoTransito {
    const items = p.items.map(item => {
      // A lo que se pactó en el pedido; antes se usaba el menor precio cargado del catálogo
      const precioUnit = usaFuentesNuevas(periodo) && item.precio > 0
        ? item.precio
        : buscarPrecio(precios, item.productoNombre)
      return {
        productoNombre: item.productoNombre,
        cantidad: item.cantidad,
        precioUnit,
        subtotal: item.cantidad * precioUnit,
      }
    })
    const unidades = items.reduce((s, i) => s + i.cantidad, 0)
    const valuacion = items.reduce((s, i) => s + i.subtotal, 0)
    return {
      id: p.id,
      proveedorNombre: p.proveedorNombre,
      categoria: p.categoria ?? 'Celulares',
      fecha: p.fecha,
      items,
      unidades,
      valuacion,
      seleccionado: idsSeleccionados.has(p.id) && !motivoYaContado.has(p.id),
      tipo,
      yaContado: motivoYaContado.get(p.id) ?? null,
    }
  }

  return [
    ...enTransito.map(p => mapPedido(p, 'en_transito')),
    ...recibidosSinIngreso.map(p => mapPedido(p, 'recibido_sin_ingreso')),
  ]
}

export async function guardarTransitoSeleccion(
  periodo: string,
  pedidos: { id: string; categoria: string; proveedor: string; items: { productoNombre: string; cantidad: number; precioUnit: number; subtotal: number }[]; unidades: number; valuacion: number }[]
): Promise<{ ok: true } | { error: string }> {
  const sb = createAdminClient()

  await sb.from('pase_contabilidad_transito').delete().eq('periodo', periodo)

  if (pedidos.length === 0) {
    revalidatePath('/pase-contabilidad')
    return { ok: true }
  }

  const rows = pedidos.map(p => ({
    periodo,
    pedido_id: p.id,
    categoria: p.categoria,
    proveedor: p.proveedor,
    items: JSON.stringify(p.items),
    unidades: p.unidades,
    valuacion: p.valuacion,
  }))

  const { error } = await sb.from('pase_contabilidad_transito').insert(rows)
  if (error) return { error: error.message }

  revalidatePath('/pase-contabilidad')
  return { ok: true }
}
