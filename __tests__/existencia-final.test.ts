import { describe, it, expect } from 'vitest'
import {
  accesoriosYaRecibidos, codigoCompras, corteDelPeriodo, costosUltimaCompra, precioPorModelo, resumirDevueltos, ultimaCompraPorModelo, usaFuentesNuevas, valuarPorCategoria, yaEnStockGomarket,
} from '@/lib/existencia-final'

describe('período y corte', () => {
  it('octubre y anteriores conservan el método con el que se firmaron', () => {
    expect(['2026-05', '2026-10'].map(usaFuentesNuevas)).toEqual([false, false])
    expect(['2026-11', '2027-01'].map(usaFuentesNuevas)).toEqual([true, true])
  })
  it('corta a las 23:59:59.999 de Argentina, también en diciembre', () => {
    expect(corteDelPeriodo('2026-11')).toBe('2026-12-01T02:59:59.999Z')
    expect(corteDelPeriodo('2026-12')).toBe('2027-01-01T02:59:59.999Z')
  })
})

describe('valuarPorCategoria', () => {
  it('cada producto a su costo, sin mezclar precios dentro de la categoría', () => {
    expect(valuarPorCategoria([
      { categoria: 'Auriculares', nombre: 'Buds', unidades: 10, costo: 22000 },
      { categoria: 'Auriculares', nombre: 'Wave Beam', unidades: 2, costo: 90300 },
    ])).toEqual([{ categoria: 'Auriculares', unidades: 12, valuacion: 400600, sinCosto: [] }])
  })
  it('avisa lo que no tiene costo en vez de esconderlo en $0', () => {
    expect(valuarPorCategoria([{ categoria: 'X', nombre: 'Y', unidades: 3, costo: null }])[0])
      .toEqual({ categoria: 'X', unidades: 3, valuacion: 0, sinCosto: ['Y (3)'] })
  })
})

describe('costosUltimaCompra', () => {
  it('toma la última compra hasta el corte, no las posteriores', () => {
    const m = costosUltimaCompra([
      { confirmadoAt: '2026-12-07T00:00:00Z', items: [{ productoCodigo: 'A', precio: 300 }] },
      { confirmadoAt: '2026-10-01T00:00:00Z', items: [{ productoCodigo: 'A', precio: 200 }] },
      { confirmadoAt: '2026-09-01T00:00:00Z', items: [{ productoCodigo: 'A', precio: 100 }] },
      { items: [{ productoCodigo: 'A', precio: 1 }] },
    ], '2026-12-01T02:59:59.999Z')
    expect(m.get(codigoCompras('A'))).toBe(200)
  })
})

describe('precioPorModelo', () => {
  const precios = {
    'samsung galaxy a27 5g 8/256gb': 522000, 'galaxy tab a11 4+64 gb': 280000, 'galaxy tab a11+ 128/6gb': 525000,
    'xiaomi redmi 14c 128/4 gb': 206611, 'xiaomi redmi 14c 256/4 gb': 228000,
  }
  it.each([
    ['Samsung Galaxy A27 5G 256GB', 522000], ['Samsung Galaxy Tab A11 4/64 GB', 280000], ['Samsung Galaxy Tab A11+ 6/128 GB', 525000],
    ['Xiaomi Redmi 14C 128/4 GB', 206611], ['Xiaomi Redmi 14C 256/4 GB', 228000],
  ])('%s', (nombre, precio) => expect(precioPorModelo(precios, nombre)).toBe(precio))
  it('otro modelo, otra capacidad o ambiguo → 0', () => {
    expect(precioPorModelo(precios, 'Samsung Galaxy A27 256GB')).toBe(0)
    expect(precioPorModelo(precios, 'Samsung Galaxy A27 5G 128GB')).toBe(0)
    expect(precioPorModelo(precios, 'Xiaomi Redmi 14C 4GB')).toBe(0)
  })
})

describe('yaEnStockGomarket', () => {
  const corte = corteDelPeriodo('2026-11')
  const g = { estado: 'informado', enviadoAt: '2026-11-12T00:00:00Z' }
  it('Andreani: recién cuando ingresó', () => {
    expect(yaEnStockGomarket({ destino: 'andreani_wh', ingresoStockAt: '2026-11-17T00:00:00Z', gocelular: g }, corte)).toBe(true)
    expect(yaEnStockGomarket({ destino: 'andreani_wh', ingresoStockAt: '2026-12-11T00:00:00Z', gocelular: g }, corte)).toBe(false)
    expect(yaEnStockGomarket({ destino: 'andreani_wh', gocelular: g }, corte)).toBe(false)
  })
  it('Local: desde que se informó', () => {
    expect(yaEnStockGomarket({ destino: 'local', gocelular: g }, corte)).toBe(true)
    expect(yaEnStockGomarket({ destino: 'local' }, corte)).toBe(false)
  })
})

