// Tipos compartidos de los comprobantes de pedidos. Fuera de lib/actions porque
// un archivo 'use server' solo puede exportar funciones async.

// Motivo con el que una persona marca un comprobante "sin egreso" (distingue de la proforma a plazo)
export const MOTIVO_SIN_EGRESO_MANUAL = 'Marcado sin egreso'

export type EstadoComprobante = 'con_egreso' | 'sin_egreso' | 'para_revisar' | 'error_lectura' | 'reemplazada'

export interface ComprobanteVista {
  id: string
  pedido_id: string
  factura_path: string
  tipo: string | null
  numero: string | null
  cuit_emisor: string | null
  fecha_documento: string | null
  total: number | null
  estado: EstadoComprobante
  motivo_revision: string | null
  egresos: { flujo_dia: string; monto: number }[]
  proveedorNombre: string
  plataforma: 'gocelular' | 'gomarket'
}
