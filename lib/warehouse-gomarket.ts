// Lógica pura del reporte de warehouse de GOmarket y su combinación con el de
// GOcelular. Sin acceso a datos ni a "hoy": el instante de referencia llega por
// parámetro (ahoraISO).

import type {
  WarehouseReport, WarehouseSnapshot, EtapaPromedio, SnapshotEtapa, ModeloCantidad,
} from '@/lib/actions/warehouse-andreani'
import {
  etapaDe, armarPedidosGomarket, expedidoEstimadoDe, type PedidoGomarketRaw,
} from '@/lib/envios-gomarket'
import { diaArt } from '@/lib/informe-diario'

export type NegocioWarehouse = 'total' | 'gocelular' | 'gomarket'

export function parseNegocioWarehouse(v: unknown): NegocioWarehouse {
  return v === 'gocelular' || v === 'gomarket' ? v : 'total'
}

const MS_HORA = 36e5
const MS_MIN = 6e4

const ms = (iso: string | null): number | null => (iso ? new Date(iso).getTime() : null)
const redondear1 = (n: number): number => Math.round(n * 10) / 10

function promedio(valores: number[]): EtapaPromedio {
  if (valores.length === 0) return { minutos: null, muestras: 0 }
  return { minutos: Math.round(valores.reduce((s, v) => s + v, 0) / valores.length), muestras: valores.length }
}

function resumen(horas: number[]): SnapshotEtapa {
  return {
    cantidad: horas.length,
    promHoras: horas.length ? redondear1(horas.reduce((s, h) => s + h, 0) / horas.length) : null,
    maxHoras: horas.length ? redondear1(Math.max(...horas)) : null,
  }
}

