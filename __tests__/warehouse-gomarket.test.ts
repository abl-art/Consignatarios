import { describe, it, expect } from 'vitest'
import { raw } from './helpers/pedido-gomarket-raw'
import { armarReporteWarehouseGomarket, combinarReportesWarehouse, parseNegocioWarehouse } from '@/lib/warehouse-gomarket'

const AHORA = '2026-12-11T15:00:00Z'
const DESDE = '2026-12-01T03:00:00Z', HASTA = '2026-12-12T03:00:00Z'

describe('warehouse-gomarket', () => {
  it('snapshot: en espera aparte de en cola; aceptado = pendiente de picking', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ orderStatus: 'paid_on_hold', holdReleasedAt: null }),
      raw({ holdReleasedAt: '2026-12-11T13:00:00Z' }),
      raw({ groupStatus: 'accepted', sentAt: '2026-12-11T11:00:00Z', acceptedAt: '2026-12-11T11:05:00Z' }),
    ], DESDE, HASTA, AHORA)
    expect(r.snapshot.enEspera).toBe(1)
    expect(r.snapshot.enCola.cantidad).toBe(1)
    expect(r.snapshot.enCola.maxHoras).toBe(2)
    expect(r.snapshot.enCola.vencidos).toBe(0)
    expect(r.snapshot.pendientesPicking.cantidad).toBe(1)
  })
  it('counts y etapas del período', () => {
    const r = armarReporteWarehouseGomarket([raw({
      groupStatus: 'in_transit', holdReleasedAt: '2026-12-09T12:00:00Z', sentAt: '2026-12-09T13:00:00Z',
      pickingAt: '2026-12-10T13:00:00Z', expedidoAt: '2026-12-10T15:00:00Z',
      items: [{ titulo: 'JBL Go 5', cantidad: 2 }],
    })], DESDE, HASTA, AHORA)
    expect(r.counts).toMatchObject({ enCola: 1, enviado: 1, picking: 1, expedido: 1 })
    expect(r.etapas.colaAEnviado).toEqual({ minutos: 60, muestras: 1 })
    expect(r.etapas.pickingAExpedido).toEqual({ minutos: 120, muestras: 1 })
    expect(r.expedidosPorDia).toEqual([{ dia: '2026-12-10', cantidad: 1 }])
  })
  it('in_transit sin expedidoAt: expedido en el día ART de statusChangedAt', () => {
    // 02:00Z del 11/12 es 23:00 ART del 10/12
    const r = armarReporteWarehouseGomarket([raw({
      groupStatus: 'in_transit', statusChangedAt: '2026-12-11T02:00:00Z', expedidoAt: null,
    })], DESDE, HASTA, AHORA)
    expect(r.counts.expedido).toBe(1)
    expect(r.expedidosPorDia).toEqual([{ dia: '2026-12-10', cantidad: 1 }])
  })
  it('picking, flujos de hoy (día ART) y modelos', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ groupStatus: 'picking', sentAt: '2026-12-11T10:00:00Z', pickingAt: '2026-12-11T14:30:00Z', items: [{ titulo: 'A', cantidad: 1 }, { titulo: 'B', cantidad: 3 }] }),
      raw({ groupStatus: 'picking', pickingAt: '2026-12-11T12:00:00Z', items: [{ titulo: 'A', cantidad: 1 }] }),
      raw({ groupStatus: 'queued', holdReleasedAt: '2026-12-11T14:00:00Z', items: [{ titulo: 'C', cantidad: 2 }] }),
    ], DESDE, HASTA, AHORA)
    expect(r.snapshot.picking).toEqual({ hoy: 2, ultimaHora: 1, ultimoHaceMin: 30, atascados: 1, enProceso: 2 })
    expect(r.snapshot.hoyFlujos).toEqual({ ingresados: 1, enviadosWh: 1, expedidos: 0 })
    expect(r.snapshot.modelos.pickeadosHoy).toEqual([{ modelo: 'B', cantidad: 3 }, { modelo: 'A', cantidad: 2 }])
    expect(r.snapshot.modelos.enCola).toEqual([{ modelo: 'C', cantidad: 2 }])
  })
  it('cancelados solo cuentan en counts.cancelado; filas sin grupo se excluyen', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ groupStatus: 'cancelled', statusChangedAt: '2026-12-10T12:00:00Z' }),
      raw({ groupId: null, groupStatus: null }),
    ], DESDE, HASTA, AHORA)
    expect(r.counts).toMatchObject({ cancelado: 1, enCola: 0 })
    expect(r.snapshot.enCola.cantidad).toBe(0)
  })
  it('requiereAtencion cuenta órdenes requires_attention con etapaDesde en el período', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ orderStatus: 'requires_attention', groupStatus: 'accepted', acceptedAt: '2026-12-10T12:00:00Z' }),
      raw({ orderStatus: 'requires_attention', groupStatus: 'accepted', acceptedAt: '2026-11-10T12:00:00Z' }),
    ], DESDE, HASTA, AHORA)
    expect(r.counts.requiereAtencion).toBe(1)
  })
  it('requiereAtencion cuenta también las órdenes en hold (etapa en_espera) con grupo', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', holdReleasedAt: null, groupStatus: 'queued' }),
    ], DESDE, HASTA, AHORA)
    expect(r.snapshot.enEspera).toBe(1)
    expect(r.counts.requiereAtencion).toBe(1)
  })
  it('excluye el depósito propio (local) de todo el reporte; andreani_wh y null entran', () => {
    const r = armarReporteWarehouseGomarket([
      raw({ deposito: 'local', holdReleasedAt: '2026-12-11T13:00:00Z', items: [{ titulo: 'L', cantidad: 1 }] }),
      raw({ deposito: 'andreani_wh', holdReleasedAt: '2026-12-11T13:00:00Z', items: [{ titulo: 'W', cantidad: 1 }] }),
      raw({ deposito: 'local', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
      raw({ deposito: null, orderStatus: 'paid_on_hold', holdReleasedAt: null }),
    ], DESDE, HASTA, AHORA)
    expect(r.counts.enCola).toBe(1)
    expect(r.snapshot.enCola.cantidad).toBe(1)
    expect(r.snapshot.enEspera).toBe(1)
    expect(r.snapshot.modelos.enCola).toEqual([{ modelo: 'W', cantidad: 1 }])
  })
  it('combinar: suma cantidades y pondera promedios', () => {
    const a = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T13:00:00Z' })], DESDE, HASTA, AHORA) // 2 h en cola
    const b = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T11:00:00Z' }), raw({ holdReleasedAt: '2026-12-11T11:00:00Z' })], DESDE, HASTA, AHORA) // 4 h ×2
    const c = combinarReportesWarehouse(a, b)
    expect(c.snapshot.enCola.cantidad).toBe(3)
    expect(c.snapshot.enCola.maxHoras).toBe(4)
    expect(c.snapshot.enCola.promHoras).toBeCloseTo(3.3, 1)
  })
  it('combinar con un reporte GOmarket vacío deja el otro igual', () => {
    const a = armarReporteWarehouseGomarket([raw({ holdReleasedAt: '2026-12-11T13:00:00Z' })], DESDE, HASTA, AHORA)
    const vacio = armarReporteWarehouseGomarket([], DESDE, HASTA, AHORA)
    expect(combinarReportesWarehouse(a, vacio)).toEqual({ ...a, snapshot: { ...a.snapshot, enEspera: 0 } })
  })
  it('combinar: ultimoHaceMin menor no nulo, modelos y expedidosPorDia sumados, enEspera ausente = 0', () => {
    const base = armarReporteWarehouseGomarket([], DESDE, HASTA, AHORA)
    const a = { ...base, snapshot: { ...base.snapshot, enEspera: undefined, picking: { ...base.snapshot.picking, ultimoHaceMin: 40 },
      modelos: { ...base.snapshot.modelos, enCola: [{ modelo: 'A', cantidad: 1 }] } }, expedidosPorDia: [{ dia: '2026-12-10', cantidad: 1 }] }
    const b = { ...base, snapshot: { ...base.snapshot, enEspera: 2, picking: { ...base.snapshot.picking, ultimoHaceMin: 10 },
      modelos: { ...base.snapshot.modelos, enCola: [{ modelo: 'A', cantidad: 1 }, { modelo: 'B', cantidad: 5 }] } },
      expedidosPorDia: [{ dia: '2026-12-09', cantidad: 2 }, { dia: '2026-12-10', cantidad: 1 }] }
    const c = combinarReportesWarehouse(a, b)
    expect(c.snapshot.enEspera).toBe(2)
    expect(c.snapshot.picking.ultimoHaceMin).toBe(10)
    expect(c.snapshot.modelos.enCola).toEqual([{ modelo: 'B', cantidad: 5 }, { modelo: 'A', cantidad: 2 }])
    expect(c.expedidosPorDia).toEqual([{ dia: '2026-12-09', cantidad: 2 }, { dia: '2026-12-10', cantidad: 2 }])
  })
  it('parseNegocioWarehouse', () => {
    expect(parseNegocioWarehouse('gomarket')).toBe('gomarket')
    expect(parseNegocioWarehouse('xx')).toBe('total')
    expect(parseNegocioWarehouse(undefined)).toBe('total')
  })
})
