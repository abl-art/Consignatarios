import { describe, it, expect } from 'vitest'
import { filtrosDeCanal, mostrarAvisoGomarket, AVISO_GOMARKET_NO_SINCRONIZADO } from '@/lib/indicadores-canal'

describe('filtrosDeCanal', () => {
  it('terceros admite todos los filtros, incluido merchant/tienda', () => {
    expect(filtrosDeCanal('terceros')).toEqual({ bloqueo: true, merchant: true, trustonic: true, modelos: true })
  })
  it('total y propia admiten bloqueo, Trustonic y modelos pero no merchant/tienda', () => {
    const esperado = { bloqueo: true, merchant: false, trustonic: true, modelos: true }
    expect(filtrosDeCanal('total')).toEqual(esperado)
    expect(filtrosDeCanal('propia')).toEqual(esperado)
  })
  it('gomarket no admite bloqueo, merchant/tienda, Trustonic ni modelos', () => {
    expect(filtrosDeCanal('gomarket')).toEqual({ bloqueo: false, merchant: false, trustonic: false, modelos: false })
  })
})

describe('mostrarAvisoGomarket', () => {
  it('solo con canal gomarket y sin sincronizar', () => {
    expect(mostrarAvisoGomarket('gomarket', false)).toBe(true)
    expect(mostrarAvisoGomarket('gomarket', true)).toBe(false)
    expect(mostrarAvisoGomarket('total', false)).toBe(false)
    expect(mostrarAvisoGomarket('terceros', false)).toBe(false)
  })
  it('el texto del aviso es el acordado', () => {
    expect(AVISO_GOMARKET_NO_SINCRONIZADO).toBe('GOmarket todavía no está sincronizado en la réplica de GOcelular. Los indicadores van a aparecer solos cuando se active.')
  })
})
