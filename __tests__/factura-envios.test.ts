import { describe, expect, it } from 'vitest'
import { contarPorContrato, esContratoPropio } from '@/lib/factura-envios'

describe('contratos de Andreani que son nuestros', () => {
  it('acepta los cuatro de siempre', () => {
    for (const c of ['0400039408', '0400039410', '0400039412', '0400039414']) expect(esContratoPropio(c)).toBe(true)
  })
  it('acepta los contratos bigger de los productos grandes (distribución y WH)', () => {
    expect(esContratoPropio('0351007346')).toBe(true)
    expect(esContratoPropio('0250000948')).toBe(true)
  })
  it('da igual si el archivo trae o no el cero adelante, o espacios', () => {
    expect(esContratoPropio('351007346')).toBe(true)
    expect(esContratoPropio(' 400039408 ')).toBe(true)
  })
  it('descarta los contratos de otras empresas y los vacíos', () => {
    expect(esContratoPropio('0400029269')).toBe(false)
    expect(esContratoPropio('')).toBe(false)
    expect(esContratoPropio('0000')).toBe(false)
  })
})

describe('filas descartadas por contrato', () => {
  it('cuenta cuántas filas quedaron afuera de cada contrato, el más numeroso primero', () => {
    expect(contarPorContrato(['0400029269', '0500000001', '0400029269', ''])).toEqual([
      { contrato: '0400029269', filas: 2 }, { contrato: '0500000001', filas: 1 }, { contrato: 'sin contrato', filas: 1 },
    ])
  })
})
