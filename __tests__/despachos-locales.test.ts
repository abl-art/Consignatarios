import { describe, expect, it } from 'vitest'
import {
  armarLocales, contarLocales, enDeposito, filtrarLocales, skusGenesio, textoParaCopiar,
  type NotaCompra, type PedidoLocalRaw,
} from '@/lib/despachos-locales'

const AHORA = '2026-12-24T12:00:00Z'
const GEN = new Set(['PE-VP150'])
const SIN = new Map()

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g-1', orderNumber: 'GM-1',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-20T12:00:00Z', holdUntil: '2026-12-21T03:00:00Z', holdReleasedAt: '2026-12-21T03:00:00Z',
    tracking: null, sentAt: null, acceptedAt: null, admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'PE-VP150', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const uno = (over: Partial<PedidoLocalRaw> = {}, gen = GEN, fij = SIN) => armarLocales([raw(over)], gen, fij, AHORA)[0]

const nota = (over: Partial<NotaCompra> = {}): NotaCompra => ({
  proveedorNombre: 'Genesio Hogar', plataforma: 'gomarket', gocelular: { estado: 'informado' },
  items: [{ productoCodigo: ' pe-vp150 ' }], ...over,
})

describe('skusGenesio', () => {
  it('toma los SKU de las notas de Genesio informadas a GoMarket, normalizados', () => {
    expect([...skusGenesio([nota()])]).toEqual(['PE-VP150'])
  })
  it('una nota sin informar no cuenta', () => {
    expect(skusGenesio([nota({ gocelular: { estado: 'no_enviado' } })]).size).toBe(0)
    expect(skusGenesio([nota({ gocelular: undefined })]).size).toBe(0)
  })
  it('otro proveedor u otra plataforma no cuentan', () => {
    expect(skusGenesio([nota({ proveedorNombre: 'BGH S.A.' })]).size).toBe(0)
    expect(skusGenesio([nota({ plataforma: 'gocelular' })]).size).toBe(0)
  })
  it('un SKU comprado también a otro proveedor sigue siendo de Genesio', () => {
    expect(skusGenesio([nota(), nota({ proveedorNombre: 'Avenida Hogar' })]).has('PE-VP150')).toBe(true)
  })
})

describe('depósito', () => {
  it('todos los ítems de Genesio → genesio', () => {
    expect(uno().deposito).toBe('genesio')
  })
  it('SKU desconocido o nulo → go', () => {
    expect(uno({ items: [{ sku: 'OTRO', titulo: 'x', cantidad: 1 }] }).deposito).toBe('go')
    expect(uno({ items: [{ sku: null, titulo: 'x', cantidad: 1 }] }).deposito).toBe('go')
    expect(uno({ items: [] }).deposito).toBe('go')
  })
  it('mezcla → mixto y pertenece a los dos depósitos', () => {
    const p = uno({ items: [{ sku: 'pe-vp150', titulo: 'a', cantidad: 1 }, { sku: 'OTRO', titulo: 'b', cantidad: 2 }] })
    expect(p.deposito).toBe('mixto')
    expect(enDeposito(p, 'go') && enDeposito(p, 'genesio')).toBe(true)
    expect(p.items.map(i => i.deposito)).toEqual(['genesio', 'go'])
  })
  it('el depósito fijado en el historial manda sobre las compras actuales', () => {
    const p = uno({}, GEN, new Map([['g-1', { deposito: 'go' as const, primerCorte: '2026-12-22' }]]))
    expect(p.deposito).toBe('go')
    expect(p.primerCorte).toBe('2026-12-22')
  })
})

describe('estado', () => {
  it('liberado y sin tracking → a preparar', () => {
    const p = uno()
    expect(p.estado).toBe('a_preparar')
    expect(p.estadoDesde).toBe('2026-12-21T03:00:00Z')
  })
  it('con tracking → preparado, aunque la orden siga en espera', () => {
    const p = uno({ groupStatus: 'accepted', tracking: '3600', acceptedAt: '2026-12-19T12:00:00Z', orderStatus: 'paid_on_hold', holdReleasedAt: null })
    expect(p.estado).toBe('preparado')
    expect(p.trackingAt).toBe('2026-12-19T12:00:00Z')
    expect(p.diasEnEstado).toBe(5)
  })
  it('retirado por Andreani, en viaje o entregado → despachado', () => {
    expect(uno({ groupStatus: 'admitted', tracking: '1', admittedAt: '2026-12-22T12:00:00Z' }).estado).toBe('despachado')
    const v = uno({ groupStatus: 'in_transit', tracking: '1', statusChangedAt: '2026-12-22T10:00:00Z' })
    expect(v.estado).toBe('despachado')
    expect(v.despachadoAt).toBe('2026-12-22T10:00:00Z')
    const e = uno({ groupStatus: 'delivered', tracking: '1', deliveredAt: '2026-12-23T10:00:00Z' })
    expect(e.estado).toBe('despachado')
    expect(e.entregadoAt).toBe('2026-12-23T10:00:00Z')
  })
  it('orden o grupo cancelado → cancelado, aunque tenga tracking', () => {
    expect(uno({ groupStatus: 'cancelled', tracking: '1', statusChangedAt: '2026-12-22T10:00:00Z' }).estado).toBe('cancelado')
    expect(uno({ orderStatus: 'cancelled' }).estado).toBe('cancelado')
  })
  it('en espera dentro del plazo: informa cuándo se libera', () => {
    const p = uno({ orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-24T18:00:00Z' })
    expect(p.estado).toBe('en_espera')
    expect(p.esperaVencida).toBe(false)
    expect(p.liberaAt).toBe('2026-12-24T18:00:00Z')
  })
  it('en espera con plazo vencido o sin plazo: espera vencida', () => {
    for (const holdUntil of ['2026-12-23T18:00:00Z', null]) {
      const p = uno({ orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil })
      expect(p.estado).toBe('en_espera')
      expect(p.esperaVencida).toBe(true)
      expect(p.liberaAt).toBeNull()
    }
  })
  it('arrepentimiento pedido y sin resolver: no se prepara aunque esté liberado', () => {
    const p = uno({ withdrawalRequestedAt: '2026-12-23T10:00:00Z', withdrawalClearedAt: null })
    expect(p.estado).toBe('en_espera')
    expect(p.motivoEspera).toBe('arrepentimiento')
    expect(p.esperaVencida).toBe(false)
    expect(p.liberaAt).toBeNull()
  })
  it('arrepentimiento ya levantado: vuelve a ser a preparar', () => {
    expect(uno({ withdrawalRequestedAt: '2026-12-23T10:00:00Z', withdrawalClearedAt: '2026-12-23T12:00:00Z' }).estado).toBe('a_preparar')
  })
  it('con tracking y arrepentimiento pendiente sigue preparado, marcado', () => {
    const p = uno({ groupStatus: 'accepted', tracking: '1', acceptedAt: '2026-12-22T12:00:00Z', withdrawalRequestedAt: '2026-12-23T10:00:00Z' })
    expect(p.estado).toBe('preparado')
    expect(p.arrepPendiente).toBe(true)
  })
  it('requiere atención viniendo de espera sigue en espera', () => {
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null }).estado).toBe('en_espera')
  })
})

