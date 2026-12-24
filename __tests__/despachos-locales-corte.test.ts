import { describe, expect, it } from 'vitest'
import { armarCorte, armarLocales, tareaDespachos, type PedidoLocalRaw } from '@/lib/despachos-locales'
import { partirDetalle } from '@/lib/backlog-operaciones'

const AHORA = '2026-12-24T03:00:00Z'   // 0 hs de Argentina del 24/12
const FECHA = '2026-12-24'
const GEN = new Set(['GEN-1'])

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g', orderNumber: 'GM-X',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-22T15:00:00Z', holdUntil: '2026-12-23T06:00:00Z', holdReleasedAt: '2026-12-23T06:00:00Z',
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
  it('reparte espera en plazo, espera vencida y preparados; lista los de 3 días o más', () => {
    const c = corte([
      raw({ groupId: 'e1', orderNumber: 'GM-E1', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-24T12:30:00Z' }),
      raw({ groupId: 'e2', orderNumber: 'GM-E2', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-22T12:30:00Z' }),
      raw({ groupId: 'p2', orderNumber: 'GM-P2', groupStatus: 'accepted', tracking: 'T2', acceptedAt: '2026-12-22T03:00:00Z' }),
      raw({ groupId: 'p3', orderNumber: 'GM-P3', groupStatus: 'accepted', tracking: 'T3', acceptedAt: '2026-12-21T03:00:00Z' }),
    ])
    expect(c.genesio.enPlazo.map(p => p.orderNumber)).toEqual(['GM-E1'])
    expect(c.genesio.esperaVencida.map(p => p.orderNumber)).toEqual(['GM-E2'])
    expect(c.genesio.preparados).toHaveLength(2)
    expect(c.genesio.preparadosViejos.map(p => p.orderNumber)).toEqual(['GM-P3'])
    expect(c.aPreparar).toBe(0)
  })
})

describe('tareaDespachos', () => {
  const completo = () => corte([
    raw({ groupId: 'gen-viejo', orderNumber: 'GM-V', paidAt: '2026-12-20T15:00:00Z', holdReleasedAt: '2026-12-21T06:00:00Z' }),
    raw({ groupId: 'gen-nuevo', orderNumber: 'GM-N', clienteNombre: 'A | B', deliveryType: 'branch' }),
    raw({ groupId: 'go-hoy', orderNumber: 'GM-H', ...go }),
    raw({ groupId: 'e1', orderNumber: 'GM-E1', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-24T12:30:00Z' }),
    raw({ groupId: 'e2', orderNumber: 'GM-E2', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-22T12:30:00Z' }),
    raw({ groupId: 'p2', orderNumber: 'GM-P2', groupStatus: 'accepted', tracking: 'T2', acceptedAt: '2026-12-22T03:00:00Z' }),
    raw({ groupId: 'p3', orderNumber: 'GM-P3', groupStatus: 'accepted', tracking: 'T3', acceptedAt: '2026-12-21T03:00:00Z' }),
  ], fij({ 'gen-viejo': '2026-12-23' }))

  it('sin nada a preparar no hay tarea, aunque haya preparados y espera vencida', () => {
    expect(tareaDespachos(corte([
      raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-22T12:30:00Z' }),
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
    expect(d).toContain('DEPÓSITO GENESIO — 2 a preparar (generá la etiqueta y mandásela a Genesio)')
    expect(d.indexOf('DEPÓSITO GO')).toBeLessThan(d.indexOf('DEPÓSITO GENESIO'))
  })
  it('en cada depósito van los pendientes anteriores y aparte la preparación del día', () => {
    const d = tareaDespachos(completo())!.detalle
    const genesio = d.slice(d.indexOf('DEPÓSITO GENESIO'))
    expect(genesio).toContain('Pendientes de fechas anteriores (1)\nPedido | Pagado | Días | Productos | Cliente | Entrega\n1. GM-V | 20/12 | 2 | 1× Ventilador (GEN-1) | Ana Pérez | Domicilio')
    expect(genesio).toContain('Preparación del día (1)\nPedido | Pagado | Productos | Cliente | Entrega\n1. GM-N | 22/12 | 1× Ventilador (GEN-1) | A / B | Sucursal')
    const deGo = d.slice(d.indexOf('DEPÓSITO GO'), d.indexOf('DEPÓSITO GENESIO'))
    expect(deGo).toContain('Pendientes de fechas anteriores (0)\nNada')
  })
  it('cierra con lo que se libera hoy, la espera vencida y los preparados sin retirar', () => {
    const d = tareaDespachos(completo())!.detalle
    expect(d).toContain('En espera por arrepentimiento, todavía no preparar: Go 0 · Genesio 1 (GM-E1 se libera 24/12 09:30)')
    expect(d).toContain('Espera vencida sin liberar (revisar stock): Go 0 · Genesio 1 (GM-E2)')
    expect(d).toContain('Preparados que Andreani todavía no retiró: Go 0 · Genesio 2')
    expect(d).toContain('Genesio, 3 días o más (1)\nPedido | Tracking | Días | Productos\n1. GM-P3 | T3 | 3 | 1× Ventilador (GEN-1)')
    expect(d).not.toContain('GM-P2')
    expect(d).not.toContain('Go, 3 días o más')
  })
  it('los que siguen en espera van ordenados por cuándo se liberan, con el día', () => {
    const d = tareaDespachos(corte([
      raw({ groupId: 'x' }),
      raw({ groupId: 'm', orderNumber: 'GM-MAÑANA', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-25T03:13:00Z' }),
      raw({ groupId: 'h', orderNumber: 'GM-HOY', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-24T16:48:00Z' }),
    ]))!.detalle
    expect(d).toContain('(GM-HOY se libera 24/12 13:48, GM-MAÑANA se libera 25/12 00:13)')
  })
  it('un arrepentimiento pendiente no entra en a preparar y sale avisado aparte', () => {
    const c = corte([raw({ groupId: 'x' }), raw({ groupId: 'a', orderNumber: 'GM-ARREP', withdrawalRequestedAt: '2026-12-23T10:00:00Z' })])
    expect(c.aPreparar).toBe(1)
    expect(c.genesio.arrepentimiento.map(p => p.orderNumber)).toEqual(['GM-ARREP'])
    expect(c.genesio.esperaVencida).toHaveLength(0)
    expect(tareaDespachos(c)!.detalle).toContain('Con arrepentimiento pendiente, no preparar: Go 0 · Genesio 1 (GM-ARREP)')
  })
  it('sin arrepentimientos pendientes esa línea no aparece', () => {
    expect(tareaDespachos(corte([raw()]))!.detalle).not.toContain('arrepentimiento pendiente')
  })
  it('las tablas del detalle se pueden mostrar en la pantalla del backlog', () => {
    const tablas = partirDetalle(tareaDespachos(completo())!.detalle).filter(b => b.tipo === 'tabla')
    expect(tablas.length).toBe(4)   // Go del día, Genesio anteriores y del día, Genesio 3 días o más
    for (const t of tablas) if (t.tipo === 'tabla') for (const f of t.filas) expect(f).toHaveLength(t.encabezado.length)
  })
})
