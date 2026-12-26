// Despachos del «Depósito local» de GoMarket, que hoy sale de dos lugares
// físicos: el depósito de Go y el de Genesio Hogar (proveedor externo).
// GoMarket no los distingue: acá se deduce el depósito por las compras.
// A la vista hay solo dos estados: «a preparar» (liberado y sin etiqueta) y
// «preparado» (ya tiene etiqueta). Lo que todavía no se liberó no se muestra.
// Lógica pura: sin acceso a datos ni a "hoy".
// Diseño: docs/superpowers/specs/2026-12-24-warehouses-locales-design.md

export type DepositoLocal = 'go' | 'genesio' | 'mixto'
/** `no_listo` (sin liberar, o con arrepentimiento sin resolver) y `cancelado` nunca se muestran */
export type EstadoLocal = 'a_preparar' | 'preparado' | 'no_listo' | 'cancelado'
export type EstadoVisible = 'a_preparar' | 'preparado'
export type FiltroDeposito = 'todos' | 'go' | 'genesio'

export const LABEL_DEPOSITO: Record<DepositoLocal, string> = { go: 'Go', genesio: 'Genesio', mixto: 'Mixto' }
export const LABEL_ESTADO: Record<EstadoLocal, string> = {
  a_preparar: 'A preparar', preparado: 'Preparado', no_listo: 'Sin liberar', cancelado: 'Cancelado',
}
export const ESTADOS_VISIBLES: EstadoVisible[] = ['a_preparar', 'preparado']

export interface ItemLocalRaw { sku: string | null; titulo: string; cantidad: number }

export type OrigenLocal = 'gomarket' | 'gocelular'
export const LABEL_ORIGEN: Record<OrigenLocal, string> = { gomarket: 'GoMarket', gocelular: 'GOcelular' }

export interface PedidoLocalRaw {
  groupId: string; orderNumber: string
  orderStatus: string; attentionPreviousStatus: string | null
  groupStatus: string
  clienteNombre: string | null; deliveryType: string | null   // 'home' | 'branch'
  paidAt: string; holdReleasedAt: string | null
  /** Fin de la espera de 15 hs por arrepentimiento (GoMarket) */
  holdUntil?: string | null
  tracking: string | null
  sentAt: string | null; acceptedAt: string | null; admittedAt: string | null; deliveredAt: string | null
  statusChangedAt: string | null
  /** Arrepentimiento del cliente: pedido y, si se resolvió, levantado */
  withdrawalRequestedAt?: string | null; withdrawalClearedAt?: string | null
  /** De qué negocio viene: pedido de GoMarket (por defecto) u orden de GOcelular que despacha el depósito de Go */
  origen?: OrigenLocal
  items: ItemLocalRaw[]
}

/** Lo que hace falta de una nota de pedido (flujo_config pedido_NP-…) */
export interface NotaCompra {
  id?: string
  proveedorNombre?: string
  plataforma?: string
  destino?: string
  /** Depósito local elegido en la nota (solo GoMarket con destino local). No viaja a GoMarket. */
  depositoLocal?: 'go' | 'genesio'
  gocelular?: { estado?: string }
  items?: { productoCodigo?: string; proveedorNombre?: string }[]
}

export interface ItemLocal { sku: string | null; titulo: string; cantidad: number; deposito: 'go' | 'genesio' }

export interface PedidoLocal {
  groupId: string; orderNumber: string
  deposito: DepositoLocal; estado: EstadoLocal
  /** Algún SKU está informado en los dos depósitos: no se sabe de cuál sale (no entra al portal de Genesio) */
  conflictoDeposito: boolean
  /** Tilde del operador de Genesio en su portal (null si no lo marcó) */
  preparadoGenesioAt: string | null; preparadoGenesioPor: string | null
  /** Negocio de origen; lo de GOcelular es siempre del depósito de Go */
  origen: OrigenLocal
  /** Preparado que Andreani ya retiró (o entregó): sale de la pestaña y queda solo en el historial */
  retirado: boolean
  /** Retirado y ya entregado al cliente */
  entregado: boolean
  cliente: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  items: ItemLocal[]; productos: string
  pagadoAt: string; liberadoAt: string | null
  tracking: string | null; trackingAt: string | null; despachadoAt: string | null; entregadoAt: string | null; canceladoAt: string | null
  estadoDesde: string; diasEnEstado: number
  /** Primer corte diario en que salió «a preparar» (YYYY-MM-DD); viene del historial */
  primerCorte: string | null
}

