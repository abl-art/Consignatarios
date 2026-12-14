import { describe, it, expect } from 'vitest'
import { raw } from './helpers/pedido-gomarket-raw'
import { etapaDe, expedidoEstimadoDe, armarPedidosGomarket, contarPorEtapa, filtrarPedidosGomarket, pedidosGomarketPorTab, type PedidoGomarket } from '@/lib/envios-gomarket'

describe('envios-gomarket', () => {
  it('etapas del embudo', () => {
    expect(etapaDe(raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null }))).toBe('en_espera')
    expect(etapaDe(raw({}))).toBe('en_cola')
    expect(etapaDe(raw({ groupStatus: 'accepted' }))).toBe('aceptado')
    expect(etapaDe(raw({ groupStatus: 'picking' }))).toBe('picking')
    expect(etapaDe(raw({ groupStatus: 'in_transit', expedidoAt: '2026-12-09T12:00:00Z' }))).toBe('expedido')
    expect(etapaDe(raw({ groupStatus: 'in_transit', expedidoAt: '2026-12-09T12:00:00Z', admittedAt: '2026-12-10T12:00:00Z' }))).toBe('en_transito')
    expect(etapaDe(raw({ groupStatus: 'delivered' }))).toBe('entregado')
    expect(etapaDe(raw({ groupStatus: 'cancelled' }))).toBe('cancelado')
  })
  it('requires_attention que venía de hold sigue en espera', () => {
    expect(etapaDe(raw({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null }))).toBe('en_espera')
  })
  it('estado desconocido → otro, conserva el estado crudo', () => {
    const [p] = armarPedidosGomarket([raw({ groupStatus: 'returning' })], '2026-12-11T15:00:00Z')
    expect(p.etapa).toBe('otro'); expect(p.estadoCrudo).toBe('returning')
  })
  it('orden paga sin grupo no se pierde', () => {
    const [p] = armarPedidosGomarket([raw({ groupId: null, groupStatus: null, orderStatus: 'paid_on_hold', holdReleasedAt: null })], '2026-12-11T15:00:00Z')
    expect(p.etapa).toBe('en_espera')
  })
  it('demora de preparación: aceptado hace +48 h hábiles; el hold no cuenta', () => {
    const ahora = '2026-12-11T15:00:00Z' // viernes
    const [a] = armarPedidosGomarket([raw({ groupStatus: 'accepted', acceptedAt: '2026-12-08T15:00:00Z' })], ahora)
    expect(a.demoraPreparacion).toBe(true)
    const [b] = armarPedidosGomarket([raw({ groupStatus: 'accepted', acceptedAt: '2026-12-10T15:00:00Z' })], ahora)
    expect(b.demoraPreparacion).toBe(false)
    const [c] = armarPedidosGomarket([raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null, paidAt: '2026-12-01T15:00:00Z' })], ahora)
    expect(c.demoraPreparacion).toBe(false)
  })
  it('demora de entrega: más de 14 días desde el expedido sin entrega', () => {
    const [p] = armarPedidosGomarket([raw({ groupStatus: 'in_transit', expedidoAt: '2026-11-25T12:00:00Z', admittedAt: '2026-11-26T12:00:00Z' })], '2026-12-11T15:00:00Z')
    expect(p.demoraEntrega).toBe(true)
  })
  it('arrepentimiento: pendiente hasta que se limpia o se cancela', () => {
    const ahora = '2026-12-11T15:00:00Z'
    expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z' })], ahora)[0].arrepentimiento).toBe('pendiente')
    expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z', withdrawalClearedAt: '2026-12-11T10:00:00Z' })], ahora)[0].arrepentimiento).toBe('resuelto')
    expect(armarPedidosGomarket([raw({ withdrawalRequestedAt: '2026-12-10T10:00:00Z', groupStatus: 'cancelled' })], ahora)[0].arrepentimiento).toBe('resuelto')
    expect(armarPedidosGomarket([raw({})], ahora)[0].arrepentimiento).toBeNull()
  })
  it('arrepentimiento: fechas de pedido y de resolución, y cómo se resolvió', () => {
    const ahora = '2026-12-11T15:00:00Z'
    const pedido = '2026-12-10T10:00:00Z'
    const [pend] = armarPedidosGomarket([raw({ withdrawalRequestedAt: pedido, groupStatus: 'accepted', statusChangedAt: '2026-12-09T10:00:00Z' })], ahora)
    expect(pend).toMatchObject({ arrepPedidoAt: pedido, arrepResueltoAt: null, arrepResolucion: null })
    const [canc] = armarPedidosGomarket([raw({ withdrawalRequestedAt: pedido, groupStatus: 'cancelled', statusChangedAt: '2026-12-10T10:01:00Z' })], ahora)
    expect(canc).toMatchObject({ arrepResueltoAt: '2026-12-10T10:01:00Z', arrepResolucion: 'cancelado' })
    const [lev] = armarPedidosGomarket([raw({ withdrawalRequestedAt: pedido, withdrawalClearedAt: '2026-12-11T09:00:00Z', groupStatus: 'accepted', statusChangedAt: '2026-12-09T10:00:00Z' })], ahora)
    expect(lev).toMatchObject({ arrepResueltoAt: '2026-12-11T09:00:00Z', arrepResolucion: 'levantado' })
    // orden cancelada sin grupo cancelado: no hay fecha confiable
    const [sinFecha] = armarPedidosGomarket([raw({ withdrawalRequestedAt: pedido, orderStatus: 'cancelled', groupStatus: 'accepted', statusChangedAt: '2026-12-09T10:00:00Z' })], ahora)
    expect(sinFecha).toMatchObject({ arrepResueltoAt: null, arrepResolucion: 'cancelado' })
    const [sinArrep] = armarPedidosGomarket([raw({})], ahora)
    expect(sinArrep).toMatchObject({ arrepPedidoAt: null, arrepResueltoAt: null, arrepResolucion: null })
  })
  it('contarPorEtapa cuenta todas las etapas, incluidas las vacías', () => {
    const c = contarPorEtapa(armarPedidosGomarket([raw({}), raw({ groupStatus: 'picking' })], '2026-12-11T15:00:00Z'))
    expect(c.en_cola).toBe(1); expect(c.picking).toBe(1); expect(c.entregado).toBe(0)
  })
  it('depósito: andreani_wh → Andreani, local → Local, null o desconocido → —', () => {
    const ahora = '2026-12-11T15:00:00Z'
    const dep = (deposito: string | null) => armarPedidosGomarket([raw({ deposito })], ahora)[0].deposito
    expect(dep('andreani_wh')).toBe('Andreani')
    expect(dep('local')).toBe('Local')
    expect(dep(null)).toBe('—')
    expect(dep('otro_kind')).toBe('—')
  })

  describe('expedidoEstimadoDe (expedido_at nunca llega en GOmarket)', () => {
    it('in_transit con solo statusChangedAt → ese valor', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'in_transit', statusChangedAt: '2026-12-05T10:00:00Z' }))).toBe('2026-12-05T10:00:00Z')
    })
    it('admittedAt gana sobre statusChangedAt', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'in_transit', admittedAt: '2026-12-06T10:00:00Z', statusChangedAt: '2026-12-05T10:00:00Z' }))).toBe('2026-12-06T10:00:00Z')
    })
    it('expedidoAt gana sobre todo', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'in_transit', expedidoAt: '2026-12-04T10:00:00Z', admittedAt: '2026-12-06T10:00:00Z' }))).toBe('2026-12-04T10:00:00Z')
    })
    it('delivered con solo pickingAt → pickingAt', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'delivered', pickingAt: '2026-12-03T10:00:00Z', deliveredAt: '2026-12-08T10:00:00Z' }))).toBe('2026-12-03T10:00:00Z')
    })
    it('delivered con solo deliveredAt → deliveredAt', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'delivered', deliveredAt: '2026-12-08T10:00:00Z' }))).toBe('2026-12-08T10:00:00Z')
    })
    it('grupo aceptado con statusChangedAt → null', () => {
      expect(expedidoEstimadoDe(raw({ groupStatus: 'accepted', statusChangedAt: '2026-12-05T10:00:00Z' }))).toBeNull()
    })
    it('demoraEntrega/diasEnViaje de in_transit sin expedidoAt cuentan desde statusChangedAt', () => {
      const [p] = armarPedidosGomarket([raw({ groupStatus: 'in_transit', statusChangedAt: '2026-11-25T12:00:00Z' })], '2026-12-11T15:00:00Z')
      expect(p.diasEnViaje).toBe(16)
      expect(p.demoraEntrega).toBe(true)
      expect(p.etapaDesde).toBe('2026-11-25T12:00:00Z')
    })
  })
})

