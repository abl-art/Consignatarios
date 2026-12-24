// Despachos del «Depósito local» de GoMarket, que hoy sale de dos lugares
// físicos: el depósito de Go y el de Genesio Hogar (proveedor externo).
// GoMarket no los distingue: acá se deduce el depósito por las compras y el
// estado por el tracking. Lógica pura: sin acceso a datos ni a "hoy".
// Diseño: docs/superpowers/specs/2026-12-24-warehouses-locales-design.md

export type DepositoLocal = 'go' | 'genesio' | 'mixto'
export type EstadoLocal = 'a_preparar' | 'en_espera' | 'preparado' | 'despachado' | 'cancelado'
export type EstadoVisible = Exclude<EstadoLocal, 'cancelado'>
export type FiltroDeposito = 'todos' | 'go' | 'genesio'

export const LABEL_DEPOSITO: Record<DepositoLocal, string> = { go: 'Go', genesio: 'Genesio', mixto: 'Mixto' }
export const LABEL_ESTADO: Record<EstadoLocal, string> = {
  a_preparar: 'A preparar', en_espera: 'En espera', preparado: 'Preparado', despachado: 'Despachado', cancelado: 'Cancelado',
}
export const ESTADOS_VISIBLES: EstadoVisible[] = ['a_preparar', 'en_espera', 'preparado', 'despachado']

/** Un preparado se lista pedido por pedido en la tarea desde estos días con tracking */
export const DIAS_LISTAR_PREPARADO = 3
/** La pestaña muestra los despachados de estos últimos días */
export const DIAS_DESPACHADO_VISIBLE = 30

export interface ItemLocalRaw { sku: string | null; titulo: string; cantidad: number }

export interface PedidoLocalRaw {
  groupId: string; orderNumber: string
  orderStatus: string; attentionPreviousStatus: string | null
  groupStatus: string
  clienteNombre: string | null; deliveryType: string | null   // 'home' | 'branch'
  paidAt: string; holdUntil: string | null; holdReleasedAt: string | null
  tracking: string | null
  sentAt: string | null; acceptedAt: string | null; admittedAt: string | null; deliveredAt: string | null
  statusChangedAt: string | null
  /** Arrepentimiento del cliente: pedido y, si se resolvió, levantado */
  withdrawalRequestedAt?: string | null; withdrawalClearedAt?: string | null
  items: ItemLocalRaw[]
}

/** Lo que hace falta de una nota de pedido (flujo_config pedido_NP-…) */
export interface NotaCompra {
  proveedorNombre?: string
  plataforma?: string
  gocelular?: { estado?: string }
  items?: { productoCodigo?: string; proveedorNombre?: string }[]
}

export interface ItemLocal { sku: string | null; titulo: string; cantidad: number; deposito: 'go' | 'genesio' }

export interface PedidoLocal {
  groupId: string; orderNumber: string
  deposito: DepositoLocal; estado: EstadoLocal
  /** Por qué está en en_espera (null en cualquier otro estado). Un arrepentimiento sin resolver manda sobre el plazo. */
  motivoEspera: 'plazo' | 'vencida' | 'arrepentimiento' | null
  /** Solo en en_espera: el plazo ya pasó (o no tiene) y nadie la liberó */
  esperaVencida: boolean
  /** El cliente pidió el arrepentimiento y sigue sin resolverse, en cualquier estado */
  arrepPendiente: boolean
  cliente: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  items: ItemLocal[]; productos: string
  pagadoAt: string; liberadoAt: string | null
  /** Cuándo se libera: solo en en_espera dentro del plazo */
  liberaAt: string | null
  tracking: string | null; trackingAt: string | null; despachadoAt: string | null; entregadoAt: string | null; canceladoAt: string | null
  estadoDesde: string; diasEnEstado: number
  /** Primer corte diario en que salió «a preparar» (YYYY-MM-DD); viene del historial */
  primerCorte: string | null
}

const MS_DIA = 24 * 36e5
const norm = (sku: string | null | undefined) => (sku ?? '').trim().toUpperCase()
const esGenesio = (nombre: string | undefined) => /genesio/i.test(nombre ?? '')

