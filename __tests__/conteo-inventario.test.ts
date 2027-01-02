import { describe, it, expect } from 'vitest'
import {
  objetivosMuestra, clasificarLectura, agruparPorModelo, sugerirExplicaciones,
  parsearPegadoAndreani, resumirConteo, lecturaVieja,
  type ItemSerial, type LineaConteo,
} from '@/lib/conteo-inventario'

let n = 0
function linea(p: Partial<LineaConteo>): LineaConteo {
  n++
  return {
    id: `L${n}`, deposito: 'andreani', negocio: 'gocelular', tipo: 'celular',
    sku: `SKU${n}`, modelo: 'M', nombre: 'Producto', nosotros: 0, compartido: false,
    andreani: null, andreaniTotal: null, andreaniOrigen: null, andreaniLeidoAt: null,
    contado: null, explicacion: '', contadoPor: null, contadoAt: null, agregadaAMano: false,
    ...p,
  }
}

describe('objetivosMuestra', () => {
  it('60 para los 7 más vendidos con stock, todos para los chicos, 0 para el resto', () => {
    const modelos = [
      ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((m, i) => ({ modelo: m, unidades: 200, ventas30: 900 - i * 100 })),
      { modelo: 'H', unidades: 100, ventas30: 50 },
      { modelo: 'I', unidades: 21, ventas30: 10 },
      { modelo: 'J', unidades: 2, ventas30: 0 },
      { modelo: 'K', unidades: 0, ventas30: 999 },
    ]
    const o = objetivosMuestra(modelos)
    expect(o.A).toBe(60); expect(o.G).toBe(60); expect(o.H).toBe(60)
    expect(o.I).toBe(0); expect(o.J).toBe(2); expect(o.K).toBe(0)
  })
  it('un modelo chico muy vendido no le saca el lugar a uno grande: el top se arma entre los que no se escanean enteros', () => {
    const o = objetivosMuestra([
      ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((m, i) => ({ modelo: m, unidades: 200, ventas30: 900 - i * 100 })),
      { modelo: 'S', unidades: 10, ventas30: 2000 },
      { modelo: 'Z', unidades: 10000, ventas30: 0 },
    ])
    expect(o.S).toBe(10); expect(o.G).toBe(60); expect(o.Z).toBe(60)
  })
  it('entra por peso desde el 4% de las unidades del depósito', () => {
    const o = objetivosMuestra([
      { modelo: 'Pesa', unidades: 45, ventas30: 0 }, { modelo: 'NoPesa', unidades: 35, ventas30: 0 },
      { modelo: 'Resto', unidades: 920, ventas30: 0 },
    ])
    expect(o.Pesa).toBe(45); expect(o.NoPesa).toBe(0)
  })
  it('un top con menos de 60 unidades pide todas', () => {
    expect(objetivosMuestra([{ modelo: 'A', unidades: 43, ventas30: 500 }]).A).toBe(43)
  })
})

describe('clasificarLectura', () => {
  const ok: ItemSerial = { imei: '350000000000011', sku: 'S1', modelo: 'Moto G06', status: 'available', ubicacion: 'andreani_wh' }
  it('valida un disponible del depósito y normaliza la lectura', () => {
    const r = clasificarLectura(' 3500-0000 0000011 ', ok, 'andreani', new Set())
    expect(r).toMatchObject({ codigo: '350000000000011', resultado: 'validado', modelo: 'Moto G06', sku: 'S1' })
  })
  it('un IMEI que no es nuestro (IMEI 2) es no reconocido, no alerta', () => {
    expect(clasificarLectura('350000000000029', undefined, 'andreani', new Set()).resultado).toBe('no_reconocido')
  })
  it('lo que no parece IMEI se descarta', () => {
    expect(clasificarLectura('CAJA-12', undefined, 'andreani', new Set()).resultado).toBe('descartado')
  })
  it('un serial ya leído es repetido', () => {
    expect(clasificarLectura('350000000000011', ok, 'andreani', new Set(['350000000000011'])).resultado).toBe('repetido')
  })
  it.each([
    [{ ...ok, status: 'assigned' }, 'andreani', /asignado/i],
    [{ ...ok, status: 'returned' }, 'andreani', /devuelto/i],
    [{ ...ok, ubicacion: 'in_transit_andreani' }, 'andreani', /tránsito/i],
    [{ ...ok, ubicacion: 'local' }, 'andreani', /otro depósito/i],
    [ok, 'locales', /otro depósito/i],
  ] as const)('es alerta con motivo %#', (item, planilla, motivo) => {
    const r = clasificarLectura(item.imei, item, planilla, new Set())
    expect(r.resultado).toBe('alerta'); expect(r.motivo).toMatch(motivo)
  })
})

