// Fechas de pago de un egreso generado desde una factura de proveedor.
// Módulo puro: "hoy" llega por parámetro, no se calcula acá.
import { aDiaHabilSiguiente, esFeriado, esFinde, sumarDias } from '@/lib/dias-habiles'
import type { CondicionPago } from './plazos'

export interface TramoPago {
  fecha: string
  proporcion: number
}

const MARTES = 2

function esMartes(iso: string): boolean {
  return new Date(iso + 'T00:00:00Z').getUTCDay() === MARTES
}

/** Primer martes estrictamente posterior a la fecha dada. */
function martesPosterior(iso: string): string {
  let f = sumarDias(iso, 1)
  while (!esMartes(f)) f = sumarDias(f, 1)
  return f
}

/** Si cae feriado, avanza día a día hasta uno que no sea feriado ni fin de semana. */
function aHabil(iso: string): string {
  let f = iso
  while (esFeriado(f) || esFinde(f)) f = sumarDias(f, 1)
  return f
}

export function fechasDePago(x: {
  condicion: CondicionPago
  fechaDocumento: string
  plazoDias: number[] | null
  hoy: string
}): TramoPago[] | null {
  if (x.condicion === 'contado') {
    let martes = martesPosterior(x.fechaDocumento)
    // Facturas viejas: no se cargan egresos en el pasado, van al próximo martes.
    if (martes < x.hoy) martes = martesPosterior(x.hoy)
    return [{ fecha: aHabil(martes), proporcion: 1 }]
  }
  if (!x.plazoDias || x.plazoDias.length === 0) return null
  const proporcion = 1 / x.plazoDias.length
  return x.plazoDias.map((n) => ({
    fecha: aDiaHabilSiguiente(sumarDias(x.fechaDocumento, n)),
    proporcion,
  }))
}

/** Montos a 2 decimales; la diferencia de redondeo se la lleva el último tramo. */
export function repartir(total: number, tramos: TramoPago[]): number[] {
  const centavos = Math.round(total * 100)
  const montos = tramos.map((t) => Math.floor(centavos * t.proporcion + 1e-9))
  const resto = centavos - montos.slice(0, -1).reduce((a, b) => a + b, 0)
  montos[montos.length - 1] = resto
  return montos.map((c) => c / 100)
}
