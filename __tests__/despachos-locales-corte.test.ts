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
  it('título con el día y las cantidades por depósito, prioridad durante el día', () => {
    const t = tareaDespachos(completo())!
    expect(t.titulo).toBe('Despachos locales del 24/12: 3 a preparar (Go 1 · Genesio 2)')
    expect(t.prioridad).toBe('durante_dia')
  })
  it('arranca avisando que este mail reemplaza a los anteriores', () => {
    expect(tareaDespachos(completo())!.detalle.split('\n')[0])
      .toBe('Descartá los mails de despachos de días anteriores: todos los pedidos a preparar están en este.')
  })
  it('separa por depósito, con Go primero y la instrucción para Genesio', () => {
    const d = tareaDespachos(completo())!.detalle
    expect(d).toContain('DEPÓSITO GO — 1 a preparar')
    expect(d).toContain('DEPÓSITO GENESIO — 2 a preparar (generá la etiqueta y subila en Etiquetas de Genesio)')
    expect(d.indexOf('DEPÓSITO GO')).toBeLessThan(d.indexOf('DEPÓSITO GENESIO'))
  })
  it('en cada depósito van los pendientes anteriores y aparte la preparación del día', () => {
    const d = tareaDespachos(completo())!.detalle
    const genesio = d.slice(d.indexOf('DEPÓSITO GENESIO'))
    expect(genesio).toContain('Pendientes de fechas anteriores (1)\nPedido | Origen | Pagado | Días | Productos | Cliente | Entrega\n1. GM-V | GoMarket | 20/12 | 2 | 1× Ventilador (GEN-1) | Ana Pérez | Domicilio')
    expect(genesio).toContain('Preparación del día (1)\nPedido | Origen | Pagado | Productos | Cliente | Entrega\n1. GM-N | GoMarket | 22/12 | 1× Ventilador (GEN-1) | A / B | Sucursal')
    const deGo = d.slice(d.indexOf('DEPÓSITO GO'), d.indexOf('DEPÓSITO GENESIO'))
    expect(deGo).toContain('Pendientes de fechas anteriores (0)\nNada')
  })
  it('la tarea trae solo lo que hay que preparar: nada de pedidos en espera, sin liberar o ya preparados', () => {
    const d = tareaDespachos(completo())!.detalle
    expect(d).not.toContain('GM-E1')
    expect(d).not.toContain('GM-P3')
    expect(d).not.toMatch(/espera|liberan|Andreani|arrepentimiento/i)
    expect(d.trimEnd().split('\n').at(-1)).toBe('1. GM-N | GoMarket | 22/12 | 1× Ventilador (GEN-1) | A / B | Sucursal')
  })
  it('las tablas del detalle se pueden mostrar en la pantalla del backlog', () => {
    const tablas = partirDetalle(tareaDespachos(completo())!.detalle).filter(b => b.tipo === 'tabla')
    expect(tablas.length).toBe(3)   // Go del día, Genesio anteriores y del día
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

describe('tareaDespachos: lo de Genesio que ya tiene etiqueta y lo trabado', () => {
  const DESDE = '2026-12-22T03:00:00Z'
  const conEtiqueta = raw({ groupId: 'p3', orderNumber: 'GM-P3', groupStatus: 'accepted', tracking: 'T3', acceptedAt: '2026-12-23T12:00:00Z' })
  const armar = (rows: PedidoLocalRaw[], filas: Parameters<typeof conPreparacion>[1] = []) => armarCorte(conPreparacion(armarLocales(rows, GEN, new Map(), AHORA), filas, DESDE), FECHA)

  it('lista aparte los pedidos con etiqueta generada que falta subir a Genesio, con su tracking', () => {
    const t = tareaDespachos(armar([raw({ groupId: 'n', orderNumber: 'GM-N' }), conEtiqueta]))!
    expect(t.titulo).toBe('Despachos locales del 24/12: 1 a preparar (Go 0 · Genesio 1) · 1 etiqueta por subir a Genesio')
    expect(t.detalle).toContain('ETIQUETAS GENERADAS QUE FALTA SUBIR A GENESIO — 1 (subí el PDF en Etiquetas de Genesio)\nPedido | Tracking | Etiqueta del | Productos\n1. GM-P3 | T3 | 23/12 | 1× Ventilador (GEN-1)')
  })
  it('si sólo quedan etiquetas por subir igual hay tarea; ya subidas no se listan', () => {
    expect(tareaDespachos(armar([conEtiqueta]))!.titulo).toContain('0 a preparar')
    const subida = [{ group_id: 'p3', tracking: 'T3', etiqueta_cargada_at: '2026-12-23T13:00:00Z', etiqueta_impresa_at: null, preparado_at: null, preparado_nombre: null, anulado_at: null }]
    expect(tareaDespachos(armar([conEtiqueta], subida as never))).toBeNull()
    expect(tareaDespachos(armar([raw()], subida as never))!.detalle).not.toContain('FALTA SUBIR')
  })
  it('marca el pedido que GoMarket dejó en «Requiere atención», con el motivo recortado', () => {
    const d = tareaDespachos(armar([raw({ orderNumber: 'GM-AT', orderStatus: 'requires_attention', attentionPreviousStatus: 'fulfilling', attentionReason: 'SKU 20001: falta peso, largo, ancho, alto para generar la etiqueta. ' + 'x'.repeat(200) })]))!.detalle
    expect(d).toContain('1. GM-AT | GoMarket | 22/12 | 1× Ventilador (GEN-1) — TRABADO, requiere atención en GoMarket: SKU 20001: falta peso, largo, ancho, alto para generar la etiqueta.')
    expect(d.split('\n').find(l => l.includes('GM-AT'))!.length).toBeLessThan(260)
  })
})