const MS_DIA = 24 * 36e5
const norm = (sku: string | null | undefined) => (sku ?? '').trim().toUpperCase()
const esGenesio = (nombre: string | undefined) => /genesio/i.test(nombre ?? '')

/** Depósito de una nota local: el elegido, o por defecto Genesio si el proveedor es Genesio. */
export function depositoLocalDe(n: { depositoLocal?: 'go' | 'genesio'; proveedorNombre?: string }): 'go' | 'genesio' {
  return n.depositoLocal ?? (esGenesio(n.proveedorNombre) ? 'genesio' : 'go')
}

const informadaGoMarket = (n: NotaCompra) => n.plataforma === 'gomarket' && n.gocelular?.estado === 'informado'
/** Depósito elegido a mano en la nota; solo vale con destino local. */
const explicito = (n: NotaCompra) => (n.destino === 'local' ? n.depositoLocal : undefined)
const skusDe = (n: NotaCompra) => (n.items ?? []).map(i => norm(i.productoCodigo)).filter(Boolean)

/**
 * SKU que salen del depósito de Genesio. Cuenta solo una nota ya informada a
 * GoMarket: una confirmada o enviada sin informar todavía no tiene stock del
 * otro lado. Manda el depósito elegido en la nota; una nota vieja sin ese dato
 * sigue la regla del proveedor.
 */
export function skusGenesio(notas: NotaCompra[]): Set<string> {
  const out = new Set<string>()
  for (const n of notas) {
    if (!informadaGoMarket(n)) continue
    const dep = explicito(n)
    for (const i of n.items ?? []) {
      const sku = norm(i.productoCodigo)
      if (!sku) continue
      if (dep ? dep === 'genesio' : esGenesio(i.proveedorNombre ?? n.proveedorNombre)) out.add(sku)
    }
  }
  return out
}

/**
 * SKU informados con depósito explícito en los dos depósitos: el stock local de
 * GoMarket es una sola bolsa por SKU, así que no se sabe de cuál sale una venta.
 */
export function skusEnConflicto(notas: NotaCompra[]): Set<string> {
  const por = { go: new Set<string>(), genesio: new Set<string>() }
  for (const n of notas) {
    const dep = informadaGoMarket(n) ? explicito(n) : undefined
    if (dep) for (const sku of skusDe(n)) por[dep].add(sku)
  }
  return new Set([...por.genesio].filter(s => por.go.has(s)))
}

/** SKU de una nota local de GoMarket que otra nota ya informó para el otro depósito. */
export function skusEnOtroDeposito(nota: NotaCompra, notas: NotaCompra[]): string[] {
  if (nota.plataforma !== 'gomarket' || nota.destino !== 'local') return []
  const mio = depositoLocalDe(nota)
  const otro = new Set(notas
    .filter(n => n.id !== nota.id && informadaGoMarket(n) && explicito(n) && explicito(n) !== mio)
    .flatMap(skusDe))
  return Array.from(new Set(skusDe(nota).filter(s => otro.has(s))))
}

