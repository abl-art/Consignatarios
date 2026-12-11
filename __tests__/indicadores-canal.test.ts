import { describe, it, expect } from 'vitest'
import { filtrosDeCanal, mostrarAvisoGomarket, AVISO_GOMARKET_NO_SINCRONIZADO } from '@/lib/indicadores-canal'

describe('filtrosDeCanal', () => {
  it('terceros admite bloqueo y merchant/tienda', () => {
    expect(filtrosDeCanal('terceros')).toEqual({ bloqueo: true, merchant: true })
  })
  it('total y propia admiten bloqueo pero no merchant/tienda', () => {
    expect(filtrosDeCanal('total')).toEqual({ bloqueo: true, merchant: false })
    expect(filtrosDeCanal('propia')).toEqual({ bloqueo: true, merchant: false })
  })
  it('gomarket no admite bloqueo ni merchant/tienda', () => {
    expect(filtrosDeCanal('gomarket')).toEqual({ bloqueo: false, merchant: false })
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
