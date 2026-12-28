// Textos de estado del egreso de cada comprobante (Gestor y Finanzas).
import { describe, it, expect } from 'vitest'
import { textoEstado } from '@/lib/comprobantes/vista'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'
import { formatearMoneda } from '@/lib/utils'

const base: ComprobanteVista = {
  id: 'c1', pedido_id: 'NP-1', factura_path: 'NP-1/f.pdf', tipo: 'factura', numero: null, cuit_emisor: null,
  fecha_documento: '2026-12-22', total: 1250000, estado: 'con_egreso', motivo_revision: null,
  egresos: [{ flujo_dia: '2027-01-05', monto: 1250000 }], proveedorNombre: 'X', plataforma: 'gocelular',
}

describe('textoEstado', () => {
  it('con egreso en un tramo', () => {
    expect(textoEstado(base)).toBe(`Egreso cargado · 05/01 · ${formatearMoneda(1250000)}`)
  })
  it('con egreso en varios tramos', () => {
    const c = { ...base, egresos: [{ flujo_dia: '2027-01-05', monto: 1 }, { flujo_dia: '2027-02-02', monto: 2 }] }
    expect(textoEstado(c)).toBe('Egresos cargados · 2 pagos desde 05/01')
  })
  it('con egreso sin filas de egreso', () => {
    expect(textoEstado({ ...base, egresos: [] })).toBe('Egreso cargado')
  })
  it('proforma a plazo y marcado a mano', () => {
    expect(textoEstado({ ...base, estado: 'sin_egreso', egresos: [] })).toBe('Sin egreso (proforma a plazo)')
    expect(textoEstado({ ...base, estado: 'sin_egreso', egresos: [], motivo_revision: 'Marcado sin egreso' })).toBe('Sin egreso')
  })
  it('reemplazada', () => {
    expect(textoEstado({ ...base, estado: 'reemplazada' })).toBe('Reemplazada por su factura')
  })
  it('para revisar', () => {
    expect(textoEstado({ ...base, estado: 'para_revisar', motivo_revision: 'el CUIT no coincide' })).toBe('Para revisar: el CUIT no coincide')
  })
  it('error de lectura', () => {
    expect(textoEstado({ ...base, estado: 'error_lectura' })).toBe('No se pudo leer: cargá los datos a mano')
  })
})
