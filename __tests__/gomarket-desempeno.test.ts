import { describe, it, expect } from 'vitest'
import { armarDesempenoGomarket, rangoValido, type DiaGomarket } from '@/lib/gomarket-desempeno'

const dia = (over: Partial<DiaGomarket> = {}): DiaGomarket => ({
  fecha: '2026-12-18', iniciados: 0, pagados: 0, anulados: 0, entregados: 0, enEspera: 0, enCurso: 0, atencion: 0, facturacion: 0, ...over,
})

describe('armarDesempenoGomarket', () => {
  it('suma los días y calcula las conversiones', () => {
    const d = armarDesempenoGomarket(
      [
        dia({ fecha: '2026-12-17', iniciados: 400, pagados: 40, anulados: 4, entregados: 20, enEspera: 6, enCurso: 8, atencion: 2, facturacion: 3600000 }),
        dia({ fecha: '2026-12-18', iniciados: 600, pagados: 60, anulados: 6, entregados: 10, enEspera: 20, enCurso: 20, atencion: 4, facturacion: 5400000 }),
      ],
      { clientes: 700, clientesPagaron: 95 },
      [{ sku: 'A', nombre: 'TV', unidades: 3, monto: 900000 }],
    )
    expect(d.totales).toEqual({
      iniciados: 1000, clientes: 700, clientesPagaron: 95, pagados: 100, anulados: 10, vigentes: 90,
      entregados: 30, enEspera: 26, enCurso: 28, atencion: 6, facturacion: 9000000, ticket: 100000,
      convIniciadoPagado: 10, convClientePago: 13.6, pctEntregados: 33.3,
    })
    // más reciente primero
    expect(d.dias.map(x => x.fecha)).toEqual(['2026-12-18', '2026-12-17'])
    expect(d.productos).toHaveLength(1)
  })

  it('sin pedidos no divide por cero', () => {
    const d = armarDesempenoGomarket([], { clientes: 0, clientesPagaron: 0 }, [])
    expect(d.totales.convIniciadoPagado).toBe(0)
    expect(d.totales.convClientePago).toBe(0)
    expect(d.totales.pctEntregados).toBe(0)
    expect(d.totales.ticket).toBe(0)
    expect(d.dias).toEqual([])
  })

  it('todos los pagados anulados: sin ticket ni entregados', () => {
    const d = armarDesempenoGomarket([dia({ iniciados: 5, pagados: 2, anulados: 2 })], { clientes: 5, clientesPagaron: 2 }, [])
    expect(d.totales.vigentes).toBe(0)
    expect(d.totales.ticket).toBe(0)
    expect(d.totales.pctEntregados).toBe(0)
  })
})

describe('rangoValido', () => {
  it('acepta fechas ISO en orden y hasta 366 días', () => {
    expect(rangoValido('2026-12-01', '2026-12-19')).toBe(true)
    expect(rangoValido('2026-12-19', '2026-12-19')).toBe(true)
    expect(rangoValido('2025-12-19', '2026-12-19')).toBe(true)
  })
  it('rechaza formato raro, fechas inexistentes, orden invertido y rangos enormes', () => {
    expect(rangoValido('2026-12-1', '2026-12-19')).toBe(false)
    expect(rangoValido("2026-12-01'; drop", '2026-12-19')).toBe(false)
    expect(rangoValido('2026-02-31', '2026-12-19')).toBe(false)
    expect(rangoValido('2026-12-19', '2026-12-01')).toBe(false)
    expect(rangoValido('2020-01-01', '2026-12-19')).toBe(false)
    expect(rangoValido(undefined as unknown as string, '2026-12-19')).toBe(false)
  })
})