describe('accesoriosYaRecibidos', () => {
  const p = { confirmadoAt: '2026-11-16T00:00:00Z', items: [{ productoCodigo: 'SW-11', cantidad: 50 }, { productoCodigo: 'Sw-tp', cantidad: 50 }] }
  const rec = (sku: string, cantidad = 50, recibidoAt = '2026-11-30T22:59:56Z') => ({ sku, cantidad, recibidoAt })
  it('sí, cuando entraron todos los productos con su cantidad', () => {
    expect(accesoriosYaRecibidos(p, [rec('SW-11'), rec('SW-TP')])).toBe(true)
  })
  it('no, si falta uno, difiere la cantidad o es una recepción anterior al pedido', () => {
    expect(accesoriosYaRecibidos(p, [rec('SW-11')])).toBe(false)
    expect(accesoriosYaRecibidos(p, [rec('SW-11'), rec('SW-TP', 20)])).toBe(false)
    expect(accesoriosYaRecibidos(p, [rec('SW-11'), rec('SW-TP', 50, '2026-10-01T00:00:00Z')])).toBe(false)
  })
})

describe('ultimaCompraPorModelo', () => {
  const corte = '2026-12-01T02:59:59.999Z'
  const compra = (confirmadoAt: string, productoNombre: string, precio: number, extra = {}) =>
    ({ confirmadoAt, items: [{ productoNombre, precio }], ...extra })

  it('toma la última hasta el corte aunque antes se haya pagado menos', () => {
    expect(ultimaCompraPorModelo([
      compra('2026-11-20T00:00:00Z', 'Samsung Galaxy A17 4/128 GB', 282900),
      compra('2026-08-20T00:00:00Z', 'Samsung Galaxy A17 4/128 GB', 250000),
      compra('2026-12-05T00:00:00Z', 'Samsung Galaxy A17 4/128 GB', 300000),
    ], corte, 'Samsung Galaxy A17 128GB')).toBe(282900)
  })
  it('ignora los kits de seguridad cargados con nombre de celular y lo de GOmarket', () => {
    expect(ultimaCompraPorModelo([
      compra('2026-07-01T00:00:00Z', 'Motorola Moto G06 64GB', 153100),
      compra('2026-08-01T00:00:00Z', 'Motorola Moto G06 64GB', 7000, { categoria: 'Kits de Seguridad' }),
      compra('2026-09-01T00:00:00Z', 'Motorola Moto G06 64GB', 1, { plataforma: 'gomarket' }),
    ], corte, 'Motorola Moto G06 64GB')).toBe(153100)
  })
  it('no confunde capacidades ni modelos parecidos', () => {
    const pedidos = [compra('2026-09-01T00:00:00Z', 'Motorola Moto G06 64GB', 153100), compra('2026-10-01T00:00:00Z', 'Motorola Moto G06 4/128GB', 231500)]
    expect(ultimaCompraPorModelo(pedidos, corte, 'Motorola Moto G06 64GB')).toBe(153100)
    expect(ultimaCompraPorModelo(pedidos, corte, 'Motorola Moto G06 128GB')).toBe(231500)
    expect(ultimaCompraPorModelo(pedidos, corte, 'Motorola Moto G06')).toBe(0)
    expect(ultimaCompraPorModelo(pedidos, corte, 'Motorola Moto G06 Plus 128GB')).toBe(0)
  })
  it('acepta un nombre sin capacidad si se compró una sola variante', () => {
    expect(ultimaCompraPorModelo([compra('2026-09-01T00:00:00Z', 'Xiaomi Redmi A5 4/128 GB', 203000)], corte, 'Xiaomi Redmi A5')).toBe(203000)
  })
})

describe('resumirDevueltos', () => {
  it('suma sin castigo y marca lo que no tiene precio', () => {
    expect(resumirDevueltos([{ modelo: 'G06', unidades: 3, precio: 100 }, { modelo: 'X7d', unidades: 1, precio: 0 }]))
      .toEqual({ producto: 'G06 (3), X7d (1, SIN PRECIO)', stock_final: 4, precio_unitario: 75, valuacion: 300 })
  })
  it('un mes sin devueltos da cero, no un error', () => {
    expect(resumirDevueltos([])).toEqual({ producto: 'Sin equipos', stock_final: 0, precio_unitario: 0, valuacion: 0 })
  })
})
