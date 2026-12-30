// Despachos del «Depósito local» de GoMarket, que hoy sale de dos lugares
// físicos: el depósito de Go y el de Genesio Hogar (proveedor externo).
// GoMarket no los distingue: acá se deduce el depósito por las compras.
// El `estado` sale solo de GoMarket (a preparar = liberado y sin etiqueta;
// preparado = ya tiene etiqueta) y es el que usan el corte diario y el
// historial. La pestaña muestra la `etapa`, que para lo de Genesio suma su
// portal: a preparar → en preparación (etiqueta publicada) → preparado (tilde
// del operador) → despachado (lo ingresó Andreani). Lo sin liberar no se muestra.
// Lógica pura: sin acceso a datos ni a "hoy".
// Diseño: docs/superpowers/specs/2026-12-24-warehouses-locales-design.md

export type DepositoLocal = 'go' | 'genesio' | 'mixto'
/** `no_listo` (sin liberar, o con arrepentimiento sin resolver) y `cancelado` nunca se muestran */
export type EstadoLocal = 'a_preparar' | 'preparado' | 'no_listo' | 'cancelado'
/** Lo que muestra la pestaña. `oculto`: sin liberar o cancelado */
export type EtapaLocal = 'a_preparar' | 'en_preparacion' | 'preparado' | 'despachado' | 'entregado' | 'oculto'
export type EstadoVisible = 'a_preparar' | 'en_preparacion' | 'preparado' | 'despachado'
export const LABEL_ETAPA: Record<EstadoVisible, string> = {
  a_preparar: 'A preparar', en_preparacion: 'En preparación', preparado: 'Preparado', despachado: 'Despachado',
}
export type FiltroDeposito = 'todos' | 'go' | 'genesio'

export const LABEL_DEPOSITO: Record<DepositoLocal, string> = { go: 'Go', genesio: 'Genesio', mixto: 'Mixto' }
export const LABEL_ESTADO: Record<EstadoLocal, string> = {
  a_preparar: 'A preparar', preparado: 'Preparado', no_listo: 'Sin liberar', cancelado: 'Cancelado',
}
export const ESTADOS_VISIBLES: EstadoVisible[] = ['a_preparar', 'en_preparacion', 'preparado', 'despachado']

/** `dosCajas`: el producto se despacha en dos bultos (aire split con la segunda caja cargada en GoMarket) */
export interface ItemLocalRaw { sku: string | null; titulo: string; cantidad: number; dosCajas?: boolean }

// Solo una función pura: lib/despacho-genesio importa de acá únicamente tipos, no hay ciclo en ejecución
import { horasHabilesEntre } from '@/lib/despacho-genesio'

export type OrigenLocal = 'gomarket' | 'gocelular'
export const LABEL_ORIGEN: Record<OrigenLocal, string> = { gomarket: 'GoMarket', gocelular: 'GOcelular' }