/**
 * SKU comprados a Genesio. Cuenta solo una nota ya informada a GoMarket: una
 * confirmada o enviada sin informar todavía no tiene stock del otro lado.
 */
export function skusGenesio(notas: NotaCompra[]): Set<string> {
  const out = new Set<string>()
  for (const n of notas) {
    if (n.plataforma !== 'gomarket' || n.gocelular?.estado !== 'informado') continue
    for (const i of n.items ?? []) {
      const sku = norm(i.productoCodigo)
      if (sku && esGenesio(i.proveedorNombre ?? n.proveedorNombre)) out.add(sku)
    }
  }
  return out
}

const arrepPendienteDe = (r: PedidoLocalRaw) => Boolean(r.withdrawalRequestedAt) && !r.withdrawalClearedAt

function estadoDe(r: PedidoLocalRaw): EstadoLocal {
  if (r.orderStatus === 'cancelled' || r.groupStatus === 'cancelled') return 'cancelado'
  if (['admitted', 'in_transit', 'delivered'].includes(r.groupStatus) || r.admittedAt || r.deliveredAt) return 'despachado'
  if (r.tracking) return 'preparado'
  // Un arrepentimiento sin resolver frena la preparación aunque la orden ya esté liberada
  if (arrepPendienteDe(r)) return 'en_espera'
  const enHold = r.orderStatus === 'paid_on_hold' || r.attentionPreviousStatus === 'paid_on_hold'
  return enHold && r.holdReleasedAt === null ? 'en_espera' : 'a_preparar'
}

