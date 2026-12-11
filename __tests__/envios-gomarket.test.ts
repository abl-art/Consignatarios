import { describe, it, expect } from 'vitest'
import { etapaDe, expedidoEstimadoDe, armarPedidosGomarket, contarPorEtapa, type PedidoGomarketRaw } from '@/lib/envios-gomarket'

function raw(overrides: Partial<PedidoGomarketRaw>): PedidoGomarketRaw {
  return {
    orderNumber: 'GM-1', orderStatus: 'fulfilling', attentionPreviousStatus: null, attentionReason: null,
    clienteNombre: 'Ana Pérez', clienteDni: '30111222', clienteTelefono: '1155550000',
    deliveryType: 'home',
    paidAt: '2026-12-01T12:00:00Z', holdReleasedAt: '2026-12-02T12:00:00Z',
    gocuotasOrderId: null,
    withdrawalRequestedAt: null, withdrawalClearedAt: null,
    groupId: 'g-1', groupStatus: 'queued', resendCount: 0,
    deposito: 'andreani_wh', ordenWh: null, tracking: null,
    sentAt: null, acceptedAt: null, pickingAt: null, expedidoAt: null, admittedAt: null, deliveredAt: null, statusChangedAt: null,
    productos: null, items: [],
    ...overrides,
  }
}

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
