import { describe, it, expect } from 'vitest'
import { aplicarDescartesTransito, type DescarteTransito } from '@/lib/transito-descartes'

const fila = (sku: string, enTransito: number, enTransitoDesde: string | null = '2026-11-04T00:00:00.000Z') => ({
  sku,
  nombre: sku,
  enTransito,
  enTransitoDesde,
})

describe('aplicarDescartesTransito', () => {
  it('descuenta el descarte del tránsito de la fila por sku', () => {
    const rows = [fila('KS-MOTO-G06', 5), fila('KS-MOTO-G17', 3)]
    const descartes: DescarteTransito[] = [{ sku: 'KS-MOTO-G06', cantidad: 5 }]
    const out = aplicarDescartesTransito(rows, descartes)
    expect(out.find(r => r.sku === 'KS-MOTO-G06')?.enTransito).toBe(0)
    expect(out.find(r => r.sku === 'KS-MOTO-G17')?.enTransito).toBe(3)
  })

  it('limpia enTransitoDesde cuando el tránsito queda en 0 (no dispara la alerta de trabados)', () => {
    const out = aplicarDescartesTransito([fila('KS-MOTO-G06', 5)], [{ sku: 'KS-MOTO-G06', cantidad: 5 }])
    expect(out[0].enTransitoDesde).toBeNull()
  })

  it('conserva enTransitoDesde cuando queda tránsito real', () => {
    const out = aplicarDescartesTransito([fila('VHU7079AR', 8)], [{ sku: 'VHU7079AR', cantidad: 5 }])
    expect(out[0].enTransito).toBe(3)
    expect(out[0].enTransitoDesde).toBe('2026-11-04T00:00:00.000Z')
  })

  it('no baja de 0 si el descarte supera el tránsito (la fuente ya se corrigió)', () => {
    const out = aplicarDescartesTransito([fila('KS-MOTO-G06', 2)], [{ sku: 'KS-MOTO-G06', cantidad: 5 }])
    expect(out[0].enTransito).toBe(0)
  })

  it('suma varios descartes del mismo sku', () => {
    const out = aplicarDescartesTransito([fila('VHU7050AR', 5)], [
      { sku: 'VHU7050AR', cantidad: 2 },
      { sku: 'VHU7050AR', cantidad: 3 },
    ])
    expect(out[0].enTransito).toBe(0)
  })

  it('sin descartes devuelve las filas intactas', () => {
    const rows = [fila('SMA16', 100)]
    const out = aplicarDescartesTransito(rows, [])
    expect(out).toEqual(rows)
  })

  it('no muta las filas originales', () => {
    const rows = [fila('KS-MOTO-G06', 5)]
    aplicarDescartesTransito(rows, [{ sku: 'KS-MOTO-G06', cantidad: 5 }])
    expect(rows[0].enTransito).toBe(5)
  })
})