function estadoDe(r: PedidoLocalRaw, ahora: number): EstadoLocal {
  if (r.orderStatus === 'cancelled' || r.groupStatus === 'cancelled') return 'cancelado'
  // Con un arrepentimiento del cliente sin resolver no se muestra, tenga o no etiqueta
  if (r.withdrawalRequestedAt && !r.withdrawalClearedAt) return 'no_listo'
  // Con etiqueta ya está preparado (la pestaña lo saca cuando Andreani lo retira)
  if (r.tracking) return 'preparado'
  // GOcelular: la orden paga («paid»).
  if (r.origen === 'gocelular') return r.orderStatus === 'paid' ? 'a_preparar' : 'no_listo'
  // GoMarket: el grupo en cola («queued») de una orden en preparación, o de una
  // orden paga que ya cumplió las 15 hs de espera. En los pedidos locales la
  // orden sigue «paid_on_hold» hasta que Yami genera la etiqueta (verificado
  // 24/12: 114 de 125 pasaron a «fulfilling» en el mismo minuto que la etiqueta).
  if (r.groupStatus !== 'queued') return 'no_listo'
  if (r.orderStatus === 'fulfilling') return 'a_preparar'
  const cumplioEspera = Boolean(r.holdReleasedAt) || (Boolean(r.holdUntil) && new Date(r.holdUntil!).getTime() <= ahora)
  return r.orderStatus === 'paid_on_hold' && cumplioEspera ? 'a_preparar' : 'no_listo'
}

function armar(
  r: PedidoLocalRaw,
  genesio: Set<string>,
  fijado: { deposito: DepositoLocal; primerCorte: string | null } | undefined,
  ahoraISO: string,
  conflicto: Set<string>,
): PedidoLocal {
  const origen: OrigenLocal = r.origen ?? 'gomarket'
  const celular = origen === 'gocelular'
  const items: ItemLocal[] = r.items.map(i => ({ ...i, deposito: !celular && genesio.has(norm(i.sku)) ? 'genesio' : 'go' }))
  const deGenesio = items.filter(i => i.deposito === 'genesio').length
  const calculado: DepositoLocal = deGenesio === 0 ? 'go' : deGenesio === items.length ? 'genesio' : 'mixto'

  const ahora = new Date(ahoraISO).getTime()
  const estado = estadoDe(r, ahora)
  const liberadoAt = r.holdReleasedAt ?? (estado === 'a_preparar' ? r.holdUntil ?? null : null)
  const trackingAt = r.tracking ? r.acceptedAt ?? r.sentAt : null
  const despachadoAt = r.tracking
    ? r.admittedAt ?? (r.groupStatus === 'in_transit' ? r.statusChangedAt : null) ?? r.deliveredAt
    : null
  const retirado = estado === 'preparado'
    && (['admitted', 'in_transit', 'delivered'].includes(r.groupStatus) || Boolean(r.admittedAt) || Boolean(r.deliveredAt))

  const estadoDesde =
    estado === 'a_preparar' ? liberadoAt ?? r.paidAt
    : estado === 'preparado' ? trackingAt ?? r.paidAt
    : estado === 'cancelado' ? r.statusChangedAt ?? r.paidAt
    : r.paidAt

  return {
    groupId: r.groupId, orderNumber: r.orderNumber,
    deposito: celular ? 'go' : fijado?.deposito ?? calculado,
    // Para un pedido ya registrado manda el depósito fijado
    conflictoDeposito: !celular && !fijado && r.items.some(i => conflicto.has(norm(i.sku))),
    preparadoGenesioAt: null, preparadoGenesioPor: null,
    estado, retirado, entregado: retirado && (r.groupStatus === 'delivered' || Boolean(r.deliveredAt)), origen,
    cliente: r.clienteNombre ?? '—',
    entrega: r.deliveryType === 'home' ? 'Domicilio' : r.deliveryType === 'branch' ? 'Sucursal' : '—',
    items,
    productos: items.map(i => `${i.cantidad}× ${i.titulo}${i.sku ? ` (${i.sku})` : ''}`).join(' · '),
    pagadoAt: r.paidAt, liberadoAt,
    tracking: r.tracking, trackingAt, despachadoAt,
    entregadoAt: r.deliveredAt,
    canceladoAt: estado === 'cancelado' ? r.statusChangedAt : null,
    estadoDesde,
    diasEnEstado: Math.max(0, Math.floor((ahora - new Date(estadoDesde).getTime()) / MS_DIA)),
    primerCorte: fijado?.primerCorte ?? null,
  }
}

