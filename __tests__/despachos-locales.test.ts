import { describe, expect, it } from 'vitest'
import {
  armarLocales, contarLocales, resumenLocales, enDeposito, filtrarLocales, skusGenesio, textoParaCopiar,
  depositoLocalDe, skusEnConflicto, skusEnOtroDeposito, conPreparacion,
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
    paidAt: '2026-12-20T12:00:00Z', holdReleasedAt: '2026-12-21T03:00:00Z',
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
  it('liberado y sin etiqueta → a preparar', () => {
    const p = uno()
    expect(p.estado).toBe('a_preparar')
    expect(p.estadoDesde).toBe('2026-12-21T03:00:00Z')
  })
  it('con etiqueta → preparado, y sigue preparado cuando Andreani lo retira o lo entrega', () => {
    const p = uno({ groupStatus: 'accepted', tracking: '3600', acceptedAt: '2026-12-19T12:00:00Z' })
    expect(p.estado).toBe('preparado')
    expect(p.trackingAt).toBe('2026-12-19T12:00:00Z')
    expect(p.diasEnEstado).toBe(5)
    const v = uno({ groupStatus: 'in_transit', tracking: '1', acceptedAt: '2026-12-20T12:00:00Z', statusChangedAt: '2026-12-22T10:00:00Z' })
    expect(v.estado).toBe('preparado')
    expect(v.despachadoAt).toBe('2026-12-22T10:00:00Z')
    const e = uno({ groupStatus: 'delivered', tracking: '1', acceptedAt: '2026-12-20T12:00:00Z', admittedAt: '2026-12-21T10:00:00Z', deliveredAt: '2026-12-23T10:00:00Z' })
    expect(e.estado).toBe('preparado')
    expect(e.entregadoAt).toBe('2026-12-23T10:00:00Z')
  })
  it('orden o grupo cancelado → cancelado, aunque tenga etiqueta', () => {
    expect(uno({ groupStatus: 'cancelled', tracking: '1', statusChangedAt: '2026-12-22T10:00:00Z' }).estado).toBe('cancelado')
    expect(uno({ orderStatus: 'cancelled' }).estado).toBe('cancelado')
  })
  it('todavía sin liberar (espera de 15 hs o sin stock) → no está listo', () => {
    expect(uno({ orderStatus: 'paid_on_hold', holdReleasedAt: null }).estado).toBe('no_listo')
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null }).estado).toBe('no_listo')
  })
  it('orden que GoMarket dejó en «Requiere atención» sin etiqueta: se ve en A preparar con el motivo', () => {
    const motivo = 'SKU 20001: falta peso, largo, ancho, alto para generar la etiqueta.'
    // Venía de la espera de 15 hs ya cumplida (hold vencido) o de «en preparación»
    const vencida = uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-20T10:00:00Z', attentionReason: motivo })
    expect(vencida.estado).toBe('a_preparar')
    expect(vencida.etapa).toBe('a_preparar')
    expect(vencida.requiereAtencion).toBe(motivo)
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilling', attentionReason: null }).requiereAtencion).toBe('sin motivo informado')
    // Sin atención pendiente no hay marca; con etiqueta ya generada tampoco (la atención es de otra cosa)
    expect(uno().requiereAtencion).toBeNull()
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilling', groupStatus: 'accepted', tracking: '1', acceptedAt: '2026-12-22T12:00:00Z', attentionReason: motivo }).requiereAtencion).toBeNull()
    // Venía de un estado que no era para preparar: sigue oculta
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilled', attentionReason: motivo }).estado).toBe('no_listo')
  })
  it('arrepentimiento del cliente sin resolver → no está listo; ya levantado → a preparar', () => {
    expect(uno({ withdrawalRequestedAt: '2026-12-23T10:00:00Z', withdrawalClearedAt: null }).estado).toBe('no_listo')
    expect(uno({ withdrawalRequestedAt: '2026-12-23T10:00:00Z', withdrawalClearedAt: '2026-12-23T12:00:00Z' }).estado).toBe('a_preparar')
  })
  it('con etiqueta manda la etiqueta, aunque la orden figure en espera', () => {
    expect(uno({ groupStatus: 'accepted', tracking: '1', acceptedAt: '2026-12-22T12:00:00Z', orderStatus: 'paid_on_hold', holdReleasedAt: null }).estado).toBe('preparado')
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
    raw({ groupId: 'n', orderNumber: 'GM-N', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
    raw({ groupId: 'd1', orderNumber: 'GM-D1', groupStatus: 'delivered', tracking: '1', acceptedAt: '2026-11-23T12:00:00Z', deliveredAt: '2026-11-26T12:00:00Z' }),
    raw({ groupId: 'd2', orderNumber: 'GM-D2', groupStatus: 'accepted', tracking: '2', acceptedAt: '2026-11-25T12:00:00Z' }),
  ], GEN, SIN, AHORA)
  it('a preparar: por depósito; un mixto sale en los dos; ni cancelados ni lo que no está listo', () => {
    const f = (deposito: 'todos' | 'go' | 'genesio') => filtrarLocales(lista(), { deposito, estado: 'a_preparar' }).map(p => p.orderNumber).sort()
    expect(f('todos')).toEqual(['GM-A', 'GM-B', 'GM-M'])
    expect(f('genesio')).toEqual(['GM-A', 'GM-M'])
    expect(f('go')).toEqual(['GM-B', 'GM-M'])
  })
  it('preparado: solo lo que sigue en el depósito; lo que Andreani ya retiró sale de la lista, por viejo que sea lo que queda', () => {
    expect(filtrarLocales(lista(), { deposito: 'todos', estado: 'preparado' }).map(p => p.orderNumber)).toEqual(['GM-D2'])
    const ps = armarLocales([
      raw({ groupId: 'q', orderNumber: 'GM-ESPERA', groupStatus: 'accepted', tracking: '1', acceptedAt: '2026-10-01T12:00:00Z' }),
      raw({ groupId: 'r1', orderNumber: 'GM-RETIRADO', groupStatus: 'admitted', tracking: '2', acceptedAt: '2026-12-22T12:00:00Z', admittedAt: '2026-12-23T12:00:00Z' }),
      raw({ groupId: 'r2', orderNumber: 'GM-VIAJE', groupStatus: 'in_transit', tracking: '3', acceptedAt: '2026-12-22T12:00:00Z', statusChangedAt: '2026-12-23T12:00:00Z' }),
      raw({ groupId: 'r3', orderNumber: 'GM-ENTREGADO', groupStatus: 'delivered', tracking: '4', acceptedAt: '2026-12-22T12:00:00Z', deliveredAt: '2026-12-23T18:00:00Z' }),
    ], GEN, SIN, AHORA)
    expect(ps.map(p => [p.orderNumber, p.retirado])).toEqual([['GM-ESPERA', false], ['GM-RETIRADO', true], ['GM-VIAJE', true], ['GM-ENTREGADO', true]])
    expect(filtrarLocales(ps, { deposito: 'todos', estado: 'preparado' }).map(p => p.orderNumber)).toEqual(['GM-ESPERA'])
  })
  it('hay cuatro etapas a la vista y las cantidades coinciden con el filtro', () => {
    const c = contarLocales(lista())
    expect(Object.keys(c.todos)).toEqual(['a_preparar', 'en_preparacion', 'preparado', 'despachado'])
    expect(c.todos).toMatchObject({ a_preparar: 3, en_preparacion: 0, preparado: 1 })
    expect(c.go.a_preparar).toBe(2)
    expect(c.genesio.a_preparar).toBe(2)
  })
  it('texto para copiar: una línea por pedido con productos, cliente y tracking', () => {
    const [p] = armarLocales([raw({ groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-22T12:00:00Z' })], GEN, SIN, AHORA)
    expect(textoParaCopiar([p])).toBe('GM-1 · 1× Ventilador (PE-VP150) · Ana Pérez · 360001')
    expect(textoParaCopiar([uno()])).toBe('GM-1 · 1× Ventilador (PE-VP150) · Ana Pérez · sin tracking')
  })
})

describe('pedidos de GOcelular en el depósito de Go', () => {
  const cel = { groupId: 'cel-1', orderNumber: 'SO-1', origen: 'gocelular' as const, orderStatus: 'paid', holdReleasedAt: null, items: [{ sku: 'GEN-1', titulo: 'Moto G15', cantidad: 1 }] }
  const de = (rows: PedidoLocalRaw[], id: string) => armarLocales(rows, new Set(['GEN-1']), new Map(), AHORA).find(p => p.groupId === id)!
  it('una orden paga de GOcelular sin etiqueta es un pedido a preparar del depósito de Go', () => {
    const p = de([raw(cel)], 'cel-1')
    expect([p.origen, p.deposito, p.estado, p.items[0].deposito]).toEqual(['gocelular', 'go', 'a_preparar', 'go'])
    expect(p.productos).toBe('1× Moto G15 (GEN-1)')
  })
  it('un pedido de GoMarket lleva su origen', () => {
    expect(de([raw({ groupId: 'g-2' })], 'g-2').origen).toBe('gomarket')
  })
  it('una orden de GOcelular que no figura paga no se prepara', () => {
    expect(de([raw({ ...cel, orderStatus: 'pending' })], 'cel-1').estado).toBe('no_listo')
  })
  it('con etiqueta queda preparado y sale de la lista cuando Andreani lo retira', () => {
    const rows = [
      raw({ ...cel, tracking: '360009', sentAt: '2026-12-23T12:00:00Z' }),
      raw({ ...cel, groupId: 'cel-2', tracking: '360010', sentAt: '2026-12-20T12:00:00Z', admittedAt: '2026-12-21T12:00:00Z' }),
    ]
    expect([de(rows, 'cel-1').estado, de(rows, 'cel-1').retirado]).toEqual(['preparado', false])
    expect([de(rows, 'cel-2').estado, de(rows, 'cel-2').retirado]).toEqual(['preparado', true])
  })
})

describe('solo se prepara lo que el sistema de origen da por pago, liberado y sin arrepentimiento', () => {
  it('con arrepentimiento sin resolver no se muestra ni como preparado, aunque ya tenga etiqueta', () => {
    expect(uno({ tracking: '360001', groupStatus: 'accepted', withdrawalRequestedAt: '2026-12-23T10:00:00Z' }).estado).toBe('no_listo')
  })
  it('GoMarket: una orden en «Requiere atención» por arrepentimiento del cliente no se lista para preparar', () => {
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilling', attentionReason: 'El cliente pidió el arrepentimiento', withdrawalRequestedAt: '2026-12-23T10:00:00Z' }).estado).toBe('no_listo')
  })
  it('GoMarket: un grupo que no está en cola de preparación no se lista para preparar', () => {
    expect(uno({ groupStatus: 'accepted' }).estado).toBe('no_listo')
  })
})

describe('resumenLocales: las tarjetas', () => {
  const trk = { tracking: '360001', acceptedAt: '2026-12-22T12:00:00Z' }
  const rows = [
    raw({ groupId: 'a' }),                                                                  // a preparar (Go)
    raw({ groupId: 'b', ...trk, groupStatus: 'accepted' }),                                   // preparado
    raw({ groupId: 'c', ...trk, groupStatus: 'in_transit' }),                                 // en viaje
    raw({ groupId: 'd', ...trk, groupStatus: 'admitted', admittedAt: '2026-12-23T12:00:00Z' }), // en viaje
    raw({ groupId: 'e', ...trk, groupStatus: 'delivered', deliveredAt: '2026-12-23T12:00:00Z' }), // entregado
    raw({ groupId: 'f', ...trk, groupStatus: 'delivered', deliveredAt: '2026-10-01T12:00:00Z' }), // entregado hace más de 30 días
    raw({ groupId: 'g', orderStatus: 'cancelled' }),
    raw({ groupId: 'h', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
    raw({ groupId: 'i', ...trk, groupStatus: 'in_transit', items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }] }),
  ]
  const pedidos = armarLocales(rows, new Set(['GEN-1']), new Map(), AHORA)
  it('cuenta a preparar, preparados, despachados y entregados de los últimos 30 días', () => {
    expect(resumenLocales(pedidos, 'todos', AHORA)).toEqual({ a_preparar: 1, en_preparacion: 0, preparado: 1, despachado: 3, entregado: 1 })
  })
  it('respeta el depósito elegido', () => {
    expect(resumenLocales(pedidos, 'genesio', AHORA)).toEqual({ a_preparar: 0, en_preparacion: 0, preparado: 0, despachado: 1, entregado: 0 })
  })
})

describe('GoMarket local: el pago queda «en espera» hasta que Yami genera la etiqueta', () => {
  const espera = { orderStatus: 'paid_on_hold', holdReleasedAt: null }
  it('cumplidas las 15 hs es un pedido a preparar aunque la orden siga en pago en espera', () => {
    const p = uno({ ...espera, holdUntil: '2026-12-23T06:00:00Z' })
    expect([p.estado, p.estadoDesde, p.liberadoAt]).toEqual(['a_preparar', '2026-12-23T06:00:00Z', '2026-12-23T06:00:00Z'])
  })
  it('dentro de las 15 hs no se muestra', () => {
    expect(uno({ ...espera, holdUntil: '2026-12-24T18:00:00Z' }).estado).toBe('no_listo')
  })
  it('cumplidas las 15 hs pero con arrepentimiento pendiente no se muestra', () => {
    expect(uno({ ...espera, holdUntil: '2026-12-23T06:00:00Z', withdrawalRequestedAt: '2026-12-23T01:00:00Z' }).estado).toBe('no_listo')
  })
  it('una orden que requiere atención y todavía no cumplió las 15 hs no se muestra', () => {
    expect(uno({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2027-01-30T06:00:00Z' }).estado).toBe('no_listo')
  })
})

describe('depósito elegido en la nota de pedido', () => {
  const local = (over: Partial<NotaCompra> = {}) => nota({ destino: 'local', ...over })
  it('por defecto es Genesio si el proveedor es Genesio y Go si es otro', () => {
    expect(depositoLocalDe({ proveedorNombre: 'Genesio Hogar' })).toBe('genesio')
    expect(depositoLocalDe({ proveedorNombre: 'Avenida Hogar' })).toBe('go')
    expect(depositoLocalDe({ proveedorNombre: 'Genesio Hogar', depositoLocal: 'go' })).toBe('go')
  })
  it('una nota de otro proveedor asignada al depósito Genesio cuenta como de Genesio', () => {
    expect([...skusGenesio([local({ proveedorNombre: 'Avenida Hogar', depositoLocal: 'genesio' })])]).toEqual(['PE-VP150'])
  })
  it('una nota de Genesio asignada al depósito de Go no cuenta', () => {
    expect(skusGenesio([local({ depositoLocal: 'go' })]).size).toBe(0)
  })
  it('el depósito elegido solo vale si el destino es local; si no, sigue la regla del proveedor', () => {
    expect(skusGenesio([nota({ destino: 'andreani_wh', depositoLocal: 'go' })]).has('PE-VP150')).toBe(true)
    expect(skusGenesio([nota({ destino: 'andreani_wh', proveedorNombre: 'BGH', depositoLocal: 'genesio' })]).size).toBe(0)
  })
  it('hay conflicto cuando un SKU está informado con depósito explícito en los dos', () => {
    const c = skusEnConflicto([local({ depositoLocal: 'genesio' }), local({ proveedorNombre: 'Avenida Hogar', depositoLocal: 'go' })])
    expect([...c]).toEqual(['PE-VP150'])
  })
  it('una nota vieja sin el campo nunca genera conflicto', () => {
    expect(skusEnConflicto([nota(), local({ proveedorNombre: 'Avenida Hogar', depositoLocal: 'go' })]).size).toBe(0)
    expect(skusEnConflicto([nota({ proveedorNombre: 'Avenida Hogar' }), local({ depositoLocal: 'genesio' })]).size).toBe(0)
  })
  it('una nota sin informar no genera conflicto', () => {
    expect(skusEnConflicto([local({ depositoLocal: 'genesio' }), local({ depositoLocal: 'go', gocelular: { estado: 'no_enviado' } })]).size).toBe(0)
  })
  it('avisa los SKU de una nota que ya están informados para el otro depósito, sin contarse a sí misma', () => {
    const esta = local({ id: 'NP-2', depositoLocal: 'go', gocelular: { estado: 'no_enviado' }, items: [{ productoCodigo: 'pe-vp150' }, { productoCodigo: 'OTRO' }] })
    const informada = local({ id: 'NP-1', depositoLocal: 'genesio' })
    expect(skusEnOtroDeposito(esta, [informada, esta])).toEqual(['PE-VP150'])
    expect(skusEnOtroDeposito({ ...esta, depositoLocal: 'genesio' }, [informada, esta])).toEqual([])
    expect(skusEnOtroDeposito(informada, [informada])).toEqual([])
  })
  it('una nota que no es local de GoMarket no avisa nada', () => {
    const informada = local({ id: 'NP-1', depositoLocal: 'genesio' })
    expect(skusEnOtroDeposito(nota({ id: 'NP-3', destino: 'andreani_wh', depositoLocal: 'go' }), [informada])).toEqual([])
  })
  it('el pedido con un SKU en conflicto queda señalado; el de celulares no', () => {
    const conf = new Set(['PE-VP150'])
    expect(armarLocales([raw()], GEN, SIN, AHORA, conf)[0].conflictoDeposito).toBe(true)
    expect(armarLocales([raw()], GEN, SIN, AHORA)[0].conflictoDeposito).toBe(false)
    // Para un pedido ya registrado manda el depósito fijado: no queda en duda
    expect(armarLocales([raw()], GEN, new Map([['g-1', { deposito: 'genesio' as const, primerCorte: null }]]), AHORA, conf)[0].conflictoDeposito).toBe(false)
    expect(armarLocales([raw({ origen: 'gocelular', orderStatus: 'paid' })], GEN, SIN, AHORA, conf)[0].conflictoDeposito).toBe(false)
  })
})

describe('preparado por Genesio', () => {
  const prep = (over: Partial<PedidoLocalRaw> = {}) => raw({ groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-23T12:00:00Z', ...over })
  const tilde = { group_id: 'g-1', preparado_at: '2026-12-24T11:00:00Z', preparado_nombre: 'Lucas' }
  it('sin tilde el pedido no figura como preparado por Genesio', () => {
    const p = uno(prep())
    expect([p.preparadoGenesioAt, p.preparadoGenesioPor]).toEqual([null, null])
  })
  it('el tilde del operador se suma al pedido con quién y cuándo', () => {
    const [p] = conPreparacion([uno(prep())], [tilde])
    expect([p.preparadoGenesioAt, p.preparadoGenesioPor]).toEqual(['2026-12-24T11:00:00Z', 'Lucas'])
  })
  it('un tilde de otro pedido no lo toca', () => {
    expect(conPreparacion([uno(prep())], [{ ...tilde, group_id: 'otro' }])[0].preparadoGenesioAt).toBeNull()
  })
})

describe('etapas del pedido en Warehouses locales', () => {
  const DESDE = '2026-12-22T03:00:00Z'
  const conEtiqueta = (over: Partial<PedidoLocalRaw> = {}) => raw({ groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-23T12:00:00Z', ...over })
  const filaPortal = (over: Record<string, unknown> = {}) => ({
    group_id: 'g-1', tracking: '360001', etiqueta_cargada_at: '2026-12-23T13:00:00Z', etiqueta_impresa_at: null,
    preparado_at: null, preparado_nombre: null, sin_stock_at: null, sin_stock_motivo: null, anulado_at: null, aviso_visto_at: null, ...over,
  })
  const ver = (r: PedidoLocalRaw, filas: ReturnType<typeof filaPortal>[] = [], gen = GEN) => conPreparacion([uno(r, gen)], filas, DESDE)[0]

  it('sin etiqueta está a preparar; el de Go con etiqueta está preparado', () => {
    expect(ver(raw()).etapa).toBe('a_preparar')
    expect(ver(conEtiqueta(), [], new Set()).etapa).toBe('preparado')
  })
  it('el de Genesio con etiqueta generada por fuera sigue a preparar hasta que el portal la toma', () => {
    const p = ver(conEtiqueta())
    expect([p.etapa, p.tracking]).toEqual(['a_preparar', '360001'])
    // La fila ya existe (el pedido quedó listo) pero todavía sin etiqueta: igual
    expect(ver(conEtiqueta(), [filaPortal({ tracking: null, etiqueta_cargada_at: null })]).etapa).toBe('a_preparar')
  })
  it('sin etiqueta: se ve si Genesio avisó que no lo tiene o si se trabó al generarla', () => {
    const fila = (over: Record<string, unknown>) => filaPortal({ tracking: null, etiqueta_cargada_at: null, ...over })
    const sinStock = ver(raw(), [fila({ sin_stock_at: '2026-12-23T14:00:00Z', sin_stock_motivo: 'no llegó' })])
    expect([sinStock.etapa, sinStock.sinStockMotivo]).toEqual(['a_preparar', 'no llegó'])
    const trabado = ver(raw(), [fila({ trabado_at: '2026-12-23T14:00:00Z', trabado_motivo: 'falta el peso' })])
    expect([trabado.etapa, trabado.trabadoGenesio]).toEqual(['a_preparar', 'falta el peso'])
    expect(ver(raw()).trabadoGenesio).toBeNull()
  })
  it('una etiqueta avisada por error queda marcada', () => {
    expect(ver(conEtiqueta(), [filaPortal({ error_etiqueta_at: '2026-12-23T14:00:00Z' })]).etiquetaPorError).toBe(true)
    expect(ver(conEtiqueta(), [filaPortal()]).etiquetaPorError).toBe(false)
  })
  it('con la etiqueta publicada en el portal pasa a en preparación, y se sabe si la bajaron', () => {
    const p = ver(conEtiqueta(), [filaPortal({ etiqueta_impresa_at: '2026-12-23T14:00:00Z' })])
    expect([p.etapa, p.etiquetaPortalAt, p.etiquetaImpresaAt]).toEqual(['en_preparacion', '2026-12-23T13:00:00Z', '2026-12-23T14:00:00Z'])
  })
  it('con el tilde del operador pasa a preparado', () => {
    const p = ver(conEtiqueta(), [filaPortal({ preparado_at: '2026-12-23T15:00:00Z', preparado_nombre: 'Lucas' })])
    expect([p.etapa, p.preparadoGenesioPor]).toEqual(['preparado', 'Lucas'])
  })
  it('una etiqueta publicada para un tracking viejo no cuenta: hay que subir la nueva', () => {
    const p = ver(conEtiqueta(), [filaPortal({ tracking: '359999', preparado_at: '2026-12-23T15:00:00Z' })])
    expect([p.etapa, p.preparadoGenesioAt]).toEqual(['a_preparar', null])
  })
  it('lo de Genesio con etiqueta anterior al arranque del portal queda como preparado, igual que antes', () => {
    const p = ver(conEtiqueta({ acceptedAt: '2026-12-21T12:00:00Z' }))
    expect(p.etapa).toBe('preparado')
  })
  it('cuando Andreani lo ingresa pasa a despachado; si nadie lo tildó, lo dice', () => {
    const retirado = conEtiqueta({ groupStatus: 'in_transit', admittedAt: '2026-12-24T10:00:00Z' })
    const sin = ver(retirado, [filaPortal()])
    const con = ver(retirado, [filaPortal({ preparado_at: '2026-12-23T15:00:00Z' })])
    expect([sin.etapa, sin.despachadoSinTildar, con.etapa, con.despachadoSinTildar]).toEqual(['despachado', true, 'despachado', false])
    expect(ver(conEtiqueta({ groupStatus: 'delivered', deliveredAt: '2026-12-24T11:00:00Z' })).etapa).toBe('entregado')
  })
  it('lo de Go despachado nunca figura como sin tildar', () => {
    expect(ver(conEtiqueta({ groupStatus: 'in_transit', admittedAt: '2026-12-24T10:00:00Z' }), [], new Set()).despachadoSinTildar).toBe(false)
  })
  it('«no lo tengo» y «no entregar» quedan marcados en el pedido', () => {
    expect(ver(conEtiqueta(), [filaPortal({ sin_stock_at: '2026-12-23T15:00:00Z', sin_stock_motivo: 'roto' })])).toMatchObject({ etapa: 'en_preparacion', sinStockMotivo: 'roto' })
    expect(ver(conEtiqueta({ tracking: '360002' }), [filaPortal({ preparado_at: '2026-12-23T15:00:00Z', anulado_at: '2026-12-23T16:00:00Z' })]).noEntregar).toBe(true)
    expect(ver(conEtiqueta({ tracking: '360002' }), [filaPortal({ preparado_at: '2026-12-23T15:00:00Z', anulado_at: '2026-12-23T16:00:00Z', aviso_visto_at: '2026-12-23T17:00:00Z' })]).noEntregar).toBe(false)
  })
  it('los filtros, los chips y las tarjetas van por etapa', () => {
    const ps = conPreparacion([
      uno(raw({ groupId: 'a' })),
      uno(conEtiqueta({ groupId: 'b' })),
      uno(conEtiqueta({ groupId: 'c' })),
      uno(conEtiqueta({ groupId: 'd' })),
      uno(conEtiqueta({ groupId: 'e', groupStatus: 'in_transit', admittedAt: '2026-12-24T10:00:00Z' })),
      uno(conEtiqueta({ groupId: 'f', groupStatus: 'delivered', deliveredAt: '2026-12-24T11:00:00Z' })),
    ], [filaPortal({ group_id: 'c' }), filaPortal({ group_id: 'd', preparado_at: '2026-12-23T15:00:00Z' })], DESDE)
    const ids = (estado: 'a_preparar' | 'en_preparacion' | 'preparado' | 'despachado') => filtrarLocales(ps, { deposito: 'todos', estado }).map(p => p.groupId).sort()
    expect([ids('a_preparar'), ids('en_preparacion'), ids('preparado'), ids('despachado')]).toEqual([['a', 'b'], ['c'], ['d'], ['e']])
    expect(contarLocales(ps).genesio).toEqual({ a_preparar: 2, en_preparacion: 1, preparado: 1, despachado: 1 })
    expect(resumenLocales(ps, 'todos', AHORA)).toEqual({ a_preparar: 2, en_preparacion: 1, preparado: 1, despachado: 1, entregado: 1 })
  })
})
