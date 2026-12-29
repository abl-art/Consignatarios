import { describe, expect, it } from 'vitest'
import {
  armarPortal, asignarEtiquetas, productosPortal, cambiosDeSincronizacion, candidatosEtiqueta, diaHabilDe, horasHabilesEntre,
  tableroDeposito, trackingsEnTexto, type FilaPreparacion,
} from '@/lib/despacho-genesio'
import { armarLocales, type PedidoLocalRaw } from '@/lib/despachos-locales'

const AHORA = '2026-12-28T15:00:00Z'   // lunes 28/12, 12 hs AR
const GEN = new Set(['GEN-1'])

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g1', orderNumber: 'GM-1',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'accepted',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-26T15:00:00Z', holdReleasedAt: '2026-12-27T06:00:00Z',
    tracking: '360000000000001', sentAt: null, acceptedAt: '2026-12-28T12:00:00Z', admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const pedidos = (rows: PedidoLocalRaw[]) => armarLocales(rows, GEN, new Map(), AHORA)
function fila(over: Partial<FilaPreparacion> = {}): FilaPreparacion {
  return {
    group_id: 'g1', proveedor: 'genesio', order_number: 'GM-1', tracking: '360000000000001', productos: '1× Ventilador (GEN-1)',
    etiqueta_path: 'genesio/g1.pdf', etiqueta_cargada_at: '2026-12-28T12:30:00Z', etiqueta_impresa_at: null,
    preparado_at: null, preparado_por: null, preparado_nombre: null,
    sin_stock_at: null, sin_stock_motivo: null,
    anulado_at: null, anulado_motivo: null, aviso_visto_at: null,
    retirado_at: null, retirado_sin_marcar: false, corte: '2026-12-28',
    ...over,
  }
}

describe('día hábil (lunes a viernes, 8 a 18, Argentina)', () => {
  it('dentro del horario es el mismo día', () => {
    expect(diaHabilDe('2026-12-28T15:00:00Z')).toBe('2026-12-28')
    expect(diaHabilDe('2026-12-28T04:00:00Z')).toBe('2026-12-28')   // 1 de la mañana del lunes
  })
  it('desde las 18 hs pasa al día hábil siguiente', () => {
    expect(diaHabilDe('2026-12-28T20:59:00Z')).toBe('2026-12-28')   // 17:59
    expect(diaHabilDe('2026-12-28T21:00:00Z')).toBe('2026-12-29')   // 18:00
  })
  it('viernes a la tarde, sábado y domingo van al lunes', () => {
    expect(diaHabilDe('2026-12-25T22:00:00Z')).toBe('2026-12-28')   // viernes 19 hs
    expect(diaHabilDe('2026-12-26T15:00:00Z')).toBe('2026-12-28')
    expect(diaHabilDe('2026-12-27T15:00:00Z')).toBe('2026-12-28')
  })
  it('las horas hábiles no cuentan noche ni fin de semana', () => {
    expect(horasHabilesEntre('2026-12-28T12:00:00Z', '2026-12-28T15:00:00Z')).toBe(3)       // 9 a 12
    expect(horasHabilesEntre('2026-12-25T20:00:00Z', '2026-12-28T12:00:00Z')).toBe(2)       // vie 17 → lun 9
    expect(horasHabilesEntre('2026-12-26T12:00:00Z', '2026-12-27T12:00:00Z')).toBe(0)
    expect(horasHabilesEntre('2026-12-28T15:00:00Z', '2026-12-28T12:00:00Z')).toBe(0)
  })
})

