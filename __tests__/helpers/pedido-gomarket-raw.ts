import type { PedidoGomarketRaw } from '@/lib/envios-gomarket'

/** Fila cruda de pedido GOmarket para tests; por defecto un pedido en cola. */
export function raw(overrides: Partial<PedidoGomarketRaw> = {}): PedidoGomarketRaw {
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
