// Paso 5a: lógica pura de la pantalla Notas de pedido (agrupar y formatear).
import { describe, it, expect } from 'vitest'
import { agruparPorProveedor, fechaCorta, pesos, textoOrigen, tituloNota } from '@/lib/compras-import/notas-pantalla'
import type { NotaVista } from '@/lib/actions/compras-notas'

const nota = (p: Partial<NotaVista> = {}): NotaVista => ({
  id: 'n1', numero: 1, proveedorId: 'p1', proveedorNombre: 'BGH', plataforma: 'gocelular', estado: 'abierta',
  createdAt: '2026-12-12T10:00:00Z', updatedAt: '2026-12-12T10:00:00Z', items: [], unidades: 0, total: 0, ...p,
})

describe('agruparPorProveedor', () => {
  it('agrupa por proveedor sin cambiar el orden de llegada', () => {
    const g = agruparPorProveedor([
      nota({ id: 'a', proveedorId: 'p1', plataforma: 'gocelular' }),
      nota({ id: 'b', proveedorId: 'p1', plataforma: 'gomarket' }),
      nota({ id: 'c', proveedorId: 'p2', proveedorNombre: 'Samsung' }),
    ])
    expect(g.map(x => [x.proveedorNombre, x.notas.map(n => n.id)])).toEqual([['BGH', ['a', 'b']], ['Samsung', ['c']]])
  })
  it('proveedor sin nombre y lista vacía', () => {
    expect(agruparPorProveedor([nota({ proveedorNombre: null })])[0].proveedorNombre).toBe('Proveedor sin nombre')
    expect(agruparPorProveedor([])).toEqual([])
  })
})

describe('textos', () => {
  it('título de la nota', () => {
    expect(tituloNota({ numero: 3, plataforma: 'gomarket', estado: 'abierta' })).toBe('Nota N° 3 · GoMarket · Abierta')
    expect(tituloNota({ numero: 1, plataforma: 'gocelular', estado: 'abierta' })).toBe('Nota N° 1 · GoCelular · Abierta')
  })
  it('pesos con es-AR y sin monto', () => {
    expect(pesos(1234.5)).toBe('$ 1.234,5')
    expect(pesos(0)).toBe('$ 0')
    expect(pesos(null)).toBe('—')
    expect(pesos(Number.NaN)).toBe('—')
  })
  it('origen: archivo y fecha de Argentina', () => {
    expect(fechaCorta('2026-12-12T02:00:00Z')).toBe('11/12/26')
    expect(fechaCorta('cualquiera')).toBe('')
    expect(textoOrigen({ archivo: 'lista.xlsx', fecha: '2026-12-12T15:00:00Z' })).toBe('lista.xlsx · 12/12/26')
    expect(textoOrigen({ archivo: null, fecha: '2026-12-12T15:00:00Z' })).toBe('12/12/26')
    expect(textoOrigen({ archivo: ' ', fecha: null })).toBe('—')
    expect(textoOrigen(null)).toBe('—')
  })
})
