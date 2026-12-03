import { describe, it, expect } from 'vitest'
import { normalizarScan, compararLectura, textoNovedadDiferencias, mergeEscaneos, esImeiPlausible } from '@/lib/asn-control'

describe('normalizarScan', () => {
  it('limpia espacios, guiones y case', () => {
    expect(normalizarScan(' 356996-511077454 ')).toBe('356996511077454')
    expect(normalizarScan('abc123\n')).toBe('ABC123')
  })
})

describe('compararLectura', () => {
  const esperados = ['111', '222', '333']
  it('todo escaneado: sin faltantes ni sobrantes', () => {
    const r = compararLectura(esperados, ['111', '222', '333'])
    expect(r.ok).toHaveLength(3)
    expect(r.faltantes).toHaveLength(0)
    expect(r.sobrantes).toHaveLength(0)
  })
  it('detecta faltantes y sobrantes, con dedup', () => {
    const r = compararLectura(esperados, ['111', '111'], ['999', '999'])
    expect(r.ok).toEqual(['111'])
    expect(r.faltantes.sort()).toEqual(['222', '333'])
    expect(r.sobrantes).toEqual(['999'])
  })
  it('un sobrante que en realidad era esperado no se duplica como sobrante', () => {
    const r = compararLectura(esperados, ['111'], ['222'])
    expect(r.sobrantes).toHaveLength(0)
  })
  it('normaliza antes de comparar', () => {
    const r = compararLectura(['356996511077454'], [' 356996-511077454 '])
    expect(r.ok).toHaveLength(1)
    expect(r.faltantes).toHaveLength(0)
  })
})

describe('textoNovedadDiferencias', () => {
  it('arma titulo y detalle solo con faltantes y nota (los sobrantes se ignoran)', () => {
    const t = textoNovedadDiferencias('17619593', { ok: ['1'], faltantes: ['2', '3'], sobrantes: ['9'] }, 'caja mojada')
    expect(t.titulo).toContain('17619593')
    expect(t.titulo).toContain('2 faltante')
    expect(t.detalle).toContain('FALTANTES (no escaneados): 2, 3')
    expect(t.detalle).not.toContain('SOBRANTES')
    expect(t.detalle).toContain('caja mojada')
  })
})

describe('mergeEscaneos', () => {
  it('une previos y nuevos sin duplicados, normalizando, previos primero', () => {
    expect(mergeEscaneos(['111111111111111'], [' 222222-222222222 ', '111111111111111'])).toEqual([
      '111111111111111',
      '222222222222222',
    ])
  })

  it('sin previos devuelve los nuevos normalizados y deduplicados', () => {
    expect(mergeEscaneos([], ['333333333333333', '333333333333333'])).toEqual(['333333333333333'])
  })

  it('respeta el tope de escaneos', () => {
    const previos = Array.from({ length: 3 }, (_, i) => `11111111111111${i}`)
    expect(mergeEscaneos(previos, ['999999999999999'], 3)).toHaveLength(3)
  })
})

describe('esImeiPlausible', () => {
  it('acepta 14 a 16 dígitos (IMEI con o sin verificador)', () => {
    expect(esImeiPlausible('862130080298518')).toBe(true)
    expect(esImeiPlausible('86213008029851')).toBe(true)
    expect(esImeiPlausible(' 862130-080298518 ')).toBe(true)
  })

  it('rechaza códigos de caja, series internas y basura', () => {
    expect(esImeiPlausible('PBAT0006AR')).toBe(false)
    expect(esImeiPlausible('1234')).toBe(false)
    expect(esImeiPlausible('')).toBe(false)
    expect(esImeiPlausible('86213008029851890123')).toBe(false)
  })
})
