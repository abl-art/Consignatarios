// Textos de estado de un comprobante para las pantallas. Función pura (sin React
// ni Supabase) para poder usarla en cliente y en tests.
import type { ComprobanteVista } from './tipos'
import { formatearMoneda } from '@/lib/utils'

/** 'YYYY-MM-DD' → 'dd/mm' sin pasar por Date (evita corrimientos de zona horaria). */
function ddmm(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

export const MOTIVO_SIN_EGRESO_MANUAL = 'Marcado sin egreso'

export function textoEstado(c: ComprobanteVista): string {
  switch (c.estado) {
    case 'con_egreso': {
      const eg = [...c.egresos].sort((a, b) => a.flujo_dia.localeCompare(b.flujo_dia))
      if (eg.length === 0) return 'Egreso cargado'
      if (eg.length === 1) return `Egreso cargado · ${ddmm(eg[0].flujo_dia)} · ${formatearMoneda(eg[0].monto)}`
      return `Egresos cargados · ${eg.length} pagos desde ${ddmm(eg[0].flujo_dia)}`
    }
    case 'sin_egreso':
      // La proforma a plazo no lleva motivo; el "sin egreso" manual sí.
      return c.motivo_revision === MOTIVO_SIN_EGRESO_MANUAL ? 'Sin egreso' : 'Sin egreso (proforma a plazo)'
    case 'reemplazada':
      return 'Reemplazada por su factura'
    case 'para_revisar':
      return `Para revisar: ${c.motivo_revision ?? 'sin detalle'}`
    case 'error_lectura':
      return 'No se pudo leer: cargá los datos a mano'
  }
}
