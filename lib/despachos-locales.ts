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
  /** Solo en en_espera: el plazo ya pasó (o no tiene) y nadie la liberó */
  esperaVencida: boolean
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

function estadoDe(r: PedidoLocalRaw): EstadoLocal {
  if (r.orderStatus === 'cancelled' || r.groupStatus === 'cancelled') return 'cancelado'
  if (['admitted', 'in_transit', 'delivered'].includes(r.groupStatus) || r.admittedAt || r.deliveredAt) return 'despachado'
  if (r.tracking) return 'preparado'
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
  const enPlazo = estado === 'en_espera' && r.holdUntil !== null && new Date(r.holdUntil).getTime() > ahora

  const estadoDesde =
    estado === 'a_preparar' ? r.holdReleasedAt ?? r.paidAt
    : estado === 'preparado' ? trackingAt ?? r.paidAt
    : estado === 'despachado' ? despachadoAt ?? r.paidAt
    : estado === 'cancelado' ? r.statusChangedAt ?? r.paidAt
    : r.paidAt

  return {
    groupId: r.groupId, orderNumber: r.orderNumber,
    deposito: fijado?.deposito ?? calculado, estado,
    esperaVencida: estado === 'en_espera' && !enPlazo,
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
