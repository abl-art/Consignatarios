import { describe, it, expect } from 'vitest'
import {
  decidir,
  normalizarCuit,
  normalizarNumero,
  type ComprobantePrevio,
  type Lectura,
} from '@/lib/comprobantes/decision'

const HOY = '2026-12-28' // lunes

const lectura = (o: Partial<Lectura> = {}): Lectura => ({
  tipo: 'factura',
  numero: '0001-00000010',
  cuit_emisor: '30-71234567-8',
  fecha_documento: '2026-12-20',
  total: 1000,
  moneda: 'ARS',
  confianza: 0.95,
  ...o,
})

type Args = Parameters<typeof decidir>[0]
const base = (o: Partial<Args> = {}): Args => ({
  lectura: lectura(),
  condicion: 'plazo_proveedor',
  plataforma: 'gocelular',
  cuitsProveedor: ['30712345678'],
  plazoDias: [30],
  previos: [],
  pedidoId: 'ped-1',
  egresosManuales: [],
  hoy: HOY,
  ...o,
})

const previo = (o: Partial<ComprobantePrevio> = {}): ComprobantePrevio => ({
  id: 'c-1',
  pedido_id: 'ped-1',
  tipo: 'factura',
  numero: '0001-00000010',
  cuit_emisor: '30712345678',
  total: 1000,
  estado: 'con_egreso',
  ...o,
})

const REV = (motivo: string) => ({ accion: 'revisar', motivo })

describe('normalizarCuit', () => {
  it('deja solo dígitos', () => {
    expect(normalizarCuit('30-71234567-8')).toBe('30712345678')
    expect(normalizarCuit(null)).toBe('')
    expect(normalizarCuit(undefined)).toBe('')
  })
})

describe('normalizarNumero', () => {
  it('unifica formatos', () => {
    expect(normalizarNumero('0003-00012345')).toBe('000300012345')
    expect(normalizarNumero(' 0003 00012345 ')).toBe('000300012345')
    expect(normalizarNumero('a-1')).toBe('A1')
    expect(normalizarNumero(null)).toBe('')
  })
})

describe('decidir 1: fecha o importe ilegibles', () => {
  const m = 'No se pudo leer la fecha o el importe del comprobante'
  it('total null', () => expect(decidir(base({ lectura: lectura({ total: null }) }))).toEqual(REV(m)))
  it('total NaN', () => expect(decidir(base({ lectura: lectura({ total: NaN }) }))).toEqual(REV(m)))
  it('total infinito', () => expect(decidir(base({ lectura: lectura({ total: Infinity }) }))).toEqual(REV(m)))
  it('total 0', () => expect(decidir(base({ lectura: lectura({ total: 0 }) }))).toEqual(REV(m)))
  it('fecha null', () => expect(decidir(base({ lectura: lectura({ fecha_documento: null }) }))).toEqual(REV(m)))
  it('fecha imposible 2026-13-40', () =>
    expect(decidir(base({ lectura: lectura({ fecha_documento: '2026-13-40' }) }))).toEqual(REV(m)))
  it('fecha imposible 2026-02-30', () =>
    expect(decidir(base({ lectura: lectura({ fecha_documento: '2026-02-30' }) }))).toEqual(REV(m)))
  it('fecha a más de 60 días en el futuro', () =>
    expect(decidir(base({ lectura: lectura({ fecha_documento: '2027-03-01' }) }))).toEqual(REV(m)))
  it('fecha a exactamente 60 días no frena', () =>
    expect(decidir(base({ lectura: lectura({ fecha_documento: '2027-02-26' }) })).accion).toBe('generar'))
})

describe('decidir 2: confianza', () => {
  const m = 'La lectura del comprobante no es confiable'
  it('null', () => expect(decidir(base({ lectura: lectura({ confianza: null }) }))).toEqual(REV(m)))
  it('menor al mínimo', () => expect(decidir(base({ lectura: lectura({ confianza: 0.69 }) }))).toEqual(REV(m)))
  it('igual al mínimo pasa', () =>
    expect(decidir(base({ lectura: lectura({ confianza: 0.7 }) })).accion).toBe('generar'))
})

describe('decidir 3: tipo', () => {
  const m = 'No es una factura ni una proforma'
  it('otro', () => expect(decidir(base({ lectura: lectura({ tipo: 'otro' }) }))).toEqual(REV(m)))
  it('nota de crédito', () => expect(decidir(base({ lectura: lectura({ tipo: 'nota_credito' }) }))).toEqual(REV(m)))
  it('null', () => expect(decidir(base({ lectura: lectura({ tipo: null }) }))).toEqual(REV(m)))
})

