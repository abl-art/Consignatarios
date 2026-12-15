// Armado de la existencia final mensual (Pase a Contabilidad). Funciones puras;
// las consultas viven en lib/existencia-final-datos.ts.
//
// Criterio (Emiliano, 15/12/2026): lo que no está facturado al cierre no es venta
// para la contabilidad, así que sigue siendo existencia. La factura se emite al
// despachar, antes de la entrega.

/** Primer período con las fuentes nuevas. Los anteriores ya se firmaron: no se tocan. */
export const PERIODO_DESDE = '2026-11'

export const usaFuentesNuevas = (periodo: string): boolean => periodo >= PERIODO_DESDE

/** Último instante del mes en Argentina, en ISO UTC. */
export function corteDelPeriodo(periodo: string): string {
  const [anio, mes] = periodo.split('-').map(Number)
  return new Date(Date.UTC(anio, mes, 1, 3) - 1).toISOString()
}

export interface LineaValuada {
  categoria: string
  unidades: number
  valuacion: number
  /** Productos con stock pero sin costo: quedaron sumando $0 */
  sinCosto: string[]
}

export interface StockValuable {
  categoria: string
  nombre: string
  unidades: number
  /** Costo unitario sin IVA; null si no se conoce */
  costo: number | null
}

/** Suma producto por producto a su propio costo, agrupado por categoría. */
export function valuarPorCategoria(items: StockValuable[]): LineaValuada[] {
  const out = new Map<string, LineaValuada>()
  for (const i of items) {
    if (i.unidades <= 0) continue
    const l = out.get(i.categoria) ?? { categoria: i.categoria, unidades: 0, valuacion: 0, sinCosto: [] }
    l.unidades += i.unidades
    if (i.costo && i.costo > 0) l.valuacion += i.unidades * i.costo
    else l.sinCosto.push(`${i.nombre} (${i.unidades})`)
    out.set(i.categoria, l)
  }
  return [...out.values()]
}

// ─── Costo de los accesorios ──────────────────────────────────────────────

// SKU de la tienda → código del catálogo de compras, cuando no son iguales
const ALIAS_CODIGO: Record<string, string> = {
  jblgoesblkam: 'acc-jblgo',
  bhr9444gl: 'acc-band9',
}
const normCodigo = (c: string) => c.trim().toLowerCase()
export const codigoCompras = (sku: string): string => ALIAS_CODIGO[normCodigo(sku)] ?? normCodigo(sku)

interface PedidoCosto {
  confirmadoAt?: string
  items: { productoCodigo?: string; precio: number }[]
}

/** Costo por código según la última compra confirmada hasta el corte. */
export function costosUltimaCompra(pedidos: PedidoCosto[], corte: string): Map<string, number> {
  const out = new Map<string, number>()
  const previos = pedidos
    .filter(p => p.confirmadoAt && p.confirmadoAt <= corte)
    .sort((a, b) => a.confirmadoAt!.localeCompare(b.confirmadoAt!))
  for (const p of previos) {
    for (const i of p.items) if (i.productoCodigo && i.precio > 0) out.set(normCodigo(i.productoCodigo), i.precio)
  }
  return out
}

// ─── Precio por nombre de modelo ──────────────────────────────────────────

const MARCAS = new Set(['celular', 'samsung', 'motorola', 'xiaomi', 'nubia', 'honor', 'apple'])

// "Samsung Galaxy Tab A11+ 6/128 GB" → modelo "galaxy tab a11+" + capacidades {6, 128}
function partes(nombre: string): { modelo: string; capacidades: Set<string> } {
  const capacidades = new Set<string>()
  const resto = nombre.toLowerCase().replace(/(\d+)\s*(?:gb)?\s*[/+]\s*(\d+)\s*gb\b|(\d+)\s*gb\b/g, (_, a, b, c) => {
    for (const n of [a, b, c]) if (n) capacidades.add(n)
    return ' '
  })
  return { modelo: resto.split(/\s+/).filter(t => t && !MARCAS.has(t)).join(' '), capacidades }
}

/**
 * Precio de un modelo cuyo nombre no calza literal con el catálogo ("A27 5G
 * 256GB" vs "A27 5G 8/256GB", "Tab A11+ 6/128" vs "128/6GB"). Exige el mismo
 * modelo y que las capacidades de uno estén contenidas en las del otro. Si hay
 * más de un precio posible devuelve 0: mejor sin precio que con uno equivocado.
 */
export function precioPorModelo(precios: Record<string, number>, nombre: string): number {
  const b = partes(nombre)
  const candidatos = new Set<number>()
  for (const [key, precio] of Object.entries(precios)) {
    const k = partes(key)
    if (k.modelo !== b.modelo || k.capacidades.size === 0 || b.capacidades.size === 0) continue
    const [chico, grande] = k.capacidades.size <= b.capacidades.size ? [k, b] : [b, k]
    if ([...chico.capacidades].every(c => grande.capacidades.has(c))) candidatos.add(precio)
  }
  return candidatos.size === 1 ? [...candidatos][0] : 0
}

// ─── GOmarket ─────────────────────────────────────────────────────────────

/**
 * El pedido GOmarket ya está dentro del stock físico de GOmarket al corte: no hay
 * que ofrecerlo para tildar o se contaría dos veces. Destino Local: el lote queda
 * en stock al informarlo. Destino Andreani: cuando el depósito lo ingresa.
 */
export function yaEnStockGomarket(
  p: { destino?: string; ingresoStockAt?: string; gocelular?: { estado?: string; enviadoAt?: string } },
  corte: string,
): boolean {
  if (p.gocelular?.estado !== 'informado') return false
  const desde = p.destino === 'local' ? p.gocelular.enviadoAt : p.ingresoStockAt
  return !!desde && desde <= corte
}

// ─── Pedidos de GOcelular ya contados ─────────────────────────────────────

export interface RecepcionAccesorio { sku: string; cantidad: number; recibidoAt: string }

/**
 * Todos los accesorios del pedido ya los recibió el depósito al corte. A veces el
 * lote se carga sin la referencia de la compra (caso NP-1794857063299), así que se
 * busca por SKU y cantidad exacta, recibido después de confirmar el pedido.
 * `recepciones` ya viene cortado al cierre.
 */
export function accesoriosYaRecibidos(
  p: { confirmadoAt?: string; items: { productoCodigo?: string; cantidad: number }[] },
  recepciones: RecepcionAccesorio[],
): boolean {
  if (!p.confirmadoAt || p.items.length === 0) return false
  return p.items.every(i => recepciones.some(r =>
    !!i.productoCodigo && codigoCompras(r.sku) === codigoCompras(i.productoCodigo)
    && r.cantidad === i.cantidad && r.recibidoAt >= p.confirmadoAt!))
}
