import { describe, expect, it } from 'vitest'
import {
  avisosNoEntregar,
  armarPortal, asignarEtiquetas, productosPortal, cambiosDeSincronizacion, candidatosEtiqueta, clasificarGet, clasificarPost, diaHabilDe, horasHabilesEntre,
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

const DESDE = '2026-12-26T03:00:00Z'
const NADA = { anular: [], retirados: [], altas: [], importar: [], trabar: [], destrabar: [], revisarGenerando: [] }
/** Pedido de Genesio que cumplió la espera y todavía no tiene etiqueta */
const sinEtiqueta = (over: Partial<PedidoLocalRaw> = {}) => raw({ tracking: null, acceptedAt: null, groupStatus: 'queued', orderStatus: 'paid_on_hold', ...over })
/** Su fila en el portal: dada de alta al quedar listo, sin etiqueta */
const filaLista = (over: Partial<FilaPreparacion> = {}) => fila({ tracking: null, etiqueta_path: null, etiqueta_cargada_at: null, listo_at: '2026-12-27T06:00:00Z', ...over })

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
      cajas: 1, trackingCaja2: null,
      listoAt: '2026-12-28T12:30:00Z', conEtiqueta: true, faltaPdf: false, generando: false,
      trabadoMotivo: null, puedeReintentar: false, errorMotivo: null,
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
  const sync = (r: Partial<PedidoLocalRaw>, f: Partial<FilaPreparacion> = {}) => cambiosDeSincronizacion(pedidos([raw(r)]), [fila(f)], AHORA, DESDE)
  it('nada que hacer si todo sigue igual', () => {
    expect(sync({})).toEqual(NADA)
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
    expect(sync({ orderStatus: 'cancelled' }, { anulado_at: '2026-12-28T14:00:00Z' })).toEqual(NADA)
    expect(sync({ groupStatus: 'in_transit' }, { retirado_at: '2026-12-28T14:00:00Z' })).toEqual(NADA)
    expect(cambiosDeSincronizacion([], [fila()], AHORA, DESDE)).toEqual(NADA)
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

describe('portal: pedidos listos sin etiqueta', () => {
  const yo = 'u1'
  it('un pedido que cumplió la espera aparece para preparar, sin etiqueta', () => {
    const p = armarPortal(pedidos([sinEtiqueta()]), [filaLista()], yo, AHORA)
    expect(p.paraPreparar).toHaveLength(1)
    expect(p.paraPreparar[0]).toMatchObject({ orderNumber: 'GM-1', conEtiqueta: false, tracking: null, etiquetaAt: null, listoAt: '2026-12-27T06:00:00Z', generando: false })
  })
  it('con la espera sin cumplir, mixto o del depósito de Go no aparece', () => {
    const ver = (r: Partial<PedidoLocalRaw>) => { const p = armarPortal(pedidos([sinEtiqueta(r)]), [filaLista()], yo, AHORA); return [p.paraPreparar, p.trabados].flat().length }
    expect(ver({ holdReleasedAt: null, holdUntil: '2026-12-28T20:00:00Z' })).toBe(0)
    expect(ver({ items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }, { sku: 'GO-9', titulo: 'Funda', cantidad: 1 }] })).toBe(0)
    expect(ver({ items: [{ sku: 'GO-9', titulo: 'Funda', cantidad: 1 }] })).toBe(0)
  })
  it('«requiere atención» en GoMarket se muestra en Trabados, con su motivo y sin reintento', () => {
    const p = armarPortal(pedidos([sinEtiqueta({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', attentionReason: 'Falta el peso del producto.' })]), [filaLista()], yo, AHORA)
    expect(p.paraPreparar).toEqual([])
    expect(p.trabados[0]).toMatchObject({ orderNumber: 'GM-1', trabadoMotivo: 'GOcelular está revisando este pedido.', puedeReintentar: false })
    // El motivo real es texto libre de otro sistema: no viaja al navegador del operador
    expect(JSON.stringify(p)).not.toContain('Falta el peso')
  })
  it('trabado al generar va a Trabados y se puede reintentar', () => {
    const p = armarPortal(pedidos([sinEtiqueta()]), [filaLista({ trabado_at: '2026-12-28T14:00:00Z', trabado_motivo: 'no está en cola', trabado_origen: 'generar' })], yo, AHORA)
    expect(p.trabados[0]).toMatchObject({ trabadoMotivo: 'GOcelular no pudo generar la etiqueta. Lo estamos resolviendo.', puedeReintentar: true })
    const dudoso = armarPortal(pedidos([sinEtiqueta()]), [filaLista({ trabado_at: '2026-12-28T14:00:00Z', trabado_motivo: 'grupo send_ambiguous', trabado_origen: 'dudoso' })], yo, AHORA)
    expect(dudoso.trabados[0]).toMatchObject({ puedeReintentar: false, trabadoMotivo: expect.stringContaining('No pudimos confirmar') })
  })
  it('mientras se pide la etiqueta se muestra «generando», hasta 10 minutos', () => {
    const ver = (generando_at: string) => armarPortal(pedidos([sinEtiqueta()]), [filaLista({ generando_at })], yo, AHORA).paraPreparar[0].generando
    expect(ver('2026-12-28T14:55:00Z')).toBe(true)
    expect(ver('2026-12-28T14:40:00Z')).toBe(false)
  })
  it('avisado sin stock antes de generar va a su bloque', () => {
    const p = armarPortal(pedidos([sinEtiqueta()]), [filaLista({ sin_stock_at: '2026-12-28T13:00:00Z', sin_stock_motivo: 'no llegó' })], yo, AHORA)
    expect([p.paraPreparar.length, p.sinStock[0].sinStockMotivo, p.sinStock[0].conEtiqueta]).toEqual([0, 'no llegó', false])
  })
  it('recién etiquetado y con la réplica atrasada sigue para preparar 15 minutos; después deja de verse', () => {
    const f = (etiqueta_cargada_at: string) => fila({ etiqueta_cargada_at, listo_at: '2026-12-27T06:00:00Z' })
    expect(armarPortal(pedidos([sinEtiqueta()]), [f('2026-12-28T14:50:00Z')], yo, AHORA).paraPreparar[0]).toMatchObject({ conEtiqueta: true, tracking: '360000000000001' })
    expect(armarPortal(pedidos([sinEtiqueta()]), [f('2026-12-28T14:40:00Z')], yo, AHORA).paraPreparar).toEqual([])
  })
  it('con seguimiento y sin PDF guardado se ve, marcando que falta bajarlo', () => {
    expect(armarPortal(pedidos([raw()]), [fila({ etiqueta_path: null })], yo, AHORA).paraPreparar[0]).toMatchObject({ conEtiqueta: true, faltaPdf: true })
  })
  it('avisada como generada por error va a su bloque y deja de estar para preparar', () => {
    const p = armarPortal(pedidos([raw()]), [fila({ error_etiqueta_at: '2026-12-28T14:00:00Z', error_etiqueta_motivo: 'era otro pedido' })], yo, AHORA)
    expect([p.paraPreparar.length, p.porError[0].errorMotivo]).toEqual([0, 'era otro pedido'])
  })
  it('lo más viejo arriba, según cuándo quedó listo', () => {
    const ps = pedidos([sinEtiqueta(), sinEtiqueta({ groupId: 'g2', orderNumber: 'GM-2', holdReleasedAt: '2026-12-26T06:00:00Z' })])
    const p = armarPortal(ps, [filaLista(), filaLista({ group_id: 'g2', order_number: 'GM-2', listo_at: '2026-12-26T06:00:00Z' })], yo, AHORA)
    expect(p.paraPreparar.map(x => x.orderNumber)).toEqual(['GM-2', 'GM-1'])
  })
})

describe('sincronización: altas, importación y trabados', () => {
  const sync = (ps: PedidoLocalRaw[], fs: FilaPreparacion[]) => cambiosDeSincronizacion(pedidos(ps), fs, AHORA, DESDE)
  it('un pedido listo sin fila se da de alta con la fecha en que cumplió la espera', () => {
    expect(sync([sinEtiqueta()], [])).toEqual({ ...NADA, altas: [{ groupId: 'g1', orderNumber: 'GM-1', productos: '1× Ventilador (GEN-1)', listoAt: '2026-12-27T06:00:00Z' }] })
  })
  it('con fila abierta no se repite el alta', () => {
    expect(sync([sinEtiqueta()], [filaLista()])).toEqual(NADA)
  })
  it('no da de alta lo que Genesio no ve', () => {
    expect(sync([sinEtiqueta({ items: [{ sku: 'GO-9', titulo: 'Funda', cantidad: 1 }] })], [])).toEqual(NADA)
    expect(sync([sinEtiqueta({ holdReleasedAt: null, holdUntil: '2026-12-28T20:00:00Z' })], [])).toEqual(NADA)
  })
  it('una fila anulada se vuelve a dar de alta, salvo que tenga un NO ENTREGAR sin confirmar', () => {
    const anulada = filaLista({ anulado_at: '2026-12-28T10:00:00Z', anulado_motivo: 'arrepentimiento' })
    expect(sync([sinEtiqueta()], [anulada]).altas).toHaveLength(1)
    expect(sync([sinEtiqueta()], [{ ...anulada, preparado_at: '2026-12-28T09:00:00Z' }]).altas).toEqual([])
    expect(sync([sinEtiqueta()], [{ ...anulada, preparado_at: '2026-12-28T09:00:00Z', aviso_visto_at: '2026-12-28T11:00:00Z' }]).altas).toHaveLength(1)
  })
  it('una etiqueta generada por fuera se importa: en una fila sin etiqueta o sin fila', () => {
    const imp = [{ groupId: 'g1', tracking: '360000000000001', etiquetaAt: '2026-12-28T12:00:00Z' }]
    expect(sync([raw()], [filaLista()])).toEqual({ ...NADA, importar: imp })
    const r = sync([raw()], [])
    expect([r.altas.map(a => a.groupId), r.importar]).toEqual([['g1'], imp])
  })
  it('una etiqueta anterior al arranque del portal no se importa', () => {
    expect(sync([raw({ acceptedAt: '2026-12-24T12:00:00Z' })], [])).toEqual(NADA)
  })
  it('con seguimiento y sin PDF guardado se vuelve a pedir el PDF', () => {
    expect(sync([raw()], [fila({ etiqueta_path: null })]).importar).toHaveLength(1)
  })
  it('sin etiqueta: cancelado o con arrepentimiento se anula; que GoMarket ya tenga etiqueta no', () => {
    expect(sync([sinEtiqueta({ orderStatus: 'cancelled' })], [filaLista()]).anular).toEqual([{ groupId: 'g1', motivo: 'cancelado', estabaTildado: false }])
    expect(sync([sinEtiqueta({ withdrawalRequestedAt: '2026-12-28T13:30:00Z' })], [filaLista()]).anular[0].motivo).toBe('arrepentimiento')
    expect(sync([raw()], [filaLista()]).anular).toEqual([])
  })
  it('recién etiquetado con la réplica atrasada no se anula dentro de la gracia, y sí después', () => {
    expect(sync([sinEtiqueta()], [fila({ etiqueta_cargada_at: '2026-12-28T14:50:00Z' })]).anular).toEqual([])
    expect(sync([sinEtiqueta()], [fila({ etiqueta_cargada_at: '2026-12-28T14:40:00Z' })]).anular).toEqual([{ groupId: 'g1', motivo: 'etiqueta_regenerada', estabaTildado: false, confirmar: true }])
    // Con otra etiqueta en GoMarket no hay nada que confirmar
    expect(sync([raw({ tracking: '360000000000099' })], [fila({ etiqueta_cargada_at: '2026-12-28T14:40:00Z' })]).anular[0].confirmar).toBeUndefined()
  })
  it('«requiere atención» traba la fila una sola vez y se destraba cuando GoMarket lo resuelve', () => {
    const atencion = sinEtiqueta({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', attentionReason: 'Falta el peso.' })
    expect(sync([atencion], [filaLista()]).trabar).toEqual([{ groupId: 'g1', motivo: 'Falta el peso.' }])
    const trabada = filaLista({ trabado_at: '2026-12-28T12:00:00Z', trabado_motivo: 'Falta el peso.', trabado_origen: 'atencion' })
    expect(sync([atencion], [trabada]).trabar).toEqual([])
    expect(sync([sinEtiqueta()], [trabada]).destrabar).toEqual(['g1'])
    expect(sync([sinEtiqueta()], [{ ...trabada, trabado_origen: 'generar' }]).destrabar).toEqual([])
    expect(sync([atencion], []).trabar).toHaveLength(1)   // alta y trabado en la misma pasada
  })
  it('un «generando» colgado más de 10 minutos se manda a revisar', () => {
    expect(sync([sinEtiqueta()], [filaLista({ generando_at: '2026-12-28T14:40:00Z' })]).revisarGenerando).toEqual(['g1'])
    expect(sync([sinEtiqueta()], [filaLista({ generando_at: '2026-12-28T14:55:00Z' })]).revisarGenerando).toEqual([])
  })
})

describe('tablero con pedidos sin etiqueta', () => {
  it('cuenta como recibido y pendiente lo que todavía no tiene etiqueta; no lo trabado ni lo avisado por error', () => {
    const t = tableroDeposito([
      filaLista({ group_id: 'a', corte: '2026-12-28' }),
      filaLista({ group_id: 'b', corte: '2026-12-28', trabado_at: '2026-12-28T13:00:00Z' }),
      fila({ group_id: 'c', corte: '2026-12-28', error_etiqueta_at: '2026-12-28T13:00:00Z' }),
      filaLista({ group_id: 'd', corte: '2026-12-24' }),
    ], AHORA)
    expect(t.hoy).toMatchObject({ recibidos: 3, pendientes: 1, anteriores: 1 })
    expect(t.erroresMes).toBe(1)
  })
  it('el tiempo se mide desde que el pedido quedó listo, no desde la etiqueta', () => {
    const t = tableroDeposito([fila({ listo_at: '2026-12-28T11:00:00Z', etiqueta_cargada_at: '2026-12-28T14:00:00Z', preparado_at: '2026-12-28T14:30:00Z' })], AHORA)
    expect(t.medianaHorasSemana).toBe(3.5)
  })
})

describe('qué hacer con la respuesta de GOcelular', () => {
  const e = (status: number, code: string, mensaje = '') => ({ ok: false as const, status, code, mensaje })
  it('al generar', () => {
    expect(clasificarPost(e(409, 'no_generable'))).toBe('trabado')
    expect(clasificarPost(e(409, 'requiere_atencion'))).toBe('trabado')
    expect(clasificarPost(e(503, 'reintentar', 'Andreani no responde'))).toBe('reintentar')
    expect(clasificarPost(e(503, 'reintentar', 'la orden está en requires_attention'))).toBe('trabado')
    expect(clasificarPost(e(503, 'reintentar', 'orden cancelada'))).toBe('trabado')
    expect(clasificarPost(e(500, 'internal_error'))).toBe('consultar')
    // Un corte intermedio no dice si el envío se creó: nunca se trata como «no salió»
    expect(clasificarPost(e(502, 'http_502'))).toBe('consultar')
    expect(clasificarPost(e(504, 'http_504'))).toBe('consultar')
    expect(clasificarPost(e(503, 'http_503'))).toBe('consultar')
    expect(clasificarPost(e(404, 'http_404'))).toBe('consultar')
    expect(clasificarPost(e(403, 'http_403'))).toBe('error')
    expect(clasificarPost(e(0, 'sin_respuesta'))).toBe('consultar')
    expect(clasificarPost(e(200, 'respuesta_invalida'))).toBe('consultar')
    expect(clasificarPost(e(401, 'unauthorized'))).toBe('error')
    expect(clasificarPost(e(0, 'secret_no_configurado'))).toBe('error')
  })
  it('al consultar el PDF después de un POST sin respuesta', () => {
    expect(clasificarGet({ ok: true })).toBe('creada')
    expect(clasificarGet(e(409, 'etiquetas_separadas'))).toBe('creada')
    expect(clasificarGet(e(503, 'generando'))).toBe('generando')
    expect(clasificarGet(e(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold'))).toBe('reintentar')
    expect(clasificarGet(e(404, 'sin_etiqueta', 'grupo queued, orden fulfilling'))).toBe('reintentar')
    expect(clasificarGet(e(404, 'sin_etiqueta', 'grupo queued, orden requires_attention'))).toBe('trabado')
    expect(clasificarGet(e(404, 'sin_etiqueta', 'grupo send_ambiguous'))).toBe('trabado')
    expect(clasificarGet(e(404, 'not_found'))).toBe('trabado')
    expect(clasificarGet(e(502, 'andreani_error'))).toBe('generando')   // no se sabe: se vuelve a consultar
    expect(clasificarGet(e(0, 'sin_respuesta'))).toBe('generando')
  })
})

describe('sincronización: correcciones de la revisión', () => {
  const sync = (ps: PedidoLocalRaw[], fs: FilaPreparacion[]) => cambiosDeSincronizacion(pedidos(ps), fs, AHORA, DESDE)
  it('recién etiquetado, un estado intermedio de GoMarket no lo anula; una cancelación sí', () => {
    const reciente = fila({ etiqueta_cargada_at: '2026-12-28T14:50:00Z', preparado_at: '2026-12-28T14:55:00Z' })
    expect(sync([sinEtiqueta({ groupStatus: 'accepted' })], [reciente]).anular).toEqual([])       // salió de la cola y todavía sin seguimiento
    expect(sync([sinEtiqueta({ orderStatus: 'cancelled' })], [reciente]).anular[0].motivo).toBe('cancelado')
    expect(sync([sinEtiqueta({ groupStatus: 'accepted' })], [{ ...reciente, etiqueta_cargada_at: '2026-12-28T14:00:00Z' }]).anular[0].motivo).toBe('arrepentimiento')
  })
  it('una fila sin etiqueta cuyo pedido dejó de ser de Genesio se cierra', () => {
    const mixto = sinEtiqueta({ items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }, { sku: 'GO-9', titulo: 'Funda', cantidad: 1 }] })
    expect(sync([mixto], [filaLista()]).anular).toEqual([{ groupId: 'g1', motivo: 'ya_no_corresponde', estabaTildado: false }])
    expect(sync([sinEtiqueta({ items: [{ sku: 'GO-9', titulo: 'Funda', cantidad: 1 }] })], [filaLista()]).anular[0].motivo).toBe('ya_no_corresponde')
    // Una fila con etiqueta no se cierra por esto, ni una que la réplica no trajo
    expect(sync([], [filaLista()]).anular).toEqual([])
  })
  it('importa primero lo que todavía no tiene seguimiento; lo que solo espera el PDF va después', () => {
    const r = sync([raw(), raw({ groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002' })], [fila({ etiqueta_path: null }), filaLista({ group_id: 'g2', order_number: 'GM-2' })])
    expect(r.importar.map(i => i.groupId)).toEqual(['g2', 'g1'])
  })
})

describe('portal: pedidos que salen en dos cajas (aires split)', () => {
  const split = [{ sku: 'GEN-1', titulo: 'Aire split', cantidad: 1, dosCajas: true }]
  it('antes de generar ya avisa que lleva 2 cajas', () => {
    const p = armarPortal(pedidos([sinEtiqueta({ items: split })]), [filaLista()], 'u1', AHORA).paraPreparar[0]
    expect([p.cajas, p.trackingCaja2]).toEqual([2, null])
  })
  it('con la etiqueta generada muestra el seguimiento de cada caja', () => {
    const p = armarPortal(pedidos([raw({ items: split, trackingsCajas: ['360000000000001', '360000000000002'] })]), [fila()], 'u1', AHORA).paraPreparar[0]
    expect([p.cajas, p.tracking, p.trackingCaja2]).toEqual([2, '360000000000001', '360000000000002'])
  })
  it('un aire etiquetado antes de cargarle la segunda caja tiene una sola etiqueta: no se anuncia como de dos', () => {
    const p = armarPortal(pedidos([raw({ items: split })]), [fila()], 'u1', AHORA).paraPreparar[0]
    expect([p.cajas, p.trackingCaja2]).toEqual([1, null])
  })
  it('un pedido común lleva una sola', () => {
    expect(armarPortal(pedidos([raw()]), [fila()], 'u1', AHORA).paraPreparar[0]).toMatchObject({ cajas: 1, trackingCaja2: null })
  })
})

describe('avisos de NO ENTREGAR para la pestaña de arrepentimientos', () => {
  const fila = (o: Record<string, unknown>) => ({ group_id: 'g1', order_number: 'GM-1', anulado_at: '2026-12-30T12:00:00Z', preparado_at: '2026-12-29T14:00:00Z', aviso_visto_at: null, ...o })
  it('un preparado que quedó sin efecto y nadie confirmó sale como sin confirmar', () => {
    expect(avisosNoEntregar([fila({})], [])).toEqual({ 'GM-1': { apartadoAt: null, apartadoPor: null } })
  })
  it('cuando Genesio confirma, dice cuándo y quién', () => {
    const r = avisosNoEntregar([fila({ aviso_visto_at: '2026-12-30T15:00:00Z' })], [{ group_id: 'g1', nombre: 'Lucía', creado_at: '2026-12-30T15:00:00Z' }])
    expect(r).toEqual({ 'GM-1': { apartadoAt: '2026-12-30T15:00:00Z', apartadoPor: 'Lucía' } })
  })
  it('no avisa por pedidos que no estaban preparados ni por filas vigentes', () => {
    expect(avisosNoEntregar([fila({ preparado_at: null }), fila({ group_id: 'g2', order_number: 'GM-2', anulado_at: null })], [])).toEqual({})
  })
  it('con varias confirmaciones del mismo pedido toma la última', () => {
    const r = avisosNoEntregar([fila({ aviso_visto_at: '2026-12-30T15:00:00Z' })], [
      { group_id: 'g1', nombre: 'Marcos', creado_at: '2026-12-27T10:00:00Z' }, { group_id: 'g1', nombre: 'Lucía', creado_at: '2026-12-30T15:00:00Z' }])
    expect(r['GM-1'].apartadoPor).toBe('Lucía')
  })
})
