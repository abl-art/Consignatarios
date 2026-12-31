// Gestión en 360 de los arrepentimientos de GOmarket. La anulación real se
// hace en la app de GOmarket (360 solo lee su base); acá se anota qué se hizo,
// cuándo y quién, para saber cuáles ya se trabajaron. Lógica pura.

import type { PedidoGomarket } from '@/lib/envios-gomarket'

export const ACCIONES_GESTION_ARREP_GOMARKET = [
  'Rescate pedido a Andreani',
  'Despacho frenado en el local',
  'Cancelación y reembolso pedidos a GOmarket',
  'El cliente se queda con el producto',
  'Otro',
] as const

export const NOTA_MAX_GESTION = 500

export interface GestionArrepGomarket {
  orderNumber: string
  accion: string
  nota: string | null
  gestionadoAt: string
  gestionadoPor: string
}

/** Valida lo que llega del formulario; devuelve el texto del error o null. */
export function validarGestionArrepGomarket(orderNumber: string, accion: string, nota: string): string | null {
  if (!/^GM-[A-Z0-9]{3,20}$/.test(orderNumber)) return 'Número de pedido inválido.'
  if (!(ACCIONES_GESTION_ARREP_GOMARKET as readonly string[]).includes(accion)) return 'Elegí qué se hizo en el desplegable.'
  if (nota.length > NOTA_MAX_GESTION) return `La nota no puede superar los ${NOTA_MAX_GESTION} caracteres.`
  if (accion === 'Otro' && !nota.trim()) return 'Con «Otro» hay que escribir una nota.'
  return null
}

export interface ArrepGomarketSeparados {
  /** Pendientes en GOmarket que nadie trabajó todavía. */
  sinGestionar: PedidoGomarket[]
  /** Ya trabajados en 360, pero GOmarket todavía no los cerró. */
  gestionados: PedidoGomarket[]
  /** Cerrados en GOmarket (cancelados o levantados), el más reciente arriba. */
  resueltos: PedidoGomarket[]
}

/** Reparte los pedidos con arrepentimiento en las tres listas de la pestaña. */
export function separarArrepGomarket(
  pedidos: PedidoGomarket[],
  gestiones: Record<string, GestionArrepGomarket>,
  /** Pedidos con la devolución ya pedida en GOmarket: cuentan como gestionados sin que nadie los marque */
  conDevolucion: Set<string> = new Set(),
): ArrepGomarketSeparados {
  const conArrep = pedidos.filter(p => p.arrepentimiento !== null)
  const pendientes = conArrep.filter(p => p.arrepentimiento === 'pendiente')
  const porPedido = (a: PedidoGomarket, b: PedidoGomarket) =>
    new Date(a.arrepPedidoAt ?? 0).getTime() - new Date(b.arrepPedidoAt ?? 0).getTime()
  return {
    sinGestionar: pendientes.filter(p => !gestiones[p.orderNumber] && !conDevolucion.has(p.orderNumber)).sort(porPedido),
    gestionados: pendientes.filter(p => gestiones[p.orderNumber] || conDevolucion.has(p.orderNumber)).sort(porPedido),
    resueltos: conArrep.filter(p => p.arrepentimiento === 'resuelto').sort((a, b) => porPedido(b, a)),
  }
}

export const ACCION_ANULADA_POR_API = 'Orden anulada por API GOcuotas'

/**
 * ¿Se puede anular (reembolso TOTAL) la orden GOcuotas de este pedido?
 * Misma regla que GOcelular: si el paquete ya salió o se entregó no alcanza
 * con reembolsar — primero tiene que volver (rescate o devolución).
 */
export function puedeAnularOrdenGomarket(p: Pick<PedidoGomarket, 'arrepentimiento' | 'gocuotasOrderId' | 'etapa'>): { ok: true } | { ok: false; error: string } {
  if (p.arrepentimiento !== 'pendiente') return { ok: false, error: 'El pedido no tiene un arrepentimiento pendiente' }
  if (!p.gocuotasOrderId) return { ok: false, error: 'Sin orden de GOcuotas identificada' }
  if (p.etapa === 'expedido' || p.etapa === 'en_transito') return { ok: false, error: 'El pedido ya salió: corresponde rescate, no reembolso' }
  if (p.etapa === 'entregado') return { ok: false, error: 'El pedido ya se entregó: corresponde devolución, no reembolso' }
  return { ok: true }
}