/** Arma los pedidos locales con depósito y estado; lo más viejo (estadoDesde) arriba. */
export function armarLocales(
  rows: PedidoLocalRaw[],
  genesio: Set<string>,
  fijados: Map<string, { deposito: DepositoLocal; primerCorte: string | null }>,
  ahoraISO: string,
  conflicto: Set<string> = new Set(),
): PedidoLocal[] {
  return rows
    .map(r => armar(r, genesio, fijados.get(r.groupId), ahoraISO, conflicto))
    .sort((a, b) => new Date(a.estadoDesde).getTime() - new Date(b.estadoDesde).getTime())
}

export interface TildeGenesio { group_id: string; preparado_at: string | null; preparado_nombre: string | null }

/** Suma a cada pedido el tilde «preparado» que marcó el operador de Genesio en su portal. */
export function conPreparacion(pedidos: PedidoLocal[], tildes: TildeGenesio[]): PedidoLocal[] {
  const por = new Map(tildes.filter(t => t.preparado_at).map(t => [t.group_id, t]))
  return pedidos.map(p => {
    const t = por.get(p.groupId)
    return t ? { ...p, preparadoGenesioAt: t.preparado_at, preparadoGenesioPor: t.preparado_nombre } : p
  })
}

/** Un mixto pertenece a los dos depósitos */
export function enDeposito(p: PedidoLocal, d: 'go' | 'genesio'): boolean {
  return p.deposito === d || p.deposito === 'mixto'
}

/** Pedidos de la pestaña: a preparar, o preparados que siguen en el depósito (lo que Andreani ya retiró no se muestra). */
export function filtrarLocales(pedidos: PedidoLocal[], f: { deposito: FiltroDeposito; estado: EstadoVisible }): PedidoLocal[] {
  return pedidos.filter(p =>
    p.estado === f.estado
    && !p.retirado
    && (f.deposito === 'todos' || enDeposito(p, f.deposito)))
}

/** Cantidades de cada chip; coinciden con lo que devuelve filtrarLocales. */
export function contarLocales(pedidos: PedidoLocal[]): Record<FiltroDeposito, Record<EstadoVisible, number>> {
  const fila = (deposito: FiltroDeposito) => Object.fromEntries(
    ESTADOS_VISIBLES.map(estado => [estado, filtrarLocales(pedidos, { deposito, estado }).length]),
  ) as Record<EstadoVisible, number>
  return { todos: fila('todos'), go: fila('go'), genesio: fila('genesio') }
}

export const DIAS_ENTREGADOS = 30
export interface ResumenLocales { a_preparar: number; preparado: number; /** De los preparados, los que Genesio ya tildó */ preparado_genesio: number; en_viaje: number; entregado: number }

/** Las tarjetas: lo pendiente hoy, lo que está en viaje y lo entregado en los últimos 30 días. */
export function resumenLocales(pedidos: PedidoLocal[], deposito: FiltroDeposito, ahoraISO: string): ResumenLocales {
  const desde = new Date(ahoraISO).getTime() - DIAS_ENTREGADOS * MS_DIA
  const r: ResumenLocales = { a_preparar: 0, preparado: 0, preparado_genesio: 0, en_viaje: 0, entregado: 0 }
  for (const p of pedidos) {
    if (deposito !== 'todos' && !enDeposito(p, deposito)) continue
    if (p.estado === 'a_preparar') r.a_preparar++
    else if (p.estado !== 'preparado') continue
    else if (!p.retirado) { r.preparado++; if (p.preparadoGenesioAt) r.preparado_genesio++ }
    else if (!p.entregado) r.en_viaje++
    else if (new Date(p.entregadoAt ?? p.estadoDesde).getTime() >= desde) r.entregado++
  }
  return r
}

/** Texto para pegarle a Genesio: una línea por pedido. */
export function textoParaCopiar(pedidos: PedidoLocal[]): string {
  return pedidos.map(p => [p.orderNumber, p.productos, p.cliente, p.tracking ?? 'sin tracking'].join(' · ')).join('\n')
}

// ---------------------------------------------------------------------------
// Corte diario: la lista que recibe Yami a las 0 hs
// ---------------------------------------------------------------------------

export interface BloqueDeposito {
  /** A preparar que ya habían salido en un corte anterior */
  anteriores: PedidoLocal[]
  /** A preparar que entran por primera vez en este corte */
  delDia: PedidoLocal[]
}