describe('filtrarPedidosGomarket', () => {
  const AHORA = '2026-12-11T15:00:00Z'
  const pedidos = armarPedidosGomarket([
    raw({ orderNumber: 'A', groupStatus: 'accepted', acceptedAt: '2026-12-10T10:00:00Z' }),
    raw({ orderNumber: 'B', groupStatus: 'delivered', deliveredAt: '2026-12-05T10:00:00Z' }),
    raw({ orderNumber: 'C', groupStatus: 'delivered', deliveredAt: '2026-10-01T10:00:00Z' }),
    raw({ orderNumber: 'D', groupStatus: 'cancelled', paidAt: '2026-09-01T10:00:00Z', holdReleasedAt: null }),
    raw({ orderNumber: 'E', groupStatus: 'cancelled', paidAt: '2026-12-09T10:00:00Z', holdReleasedAt: null }),
  ], AHORA)
  const nums = (r: { orderNumber: string }[]) => r.map(p => p.orderNumber).sort()

  it('sin etapa: oculta entregados y cancelados de hace más de 30 días', () => {
    expect(nums(filtrarPedidosGomarket(pedidos, { etapa: null, verHistoricos: false }, AHORA))).toEqual(['A', 'B', 'E'])
  })
  it('verHistoricos muestra todo', () => {
    expect(nums(filtrarPedidosGomarket(pedidos, { etapa: null, verHistoricos: true }, AHORA))).toEqual(['A', 'B', 'C', 'D', 'E'])
  })
  it('con etapa: filtra por esa etapa y respeta la ocultación', () => {
    expect(nums(filtrarPedidosGomarket(pedidos, { etapa: 'entregado', verHistoricos: false }, AHORA))).toEqual(['B'])
    expect(nums(filtrarPedidosGomarket(pedidos, { etapa: 'entregado', verHistoricos: true }, AHORA))).toEqual(['B', 'C'])
  })
  it('las etapas en curso nunca se ocultan por antigüedad', () => {
    const viejo = armarPedidosGomarket([raw({ orderNumber: 'V', groupStatus: 'accepted', acceptedAt: '2026-08-01T10:00:00Z' })], AHORA)
    expect(filtrarPedidosGomarket(viejo, { etapa: null, verHistoricos: false }, AHORA)).toHaveLength(1)
  })
})

