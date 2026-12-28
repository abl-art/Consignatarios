import { describe, it, expect } from 'vitest'
import { parsearLectura, leerComprobante } from '@/lib/comprobantes/lectura'

const TODO_NULL = {
  tipo: null, numero: null, cuit_emisor: null, fecha_documento: null,
  total: null, moneda: null, confianza: null,
}

describe('parsearLectura', () => {
  it('parsea JSON limpio', () => {
    const r = parsearLectura(JSON.stringify({
      tipo: 'factura', numero: '0003-00012345', cuit_emisor: '30-12345678-9',
      fecha_documento: '2026-12-28', total: 1250000.5, moneda: 'ARS', confianza: 0.9,
    }))
    expect(r).toEqual({
      tipo: 'factura', numero: '0003-00012345', cuit_emisor: '30-12345678-9',
      fecha_documento: '2026-12-28', total: 1250000.5, moneda: 'ARS', confianza: 0.9,
    })
  })
  it('quita cercos markdown', () => {
    const r = parsearLectura('```json\n{"tipo":"proforma","total":100}\n```')
    expect(r.tipo).toBe('proforma')
    expect(r.total).toBe(100)
  })
  it('texto que no es JSON devuelve todo null', () => {
    expect(parsearLectura('no es json')).toEqual(TODO_NULL)
  })
  it('total string es null', () => {
    expect(parsearLectura('{"total":"1.250.000,50"}').total).toBeNull()
  })
  it('total negativo o no finito es null', () => {
    expect(parsearLectura('{"total":-5}').total).toBeNull()
  })
  it('tipo desconocido pasa a otro', () => {
    expect(parsearLectura('{"tipo":"remito"}').tipo).toBe('otro')
  })
  it('fecha con formato inválido es null', () => {
    expect(parsearLectura('{"fecha_documento":"28/12/2026"}').fecha_documento).toBeNull()
  })
  it('confianza fuera de rango es null', () => {
    expect(parsearLectura('{"confianza":1.4}').confianza).toBeNull()
  })
  it('moneda va en mayúsculas', () => {
    expect(parsearLectura('{"moneda":"ars"}').moneda).toBe('ARS')
  })
})

describe('leerComprobante', () => {
  it('rechaza mime no soportado sin llamar a la red', async () => {
    await expect(
      leerComprobante({ bytes: Buffer.from('x'), mimeType: 'text/plain' }),
    ).rejects.toThrow(/no soportado/i)
  })
})
