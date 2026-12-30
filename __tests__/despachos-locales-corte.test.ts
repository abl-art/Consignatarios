import { describe, expect, it } from 'vitest'
import { armarCorte, armarLocales, conPreparacion, tareaDespachos, type PedidoLocalRaw } from '@/lib/despachos-locales'
import { partirDetalle } from '@/lib/backlog-operaciones'

const AHORA = '2026-12-24T03:00:00Z'   // 0 hs de Argentina del 24/12
const FECHA = '2026-12-24'
const GEN = new Set(['GEN-1'])

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g', orderNumber: 'GM-X',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-22T15:00:00Z', holdReleasedAt: '2026-12-23T06:00:00Z',
    tracking: null, sentAt: null, acceptedAt: null, admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const go = { items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 2 }] }
const fij = (m: Record<string, string | null>) => new Map(Object.entries(m).map(([k, primerCorte]) => [k, { deposito: (k.startsWith('go') ? 'go' : 'genesio') as 'go' | 'genesio', primerCorte }]))
const corte = (rows: PedidoLocalRaw[], f = new Map()) => armarCorte(armarLocales(rows, GEN, f, AHORA), FECHA)

describe('armarCorte', () => {
  it('separa los pendientes de cortes anteriores de la preparación del día', () => {
    const c = corte([
      raw({ groupId: 'gen-viejo', orderNumber: 'GM-V' }),
      raw({ groupId: 'gen-nuevo', orderNumber: 'GM-N' }),
      raw({ groupId: 'go-hoy', orderNumber: 'GM-H', ...go }),
    ], fij({ 'gen-viejo': '2026-12-23', 'go-hoy': '2026-12-24' }))
    expect(c.genesio.anteriores.map(p => p.orderNumber)).toEqual(['GM-V'])
    expect(c.genesio.delDia.map(p => p.orderNumber)).toEqual(['GM-N'])
    expect(c.go.delDia.map(p => p.orderNumber)).toEqual(['GM-H'])   // reintento del mismo día: sigue siendo del día
    expect(c.aPreparar).toBe(3)
    expect(c.conteo).toMatchObject({ genesio_anteriores: 1, genesio_del_dia: 1, go_anteriores: 0, go_del_dia: 1 })
  })
  it('un mixto sale en los dos depósitos y cuenta una sola vez', () => {
    const c = corte([raw({ items: [{ sku: 'GEN-1', titulo: 'a', cantidad: 1 }, { sku: 'GO-1', titulo: 'b', cantidad: 1 }] })])
    expect(c.go.delDia).toHaveLength(1)
    expect(c.genesio.delDia).toHaveLength(1)
    expect(c.aPreparar).toBe(1)
  })
  it('lo que no está listo y lo ya preparado no entran en la lista', () => {
    const c = corte([
      raw({ groupId: 'e1', orderNumber: 'GM-E1', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
      raw({ groupId: 'a1', orderNumber: 'GM-A1', withdrawalRequestedAt: '2026-12-23T10:00:00Z' }),
      raw({ groupId: 'p1', orderNumber: 'GM-P1', groupStatus: 'accepted', tracking: 'T1', acceptedAt: '2026-12-21T03:00:00Z' }),
    ])
    expect(c.aPreparar).toBe(0)
    expect(c.conteo).toEqual({ go_anteriores: 0, go_del_dia: 0, genesio_anteriores: 0, genesio_del_dia: 0 })
  })
})

describe('tareaDespachos', () => {
  const completo = () => corte([
    raw({ groupId: 'gen-viejo', orderNumber: 'GM-V', paidAt: '2026-12-20T15:00:00Z', holdReleasedAt: '2026-12-21T06:00:00Z' }),
    raw({ groupId: 'gen-nuevo', orderNumber: 'GM-N', clienteNombre: 'A | B', deliveryType: 'branch' }),
    raw({ groupId: 'go-hoy', orderNumber: 'GM-H', ...go }),
    raw({ groupId: 'e1', orderNumber: 'GM-E1', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
    raw({ groupId: 'p3', orderNumber: 'GM-P3', groupStatus: 'accepted', tracking: 'T3', acceptedAt: '2026-12-21T03:00:00Z' }),
  ], fij({ 'gen-viejo': '2026-12-23' }))

  it('sin nada a preparar no hay tarea, aunque haya pedidos preparados o sin liberar', () => {
    expect(tareaDespachos(corte([
      raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null }),
      raw({ groupId: 'p', groupStatus: 'accepted', tracking: 'T', acceptedAt: '2026-12-20T03:00:00Z' }),
    ]))).toBeNull()
  })
  it('título con el día y lo que hay que preparar en Go, prioridad durante el día', () => {
    const t = tareaDespachos(completo())!
    expect(t.titulo).toBe('Despachos locales del 24/12: 1 a preparar en Go · Genesio: 1 atrasado')   // GM-V está listo desde el 21/12
    expect(t.prioridad).toBe('durante_dia')
  })
  it('arranca avisando que este mail reemplaza a los anteriores', () => {
    expect(tareaDespachos(completo())!.detalle.split('\n')[0])
      .toBe('Descartá los mails de despachos de días anteriores: todo lo pendiente está en este.')
  })
  it('lista solo el depósito de Go: lo de Genesio lo genera Genesio desde su portal', () => {
    const d = tareaDespachos(completo())!.detalle
    expect(d).toContain('DEPÓSITO GO — 1 a preparar')
    expect(d).toContain('Pendientes de fechas anteriores (0)\nNada')
    expect(d).not.toContain('GM-V')
    expect(d).not.toContain('GM-N')
    expect(d).not.toMatch(/DEPÓSITO GENESIO|Etiquetas de Genesio/)
  })
  it('si solo hay pedidos de Genesio fluyendo normal, no hay tarea', () => {
    expect(tareaDespachos(corte([raw({ groupId: 'n', orderNumber: 'GM-N' })]))).toBeNull()
  })
  it('la tarea trae solo lo que hay que preparar: nada de pedidos en espera, sin liberar o ya preparados', () => {
    const d = tareaDespachos(completo())!.detalle
    expect(d).not.toContain('GM-E1')
    expect(d).not.toContain('GM-P3')
    expect(d).not.toMatch(/espera|liberan|Andreani|arrepentimiento/i)
  })
  it('las tablas del detalle se pueden mostrar en la pantalla del backlog', () => {
    const tablas = partirDetalle(tareaDespachos(completo())!.detalle).filter(b => b.tipo === 'tabla')
    expect(tablas.length).toBe(1)   // Go del día
    for (const t of tablas) if (t.tipo === 'tabla') for (const f of t.filas) expect(f).toHaveLength(t.encabezado.length)
  })
  it('cada fila dice si el pedido es de GoMarket o de GOcelular', () => {
    const t = tareaDespachos(corte([
      raw({ groupId: 'go-1', orderNumber: 'GM-H', ...go }),
      raw({ groupId: 'cel-1', orderNumber: 'SO-1', origen: 'gocelular', orderStatus: 'paid', items: [{ sku: null, titulo: 'Moto G15', cantidad: 1 }] }),
    ]))!
    expect(t.detalle).toMatch(/^Pedido \| Origen \|/m)
    expect(t.detalle).toMatch(/SO-1 \| GOcelular \|/)
    expect(t.detalle).toMatch(/GM-H \| GoMarket \|/)
  })
})

describe('tareaDespachos: de Genesio solo lo que no fluye', () => {
  const DESDE = '2026-12-22T03:00:00Z'
  const armar = (rows: PedidoLocalRaw[], filas: Record<string, unknown>[] = []) => armarCorte(conPreparacion(armarLocales(rows, GEN, new Map(), AHORA), filas as never, DESDE), FECHA)
  const atencion = raw({ orderNumber: 'GM-AT', orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilling', attentionReason: 'SKU 20001: falta peso, largo, ancho, alto para generar la etiqueta. ' + 'x'.repeat(200) })

  it('un pedido que GoMarket dejó en «Requiere atención» sale como trabado, con el motivo recortado', () => {
    const t = tareaDespachos(armar([atencion]))!
    expect(t.titulo).toBe('Despachos locales del 24/12: 0 a preparar en Go · Genesio: 1 trabado')
    expect(t.detalle).toContain('GENESIO — PARA MIRAR')
    expect(t.detalle).toContain('Trabados, no se les puede generar la etiqueta (1): hay que resolverlos en el admin de GoMarket\nPedido | Pagado | Productos | Motivo\n1. GM-AT | 22/12 | 1× Ventilador (GEN-1) | SKU 20001: falta peso, largo, ancho, alto para generar la etiqueta.')
    expect(t.detalle.split('\n').find(l => l.includes('GM-AT'))!.length).toBeLessThan(260)
  })
  it('también sale el que se trabó cuando Genesio quiso generar la etiqueta', () => {
    const t = tareaDespachos(armar([raw()], [{ group_id: 'g', tracking: null, preparado_at: null, preparado_nombre: null, trabado_at: '2026-12-23T15:00:00Z', trabado_motivo: 'El grupo no está en cola.' }]))!
    expect(t.detalle).toContain('1. GM-X | 22/12 | 1× Ventilador (GEN-1) | El grupo no está en cola.')
  })
  it('cuenta los listos hace más de dos días hábiles sin preparar, tengan o no etiqueta; no los avisados sin stock', () => {
    const viejo = (id: string, over: Partial<PedidoLocalRaw> = {}) => raw({ groupId: id, orderNumber: `GM-${id}`, paidAt: '2026-12-17T15:00:00Z', holdReleasedAt: '2026-12-18T06:00:00Z', ...over })
    const c = armar([
      viejo('a'),                                                                                              // listo el jueves 18: atrasado
      viejo('b', { groupStatus: 'accepted', tracking: 'T', acceptedAt: '2026-12-23T12:00:00Z' }),              // con etiqueta, sin tildar: atrasado
      viejo('c'),                                                                                              // avisado sin stock: no cuenta
      raw({ groupId: 'd', orderNumber: 'GM-d' }),                                                              // listo ayer: no
    ], [
      { group_id: 'b', tracking: 'T', etiqueta_cargada_at: '2026-12-23T12:00:00Z', preparado_at: null, preparado_nombre: null },
      { group_id: 'c', tracking: null, preparado_at: null, preparado_nombre: null, sin_stock_at: '2026-12-22T12:00:00Z', sin_stock_motivo: 'x' },
    ])
    expect(c.genesioAtrasados).toBe(2)
    const t = tareaDespachos(c)!
    expect(t.titulo).toBe('Despachos locales del 24/12: 0 a preparar en Go · Genesio: 2 atrasados')
    expect(t.detalle).toContain('Atrasados: 2 pedidos listos hace más de dos días hábiles sin preparar.')
    expect(t.detalle).not.toContain('Trabados')
  })
  it('con etiqueta generada por fuera y todavía sin entrar al portal no hay nada que subir a mano', () => {
    const conEtiqueta = raw({ groupId: 'p3', orderNumber: 'GM-P3', groupStatus: 'accepted', tracking: 'T3', acceptedAt: '2026-12-23T12:00:00Z' })
    expect(tareaDespachos(armar([conEtiqueta]))).toBeNull()
  })
})
