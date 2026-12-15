import { describe, it, expect } from 'vitest'
import { evaluarIngreso, necesitaSyncIngreso, ingresoSinRespaldo, ingresosGomarket, type LoteGomarket } from '@/lib/ingreso-stock'

describe('evaluarIngreso', () => {
  it('pedido solo celulares con todos los IMEIs ingresados queda completo', () => {
    const r = evaluarIngreso({ imeisTotales: 360, imeisIngresados: 360, addonsTotales: 0, addonsIngresados: 0 })
    expect(r).toEqual({ completo: true, unidadesIngresadas: 360, unidadesTotales: 360 })
  })

  it('ingreso parcial de celulares reporta progreso sin completar', () => {
    const r = evaluarIngreso({ imeisTotales: 360, imeisIngresados: 120, addonsTotales: 0, addonsIngresados: 0 })
    expect(r).toEqual({ completo: false, unidadesIngresadas: 120, unidadesTotales: 360 })
  })

  it('pedido solo accesorios se completa por cantidades recibidas', () => {
    const r = evaluarIngreso({ imeisTotales: 0, imeisIngresados: 0, addonsTotales: 628, addonsIngresados: 628 })
    expect(r).toEqual({ completo: true, unidadesIngresadas: 628, unidadesTotales: 628 })
  })

  it('pedido mixto requiere ambas partes completas', () => {
    const parcial = evaluarIngreso({ imeisTotales: 360, imeisIngresados: 360, addonsTotales: 628, addonsIngresados: 100 })
    expect(parcial.completo).toBe(false)
    expect(parcial.unidadesIngresadas).toBe(460)
    expect(parcial.unidadesTotales).toBe(988)
    const completo = evaluarIngreso({ imeisTotales: 360, imeisIngresados: 360, addonsTotales: 628, addonsIngresados: 628 })
    expect(completo.completo).toBe(true)
  })

  it('sin datos del intake en GOcelular nunca marca completo', () => {
    const r = evaluarIngreso({ imeisTotales: 0, imeisIngresados: 0, addonsTotales: 0, addonsIngresados: 0 })
    expect(r.completo).toBe(false)
  })

  it('capea sobre-recepciones al total pedido', () => {
    const r = evaluarIngreso({ imeisTotales: 10, imeisIngresados: 12, addonsTotales: 5, addonsIngresados: 9 })
    expect(r).toEqual({ completo: true, unidadesIngresadas: 15, unidadesTotales: 15 })
  })
})

describe('necesitaSyncIngreso', () => {
  it('sigue el pedido informado que todavia no ingreso', () => {
    expect(necesitaSyncIngreso({ gocelular: { estado: 'informado' } })).toBe(true)
  })

  it('sigue el pedido marcado a mano como ingresado mientras el deposito no lo confirme', () => {
    // Caso SOLNIK 12/8: alguien tildo "ingreso stock" y el corte viejo (!ingresoStockAt)
    // lo dejaba fuera del sync para siempre, sin entregadoAt y contado como en transito
    expect(necesitaSyncIngreso({
      ingresoStockAt: '2026-08-14T13:33:52.764Z',
      gocelular: { estado: 'informado' },
    })).toBe(true)
  })

  it('deja de seguir el pedido cuando el sync confirmo el ingreso real', () => {
    expect(necesitaSyncIngreso({
      entregadoAt: '2026-08-14T20:18:35.807Z',
      ingresoStockAt: '2026-08-14T20:18:35.807Z',
      gocelular: { estado: 'informado', ingresoDetectadoAt: '2026-08-14T20:18:35.807Z' },
    })).toBe(false)
  })

  it('ignora los pedidos que no se informaron a GOcelular', () => {
    expect(necesitaSyncIngreso({ gocelular: { estado: 'no_enviado' } })).toBe(false)
    expect(necesitaSyncIngreso({})).toBe(false)
  })
})

