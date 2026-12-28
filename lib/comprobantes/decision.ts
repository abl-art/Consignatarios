// Decisión de qué hacer con un comprobante ya leído: generar egresos, atarlo a una
// proforma, no generar nada o dejarlo para revisión humana.
// Módulo puro: sin Supabase ni Next. "hoy" llega por parámetro.
import { sumarDias } from '@/lib/dias-habiles'
import { fechasDePago, repartir } from './fechas-pago'
import type { CondicionPago } from './plazos'

export type TipoComprobante = 'factura' | 'proforma' | 'nota_credito' | 'otro'

export interface Lectura {
  tipo: TipoComprobante | null
  numero: string | null
  cuit_emisor: string | null
  fecha_documento: string | null
  total: number | null
  moneda: string | null
  confianza: number | null
}

export interface ComprobantePrevio {
  id: string
  pedido_id: string
  tipo: TipoComprobante | null
  numero: string | null
  cuit_emisor: string | null
  total: number | null
  estado: string
}

export interface EgresoManual {
  flujo_dia: string
  concepto: string
  monto: number
}

export interface EgresoNuevo {
  flujo_dia: string
  concepto: 'GOcelulares' | 'GOmarket'
  monto: number
  tramo: number
}

export type Decision =
  | { accion: 'generar'; egresos: EgresoNuevo[] }
  | { accion: 'atar'; proformaId: string }
  | { accion: 'sin_egreso' }
  | { accion: 'revisar'; motivo: string }

export const CONFIANZA_MINIMA = 0.7
export const TOLERANCIA = 0.02
export const DIAS_DUPLICADO_MANUAL = 10
const DIAS_FUTURO_MAX = 60

export function normalizarCuit(c: string | null | undefined): string {
  return (c ?? '').replace(/\D/g, '')
}

/** Número de comprobante sin formato: '0003-00012345' y ' 0003 00012345 ' son el mismo. */
export function normalizarNumero(n: string | null | undefined): string {
  return (n ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Formato YYYY-MM-DD y que la fecha exista (rechaza 2026-02-30, 2026-13-40). */
function fechaValida(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const d = new Date(iso + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso
}

function diasEntre(a: string, b: string): number {
  return Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000
}

/** ¿`a` está dentro de ±TOLERANCIA de `referencia`? (epsilon por el punto flotante) */
function dentroDeTolerancia(a: number, referencia: number): boolean {
  return Math.abs(a - referencia) <= referencia * TOLERANCIA + 1e-9
}

const revisar = (motivo: string): Decision => ({ accion: 'revisar', motivo })

export function decidir(x: {
  lectura: Lectura
  condicion: CondicionPago
  plataforma: 'gocelular' | 'gomarket'
  cuitsProveedor: string[]
  plazoDias: number[] | null
  previos: ComprobantePrevio[]
  pedidoId: string
  egresosManuales: EgresoManual[]
  hoy: string
}): Decision {
  const { lectura, hoy } = x
  const { total, fecha_documento: fecha } = lectura

  // 1. Fecha o importe ilegibles o absurdos
  if (
    total === null ||
    fecha === null ||
    !fechaValida(fecha) ||
    !Number.isFinite(total) ||
    total <= 0 ||
    fecha > sumarDias(hoy, DIAS_FUTURO_MAX)
  ) {
    return revisar('No se pudo leer la fecha o el importe del comprobante')
  }
  // 2. Confianza
  if (lectura.confianza === null || lectura.confianza < CONFIANZA_MINIMA) {
    return revisar('La lectura del comprobante no es confiable')
  }
  // 3. Tipo
  if (lectura.tipo !== 'factura' && lectura.tipo !== 'proforma') {
    return revisar('No es una factura ni una proforma')
  }
  // 4. Moneda (sin dato se asume pesos)
  if ((lectura.moneda ?? 'ARS') !== 'ARS') return revisar('El comprobante no está en pesos')
  // 5. CUIT: si el proveedor no tiene CUIT cargado no se controla
  const cuit = normalizarCuit(lectura.cuit_emisor)
  if (x.cuitsProveedor.length > 0 && !x.cuitsProveedor.map(normalizarCuit).includes(cuit)) {
    return revisar('El CUIT del comprobante no es el del proveedor del pedido')
  }
  // 6. Repetido (en este pedido o en cualquier otro)
  if (
    normalizarNumero(lectura.numero) !== '' &&
    x.previos.some(
      (p) =>
        p.estado !== 'error_lectura' &&
        normalizarNumero(p.numero) === normalizarNumero(lectura.numero) &&
        p.tipo === lectura.tipo &&
        normalizarCuit(p.cuit_emisor) === cuit,
    )
  ) {
    return revisar('Este comprobante ya está cargado')
  }
  // 7. Proforma a plazo: el egreso lo genera la factura
  if (lectura.tipo === 'proforma' && x.condicion === 'plazo_proveedor') return { accion: 'sin_egreso' }
  // 8. Factura de contado que reemplaza a una proforma ya pagada en el flujo
  if (lectura.tipo === 'factura' && x.condicion === 'contado') {
    const proformas = x.previos.filter(
      (p) => p.pedido_id === x.pedidoId && p.tipo === 'proforma' && p.estado === 'con_egreso',
    )
    if (proformas.length > 0) {
      const cercanas = proformas
        .filter((p) => p.total !== null && dentroDeTolerancia(p.total, total))
        .sort((a, b) => Math.abs((a.total as number) - total) - Math.abs((b.total as number) - total))
      if (cercanas.length > 0) return { accion: 'atar', proformaId: cercanas[0].id }
      return revisar('El importe no coincide con ninguna proforma del pedido: ¿reemplaza a una proforma o es otro pago?')
    }
  }
  // 9. Fechas de pago
  const tramos = fechasDePago({ condicion: x.condicion, fechaDocumento: fecha, plazoDias: x.plazoDias, hoy })
  if (!tramos) return revisar('El proveedor no tiene el plazo de pago cargado')

  const concepto = x.plataforma === 'gomarket' ? 'GOmarket' : 'GOcelulares'
  const montos = repartir(total, tramos)
  // 10. Posible duplicado de un egreso cargado a mano
  const duplicado = tramos.some((t, i) =>
    x.egresosManuales.some(
      (e) =>
        e.concepto === concepto &&
        dentroDeTolerancia(e.monto, montos[i]) &&
        diasEntre(e.flujo_dia, t.fecha) <= DIAS_DUPLICADO_MANUAL,
    ),
  )
  if (duplicado) return revisar('Posible duplicado de un egreso cargado a mano')

  // 11. Un egreso por tramo
  return {
    accion: 'generar',
    egresos: tramos.map((t, i) => ({ flujo_dia: t.fecha, concepto, monto: montos[i], tramo: i + 1 })),
  }
}