describe('armado y filtros', () => {
  it('arma productos con SKU, entrega y cliente, sin DNI', () => {
    const p = uno({ deliveryType: 'branch', items: [{ sku: 'PE-VP150', titulo: 'Ventilador', cantidad: 2 }] })
    expect(p.productos).toBe('2× Ventilador (PE-VP150)')
    expect(p.entrega).toBe('Sucursal')
    expect(p.cliente).toBe('Ana Pérez')
  })
  it('lo más viejo va arriba', () => {
    const ps = armarLocales([
      raw({ groupId: 'b', orderNumber: 'GM-B', holdReleasedAt: '2026-12-23T03:00:00Z' }),
      raw({ groupId: 'a', orderNumber: 'GM-A', holdReleasedAt: '2026-12-21T03:00:00Z' }),
    ], GEN, SIN, AHORA)
    expect(ps.map(p => p.orderNumber)).toEqual(['GM-A', 'GM-B'])
  })
  const lista = () => armarLocales([
    raw({ groupId: 'a', orderNumber: 'GM-A' }),
    raw({ groupId: 'b', orderNumber: 'GM-B', items: [{ sku: 'OTRO', titulo: 'x', cantidad: 1 }] }),
    raw({ groupId: 'm', orderNumber: 'GM-M', items: [{ sku: 'PE-VP150', titulo: 'a', cantidad: 1 }, { sku: 'OTRO', titulo: 'b', cantidad: 1 }] }),
    raw({ groupId: 'c', orderNumber: 'GM-C', groupStatus: 'cancelled' }),
    raw({ groupId: 'd1', orderNumber: 'GM-D1', groupStatus: 'delivered', tracking: '1', deliveredAt: '2026-11-23T12:00:00Z' }),
    raw({ groupId: 'd2', orderNumber: 'GM-D2', groupStatus: 'delivered', tracking: '2', deliveredAt: '2026-11-25T12:00:00Z' }),
  ], GEN, SIN, AHORA)
  it('filtra por depósito y estado; un mixto sale en los dos; cancelados nunca', () => {
    const f = (deposito: 'todos' | 'go' | 'genesio') => filtrarLocales(lista(), { deposito, estado: 'a_preparar' }, AHORA).map(p => p.orderNumber).sort()
    expect(f('todos')).toEqual(['GM-A', 'GM-B', 'GM-M'])
    expect(f('genesio')).toEqual(['GM-A', 'GM-M'])
    expect(f('go')).toEqual(['GM-B', 'GM-M'])
  })
  it('despachado solo muestra los últimos 30 días', () => {
    expect(filtrarLocales(lista(), { deposito: 'todos', estado: 'despachado' }, AHORA).map(p => p.orderNumber)).toEqual(['GM-D2'])
  })
  it('cuenta por depósito y estado igual que el filtro', () => {
    const c = contarLocales(lista(), AHORA)
    expect(c.todos.a_preparar).toBe(3)
    expect(c.go.a_preparar).toBe(2)
    expect(c.genesio.a_preparar).toBe(2)
    expect(c.todos.despachado).toBe(1)
  })
  it('texto para copiar: una línea por pedido con productos, cliente y tracking', () => {
    const [p] = armarLocales([raw({ groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-22T12:00:00Z' })], GEN, SIN, AHORA)
    expect(textoParaCopiar([p])).toBe('GM-1 · 1× Ventilador (PE-VP150) · Ana Pérez · 360001')
    expect(textoParaCopiar([uno()])).toBe('GM-1 · 1× Ventilador (PE-VP150) · Ana Pérez · sin tracking')
  })
})