describe('ingresoSinRespaldo', () => {
  it('marca la discrepancia cuando el deposito no recibio nada', () => {
    expect(ingresoSinRespaldo({
      ingresoStockAt: '2026-08-14T13:33:52.764Z',
      gocelular: { estado: 'informado', unidadesIngresadas: 0, unidadesTotales: 50 },
    })).toBe(true)
  })

  it('marca la discrepancia con ingreso parcial', () => {
    expect(ingresoSinRespaldo({
      ingresoStockAt: '2026-08-14T13:33:52.764Z',
      gocelular: { estado: 'informado', unidadesIngresadas: 30, unidadesTotales: 50 },
    })).toBe(true)
  })

  it('no marca nada si el pedido no fue marcado como ingresado', () => {
    expect(ingresoSinRespaldo({
      gocelular: { estado: 'informado', unidadesIngresadas: 0, unidadesTotales: 50 },
    })).toBe(false)
  })

  it('no marca nada sin datos del intake en GOcelular', () => {
    expect(ingresoSinRespaldo({
      ingresoStockAt: '2026-08-14T13:33:52.764Z',
      gocelular: { estado: 'informado' },
    })).toBe(false)
  })

  it('no marca nada cuando el sync ya confirmo el ingreso', () => {
    expect(ingresoSinRespaldo({
      ingresoStockAt: '2026-08-14T20:18:35.807Z',
      gocelular: { estado: 'informado', ingresoDetectadoAt: '2026-08-14T20:18:35.807Z', unidadesIngresadas: 360, unidadesTotales: 360 },
    })).toBe(false)
  })
})

describe('ingresosGomarket', () => {
  const lote = (ref: string, sku: string, quantity: number, receivedQuantity: number | null, extra: Partial<LoteGomarket> = {}): LoteGomarket =>
    ({ externalRef: `${ref}:${sku}`, sku, quantity, receivedQuantity, deposito: 'andreani_wh', recibidoAt: null, ...extra })

  it('suma por compra los lotes de Andreani: recibido completo, parcial y sin recibir', () => {
    const m = ingresosGomarket([
      lote('NP-1-gm', 'PE1821NPN', 44, 44, { recibidoAt: '2026-12-11T15:00:00.000Z' }),
      lote('NP-2-gm', 'CA8143N', 50, 0),
      lote('NP-2-gm', '32A42K', 40, 10),
    ])
    expect(m.get('NP-1-gm')).toMatchObject({ totales: 44, ingresadas: 44, ultimo: '2026-12-11T15:00:00.000Z' })
    expect(m.get('NP-2-gm')).toMatchObject({ totales: 90, ingresadas: 10, ultimo: null })
    expect(m.get('NP-2-gm')!.detalle).toEqual([
      { clave: 'CA8143N', tipo: 'addon', ingresadas: 0, totales: 50 },
      { clave: '32A42K', tipo: 'addon', ingresadas: 10, totales: 40 },
    ])
    expect(evaluarIngreso({ imeisTotales: 0, imeisIngresados: 0, addonsTotales: 44, addonsIngresados: 44 }).completo).toBe(true)
  })
  it('lo recibido de más no pasa de lo pedido; null cuenta como 0', () => {
    const m = ingresosGomarket([lote('NP-3-gm', 'A', 5, 9), lote('NP-3-gm', 'B', 5, null)])
    expect(m.get('NP-3-gm')).toMatchObject({ totales: 10, ingresadas: 5 })
  })
  it('destino Local no se cruza: no hay confirmación del depósito', () => {
    expect(ingresosGomarket([lote('NP-4-gm', '520556', 5, 0, { deposito: 'local' })]).size).toBe(0)
  })
  it('SKU o referencia con dos puntos: la compra es lo que queda antes de ":<sku>"', () => {
    const m = ingresosGomarket([{ externalRef: 'NP-5-gm:AB:12', sku: 'AB:12', quantity: 1, receivedQuantity: 1, deposito: 'andreani_wh', recibidoAt: null }])
    expect([...m.keys()]).toEqual(['NP-5-gm'])
  })
})