/** Suma cantidades por título y ordena de mayor a menor. */
function sumarModelos(lista: ModeloCantidad[]): ModeloCantidad[] {
  const porModelo = new Map<string, number>()
  for (const m of lista) porModelo.set(m.modelo, (porModelo.get(m.modelo) ?? 0) + m.cantidad)
  return [...porModelo.entries()]
    .map(([modelo, cantidad]) => ({ modelo, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || (a.modelo ?? '').localeCompare(b.modelo ?? ''))
}

function modelosDe(rows: PedidoGomarketRaw[]): ModeloCantidad[] {
  return sumarModelos(rows.flatMap(r => r.items.map(i => ({ modelo: i.titulo, cantidad: i.cantidad }))))
}

/**
 * Reporte de warehouse de GOmarket con el mismo significado que el de GOcelular.
 * Ingreso a la cola = holdReleasedAt ?? paidAt (las órdenes en espera todavía no
 * ingresaron). Expedido = expedidoEstimadoDe (expedido_at casi nunca llega).
 * Se excluyen las filas sin grupo (salvo las que esperan el hold) y las
 * canceladas, salvo para counts.cancelado.
 */
export function armarReporteWarehouseGomarket(
  rows: PedidoGomarketRaw[], desdeISO: string, hastaISO: string, ahoraISO: string,
): WarehouseReport {
  // Este reporte alimenta la pestaña Warehouse Andreani: los pedidos que salen
  // del depósito propio ('local') no son trabajo de Andreani y quedan afuera.
  // 'andreani_wh' y null (todavía sin grupo/ubicación) sí entran.
  rows = rows.filter(r => r.deposito !== 'local')

  const desde = new Date(desdeISO).getTime()
  const hasta = new Date(hastaISO).getTime()
  const ahora = new Date(ahoraISO).getTime()
  const hoy = diaArt(ahoraISO)
  const enRango = (iso: string | null): boolean => {
    const t = ms(iso)
    return t !== null && t >= desde && t < hasta
  }
  const esHoy = (iso: string | null): boolean => iso !== null && diaArt(iso) === hoy
  const difMin = (a: string | null, b: string | null): number | null => {
    const ta = ms(a), tb = ms(b)
    if (ta === null || tb === null) return null
    const d = (tb - ta) / MS_MIN
    return d >= 0 ? d : null
  }
  const horasDesde = (iso: string | null): number | null => {
    const t = ms(iso)
    return t === null ? null : (ahora - t) / MS_HORA
  }

  const counts = { enCola: 0, enviado: 0, picking: 0, expedido: 0, cancelado: 0, requiereAtencion: 0 }
  const colaAEnviado: number[] = [], enviadoAPicking: number[] = [], pickingAExpedido: number[] = []
  const colaAExpedido: number[] = [], enviadoAExpedido: number[] = []
  const colaHoras: number[] = [], pendientesHoras: number[] = []
  const enCola: PedidoGomarketRaw[] = [], pendientes: PedidoGomarketRaw[] = [], pickeadosHoy: PedidoGomarketRaw[] = []
  const serie = new Map<string, number>()
  const flujos = { ingresados: 0, enviadosWh: 0, expedidos: 0 }
  const picking = { hoy: 0, ultimaHora: 0, ultimoHaceMin: null as number | null, atascados: 0, enProceso: 0 }
  let enEspera = 0
  let ultimoPickingMs: number | null = null

  for (const r of rows) {
    const etapa = etapaDe(r)

    if (etapa === 'cancelado') {
      if (r.groupId !== null && enRango(r.statusChangedAt ?? r.holdReleasedAt ?? r.paidAt)) counts.cancelado++
      continue
    }
    if (r.orderStatus === 'requires_attention' && r.groupId !== null) {
      const [p] = armarPedidosGomarket([r], ahoraISO)
      if (enRango(p.etapaDesde)) counts.requiereAtencion++
    }
    if (etapa === 'en_espera') { enEspera++; continue }
    if (r.groupId === null) continue

    // Una orden en espera todavía no ingresó a la cola
    const ingreso = r.holdReleasedAt ?? r.paidAt
    const expedido = expedidoEstimadoDe(r)

    if (enRango(ingreso)) counts.enCola++
    if (enRango(r.sentAt)) counts.enviado++
    if (enRango(r.pickingAt)) counts.picking++
    if (enRango(expedido)) counts.expedido++

    // Promedios: la transición cuenta si su evento final cae en el período
    if (enRango(r.sentAt)) {
      const d = difMin(ingreso, r.sentAt)
      if (d !== null) colaAEnviado.push(d)
    }
    if (enRango(r.pickingAt)) {
      const d = difMin(r.sentAt, r.pickingAt)
      if (d !== null) enviadoAPicking.push(d)
    }
    if (enRango(expedido)) {
      const d3 = difMin(r.pickingAt, expedido)
      if (d3 !== null) pickingAExpedido.push(d3)
      const d4 = difMin(ingreso, expedido)
      if (d4 !== null) colaAExpedido.push(d4)
      const d5 = difMin(r.sentAt, expedido)
      if (d5 !== null) enviadoAExpedido.push(d5)
    }

    // Serie histórica completa y flujos del día
    if (expedido) {
      const dia = diaArt(expedido)
      serie.set(dia, (serie.get(dia) ?? 0) + 1)
    }
    if (esHoy(ingreso)) flujos.ingresados++
    if (esHoy(r.sentAt)) flujos.enviadosWh++
    if (esHoy(expedido)) flujos.expedidos++

    // Actividad de picking
    const tPicking = ms(r.pickingAt)
    if (tPicking !== null && tPicking <= ahora) {
      if (esHoy(r.pickingAt)) { picking.hoy++; pickeadosHoy.push(r) }
      if (tPicking > ahora - MS_HORA) picking.ultimaHora++
      if (ultimoPickingMs === null || tPicking > ultimoPickingMs) ultimoPickingMs = tPicking
    }

    // Foto viva por etapa
    if (etapa === 'en_cola') {
      enCola.push(r)
      const h = horasDesde(ingreso)
      if (h !== null) colaHoras.push(h)
    } else if (etapa === 'aceptado') {
      pendientes.push(r)
      const h = horasDesde(r.sentAt ?? r.acceptedAt ?? ingreso)
      if (h !== null) pendientesHoras.push(h)
    } else if (etapa === 'picking') {
      picking.enProceso++
      const h = horasDesde(r.pickingAt)
      if (h !== null && h > 1) picking.atascados++
    }
  }

  if (ultimoPickingMs !== null) picking.ultimoHaceMin = Math.round((ahora - ultimoPickingMs) / MS_MIN)

  return {
    snapshot: {
      // GOmarket no tiene hora límite de despacho: nunca hay vencidos
      enCola: { ...resumen(colaHoras), vencidos: 0 },
      enEspera,
      pendientesPicking: resumen(pendientesHoras),
      picking,
      hoyFlujos: flujos,
      modelos: {
        enCola: modelosDe(enCola),
        pendientesPicking: modelosDe(pendientes),
        pickeadosHoy: modelosDe(pickeadosHoy),
      },
    },
    counts,
    etapas: {
      colaAEnviado: promedio(colaAEnviado),
      enviadoAPicking: promedio(enviadoAPicking),
      pickingAExpedido: promedio(pickingAExpedido),
      colaAExpedido: promedio(colaAExpedido),
      enviadoAExpedido: promedio(enviadoAExpedido),
    },
    expedidosPorDia: [...serie.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dia, cantidad]) => ({ dia, cantidad })),
  }
}