export interface PedidoLocalRaw {
  groupId: string; orderNumber: string
  orderStatus: string; attentionPreviousStatus: string | null
  /** Motivo por el que GoMarket dejó la orden en «Requiere atención» */
  attentionReason?: string | null
  groupStatus: string
  clienteNombre: string | null; deliveryType: string | null   // 'home' | 'branch'
  paidAt: string; holdReleasedAt: string | null
  /** Fin de la espera de 15 hs por arrepentimiento (GoMarket) */
  holdUntil?: string | null
  tracking: string | null
  /** Envío en dos cajas: el seguimiento de cada una, la caja 1 primero (la 1 es `tracking`) */
  trackingsCajas?: string[] | null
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

export interface ItemLocal { sku: string | null; titulo: string; cantidad: number; deposito: 'go' | 'genesio'; dosCajas?: boolean }

export interface PedidoLocal {
  groupId: string; orderNumber: string
  deposito: DepositoLocal; estado: EstadoLocal
  /** Algún SKU está informado en los dos depósitos: no se sabe de cuál sale (no entra al portal de Genesio) */
  conflictoDeposito: boolean
  /** Tilde del operador de Genesio en su portal (null si no lo marcó) */
  preparadoGenesioAt: string | null; preparadoGenesioPor: string | null
  etapa: EtapaLocal
  /** Genesio: no se pudo generar la etiqueta desde su portal (el motivo que devolvió GoMarket) */
  trabadoGenesio: string | null
  /** Genesio avisó que generó la etiqueta por error */
  etiquetaPorError: boolean
  /** Genesio: cuándo se publicó la etiqueta en su portal y cuándo la bajó un operador */
  etiquetaPortalAt: string | null; etiquetaImpresaAt: string | null
  /** Genesio avisó que no tiene el producto (su motivo) */
  sinStockMotivo: string | null
  /** GoMarket la dejó en «Requiere atención» antes de tener etiqueta: el motivo (hay que resolverlo allá) */
  requiereAtencion: string | null
  /** Genesio lo había preparado y quedó sin efecto: falta que confirmen que lo apartaron */
  noEntregar: boolean
  /** Andreani se lo llevó sin que Genesio lo tildara */
  despachadoSinTildar: boolean
  /** Negocio de origen; lo de GOcelular es siempre del depósito de Go */
  origen: OrigenLocal
  /** Preparado que Andreani ya retiró (o entregó): sale de la pestaña y queda solo en el historial */
  retirado: boolean
  /** Retirado y ya entregado al cliente */
  entregado: boolean
  cliente: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  items: ItemLocal[]; productos: string
  pagadoAt: string; liberadoAt: string | null
  /** Bultos del envío (2 en un aire split) y el seguimiento de la segunda caja, si ya tiene etiqueta */
  cajas: number; trackingCaja2: string | null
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
  // Una orden en «Requiere atención» se trata según el estado del que venía: sigue
  // siendo nuestra para preparar, sólo que trabada (la pestaña la marca en rojo).
  if (r.groupStatus !== 'queued') return 'no_listo'
  const status = r.orderStatus === 'requires_attention' ? r.attentionPreviousStatus : r.orderStatus
  if (status === 'fulfilling') return 'a_preparar'
  const cumplioEspera = Boolean(r.holdReleasedAt) || (Boolean(r.holdUntil) && new Date(r.holdUntil!).getTime() <= ahora)
  return status === 'paid_on_hold' && cumplioEspera ? 'a_preparar' : 'no_listo'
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
    etapa: estado === 'a_preparar' ? 'a_preparar' : estado !== 'preparado' ? 'oculto' : !retirado ? 'preparado' : r.groupStatus === 'delivered' || r.deliveredAt ? 'entregado' : 'despachado',
    trabadoGenesio: null, etiquetaPorError: false, etiquetaPortalAt: null, etiquetaImpresaAt: null, sinStockMotivo: null, noEntregar: false, despachadoSinTildar: false,
    requiereAtencion: estado === 'a_preparar' && r.orderStatus === 'requires_attention' ? r.attentionReason?.trim() || 'sin motivo informado' : null,
    estado, retirado, entregado: retirado && (r.groupStatus === 'delivered' || Boolean(r.deliveredAt)), origen,
    cliente: r.clienteNombre ?? '—',
    entrega: r.deliveryType === 'home' ? 'Domicilio' : r.deliveryType === 'branch' ? 'Sucursal' : '—',
    items,
    productos: items.map(i => `${i.cantidad}× ${i.titulo}${i.sku ? ` (${i.sku})` : ''}`).join(' · '),
    pagadoAt: r.paidAt, liberadoAt,
    // Con etiqueta manda el envío real (uno anterior a cargar la segunda caja salió con una sola); sin etiqueta, el producto
    cajas: (r.tracking ? (r.trackingsCajas?.length ?? 0) > 1 : items.some(i => i.dosCajas)) ? 2 : 1,
    trackingCaja2: r.tracking ? r.trackingsCajas?.find(t => t !== r.tracking) ?? null : null,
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

/** Fila del portal de Genesio (`despachos_preparacion`), con lo que necesita la pestaña. */
export interface TildeGenesio {
  group_id: string; preparado_at: string | null; preparado_nombre: string | null
  tracking?: string | null; etiqueta_cargada_at?: string | null; etiqueta_impresa_at?: string | null
  sin_stock_at?: string | null; sin_stock_motivo?: string | null; anulado_at?: string | null; aviso_visto_at?: string | null
  trabado_at?: string | null; trabado_motivo?: string | null; error_etiqueta_at?: string | null
}

/**
 * Suma a cada pedido lo que pasó en el portal de Genesio. Con `desdeISO` (el
 * arranque del portal) además calcula la etapa de lo de Genesio: sin etiqueta
 * sigue «a preparar» (el operador la genera desde su portal), con etiqueta pasa
 * a «en preparación» y con el tilde del operador a «preparado». Lo que tiene
 * etiqueta anterior al arranque no pasó por el portal y queda como antes.
 */
export function conPreparacion(pedidos: PedidoLocal[], filas: TildeGenesio[], desdeISO: string | null = null): PedidoLocal[] {
  const por = new Map(filas.map(f => [f.group_id, f]))
  const desde = desdeISO ? new Date(desdeISO).getTime() : null
  return pedidos.map(p => {
    const f = por.get(p.groupId)
    // Vale la fila sin anular y de la etiqueta actual (si la lectura trae el tracking de la fila)
    const vigente = f && !f.anulado_at && (f.tracking === undefined || (f.tracking ?? null) === p.tracking) ? f : null
    const out: PedidoLocal = {
      ...p,
      preparadoGenesioAt: vigente?.preparado_at ?? null,
      preparadoGenesioPor: vigente?.preparado_at ? vigente.preparado_nombre : null,
      noEntregar: Boolean(f?.anulado_at && f.preparado_at && !f.aviso_visto_at),
    }
    if (desde === null || p.origen !== 'gomarket' || p.deposito !== 'genesio') return out
    const sinStock = vigente?.sin_stock_at ? vigente.sin_stock_motivo ?? 'sin motivo' : null
    if (p.estado === 'a_preparar') {
      // Todavía sin etiqueta: lo que pasó en el portal antes de generarla
      out.sinStockMotivo = sinStock
      out.trabadoGenesio = vigente?.trabado_at && !p.requiereAtencion ? vigente.trabado_motivo ?? 'sin motivo informado' : null
      return out
    }
    if (p.estado !== 'preparado' || p.trackingAt === null || new Date(p.trackingAt).getTime() < desde) return out
    // Con la etiqueta en GoMarket y todavía sin entrar al portal (la sincronización la importa) no hay fila vigente
    const conEtiqueta = vigente?.tracking ? vigente : null
    out.etiquetaPortalAt = conEtiqueta?.etiqueta_cargada_at ?? null
    out.etiquetaImpresaAt = conEtiqueta?.etiqueta_impresa_at ?? null
    out.sinStockMotivo = sinStock
    out.etiquetaPorError = Boolean(conEtiqueta?.error_etiqueta_at)
    if (p.retirado) { out.despachadoSinTildar = !vigente?.preparado_at; return out }
    out.etapa = !conEtiqueta ? 'a_preparar' : conEtiqueta.preparado_at ? 'preparado' : 'en_preparacion'
    return out
  })
}

/** Un mixto pertenece a los dos depósitos */
export function enDeposito(p: PedidoLocal, d: 'go' | 'genesio'): boolean {
  return p.deposito === d || p.deposito === 'mixto'
}

/** Pedidos de la pestaña en una etapa (lo entregado solo se cuenta en las tarjetas). */
export function filtrarLocales(pedidos: PedidoLocal[], f: { deposito: FiltroDeposito; estado: EstadoVisible }): PedidoLocal[] {
  return pedidos.filter(p =>
    p.etapa === f.estado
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
export interface ResumenLocales { a_preparar: number; en_preparacion: number; preparado: number; despachado: number; entregado: number }

/** Las tarjetas: lo pendiente hoy, lo que está en viaje y lo entregado en los últimos 30 días. */
export function resumenLocales(pedidos: PedidoLocal[], deposito: FiltroDeposito, ahoraISO: string): ResumenLocales {
  const desde = new Date(ahoraISO).getTime() - DIAS_ENTREGADOS * MS_DIA
  const r: ResumenLocales = { a_preparar: 0, en_preparacion: 0, preparado: 0, despachado: 0, entregado: 0 }
  for (const p of pedidos) {
    if (deposito !== 'todos' && !enDeposito(p, deposito)) continue
    if (p.etapa === 'oculto') continue
    if (p.etapa !== 'entregado') r[p.etapa]++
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
  /** De Genesio, que no se pueden etiquetar: «requiere atención» en GoMarket o rechazados al generar */
  genesioTrabados: PedidoLocal[]
  /** De Genesio, listos hace más de dos días hábiles y todavía sin preparar */
  genesioAtrasados: number
  conteo: Record<string, number>
}

function bloque(pedidos: PedidoLocal[], d: 'go' | 'genesio', fecha: string): BloqueDeposito {
  const aPreparar = pedidos.filter(p => p.estado === 'a_preparar' && enDeposito(p, d))
  const anterior = (p: PedidoLocal) => p.primerCorte !== null && p.primerCorte < fecha
  return { anteriores: aPreparar.filter(anterior), delDia: aPreparar.filter(p => !anterior(p)) }
}

/** Horas hábiles (lun a vie, 8 a 18) a partir de las que un pedido de Genesio sin preparar cuenta como atrasado: dos días */
export const HORAS_ATRASO_GENESIO = 20

/** Reparte lo que hay que preparar en los bloques de la tarea del día `fecha` (YYYY-MM-DD). */
export function armarCorte(pedidos: PedidoLocal[], fecha: string): CorteArmado {
  const go = bloque(pedidos, 'go', fecha)
  const genesio = bloque(pedidos, 'genesio', fecha)
  // El corte corre a las 0 hs de Argentina de `fecha`
  const alCorte = `${fecha}T03:00:00Z`
  const deGenesio = pedidos.filter(p => p.origen === 'gomarket' && p.deposito === 'genesio')
  const trabado = (p: PedidoLocal) => p.estado === 'a_preparar' && Boolean(p.requiereAtencion || p.trabadoGenesio)
  return {
    fecha, go, genesio,
    aPreparar: pedidos.filter(p => p.estado === 'a_preparar').length,
    genesioTrabados: deGenesio.filter(trabado),
    genesioAtrasados: deGenesio.filter(p => (p.etapa === 'a_preparar' || p.etapa === 'en_preparacion') && !trabado(p) && !p.sinStockMotivo && !p.etiquetaPorError
      && horasHabilesEntre(p.liberadoAt ?? p.pagadoAt, alCorte) > HORAS_ATRASO_GENESIO).length,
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
 * Tarea del Backlog de Operaciones con lo que Yami tiene que hacer hoy: preparar
 * lo del depósito de Go y mirar lo de Genesio que no fluye solo (Genesio genera
 * sus etiquetas desde su portal). Texto plano con tablas « | » (las entiende
 * partirDetalle y salen igual en el mail). null si no hay nada: ese día no se la molesta.
 */
export function tareaDespachos(c: CorteArmado): { titulo: string; detalle: string; prioridad: 'durante_dia' } | null {
  const cuantos = (b: BloqueDeposito) => b.anteriores.length + b.delDia.length
  const trabados = c.genesioTrabados.length
  if (cuantos(c.go) === 0 && trabados === 0 && c.genesioAtrasados === 0) return null
  // Un pedido que GoMarket dejó en «Requiere atención» no se puede etiquetar hasta resolverlo allá
  const corto = (motivo: string) => (motivo.match(/^.*?\.(?=\s|$)/)?.[0] ?? motivo).slice(0, 140)
  const productos = (p: PedidoLocal) => p.requiereAtencion ? `${p.productos} — TRABADO, requiere atención en GoMarket: ${corto(p.requiereAtencion)}` : p.productos
  const s = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

  const [, mes, dia] = c.fecha.split('-')
  const deGenesio = [trabados > 0 ? s(trabados, 'trabado', 'trabados') : '', c.genesioAtrasados > 0 ? s(c.genesioAtrasados, 'atrasado', 'atrasados') : ''].filter(Boolean).join(', ')
  return {
    titulo: `Despachos locales del ${dia}/${mes}: ${cuantos(c.go)} a preparar en Go${deGenesio ? ` · Genesio: ${deGenesio}` : ''}`,
    prioridad: 'durante_dia',
    detalle: [
      'Descartá los mails de despachos de días anteriores: todo lo pendiente está en este.',
      '',
      `DEPÓSITO GO — ${cuantos(c.go)} a preparar`,
      '',
      `Pendientes de fechas anteriores (${c.go.anteriores.length})`,
      ...tabla(['Pedido', 'Origen', 'Pagado', 'Días', 'Productos', 'Cliente', 'Entrega'],
        c.go.anteriores.map(p => [p.orderNumber, LABEL_ORIGEN[p.origen], diaMes(p.pagadoAt), String(p.diasEnEstado), productos(p), p.cliente, p.entrega])),
      '',
      `Preparación del día (${c.go.delDia.length})`,
      ...tabla(['Pedido', 'Origen', 'Pagado', 'Productos', 'Cliente', 'Entrega'],
        c.go.delDia.map(p => [p.orderNumber, LABEL_ORIGEN[p.origen], diaMes(p.pagadoAt), productos(p), p.cliente, p.entrega])),
      ...(deGenesio ? [
        '',
        'GENESIO — PARA MIRAR (Genesio genera sus etiquetas desde su portal: acá va solo lo que no está fluyendo)',
        ...(trabados === 0 ? [] : [
          '',
          `Trabados, no se les puede generar la etiqueta (${trabados}): hay que resolverlos en el admin de GoMarket`,
          ...tabla(['Pedido', 'Pagado', 'Productos', 'Motivo'], c.genesioTrabados.map(p => [p.orderNumber, diaMes(p.pagadoAt), p.productos, corto(p.requiereAtencion ?? p.trabadoGenesio ?? '')])),
        ]),
        ...(c.genesioAtrasados === 0 ? [] : [
          '',
          `Atrasados: ${s(c.genesioAtrasados, 'pedido listo', 'pedidos listos')} hace más de dos días hábiles sin preparar. El detalle está en Warehouses locales, depósito Genesio.`,
        ]),
      ] : []),
    ].join('\n').trim(),
  }
}