describe('decidir 4: moneda', () => {
  it('USD', () =>
    expect(decidir(base({ lectura: lectura({ moneda: 'USD' }) }))).toEqual(REV('El comprobante no está en pesos')))
  it('null se toma como ARS', () =>
    expect(decidir(base({ lectura: lectura({ moneda: null }) })).accion).toBe('generar'))
})

describe('decidir 5: CUIT', () => {
  const m = 'El CUIT del comprobante no es el del proveedor del pedido'
  it('distinto', () =>
    expect(decidir(base({ lectura: lectura({ cuit_emisor: '20-11111111-1' }) }))).toEqual(REV(m)))
  it('CUIT no leído frena si el proveedor tiene CUIT', () =>
    expect(decidir(base({ lectura: lectura({ cuit_emisor: null }) }))).toEqual(REV(m)))
  it('proveedor sin CUIT cargado no frena', () =>
    expect(decidir(base({ cuitsProveedor: [], lectura: lectura({ cuit_emisor: '20-11111111-1' }) })).accion).toBe(
      'generar',
    ))
  it('con guiones vs sin guiones coincide', () =>
    expect(decidir(base({ cuitsProveedor: ['30-71234567-8'], lectura: lectura({ cuit_emisor: '30712345678' }) })).accion).toBe(
      'generar',
    ))
  it('coincide con cualquiera de los CUITs del proveedor', () =>
    expect(decidir(base({ cuitsProveedor: ['20111111111', '30712345678'] })).accion).toBe('generar'))
})

describe('decidir 6: repetido', () => {
  const m = 'Este comprobante ya está cargado'
  it('mismo pedido', () => expect(decidir(base({ previos: [previo()] }))).toEqual(REV(m)))
  it('otro pedido', () => expect(decidir(base({ previos: [previo({ pedido_id: 'ped-2' })] }))).toEqual(REV(m)))
  it('CUIT con guiones en el previo', () =>
    expect(decidir(base({ previos: [previo({ cuit_emisor: '30-71234567-8' })] }))).toEqual(REV(m)))
  it('un previo en error_lectura no cuenta', () =>
    expect(decidir(base({ previos: [previo({ estado: 'error_lectura' })] })).accion).toBe('generar'))
  it('otro número no cuenta', () =>
    expect(decidir(base({ previos: [previo({ numero: '0001-00000011' })] })).accion).toBe('generar'))
  it('otro tipo no cuenta', () =>
    expect(decidir(base({ previos: [previo({ tipo: 'proforma' })] })).accion).toBe('generar'))
  it('mismo número con otro formato', () => {
    for (const n of ['0001 00000010', ' 0001-00000010 ']) {
      expect(decidir(base({ lectura: lectura({ numero: n }), previos: [previo()] }))).toEqual(REV(m))
    }
  })
  it('sin número leído no se controla', () =>
    expect(
      decidir(base({ lectura: lectura({ numero: null }), previos: [previo({ numero: null })] })).accion,
    ).toBe('generar'))
})

describe('decidir 7: proforma a plazo', () => {
  it('sin egreso', () =>
    expect(decidir(base({ lectura: lectura({ tipo: 'proforma' }) }))).toEqual({ accion: 'sin_egreso' }))
  it('proforma de contado sí genera', () =>
    expect(decidir(base({ lectura: lectura({ tipo: 'proforma' }), condicion: 'contado' })).accion).toBe('generar'))
})