describe('pedidosGomarketPorTab', () => {
  const base = armarPedidosGomarket([raw({ orderNumber: 'X' })], '2026-12-11T15:00:00Z')[0]
  // Sin ninguna marca salvo las que pida cada caso
  const ped = (orderNumber: string, sobre: Partial<PedidoGomarket>): PedidoGomarket => ({
    ...base, orderNumber, requiereAtencion: false, demoraPreparacion: false, demoraEntrega: false, arrepentimiento: null, tracking: null, ...sobre,
  })
  const nums = (l: PedidoGomarket[]) => l.map(p => p.orderNumber)

  it('reparte cada pedido a su pestaña según sus marcas', () => {
    const r = pedidosGomarketPorTab([
      ped('A', { requiereAtencion: true }),
      ped('P', { demoraPreparacion: true }),
      ped('D', { demoraEntrega: true, tracking: 'T1' }),
      ped('R', { arrepentimiento: 'pendiente' }),
      ped('N', {}),
    ], new Set())
    expect(nums(r.alertas)).toEqual(['A'])
    expect(nums(r.demorasPreparacion)).toEqual(['P'])
    expect(nums(r.demoras)).toEqual(['D'])
    expect(nums(r.arrepentimientos)).toEqual(['R'])
  })

  it('demoras excluye los tracking descartados; sin tracking no se descarta', () => {
    const r = pedidosGomarketPorTab([
      ped('D1', { demoraEntrega: true, tracking: 'T1' }),
      ped('D2', { demoraEntrega: true, tracking: 'T2' }),
      ped('D3', { demoraEntrega: true, tracking: null }),
    ], new Set(['T1']))
    expect(nums(r.demoras)).toEqual(['D2', 'D3'])
    expect(r.pendientes.demoras).toBe(2)
  })

  it('arrepentimientos: pendientes arriba, orden estable; el badge cuenta solo pendientes', () => {
    const r = pedidosGomarketPorTab([
      ped('R1', { arrepentimiento: 'resuelto' }),
      ped('R2', { arrepentimiento: 'pendiente' }),
      ped('R3', { arrepentimiento: 'resuelto' }),
      ped('R4', { arrepentimiento: 'pendiente' }),
    ], new Set())
    expect(nums(r.arrepentimientos)).toEqual(['R2', 'R4', 'R1', 'R3'])
    expect(r.pendientes.arrepentimientos).toBe(2)
    // el gestionado en 360 sigue en la lista pero no suma al badge
    const g = pedidosGomarketPorTab(r.arrepentimientos, new Set(), new Set(['R4', 'R1']))
    expect(nums(g.arrepentimientos)).toEqual(['R2', 'R4', 'R1', 'R3'])
    expect(g.pendientes.arrepentimientos).toBe(1)
  })

  it('pendientes de alertas y demoras de preparación son el total de cada lista', () => {
    const r = pedidosGomarketPorTab([
      ped('A', { requiereAtencion: true }), ped('B', { requiereAtencion: true, demoraPreparacion: true }),
    ], new Set())
    expect(r.pendientes).toMatchObject({ alertas: 2, demorasPreparacion: 1, demoras: 0, arrepentimientos: 0 })
  })
})