function armar(
  r: PedidoLocalRaw,
  genesio: Set<string>,
  fijado: { deposito: DepositoLocal; primerCorte: string | null } | undefined,
  ahoraISO: string,
): PedidoLocal {
  const items: ItemLocal[] = r.items.map(i => ({ ...i, deposito: genesio.has(norm(i.sku)) ? 'genesio' : 'go' }))
  const deGenesio = items.filter(i => i.deposito === 'genesio').length
  const calculado: DepositoLocal = deGenesio === 0 ? 'go' : deGenesio === items.length ? 'genesio' : 'mixto'

  const estado = estadoDe(r)
  const trackingAt = r.tracking ? r.acceptedAt ?? r.sentAt : null
  const despachadoAt = estado === 'despachado'
    ? r.admittedAt ?? (r.groupStatus === 'in_transit' ? r.statusChangedAt : null) ?? r.deliveredAt
    : null
  const ahora = new Date(ahoraISO).getTime()
  const arrepPendiente = estado !== 'cancelado' && arrepPendienteDe(r)
  const motivoEspera: PedidoLocal['motivoEspera'] = estado !== 'en_espera' ? null
    : arrepPendiente ? 'arrepentimiento'
    : r.holdUntil !== null && new Date(r.holdUntil).getTime() > ahora ? 'plazo' : 'vencida'
  const enPlazo = motivoEspera === 'plazo'

  const estadoDesde =
    estado === 'a_preparar' ? r.holdReleasedAt ?? r.paidAt
    : estado === 'preparado' ? trackingAt ?? r.paidAt
    : estado === 'despachado' ? despachadoAt ?? r.paidAt
    : estado === 'cancelado' ? r.statusChangedAt ?? r.paidAt
    : r.paidAt

  return {
    groupId: r.groupId, orderNumber: r.orderNumber,
    deposito: fijado?.deposito ?? calculado, estado,
    motivoEspera,
    esperaVencida: motivoEspera === 'vencida',
    arrepPendiente,
    cliente: r.clienteNombre ?? '—',
    entrega: r.deliveryType === 'home' ? 'Domicilio' : r.deliveryType === 'branch' ? 'Sucursal' : '—',
    items,
    productos: items.map(i => `${i.cantidad}× ${i.titulo}${i.sku ? ` (${i.sku})` : ''}`).join(' · '),
    pagadoAt: r.paidAt, liberadoAt: r.holdReleasedAt,
    liberaAt: enPlazo ? r.holdUntil : null,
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
): PedidoLocal[] {
  return rows
    .map(r => armar(r, genesio, fijados.get(r.groupId), ahoraISO))
    .sort((a, b) => new Date(a.estadoDesde).getTime() - new Date(b.estadoDesde).getTime())
}

/** Un mixto pertenece a los dos depósitos */
export function enDeposito(p: PedidoLocal, d: 'go' | 'genesio'): boolean {
  return p.deposito === d || p.deposito === 'mixto'
}

/** Pedidos de la pestaña: nunca cancelados; despachados solo los recientes. */
export function filtrarLocales(
  pedidos: PedidoLocal[],
  f: { deposito: FiltroDeposito; estado: EstadoVisible },
  ahoraISO: string,
): PedidoLocal[] {
  const corte = new Date(ahoraISO).getTime() - DIAS_DESPACHADO_VISIBLE * MS_DIA
  return pedidos.filter(p =>
    p.estado === f.estado
    && (f.deposito === 'todos' || enDeposito(p, f.deposito))
    && (p.estado !== 'despachado' || new Date(p.estadoDesde).getTime() >= corte))
}

/** Cantidades de cada chip; coinciden con lo que devuelve filtrarLocales. */
export function contarLocales(pedidos: PedidoLocal[], ahoraISO: string): Record<FiltroDeposito, Record<EstadoVisible, number>> {
  const fila = (deposito: FiltroDeposito) => Object.fromEntries(
    ESTADOS_VISIBLES.map(estado => [estado, filtrarLocales(pedidos, { deposito, estado }, ahoraISO).length]),
  ) as Record<EstadoVisible, number>
  return { todos: fila('todos'), go: fila('go'), genesio: fila('genesio') }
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
  /** En espera dentro del plazo */
  enPlazo: PedidoLocal[]
  esperaVencida: PedidoLocal[]
  /** Sin tracking y con arrepentimiento del cliente sin resolver: no preparar */
  arrepentimiento: PedidoLocal[]
  preparados: PedidoLocal[]
  /** Preparados con DIAS_LISTAR_PREPARADO o más días con tracking */
  preparadosViejos: PedidoLocal[]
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
  const mios = pedidos.filter(p => enDeposito(p, d))
  const aPreparar = mios.filter(p => p.estado === 'a_preparar')
  const espera = mios.filter(p => p.estado === 'en_espera')
  const preparados = mios.filter(p => p.estado === 'preparado')
  const anterior = (p: PedidoLocal) => p.primerCorte !== null && p.primerCorte < fecha
  return {
    anteriores: aPreparar.filter(anterior),
    delDia: aPreparar.filter(p => !anterior(p)),
    enPlazo: espera.filter(p => p.motivoEspera === 'plazo').sort((x, y) => new Date(x.liberaAt!).getTime() - new Date(y.liberaAt!).getTime()),
    esperaVencida: espera.filter(p => p.esperaVencida),
    arrepentimiento: espera.filter(p => p.motivoEspera === 'arrepentimiento'),
    preparados,
    preparadosViejos: preparados.filter(p => p.diasEnEstado >= DIAS_LISTAR_PREPARADO),
  }
}

/** Reparte los pedidos locales en los bloques de la tarea del día `fecha` (YYYY-MM-DD). */
export function armarCorte(pedidos: PedidoLocal[], fecha: string): CorteArmado {
  const go = bloque(pedidos, 'go', fecha)
  const genesio = bloque(pedidos, 'genesio', fecha)
  const conteo: Record<string, number> = {}
  for (const [k, b] of [['go', go], ['genesio', genesio]] as const) {
    conteo[`${k}_anteriores`] = b.anteriores.length
    conteo[`${k}_del_dia`] = b.delDia.length
    conteo[`${k}_espera`] = b.enPlazo.length
    conteo[`${k}_espera_vencida`] = b.esperaVencida.length
    conteo[`${k}_arrepentimiento`] = b.arrepentimiento.length
    conteo[`${k}_preparados`] = b.preparados.length
  }
  return { fecha, go, genesio, aPreparar: pedidos.filter(p => p.estado === 'a_preparar').length, conteo }
}

const AR = 'America/Argentina/Buenos_Aires'
const diaMes = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit' })
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { timeZone: AR, hour: '2-digit', minute: '2-digit', hour12: false })
// El detalle separa columnas con « | »: un dato no puede traerlo
const dato = (v: string) => v.replace(/\s*\|\s*/g, ' / ').trim() || '—'

