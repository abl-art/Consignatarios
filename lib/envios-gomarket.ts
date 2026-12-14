// Lógica pura de etapas de despacho de pedidos GOmarket (sección Envíos).
// Recibe filas crudas ya traídas de la base y arma el embudo, las marcas de
// demora y el estado de arrepentimiento. Sin acceso a datos ni a "hoy": el
// instante de referencia llega por parámetro.

import { horasHabilesEntre, HORAS_DEMORA_PREPARACION } from '@/lib/demoras-preparacion'
import { UMBRAL_DIAS } from '@/lib/demoras'

export type EtapaGomarket =
  | 'en_espera' | 'en_cola' | 'aceptado' | 'picking' | 'expedido'
  | 'en_transito' | 'entregado' | 'cancelado' | 'otro'

/** Las 7 etapas del embudo, en orden de avance. */
export const ETAPAS_EMBUDO: EtapaGomarket[] = [
  'en_espera', 'en_cola', 'aceptado', 'picking', 'expedido', 'en_transito', 'entregado',
]

export const LABEL_ETAPA: Record<EtapaGomarket, string> = {
  en_espera: 'En espera',
  en_cola: 'En cola',
  aceptado: 'Aceptado',
  picking: 'Picking',
  expedido: 'Expedido',
  en_transito: 'En tránsito',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
  otro: 'Otro',
}

export interface PedidoGomarketRaw {
  orderNumber: string; orderStatus: string; attentionPreviousStatus: string | null
  attentionReason: string | null
  clienteNombre: string | null; clienteDni: string | null
  deliveryType: string | null            // 'home' | 'branch'
  paidAt: string; holdReleasedAt: string | null
  gocuotasOrderId: string | null
  withdrawalRequestedAt: string | null; withdrawalClearedAt: string | null
  groupId: string | null; groupStatus: string | null; resendCount: number
  deposito: string | null                // commerce_inventory_locations.kind: 'andreani_wh' | 'local'
  ordenWh: string | null; tracking: string | null
  sentAt: string | null; acceptedAt: string | null; pickingAt: string | null
  expedidoAt: string | null; admittedAt: string | null; deliveredAt: string | null
  statusChangedAt: string | null         // commerce_fulfillment_groups.status_changed_at
  productos: string | null               // "2× JBL Go 5 · 1× Funda"
  items: { titulo: string; cantidad: number }[]
}

export interface PedidoGomarket {
  orderNumber: string; groupId: string | null
  cliente: string; dni: string | null
  productos: string; entrega: 'Domicilio' | 'Sucursal' | '—'
  deposito: 'Andreani' | 'Local' | '—'
  etapa: EtapaGomarket; estadoCrudo: string | null
  etapaDesde: string                     // ISO del hito que abrió la etapa
  tracking: string | null; ordenWh: string | null; reenvios: number
  requiereAtencion: boolean; razonAtencion: string | null
  demoraPreparacion: boolean; horasHabilesPreparacion: number
  demoraEntrega: boolean; diasEnViaje: number
  arrepentimiento: 'pendiente' | 'resuelto' | null
  /** Cuándo pidió el arrepentimiento el cliente (null si no pidió). */
  arrepPedidoAt: string | null
  /** Cuándo quedó resuelto en GOmarket (levantado o cancelado); null si sigue pendiente o no hay fecha. */
  arrepResueltoAt: string | null
  /** Cómo se resolvió en GOmarket: orden cancelada o pedido de arrepentimiento levantado. */
  arrepResolucion: 'cancelado' | 'levantado' | null
  paidAt: string; gocuotasOrderId: string | null
}

const MS_DIA = 24 * 36e5

/** Etapa de despacho según estado de la orden y del grupo; precedencia de arriba hacia abajo. */
export function etapaDe(r: PedidoGomarketRaw): EtapaGomarket {
  if (r.orderStatus === 'cancelled' || r.groupStatus === 'cancelled') return 'cancelado'
  if (r.deliveredAt || r.groupStatus === 'delivered') return 'entregado'
  if (r.admittedAt) return 'en_transito'
  if (r.expedidoAt) return 'expedido'
  if (r.groupStatus === 'in_transit') return 'en_transito'
  if (r.groupStatus === 'picking') return 'picking'
  if (r.groupStatus === 'accepted') return 'aceptado'
  if (r.groupStatus === null || r.groupStatus === 'queued') {
    const enHold = r.orderStatus === 'paid_on_hold' || r.attentionPreviousStatus === 'paid_on_hold'
    return enHold && r.holdReleasedAt === null ? 'en_espera' : 'en_cola'
  }
  return 'otro'
}