describe('decidir 8: factura de contado con proformas', () => {
  const contado = (o: Partial<Args> = {}) => base({ condicion: 'contado', ...o })
  const prof = (id: string, total: number, o: Partial<ComprobantePrevio> = {}) =>
    previo({ id, tipo: 'proforma', numero: 'P-' + id, total, ...o })

  it('ata a la proforma dentro de 2%', () =>
    expect(decidir(contado({ previos: [prof('p1', 1010)] }))).toEqual({ accion: 'atar', proformaId: 'p1' }))
  it('ata a la de total más cercano', () =>
    expect(decidir(contado({ previos: [prof('p1', 1015), prof('p2', 1005), prof('p3', 990)] }))).toEqual({
      accion: 'atar',
      proformaId: 'p2',
    }))
  it('ninguna dentro de la tolerancia → revisar', () =>
    expect(decidir(contado({ previos: [prof('p1', 1100)] }))).toEqual(
      REV('El importe no coincide con ninguna proforma del pedido: ¿reemplaza a una proforma o es otro pago?'),
    ))
  it('proforma con_egreso sin total → revisar (no duplica el pago)', () =>
    expect(decidir(contado({ previos: [prof('p1', 0, { total: null })] }))).toEqual(
      REV('El importe no coincide con ninguna proforma del pedido: ¿reemplaza a una proforma o es otro pago?'),
    ))
  it('proformas de otro pedido no cuentan', () =>
    expect(decidir(contado({ previos: [prof('p1', 1100, { pedido_id: 'ped-2' })] })).accion).toBe('generar'))
  it('proformas que no están con_egreso no cuentan', () =>
    expect(decidir(contado({ previos: [prof('p1', 1100, { estado: 'sin_egreso' })] })).accion).toBe('generar'))
  it('sin proformas genera normal', () => {
    const d = decidir(contado())
    expect(d.accion).toBe('generar')
  })
  it('factura a plazo no ata aunque haya proforma', () =>
    expect(decidir(base({ previos: [prof('p1', 1000)] })).accion).toBe('generar'))
})

describe('decidir 9: plazo faltante', () => {
  it('a plazo sin días', () =>
    expect(decidir(base({ plazoDias: null }))).toEqual(REV('El proveedor no tiene el plazo de pago cargado')))
})

describe('decidir 10: posible duplicado manual', () => {
  const m = 'Posible duplicado de un egreso cargado a mano'
  // factura 2026-12-20 + 30 días = 2027-01-19 (martes, hábil)
  it('mismo concepto, monto cercano, fecha cercana', () =>
    expect(
      decidir(base({ egresosManuales: [{ flujo_dia: '2027-01-25', concepto: 'GOcelulares', monto: 1015 }] })),
    ).toEqual(REV(m)))
  it('fecha a más de 10 días no cuenta', () =>
    expect(
      decidir(base({ egresosManuales: [{ flujo_dia: '2027-02-10', concepto: 'GOcelulares', monto: 1000 }] })).accion,
    ).toBe('generar'))
  it('monto fuera de 2% no cuenta', () =>
    expect(
      decidir(base({ egresosManuales: [{ flujo_dia: '2027-01-19', concepto: 'GOcelulares', monto: 1100 }] })).accion,
    ).toBe('generar'))
  it('otro concepto no cuenta', () =>
    expect(
      decidir(base({ egresosManuales: [{ flujo_dia: '2027-01-19', concepto: 'GOmarket', monto: 1000 }] })).accion,
    ).toBe('generar'))
  it('compara contra el monto del tramo, no contra el total', () => {
    const d = decidir(
      base({
        plazoDias: [30, 60],
        egresosManuales: [{ flujo_dia: '2027-01-19', concepto: 'GOcelulares', monto: 500 }],
      }),
    )
    expect(d).toEqual(REV(m))
  })
})

describe('decidir 11: generar', () => {
  it('un tramo', () => {
    expect(decidir(base())).toEqual({
      accion: 'generar',
      egresos: [{ flujo_dia: '2027-01-19', concepto: 'GOcelulares', monto: 1000, tramo: 1 }],
    })
  })
  it('plazo [30,60] genera dos egresos con tramo 1 y 2', () => {
    const d = decidir(base({ plazoDias: [30, 60] }))
    expect(d.accion).toBe('generar')
    if (d.accion !== 'generar') return
    expect(d.egresos.map((e) => e.tramo)).toEqual([1, 2])
    expect(d.egresos.map((e) => e.monto)).toEqual([500, 500])
  })
  it('gomarket → concepto GOmarket', () => {
    const d = decidir(base({ plataforma: 'gomarket' }))
    expect(d.accion === 'generar' && d.egresos[0].concepto).toBe('GOmarket')
  })
  it('contado va al martes posterior', () => {
    const d = decidir(base({ condicion: 'contado', plazoDias: null }))
    expect(d).toEqual({
      accion: 'generar',
      egresos: [{ flujo_dia: '2026-12-29', concepto: 'GOcelulares', monto: 1000, tramo: 1 }],
    })
  })
  it('dos facturas distintas a plazo del mismo pedido generan egresos las dos', () => {
    const f1 = decidir(base({ lectura: lectura({ numero: 'A-1', total: 1000 }) }))
    const f2 = decidir(
      base({
        lectura: lectura({ numero: 'A-2', total: 7777 }),
        previos: [previo({ numero: 'A-1' })],
      }),
    )
    expect(f1.accion).toBe('generar')
    expect(f2.accion).toBe('generar')
  })
})