function tabla(encabezado: string[], filas: string[][]): string[] {
  if (filas.length === 0) return ['Nada']
  return [encabezado.join(' | '), ...filas.map((f, i) => `${i + 1}. ${f.map(dato).join(' | ')}`)]
}

/**
 * Tarea del Backlog de Operaciones con lo que hay que preparar hoy. Texto plano
 * con tablas « | » (las entiende partirDetalle y salen igual en el mail).
 * null si no hay nada a preparar: ese día no se molesta a Yami.
 */
export function tareaDespachos(c: CorteArmado): { titulo: string; detalle: string; prioridad: 'durante_dia' } | null {
  if (c.aPreparar === 0) return null
  const cuantos = (b: BloqueDeposito) => b.anteriores.length + b.delDia.length

  const seccion = (nombre: string, b: BloqueDeposito, nota: string) => [
    `DEPÓSITO ${nombre} — ${cuantos(b)} a preparar${nota}`,
    '',
    `Pendientes de fechas anteriores (${b.anteriores.length})`,
    ...tabla(['Pedido', 'Pagado', 'Días', 'Productos', 'Cliente', 'Entrega'],
      b.anteriores.map(p => [p.orderNumber, diaMes(p.pagadoAt), String(p.diasEnEstado), p.productos, p.cliente, p.entrega])),
    '',
    `Preparación del día (${b.delDia.length})`,
    ...tabla(['Pedido', 'Pagado', 'Productos', 'Cliente', 'Entrega'],
      b.delDia.map(p => [p.orderNumber, diaMes(p.pagadoAt), p.productos, p.cliente, p.entrega])),
    '',
  ]
  const entre = (ps: PedidoLocal[], texto: (p: PedidoLocal) => string) => {
    const todos = [...new Map(ps.map(p => [p.groupId, p])).values()]
    return todos.length ? ` (${todos.map(texto).join(', ')})` : ''
  }
  const viejos = (nombre: string, b: BloqueDeposito) => b.preparadosViejos.length === 0 ? [] : [
    `${nombre}, ${DIAS_LISTAR_PREPARADO} días o más (${b.preparadosViejos.length})`,
    ...tabla(['Pedido', 'Tracking', 'Días', 'Productos'],
      b.preparadosViejos.map(p => [p.orderNumber, p.tracking ?? '—', String(p.diasEnEstado), p.productos])),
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
      ...seccion('GENESIO', c.genesio, ' (generá la etiqueta y mandásela a Genesio)'),
      // Con día y hora: a las 0 hs parte de la espera vence recién al día siguiente
      `En espera por arrepentimiento, todavía no preparar: Go ${c.go.enPlazo.length} · Genesio ${c.genesio.enPlazo.length}`
        + entre(
          [...c.go.enPlazo, ...c.genesio.enPlazo].sort((x, y) => new Date(x.liberaAt!).getTime() - new Date(y.liberaAt!).getTime()),
          p => `${p.orderNumber} se libera ${diaMes(p.liberaAt!)} ${hora(p.liberaAt!)}`,
        ),
      `Espera vencida sin liberar (revisar stock): Go ${c.go.esperaVencida.length} · Genesio ${c.genesio.esperaVencida.length}`
        + entre([...c.go.esperaVencida, ...c.genesio.esperaVencida], p => p.orderNumber),
      ...(c.go.arrepentimiento.length + c.genesio.arrepentimiento.length === 0 ? [] : [
        `Con arrepentimiento pendiente, no preparar: Go ${c.go.arrepentimiento.length} · Genesio ${c.genesio.arrepentimiento.length}`
          + entre([...c.go.arrepentimiento, ...c.genesio.arrepentimiento], p => p.orderNumber),
      ]),
      '',
      `Preparados que Andreani todavía no retiró: Go ${c.go.preparados.length} · Genesio ${c.genesio.preparados.length}`,
      ...viejos('Go', c.go),
      ...viejos('Genesio', c.genesio),
    ].join('\n').trim(),
  }
}