/**
 * Instante estimado en que el grupo salió del depósito. En GOmarket
 * commerce_fulfillment_attempts.expedido_at nunca llega (0 de 51 expedidos al
 * 11/12/2026) y admitted_at casi tampoco; para un grupo in_transit el momento
 * del último cambio de estado es cuando salió. Solo aplica a in_transit o
 * delivered; en cualquier otro estado devuelve lo que haya (normalmente null).
 */
export function expedidoEstimadoDe(r: PedidoGomarketRaw): string | null {
  const directo = r.expedidoAt ?? r.admittedAt
  if (r.groupStatus !== 'in_transit' && r.groupStatus !== 'delivered') return directo
  return directo
    ?? (r.groupStatus === 'in_transit' ? r.statusChangedAt : null)
    ?? r.pickingAt
    ?? r.deliveredAt
}

/** Timestamp del hito que abrió la etapa (con respaldo en paidAt si falta). */
function etapaDesdeDe(r: PedidoGomarketRaw, etapa: EtapaGomarket): string {
  switch (etapa) {
    case 'en_espera': return r.paidAt
    case 'en_cola': return r.holdReleasedAt ?? r.paidAt
    case 'aceptado': return r.acceptedAt ?? r.sentAt ?? r.holdReleasedAt ?? r.paidAt
    case 'picking': return r.pickingAt ?? r.acceptedAt ?? r.holdReleasedAt ?? r.paidAt
    case 'expedido': return expedidoEstimadoDe(r) ?? r.paidAt
    case 'en_transito': return r.admittedAt ?? expedidoEstimadoDe(r) ?? r.paidAt
    case 'entregado': return r.deliveredAt ?? expedidoEstimadoDe(r) ?? r.paidAt
    default: return r.holdReleasedAt ?? r.paidAt
  }
}

function productosDe(r: PedidoGomarketRaw): string {
  if (r.productos) return r.productos
  return r.items.map(i => `${i.cantidad}× ${i.titulo}`).join(' · ')
}

function armarPedido(r: PedidoGomarketRaw, ahoraISO: string): PedidoGomarket {
  const etapa = etapaDe(r)
  const etapaDesde = etapaDesdeDe(r, etapa)

  const horasHabilesPreparacion = etapa === 'en_cola' || etapa === 'aceptado'
    ? horasHabilesEntre(etapaDesde, ahoraISO)
    : 0
  const demoraPreparacion = horasHabilesPreparacion >= HORAS_DEMORA_PREPARACION

  const salidaISO = expedidoEstimadoDe(r)
  const enViaje = (etapa === 'expedido' || etapa === 'en_transito') && salidaISO !== null
  const diasEnViaje = enViaje
    ? Math.max(0, Math.floor((new Date(ahoraISO).getTime() - new Date(salidaISO).getTime()) / MS_DIA))
    : 0
  const demoraEntrega = enViaje && diasEnViaje > UMBRAL_DIAS

  const arrepentimiento: PedidoGomarket['arrepentimiento'] = !r.withdrawalRequestedAt
    ? null
    : r.withdrawalClearedAt || etapa === 'cancelado' ? 'resuelto' : 'pendiente'
  // Cancelado manda sobre levantado: es lo que cierra el caso con reembolso.
  // La fecha de la cancelación es el último cambio de estado del grupo.
  const arrepResolucion: PedidoGomarket['arrepResolucion'] = arrepentimiento !== 'resuelto'
    ? null
    : etapa === 'cancelado' ? 'cancelado' : 'levantado'
  const arrepResueltoAt = arrepResolucion === 'cancelado'
    ? (r.groupStatus === 'cancelled' ? r.statusChangedAt : null) ?? r.withdrawalClearedAt
    : arrepResolucion === 'levantado' ? r.withdrawalClearedAt : null

  return {
    orderNumber: r.orderNumber,
    groupId: r.groupId,
    cliente: r.clienteNombre ?? '—',
    dni: r.clienteDni,
    productos: productosDe(r),
    entrega: r.deliveryType === 'home' ? 'Domicilio' : r.deliveryType === 'branch' ? 'Sucursal' : '—',
    deposito: r.deposito === 'andreani_wh' ? 'Andreani' : r.deposito === 'local' ? 'Local' : '—',
    etapa,
    estadoCrudo: r.groupStatus ?? r.orderStatus,
    etapaDesde,
    tracking: r.tracking,
    ordenWh: r.ordenWh,
    reenvios: r.resendCount,
    requiereAtencion: r.orderStatus === 'requires_attention',
    razonAtencion: r.attentionReason,
    demoraPreparacion,
    horasHabilesPreparacion,
    demoraEntrega,
    diasEnViaje,
    arrepentimiento,
    arrepPedidoAt: r.withdrawalRequestedAt,
    arrepResueltoAt,
    arrepResolucion,
    paidAt: r.paidAt,
    gocuotasOrderId: r.gocuotasOrderId,
  }
}

