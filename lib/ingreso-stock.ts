// Evaluacion del ingreso al stock de Andreani de un pedido informado a GOcelular.
// Los conteos vienen de la DB externa: IMEIs del intake presentes en inventory_items
// (celulares) y received_quantity vs quantity en inventory_intake_addon_items (accesorios).

// Progreso de ingreso por producto dentro de un pedido informado: clave =
// nombre GOcelular del modelo (devices, via device_model_skus→device_models)
// o sku del addon (store_products). Permite descontar del "en tránsito" solo
// lo que realmente falta cuando el ingreso es parcial.
export interface IngresoProducto {
  clave: string
  tipo: 'device' | 'addon'
  ingresadas: number
  totales: number
}

export interface IngresoCounts {
  imeisTotales: number
  imeisIngresados: number
  addonsTotales: number
  addonsIngresados: number
}

export interface IngresoEval {
  completo: boolean
  unidadesIngresadas: number
  unidadesTotales: number
}

export function evaluarIngreso(c: IngresoCounts): IngresoEval {
  const unidadesTotales = c.imeisTotales + c.addonsTotales
  const unidadesIngresadas = Math.min(c.imeisIngresados, c.imeisTotales) + Math.min(c.addonsIngresados, c.addonsTotales)
  return {
    // Sin unidades conocidas (el intake no aparecio en GOcelular) nunca se marca completo
    completo: unidadesTotales > 0 && unidadesIngresadas >= unidadesTotales,
    unidadesIngresadas,
    unidadesTotales,
  }
}

export interface PedidoSyncFields {
  entregadoAt?: string
  ingresoStockAt?: string
  gocelular?: {
    estado?: string
    ingresoDetectadoAt?: string
    unidadesIngresadas?: number
    unidadesTotales?: number
  }
}

// Un pedido informado se sigue chequeando hasta que el sync confirme el ingreso real
// (ingresoDetectadoAt). Antes el corte era `!ingresoStockAt`, asi que un pedido marcado
// a mano quedaba fuera del sync para siempre: nunca se le seteaba entregadoAt y figuraba
// como ingresado y en transito al mismo tiempo.
export function necesitaSyncIngreso(p: PedidoSyncFields): boolean {
  return p.gocelular?.estado === 'informado' && !p.gocelular.ingresoDetectadoAt
}

// Ingreso marcado a mano que el deposito todavia no respalda: el pedido dice "stock
// ingresado" pero GOcelular reporta menos unidades fuera de transito de las pedidas.
export function ingresoSinRespaldo(p: PedidoSyncFields): boolean {
  if (!p.ingresoStockAt || !necesitaSyncIngreso(p)) return false
  const totales = p.gocelular?.unidadesTotales ?? 0
  if (totales === 0) return false
  return (p.gocelular?.unidadesIngresadas ?? 0) < totales
}

// ─── GOmarket ─────────────────────────────────────────────────────────────
// Las compras de GOmarket no pasan por purchase_intakes: cada línea es un lote
// de commerce_inventory_lots con external_ref = "<purchase_ref>:<sku>".
// Verificado contra la base el 15/12/2026:
//   - destino Andreani: el lote nace con received_quantity 0 y Andreani la sube
//     al confirmar la recepción (el envío pasa de accepted a received).
//     received_at NO sirve: se carga con la fecha de creación del lote.
//   - destino Local: el lote queda disponible apenas se informa y nadie confirma
//     la recepción → no hay señal del depósito, se sigue marcando a mano.

export interface LoteGomarket {
  /** external_ref del lote: "<purchase_ref>:<sku>" */
  externalRef: string
  sku: string
  quantity: number
  receivedQuantity: number | null
  /** commerce_inventory_locations.kind */
  deposito: string | null
  /** updated_at del envío (ASN) cuando ya está recibido; null si no */
  recibidoAt: string | null
}

export interface IngresoGomarket {
  totales: number
  ingresadas: number
  /** Última recepción confirmada por Andreani (ISO) o null */
  ultimo: string | null
  detalle: IngresoProducto[]
}

/** Avance de ingreso por compra (purchase_ref) a partir de sus lotes en Andreani. */
export function ingresosGomarket(lotes: LoteGomarket[]): Map<string, IngresoGomarket> {
  const out = new Map<string, IngresoGomarket>()
  for (const l of lotes) {
    if (l.deposito !== 'andreani_wh') continue
    const corte = l.externalRef.lastIndexOf(`:${l.sku}`)
    const ref = corte > 0 ? l.externalRef.slice(0, corte) : l.externalRef.split(':')[0]
    if (!ref) continue
    const ingresadas = Math.min(Math.max(l.receivedQuantity ?? 0, 0), l.quantity)
    const g = out.get(ref) ?? { totales: 0, ingresadas: 0, ultimo: null, detalle: [] }
    g.totales += l.quantity
    g.ingresadas += ingresadas
    if (l.recibidoAt && (!g.ultimo || l.recibidoAt > g.ultimo)) g.ultimo = l.recibidoAt
    g.detalle.push({ clave: l.sku, tipo: 'addon', ingresadas, totales: l.quantity })
    out.set(ref, g)
  }
  return out
}