// ── Combinación ─────────────────────────────────────────────────────────────

/** Promedio ponderado de dos valores con su peso; null si ninguno tiene datos. */
function ponderar(va: number | null, pa: number, vb: number | null, pb: number): number | null {
  const a = va !== null && pa > 0, b = vb !== null && pb > 0
  if (a && b) return (va! * pa + vb! * pb) / (pa + pb)
  if (a) return va
  if (b) return vb
  return null
}

function combinarEtapa(a: EtapaPromedio, b: EtapaPromedio): EtapaPromedio {
  const minutos = ponderar(a.minutos, a.muestras, b.minutos, b.muestras)
  return { minutos: minutos === null ? null : Math.round(minutos), muestras: a.muestras + b.muestras }
}

function combinarSnapshotEtapa(a: SnapshotEtapa, b: SnapshotEtapa): SnapshotEtapa {
  const prom = ponderar(a.promHoras, a.cantidad, b.promHoras, b.cantidad)
  const maximos = [a.maxHoras, b.maxHoras].filter((m): m is number => m !== null)
  return {
    cantidad: a.cantidad + b.cantidad,
    promHoras: prom === null ? null : redondear1(prom),
    maxHoras: maximos.length ? Math.max(...maximos) : null,
  }
}

/** Suma dos reportes de warehouse (GOcelular + GOmarket). */
export function combinarReportesWarehouse(a: WarehouseReport, b: WarehouseReport): WarehouseReport {
  const sa = a.snapshot, sb = b.snapshot
  const ultimos = [sa.picking.ultimoHaceMin, sb.picking.ultimoHaceMin].filter((m): m is number => m !== null)

  const snapshot: WarehouseSnapshot = {
    enCola: { ...combinarSnapshotEtapa(sa.enCola, sb.enCola), vencidos: sa.enCola.vencidos + sb.enCola.vencidos },
    enEspera: (sa.enEspera ?? 0) + (sb.enEspera ?? 0),
    pendientesPicking: combinarSnapshotEtapa(sa.pendientesPicking, sb.pendientesPicking),
    picking: {
      hoy: sa.picking.hoy + sb.picking.hoy,
      ultimaHora: sa.picking.ultimaHora + sb.picking.ultimaHora,
      ultimoHaceMin: ultimos.length ? Math.min(...ultimos) : null,
      atascados: sa.picking.atascados + sb.picking.atascados,
      enProceso: sa.picking.enProceso + sb.picking.enProceso,
    },
    hoyFlujos: {
      ingresados: sa.hoyFlujos.ingresados + sb.hoyFlujos.ingresados,
      enviadosWh: sa.hoyFlujos.enviadosWh + sb.hoyFlujos.enviadosWh,
      expedidos: sa.hoyFlujos.expedidos + sb.hoyFlujos.expedidos,
    },
    modelos: {
      enCola: sumarModelos([...sa.modelos.enCola, ...sb.modelos.enCola]),
      pendientesPicking: sumarModelos([...sa.modelos.pendientesPicking, ...sb.modelos.pendientesPicking]),
      pickeadosHoy: sumarModelos([...sa.modelos.pickeadosHoy, ...sb.modelos.pickeadosHoy]),
    },
  }

  const serie = new Map<string, number>()
  for (const d of [...a.expedidosPorDia, ...b.expedidosPorDia]) serie.set(d.dia, (serie.get(d.dia) ?? 0) + d.cantidad)

  return {
    snapshot,
    counts: {
      enCola: a.counts.enCola + b.counts.enCola,
      enviado: a.counts.enviado + b.counts.enviado,
      picking: a.counts.picking + b.counts.picking,
      expedido: a.counts.expedido + b.counts.expedido,
      cancelado: a.counts.cancelado + b.counts.cancelado,
      requiereAtencion: a.counts.requiereAtencion + b.counts.requiereAtencion,
    },
    etapas: {
      colaAEnviado: combinarEtapa(a.etapas.colaAEnviado, b.etapas.colaAEnviado),
      enviadoAPicking: combinarEtapa(a.etapas.enviadoAPicking, b.etapas.enviadoAPicking),
      pickingAExpedido: combinarEtapa(a.etapas.pickingAExpedido, b.etapas.pickingAExpedido),
      colaAExpedido: combinarEtapa(a.etapas.colaAExpedido, b.etapas.colaAExpedido),
      enviadoAExpedido: combinarEtapa(a.etapas.enviadoAExpedido, b.etapas.enviadoAExpedido),
    },
    expedidosPorDia: [...serie.entries()]
      .sort(([x], [y]) => x.localeCompare(y))
      .map(([dia, cantidad]) => ({ dia, cantidad })),
  }
}