export interface CorteArmado {
  fecha: string
  go: BloqueDeposito
  genesio: BloqueDeposito
  /** Pedidos únicos a preparar (un mixto cuenta una vez) */
  aPreparar: number
  conteo: Record<string, number>
}

function bloque(pedidos: PedidoLocal[], d: 'go' | 'genesio', fecha: string): BloqueDeposito {
  const aPreparar = pedidos.filter(p => p.estado === 'a_preparar' && enDeposito(p, d))
  const anterior = (p: PedidoLocal) => p.primerCorte !== null && p.primerCorte < fecha
  return { anteriores: aPreparar.filter(anterior), delDia: aPreparar.filter(p => !anterior(p)) }
}

/** Reparte lo que hay que preparar en los bloques de la tarea del día `fecha` (YYYY-MM-DD). */
export function armarCorte(pedidos: PedidoLocal[], fecha: string): CorteArmado {
  const go = bloque(pedidos, 'go', fecha)
  const genesio = bloque(pedidos, 'genesio', fecha)
  return {
    fecha, go, genesio,
    aPreparar: pedidos.filter(p => p.estado === 'a_preparar').length,
    conteo: {
      go_anteriores: go.anteriores.length, go_del_dia: go.delDia.length,
      genesio_anteriores: genesio.anteriores.length, genesio_del_dia: genesio.delDia.length,
    },
  }
}

const AR = 'America/Argentina/Buenos_Aires'
const diaMes = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit' })
// El detalle separa columnas con « | »: un dato no puede traerlo
const dato = (v: string) => v.replace(/\s*\|\s*/g, ' / ').trim() || '—'

function tabla(encabezado: string[], filas: string[][]): string[] {
  if (filas.length === 0) return ['Nada']
  return [encabezado.join(' | '), ...filas.map((f, i) => `${i + 1}. ${f.map(dato).join(' | ')}`)]
}

/**
 * Tarea del Backlog de Operaciones con lo que hay que preparar hoy, y nada
 * más. Texto plano con tablas « | » (las entiende partirDetalle y salen igual
 * en el mail). null si no hay nada a preparar: ese día no se molesta a Yami.
 */
export function tareaDespachos(c: CorteArmado): { titulo: string; detalle: string; prioridad: 'durante_dia' } | null {
  if (c.aPreparar === 0) return null
  const cuantos = (b: BloqueDeposito) => b.anteriores.length + b.delDia.length

  const seccion = (nombre: string, b: BloqueDeposito, nota: string) => [
    `DEPÓSITO ${nombre} — ${cuantos(b)} a preparar${nota}`,
    '',
    `Pendientes de fechas anteriores (${b.anteriores.length})`,
    ...tabla(['Pedido', 'Origen', 'Pagado', 'Días', 'Productos', 'Cliente', 'Entrega'],
      b.anteriores.map(p => [p.orderNumber, LABEL_ORIGEN[p.origen], diaMes(p.pagadoAt), String(p.diasEnEstado), p.productos, p.cliente, p.entrega])),
    '',
    `Preparación del día (${b.delDia.length})`,
    ...tabla(['Pedido', 'Origen', 'Pagado', 'Productos', 'Cliente', 'Entrega'],
      b.delDia.map(p => [p.orderNumber, LABEL_ORIGEN[p.origen], diaMes(p.pagadoAt), p.productos, p.cliente, p.entrega])),
    '',
  ]

  const [, mes, dia] = c.fecha.split('-')
  return {
    titulo: `Despachos locales del ${dia}/${mes}: ${c.aPreparar} a preparar (Go ${cuantos(c.go)} · Genesio ${cuantos(c.genesio)})`,
    prioridad: 'durante_dia',
    detalle: [
      'Descartá los mails de despachos de días anteriores: todos los pedidos a preparar están en este.',
      '',
      ...seccion('GO', c.go, ''),
      ...seccion('GENESIO', c.genesio, ' (generá la etiqueta y subila en Etiquetas de Genesio)'),
    ].join('\n').trim(),
  }
}
