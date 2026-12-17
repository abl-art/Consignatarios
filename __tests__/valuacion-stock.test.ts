import { describe, it, expect } from 'vitest'
import { valuarStock } from '@/lib/valuacion-stock'
import { categoriaAccesorio } from '@/lib/categoria-accesorio'

describe('valuarStock', () => {
  it('valúa cada producto a su precio, no todos al del último', () => {
    const r = valuarStock([
      { stock: 136, precio: 8_100 },
      { stock: 207, precio: 36_900 },
      { stock: 45, precio: 135_900 },
    ])
    expect(r.stock).toBe(388)
    expect(r.valuacion).toBe(14_855_400)
    expect(r.stock * r.precioPromedio).toBeCloseTo(r.valuacion)
  })

  it('sin stock no divide por cero', () => {
    expect(valuarStock([{ stock: 0, precio: 100 }])).toEqual({ stock: 0, valuacion: 0, precioPromedio: 0 })
    expect(valuarStock([])).toEqual({ stock: 0, valuacion: 0, precioPromedio: 0 })
  })
})

describe('clasificación de accesorios JBL', () => {
  it('los auriculares JBL no cuentan como parlantes', () => {
    expect(categoriaAccesorio('', 'Auriculares JBL Wave Beam 2')).toBe('auricular')
    expect(categoriaAccesorio('', 'JBL Go Essential')).toBe('parlante')
  })
})