describe('agruparPorModelo', () => {
  it('el subtotal netea un cruce de color', () => {
    const [g] = agruparPorModelo([
      linea({ sku: 'N', modelo: 'G06', nosotros: 400, andreani: 400, contado: 402 }),
      linea({ sku: 'A', modelo: 'G06', nosotros: 421, andreani: 421, contado: 419 }),
    ])
    expect(g).toMatchObject({ nosotros: 821, contado: 821, difNosotros: 0, difAndreani: 0 })
  })
  it('contado y diferencias son null si falta contar una línea; 0 sí cuenta', () => {
    const [g] = agruparPorModelo([linea({ modelo: 'X', nosotros: 5, contado: 0 }), linea({ modelo: 'X', nosotros: 3, contado: null })])
    expect(g.contado).toBeNull(); expect(g.difNosotros).toBeNull()
  })
  it('un SKU compartido Go/Genesio cuenta Nosotros una sola vez y suma los dos contados', () => {
    const [g] = agruparPorModelo([
      linea({ sku: 'Z', modelo: 'TV', deposito: 'go', compartido: true, nosotros: 10, contado: 4 }),
      linea({ sku: 'Z', modelo: 'TV', deposito: 'genesio', compartido: true, nosotros: 10, contado: 6 }),
    ])
    expect(g).toMatchObject({ nosotros: 10, contado: 10, difNosotros: 0 })
  })
  it('ordena por mayor diferencia', () => {
    const gs = agruparPorModelo([
      linea({ modelo: 'Chico', nosotros: 5, contado: 4 }),
      linea({ modelo: 'Grande', nosotros: 50, contado: 40 }),
    ])
    expect(gs.map(g => g.modelo)).toEqual(['Grande', 'Chico'])
  })
})

describe('sugerirExplicaciones', () => {
  const ctx = { fantasmasPorSku: new Map<string, number>(), transitoPorSku: new Map<string, number>() }
  it('sugiere cruce de color cuando el modelo da cero y las líneas no', () => {
    const a = linea({ modelo: 'G06', nosotros: 400, contado: 402 })
    const b = linea({ modelo: 'G06', nosotros: 421, contado: 419 })
    const s = sugerirExplicaciones(agruparPorModelo([a, b])[0], ctx)
    expect(s.get(a.id)?.join(' ')).toMatch(/cruce de color/i)
    expect(s.get(b.id)?.join(' ')).toMatch(/cruce de color/i)
  })
  it('sugiere despacho sin IMEI en un faltante y tránsito en un sobrante', () => {
    const f = linea({ sku: 'F', modelo: 'A', nosotros: 10, contado: 9 })
    const t = linea({ sku: 'T', modelo: 'B', nosotros: 10, contado: 13 })
    const c = { fantasmasPorSku: new Map([['F', 1]]), transitoPorSku: new Map([['T', 70]]) }
    expect(sugerirExplicaciones(agruparPorModelo([f])[0], c).get(f.id)?.join(' ')).toMatch(/despacho sin IMEI/i)
    expect(sugerirExplicaciones(agruparPorModelo([t])[0], c).get(t.id)?.join(' ')).toMatch(/en tránsito/i)
  })
  it('no sugiere nada en líneas sin diferencia o sin contar', () => {
    const a = linea({ sku: 'F', modelo: 'A', nosotros: 10, contado: 10 })
    const b = linea({ sku: 'G', modelo: 'A', nosotros: 10, contado: null })
    const c = { fantasmasPorSku: new Map([['F', 1], ['G', 1]]), transitoPorSku: new Map([['F', 5], ['G', 5]]) }
    const s = sugerirExplicaciones(agruparPorModelo([a, b])[0], c)
    expect(s.get(a.id) ?? []).toEqual([]); expect(s.get(b.id) ?? []).toEqual([])
  })
})

describe('parsearPegadoAndreani', () => {
  it('lee tabulaciones o punto y coma, salta encabezado y vacías, entiende miles', () => {
    const r = parsearPegadoAndreani('SKU\tCantidad\n853496\t1.250\n\nNM2L15G;104\nsin-cantidad\n')
    expect(r.filas).toEqual([{ sku: '853496', cantidad: 1250 }, { sku: 'NM2L15G', cantidad: 104 }])
    expect(r.ignoradas).toEqual(['sin-cantidad'])
  })
  it('acepta SKU con barra y cantidad cero', () => {
    expect(parsearPegadoAndreani('00000050PUD7309/77\t0').filas).toEqual([{ sku: '00000050PUD7309/77', cantidad: 0 }])
  })
})

describe('resumirConteo', () => {
  it('da total, gocelular y gomarket, y cuenta filas sin contar y con diferencia', () => {
    const r = resumirConteo([
      linea({ negocio: 'gocelular', nosotros: 10, andreani: 10, contado: 9 }),
      linea({ negocio: 'gocelular', nosotros: 5, andreani: 5, contado: 5 }),
      linea({ negocio: 'gomarket', tipo: 'gomarket', nosotros: 3, andreani: null, contado: null }),
    ])
    expect(r.map(x => x.negocio)).toEqual(['total', 'gocelular', 'gomarket'])
    expect(r[0]).toMatchObject({ nosotros: 18, andreani: 15, contado: 14, filas: 3, filasConDiferencia: 1, filasSinContar: 1 })
    expect(r[1]).toMatchObject({ nosotros: 15, contado: 14, filas: 2, filasConDiferencia: 1, filasSinContar: 0 })
    expect(r[2]).toMatchObject({ nosotros: 3, contado: 0, filas: 1, filasSinContar: 1 })
  })
})

describe('lecturaVieja', () => {
  const foto = '2027-01-04T12:00:00.000Z'
  it('una lectura de los últimos 5 días antes de la foto sirve', () => {
    expect(lecturaVieja('2026-12-31T12:44:00.000Z', foto)).toBe(false)
    expect(lecturaVieja('2027-01-04T15:00:00.000Z', foto)).toBe(false)
  })
  it('una lectura de más de 5 días es vieja: hay que mirarla en el sistema de Andreani', () => {
    expect(lecturaVieja('2026-12-14T23:45:00.000Z', foto)).toBe(true)
  })
})