describe('asignación de etiquetas a pedidos', () => {
  const cand = [
    { groupId: 'g1', orderNumber: 'GM-1', tracking: '360000000000001', tieneEtiqueta: false },
    { groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002', tieneEtiqueta: false },
    { groupId: 'g3', orderNumber: 'GM-3', tracking: '360000000000003', tieneEtiqueta: true },
  ]
  it('saca los números largos del texto del PDF', () => {
    expect(trackingsEnTexto('Envío N° 360000000000001 CP 1425\nRemito 12')).toEqual(['360000000000001'])
  })
  it('asigna por el tracking que trae el PDF', () => {
    const r = asignarEtiquetas([{ nombre: 'etiqueta (4).pdf', texto: 'Andreani 360000000000002 Juan' }], cand)
    expect(r.asignadas).toEqual([{ nombre: 'etiqueta (4).pdf', groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002' }])
    expect(r.sinPdf.map(c => c.groupId)).toEqual(['g1'])
  })
  it('si el PDF no trae texto usa el nombre del archivo (tracking o número de pedido)', () => {
    const r = asignarEtiquetas([{ nombre: 'gm-1.pdf', texto: '' }, { nombre: '360000000000002.pdf', texto: '' }], cand)
    expect(r.asignadas.map(a => a.groupId)).toEqual(['g1', 'g2'])
  })
  it('lo que no coincide con ningún pedido, o coincide con dos, queda sin reconocer', () => {
    const r = asignarEtiquetas([
      { nombre: 'a.pdf', texto: 'nada' },
      { nombre: 'b.pdf', texto: '360000000000001 360000000000002' },
    ], cand)
    expect(r.asignadas).toEqual([])
    expect(r.noReconocidas).toEqual(['a.pdf', 'b.pdf'])
  })
  it('un pedido que ya tenía etiqueta, o dos archivos del mismo pedido, quedan como repetidos', () => {
    const r = asignarEtiquetas([
      { nombre: 'a.pdf', texto: '360000000000003' },
      { nombre: 'b.pdf', texto: '360000000000001' },
      { nombre: 'c.pdf', texto: '360000000000001' },
    ], cand)
    expect(r.asignadas.map(a => a.nombre)).toEqual(['b.pdf'])
    expect(r.repetidas.map(a => [a.nombre, a.groupId])).toEqual([['a.pdf', 'g3'], ['c.pdf', 'g1']])
  })
})

describe('candidatos a recibir etiqueta', () => {
  it('solo pedidos íntegramente de Genesio, con tracking, sin retirar y con etiqueta generada desde la fecha de arranque', () => {
    const ps = pedidos([
      raw(),
      raw({ groupId: 'viejo', orderNumber: 'GM-V', tracking: '360000000000009', acceptedAt: '2026-12-20T12:00:00Z' }),
      raw({ groupId: 'go', orderNumber: 'GM-GO', tracking: '360000000000008', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] }),
      raw({ groupId: 'mix', orderNumber: 'GM-MIX', tracking: '360000000000007', items: [{ sku: 'GO-1', titulo: 'a', cantidad: 1 }, { sku: 'GEN-1', titulo: 'b', cantidad: 1 }] }),
      raw({ groupId: 'ret', orderNumber: 'GM-RET', tracking: '360000000000006', groupStatus: 'in_transit' }),
      raw({ groupId: 'sin', orderNumber: 'GM-SIN', tracking: null, groupStatus: 'queued', acceptedAt: null }),
      raw({ groupId: 'canc', orderNumber: 'GM-C', tracking: '360000000000005', orderStatus: 'cancelled' }),
    ])
    const c = candidatosEtiqueta(ps, [fila()], '2026-12-26T03:00:00Z')
    expect(c).toEqual([{ groupId: 'g1', orderNumber: 'GM-1', tracking: '360000000000001', tieneEtiqueta: true }])
  })
  it('un pedido con un SKU informado en los dos depósitos no entra al portal', () => {
    const ps = armarLocales([raw()], GEN, new Map(), AHORA, new Set(['GEN-1']))
    expect(candidatosEtiqueta(ps, [], '2026-12-26T03:00:00Z')).toEqual([])
  })
  it('una etiqueta cargada para un tracking viejo no cuenta: hay que subir la nueva', () => {
    const c = candidatosEtiqueta(pedidos([raw({ tracking: '360000000000099' })]), [fila()], '2026-12-26T03:00:00Z')
    expect(c[0].tieneEtiqueta).toBe(false)
  })
})

describe('armarPortal: lo que ve el operador', () => {
  const yo = 'u1'
  it('con etiqueta y sin tildar está para preparar, con los datos mínimos', () => {
    const p = armarPortal(pedidos([raw()]), [fila()], yo, AHORA)
    expect(p.paraPreparar).toEqual([{
      groupId: 'g1', orderNumber: 'GM-1', items: [{ titulo: 'Ventilador', sku: 'GEN-1', cantidad: 1 }], unidades: 1,
      cliente: 'Ana Pérez', entrega: 'Domicilio', tracking: '360000000000001',
      etiquetaAt: '2026-12-28T12:30:00Z', impresa: false,
      preparadoAt: null, preparadoNombre: null, puedeDeshacer: false,
      sinStockMotivo: null, motivo: null, despachadoAt: null,
    }])
  })
  it('sin fila de etiqueta el pedido no aparece', () => {
    const p = armarPortal(pedidos([raw()]), [], yo, AHORA)
    expect([p.paraPreparar, p.listos, p.despachados].flat()).toEqual([])
  })
  it('tildado pasa a listos; lo puede deshacer quien lo tildó, 30 minutos', () => {
    const f = fila({ preparado_at: '2026-12-28T14:45:00Z', preparado_por: 'u1', preparado_nombre: 'Marcos' })
    expect(armarPortal(pedidos([raw()]), [f], 'u1', AHORA).listos[0]).toMatchObject({ preparadoNombre: 'Marcos', puedeDeshacer: true })
    expect(armarPortal(pedidos([raw()]), [f], 'u2', AHORA).listos[0].puedeDeshacer).toBe(false)
    expect(armarPortal(pedidos([raw()]), [{ ...f, preparado_at: '2026-12-28T14:00:00Z' }], 'u1', AHORA).listos[0].puedeDeshacer).toBe(false)
  })
  it('avisado sin stock va a su bloque', () => {
    const p = armarPortal(pedidos([raw()]), [fila({ sin_stock_at: '2026-12-28T13:00:00Z', sin_stock_motivo: 'roto' })], yo, AHORA)
    expect([p.paraPreparar.length, p.sinStock[0].sinStockMotivo]).toEqual([0, 'roto'])
  })
  it('retirado por Andreani pasa a despachados', () => {
    const p = armarPortal(pedidos([raw({ groupStatus: 'in_transit', admittedAt: '2026-12-28T14:00:00Z' })]), [fila({ preparado_at: '2026-12-28T13:00:00Z' })], yo, AHORA)
    expect([p.listos.length, p.despachados[0].despachadoAt]).toEqual([0, '2026-12-28T14:00:00Z'])
  })
  it('anulado después de tildado queda en NO ENTREGAR hasta que confirman que lo apartaron', () => {
    const f = fila({ preparado_at: '2026-12-28T13:00:00Z', anulado_at: '2026-12-28T14:00:00Z', anulado_motivo: 'arrepentimiento' })
    const ps = pedidos([raw({ withdrawalRequestedAt: '2026-12-28T13:30:00Z' })])
    expect(armarPortal(ps, [f], yo, AHORA).noEntregar.map(x => [x.orderNumber, x.motivo])).toEqual([['GM-1', 'arrepentimiento']])
    expect(armarPortal(ps, [{ ...f, aviso_visto_at: '2026-12-28T14:10:00Z' }], yo, AHORA).noEntregar).toEqual([])
  })
  it('anulado sin haber sido tildado desaparece sin aviso', () => {
    const p = armarPortal(pedidos([raw({ orderStatus: 'cancelled' })]), [fila({ anulado_at: '2026-12-28T14:00:00Z', anulado_motivo: 'cancelado' })], yo, AHORA)
    expect([p.paraPreparar, p.noEntregar].flat()).toEqual([])
  })
  it('un pedido que dejó de ser válido (cancelado, otra etiqueta) no se muestra aunque la sincronización no haya corrido', () => {
    expect(armarPortal(pedidos([raw({ orderStatus: 'cancelled' })]), [fila()], yo, AHORA).paraPreparar).toEqual([])
    expect(armarPortal(pedidos([raw({ tracking: '360000000000099' })]), [fila()], yo, AHORA).paraPreparar).toEqual([])
  })
})

describe('cambiosDeSincronizacion', () => {
  const sync = (r: Partial<PedidoLocalRaw>, f: Partial<FilaPreparacion> = {}) => cambiosDeSincronizacion(pedidos([raw(r)]), [fila(f)])
  it('nada que hacer si todo sigue igual', () => {
    expect(sync({})).toEqual({ anular: [], retirados: [] })
  })
  it('cancelado, arrepentimiento y etiqueta regenerada anulan, diciendo si ya estaba tildado', () => {
    expect(sync({ orderStatus: 'cancelled' }).anular).toEqual([{ groupId: 'g1', motivo: 'cancelado', estabaTildado: false }])
    expect(sync({ withdrawalRequestedAt: '2026-12-28T13:30:00Z' }, { preparado_at: '2026-12-28T13:00:00Z' }).anular).toEqual([{ groupId: 'g1', motivo: 'arrepentimiento', estabaTildado: true }])
    expect(sync({ tracking: '360000000000099' }).anular[0].motivo).toBe('etiqueta_regenerada')
  })
  it('retirado por Andreani se cierra, marcando si nadie lo había tildado', () => {
    expect(sync({ groupStatus: 'in_transit', admittedAt: '2026-12-28T14:00:00Z' }).retirados).toEqual([{ groupId: 'g1', retiradoAt: '2026-12-28T14:00:00Z', sinMarcar: true }])
    expect(sync({ groupStatus: 'in_transit', admittedAt: '2026-12-28T14:00:00Z' }, { preparado_at: '2026-12-28T13:00:00Z' }).retirados[0].sinMarcar).toBe(false)
  })
  it('no toca filas ya anuladas o ya cerradas, ni pedidos que la réplica no trajo', () => {
    expect(sync({ orderStatus: 'cancelled' }, { anulado_at: '2026-12-28T14:00:00Z' })).toEqual({ anular: [], retirados: [] })
    expect(sync({ groupStatus: 'in_transit' }, { retirado_at: '2026-12-28T14:00:00Z' })).toEqual({ anular: [], retirados: [] })
    expect(cambiosDeSincronizacion([], [fila()])).toEqual({ anular: [], retirados: [] })
  })
})

describe('tableroDeposito', () => {
  const filas = [
    fila({ group_id: 'a', corte: '2026-12-28', preparado_at: '2026-12-28T14:30:00Z' }),                       // hoy, preparado (2 hs hábiles)
    fila({ group_id: 'b', corte: '2026-12-28' }),                                                               // hoy, pendiente
    fila({ group_id: 'c', corte: '2026-12-24' }),                                                               // anterior pendiente
    fila({ group_id: 'd', corte: '2026-12-23', preparado_at: '2026-12-24T15:00:00Z', etiqueta_cargada_at: '2026-12-23T12:00:00Z', retirado_at: '2026-12-24T18:00:00Z' }), // preparado al día siguiente
    fila({ group_id: 'e', corte: '2026-12-22', preparado_at: '2026-12-22T15:00:00Z', etiqueta_cargada_at: '2026-12-22T12:00:00Z', retirado_at: '2026-12-23T12:00:00Z' }), // en el día
    fila({ group_id: 'f', corte: '2026-12-22', retirado_at: '2026-12-23T12:00:00Z', retirado_sin_marcar: true }),
    fila({ group_id: 'g', corte: '2026-12-28', sin_stock_at: '2026-12-28T13:00:00Z' }),
    fila({ group_id: 'h', corte: '2026-12-28', anulado_at: '2026-12-28T13:00:00Z' }),
  ]
  const t = tableroDeposito(filas, AHORA)
  it('hoy: recibidos, preparados y pendientes del día, y pendientes de días anteriores', () => {
    expect(t.hoy).toEqual({ dia: '2026-12-28', recibidos: 3, preparados: 1, pendientes: 1, anteriores: 1 })
  })
  it('«preparados» de hoy cuenta lo tildado hoy aunque la etiqueta sea de un día anterior', () => {
    const v = tableroDeposito([
      fila({ group_id: 'x', corte: '2026-12-24', preparado_at: '2026-12-28T14:30:00Z' }),   // de un día anterior, tildado hoy
      fila({ group_id: 'y', corte: '2026-12-24', preparado_at: '2026-12-24T15:00:00Z' }),   // tildado otro día
      fila({ group_id: 'z', corte: '2026-12-28', preparado_at: '2026-12-28T14:30:00Z', anulado_at: '2026-12-28T16:00:00Z' }),   // anulado: no cuenta
    ], AHORA)
    expect(v.hoy).toMatchObject({ recibidos: 0, preparados: 1, pendientes: 0, anteriores: 0 })
  })
  it('serie de los últimos 14 días hábiles, sin fines de semana', () => {
    expect(t.serie).toHaveLength(14)
    expect(t.serie.at(-1)).toEqual({ dia: '2026-12-28', recibidos: 3, preparados: 1 })
    expect(t.serie.at(-2)).toEqual({ dia: '2026-12-25', recibidos: 0, preparados: 0 })
    expect(t.serie.find(s => s.dia === '2026-12-24')).toEqual({ dia: '2026-12-24', recibidos: 1, preparados: 1 })
    expect(t.serie.some(s => s.dia === '2026-12-26' || s.dia === '2026-12-27')).toBe(false)
  })
  it('porcentaje preparado en el día: semana actual y anterior', () => {
    expect(t.enElDia.semana).toEqual({ total: 3, enElDia: 1, pct: 33 })
    expect(t.enElDia.anterior).toEqual({ total: 4, enElDia: 1, pct: 25 })
  })
  it('disciplina, sin stock y tiempo de etiqueta a tilde como dato', () => {
    expect([t.retiradosSinMarcar, t.sinStockMes, t.medianaHorasSemana]).toEqual([1, 1, 2])
  })
  it('sin datos no divide por cero', () => {
    const v = tableroDeposito([], AHORA)
    expect([v.enElDia.semana.pct, v.medianaHorasSemana, v.hoy.recibidos]).toEqual([null, null, 0])
  })
})

describe('productos para preparar juntos', () => {
  const it1 = (sku: string | null, titulo: string, cantidad = 1) => ({ sku, titulo, cantidad })
  const ped = (groupId: string, items: ReturnType<typeof it1>[]) => ({ groupId, items })
  it('agrupa por SKU con su descripción, pedidos y unidades; el que más pedidos tiene va primero', () => {
    const r = productosPortal([
      ped('a', [it1('VEN-1', 'Ventilador')]), ped('b', [it1('ven-1 ', 'Ventilador', 2)]),
      ped('c', [it1('PLA-1', 'Plancha')]), ped('d', [it1('VEN-1', 'Ventilador'), it1('PLA-1', 'Plancha')]),
    ])
    expect(r).toEqual([
      { clave: 'VEN-1', sku: 'VEN-1', titulo: 'Ventilador', pedidos: 3, unidades: 4, grupos: ['a', 'b', 'd'] },
      { clave: 'PLA-1', sku: 'PLA-1', titulo: 'Plancha', pedidos: 2, unidades: 2, grupos: ['c', 'd'] },
    ])
  })
  it('un producto sin SKU se agrupa por su descripción', () => {
    expect(productosPortal([ped('a', [it1(null, 'Reposera')])])[0]).toMatchObject({ clave: 'REPOSERA', sku: null, titulo: 'Reposera', pedidos: 1 })
  })
})
