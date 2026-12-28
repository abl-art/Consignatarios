import { describe, it, expect } from 'vitest'
import { plazoADias, textoDePlazo, condicionDePedido } from '@/lib/comprobantes/plazos'

describe('plazoADias', () => {
  it('parsea los seis textos de plazo del proveedor', () => {
    expect(plazoADias('30 días')).toEqual([30])
    expect(plazoADias('60 días')).toEqual([60])
    expect(plazoADias('90 días')).toEqual([90])
    expect(plazoADias('30 y 60 días')).toEqual([30, 60])
    expect(plazoADias('30, 60 y 90 días')).toEqual([30, 60, 90])
    expect(plazoADias('30, 60, 90 y 120 días')).toEqual([30, 60, 90, 120])
  })
  it('devuelve null para cualquier otro texto', () => {
    expect(plazoADias('Contado')).toBeNull()
    expect(plazoADias('')).toBeNull()
    expect(plazoADias(null)).toBeNull()
    expect(plazoADias(undefined)).toBeNull()
    expect(plazoADias('45 días')).toBeNull()
  })
})

describe('textoDePlazo', () => {
  it('es la inversa de plazoADias', () => {
    expect(textoDePlazo([30, 60])).toBe('30 y 60 días')
    expect(textoDePlazo([30])).toBe('30 días')
    expect(textoDePlazo([30, 60, 90, 120])).toBe('30, 60, 90 y 120 días')
  })
})

describe('condicionDePedido', () => {
  const items = (...plazos: string[]) => plazos.map(plazo => ({ plazo }))
  it('contado si ningún item tiene 30 dias', () => {
    expect(condicionDePedido({ items: items('Contado', '48hs') })).toBe('contado')
  })
  it('plazo_proveedor si algún item tiene 30 dias (sin tilde ni mayúsculas)', () => {
    expect(condicionDePedido({ items: items('Contado', '30 dias') })).toBe('plazo_proveedor')
    expect(condicionDePedido({ items: items('30 DÍAS') })).toBe('plazo_proveedor')
  })
  it('condicionPago explícita gana', () => {
    expect(condicionDePedido({ condicionPago: 'contado', items: items('30 dias') })).toBe('contado')
  })
  it('sin items es contado', () => {
    expect(condicionDePedido({ items: [] })).toBe('contado')
  })
})