/** Arma los pedidos con etapa y marcas; lo más viejo (etapaDesde) arriba. */
export function armarPedidosGomarket(rows: PedidoGomarketRaw[], ahoraISO: string): PedidoGomarket[] {
  return rows
    .map(r => armarPedido(r, ahoraISO))
    .sort((a, b) => new Date(a.etapaDesde).getTime() - new Date(b.etapaDesde).getTime())
}

/** Cantidad de pedidos por etapa; las etapas sin pedidos quedan en 0. */
export function contarPorEtapa(pedidos: PedidoGomarket[]): Record<EtapaGomarket, number> {
  const cuenta = Object.fromEntries(
    (Object.keys(LABEL_ETAPA) as EtapaGomarket[]).map(e => [e, 0]),
  ) as Record<EtapaGomarket, number>
  for (const p of pedidos) cuenta[p.etapa]++
  return cuenta
}

/** Días tras los cuales un pedido entregado o cancelado se considera histórico. */
export const DIAS_HISTORICO = 30

/**
 * Pedidos visibles en la tabla: filtra por etapa (null = todas) y oculta, salvo
 * que se pidan los históricos, los entregados/cancelados cuyo hito (etapaDesde)
 * es de hace más de DIAS_HISTORICO días.
 */
export function filtrarPedidosGomarket(
  pedidos: PedidoGomarket[],
  { etapa, verHistoricos }: { etapa: EtapaGomarket | null; verHistoricos: boolean },
  ahoraISO: string,
): PedidoGomarket[] {
  const corte = new Date(ahoraISO).getTime() - DIAS_HISTORICO * MS_DIA
  return pedidos.filter(p => {
    if (etapa && p.etapa !== etapa) return false
    const cerrado = p.etapa === 'entregado' || p.etapa === 'cancelado'
    return verHistoricos || !cerrado || new Date(p.etapaDesde).getTime() >= corte
  })
}

export interface PedidosGomarketPorTab {
  alertas: PedidoGomarket[]
  demorasPreparacion: PedidoGomarket[]
  demoras: PedidoGomarket[]
  arrepentimientos: PedidoGomarket[]
  /** Cantidades que suman a los badges de cada pestaña. */
  pendientes: { alertas: number; demorasPreparacion: number; demoras: number; arrepentimientos: number }
}

/**
 * Qué pedidos GOmarket van en cada pestaña de Envíos. Demoras de entrega
 * excluye los tracking descartados a mano; Arrepentimientos lista también los
 * resueltos pero con los pendientes arriba (orden estable), y solo los
 * pendientes suman al badge. `gestionados` son los números de pedido ya
 * marcados como gestionados en 360: siguen en la lista pero no suman al badge.
 */
export function pedidosGomarketPorTab(
  pedidos: PedidoGomarket[],
  descartadas: Set<string>,
  gestionados: Set<string> = new Set(),
): PedidosGomarketPorTab {
  const alertas = pedidos.filter(p => p.requiereAtencion)
  const demorasPreparacion = pedidos.filter(p => p.demoraPreparacion)
  const demoras = pedidos.filter(p => p.demoraEntrega && !(p.tracking && descartadas.has(p.tracking)))
  const conArrep = pedidos.filter(p => p.arrepentimiento !== null)
  const arrepentimientos = [
    ...conArrep.filter(p => p.arrepentimiento === 'pendiente'),
    ...conArrep.filter(p => p.arrepentimiento !== 'pendiente'),
  ]
  return {
    alertas,
    demorasPreparacion,
    demoras,
    arrepentimientos,
    pendientes: {
      alertas: alertas.length,
      demorasPreparacion: demorasPreparacion.length,
      demoras: demoras.length,
      arrepentimientos: conArrep.filter(p => p.arrepentimiento === 'pendiente' && !gestionados.has(p.orderNumber)).length,
    },
  }
}
