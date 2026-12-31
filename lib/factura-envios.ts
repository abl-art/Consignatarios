// Factura de envíos de Andreani (CSV de detalle de facturación). Lógica pura.

/**
 * Contratos de Andreani que son nuestros: solo sus filas entran al control.
 * 400039408/10/12/14 = distribución y devoluciones de siempre.
 * 351007346 = distribución «bigger» (productos grandes de GOmarket, desde 31/12/2026).
 * 250000948 = WH «bigger» (mismo cambio; se incluye por si Andreani lo factura en este detalle).
 */
export const CONTRATOS_PROPIOS = ['400039408', '400039410', '400039412', '400039414', '351007346', '250000948'] as const

/** ¿La fila es de un contrato nuestro? El archivo los trae con ceros adelante. */
export function esContratoPropio(contrato: string): boolean {
  const limpio = contrato.trim().replace(/^0+/, '')
  return (CONTRATOS_PROPIOS as readonly string[]).includes(limpio)
}

/**
 * Seguimientos de GOmarket: no están en `shipments` (la tabla de GOcelular),
 * viven en el circuito commerce — envíos, segunda caja y devoluciones.
 */
export const SQL_TRACKINGS_GOMARKET = `
  SELECT tracking AS t FROM commerce_fulfillment_attempts WHERE tracking = ANY($1)
  UNION SELECT tracking FROM commerce_fulfillment_attempt_boxes WHERE tracking = ANY($1)
  UNION SELECT tracking FROM commerce_return_shipments WHERE tracking = ANY($1)
  UNION SELECT tracking_box2 FROM commerce_return_shipments WHERE tracking_box2 = ANY($1)`

/** Filas que quedaron afuera, por contrato: para ver de un vistazo si se está descartando un contrato nuestro nuevo. */
export function contarPorContrato(contratos: string[]): { contrato: string; filas: number }[] {
  const cuenta = new Map<string, number>()
  for (const c of contratos) { const k = c.trim() || 'sin contrato'; cuenta.set(k, (cuenta.get(k) ?? 0) + 1) }
  return [...cuenta.entries()].map(([contrato, filas]) => ({ contrato, filas })).sort((a, b) => b.filas - a.filas || a.contrato.localeCompare(b.contrato))
}
