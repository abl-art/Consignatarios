// Compras > Importar lista, paso 3b: qué costos escribe "Confirmar" (5.3).
// Pura e isomorfa (solo tipos): la usa la pantalla para el resumen «Vas a:» y
// el servidor sobre la vista previa que RECALCULA él mismo.
//
// Qué escribe compras_precios (+ una fila de historial por modelo):
//   - un modelo cruzado con nivel seguro cuyo costo cambia según la vista
//     (vista.modelos: máximo de sus colores, comparado por color y en la moneda
//     del proveedor; con el interruptor de cotización, también por dólar);
//   - un producto que se crea en esta confirmación (GoCelular y GoMarket): su
//     primer costo (máximo de sus colores).
// Qué NO escribe, y por qué:
//   - bono: modelo con bono vigente, por empezar, por vencer o sin reponer
//     (5.3: el cron de bonos publicaría el nuevo PVP sin que nadie apriete
//     Publicar). Nunca se pisa; hoy no hay tilde para forzarlo;
//   - error: fila «Con error» (precio vacío, freno de ±30%, ambiguo, …);
//   - sin_cruce: fila que no cruza con el catálogo y no se da de alta;
//   - kit: Kit de Seguridad (sin producto todavía, 5.4);
//   - cruce_confirmado: un «¿es este?» / sugerido que se confirma ahora. La
//     comparación (bono, freno, costo anterior) se hizo SIN ese producto, así
//     que no hay base para escribir su costo: lo conservador es no hacerlo;
//   - sin_bonos: no se pudieron leer las campañas de bono → ningún costo.

import type { PlanConfirmacion } from './confirmacion'
import type { VistaPrevia } from './vista-previa'

/** COMPRAS_IMPORT_APLICAR_COSTOS: apagado salvo 1 / true / on. */
export function costosHabilitados(valor: string | undefined | null): boolean {
  return ['1', 'true', 'on'].includes((valor ?? '').trim().toLowerCase())
}

export type MotivoSalteo = 'bono' | 'error' | 'sin_cruce' | 'kit' | 'cruce_confirmado' | 'sin_bonos'

export const SALTEOS_VACIOS: Record<MotivoSalteo, number> = { bono: 0, error: 0, sin_cruce: 0, kit: 0, cruce_confirmado: 0, sin_bonos: 0 }

export interface CostoAEscribir {
  /** Producto cruzado; null en un producto nuevo (el servidor lo resuelve por SKU) */
  productoId: string | null
  /** SKU del producto nuevo; null si es cruzado */
  sku: string | null
  /** compras_precios.precio actual (null = primer costo para este proveedor) */
  costoAnterior: number | null
  costoNuevo: number
  porcentaje: number | null
  nuevo: boolean
  porCotizacion: boolean
  filas: number[]
}

export interface ResumenCostos {
  /** Modelos que escriben costo (cruzados + nuevos) */
  actualizados: number
  /** De esos, primer costo de un producto creado ahora */
  nuevos: number
  /** De esos, solo por la cotización nueva (interruptor prendido) */
  porCotizacion: number
  /** bono: modelos; el resto: filas */
  salteados: Record<MotivoSalteo, number>
}

export interface PlanCostos {
  escribir: CostoAEscribir[]
  resumen: ResumenCostos
}

function pct(anterior: number | null, nuevo: number): number | null {
  if (anterior === null || !(anterior > 0)) return null
  return Math.round((nuevo / anterior - 1) * 10000) / 100
}

export function planCostos(e: {
  vista: Pick<VistaPrevia, 'filas' | 'modelos'>
  plan: Pick<PlanConfirmacion, 'filas' | 'productos' | 'altas'>
  /** No se pudieron leer las campañas de bono */
  sinBonos: boolean
}): PlanCostos {
  const salteados = { ...SALTEOS_VACIOS }
  const escribir: CostoAEscribir[] = []

  // 1. Modelos cruzados (seguro) cuyo costo cambia y sin bono
  const escritos = new Set<string>()
  const conBonoSalteado = new Set<string>()
  const modelos = new Map(e.vista.modelos.map(m => [m.productoId, m]))
  for (const m of e.vista.modelos) {
    if (m.conBono || !m.cambia || m.costoNuevo === null) continue
    escritos.add(m.productoId)
    escribir.push({
      productoId: m.productoId, sku: null, costoAnterior: m.costoActual, costoNuevo: m.costoNuevo,
      porcentaje: m.variacionPct, nuevo: false, porCotizacion: m.porCotizacion, filas: m.filas,
    })
  }

  // 2. Productos que se crean ahora: su primer costo
  for (const p of e.plan.productos) {
    if (p.costoPesos === null) continue
    escribir.push({
      productoId: null, sku: p.sku, costoAnterior: null, costoNuevo: p.costoPesos, porcentaje: pct(null, p.costoPesos),
      nuevo: true, porCotizacion: false, filas: p.filas,
    })
  }

  // 3. Por qué no escribe cada fila restante (una sola razón por fila)
  const planPorFila = new Map(e.plan.filas.map(x => [x.fila, x]))
  for (const f of e.vista.filas) {
    const pf = planPorFila.get(f.fila)
    const pid = f.cruce.nivel === 'seguro' ? f.cruce.productoId : null
    if (f.estado === 'error') { salteados.error++; continue }
    if (pid) {
      const m = modelos.get(pid)
      if (!escritos.has(pid) && m?.conBono && f.estado === 'cambiado') conBonoSalteado.add(pid)
      continue
    }
    if (pf?.accion === 'crear_producto') continue
    if (pf?.accion === 'alta_pendiente') { salteados.kit++; continue }
    if (pf?.accion === 'equivalencia' || (pf?.accion === 'existente' && pf.productoId)) { salteados.cruce_confirmado++; continue }
    salteados.sin_cruce++
  }
  salteados.bono = conBonoSalteado.size

  // Sin datos de bonos no se puede asegurar nada: no se escribe ningún costo
  if (e.sinBonos) {
    salteados.sin_bonos = escribir.length
    return { escribir: [], resumen: { actualizados: 0, nuevos: 0, porCotizacion: 0, salteados } }
  }
  return {
    escribir,
    resumen: {
      actualizados: escribir.length,
      nuevos: escribir.filter(x => x.nuevo).length,
      porCotizacion: escribir.filter(x => x.porCotizacion).length,
      salteados,
    },
  }
}

/** Contadores que se guardan en compras_importaciones.contadores (y vuelven en una confirmación repetida) */
export function contadoresCostos(r: ResumenCostos): Record<string, number> {
  const out: Record<string, number> = {
    costos_actualizados: r.actualizados,
    costos_nuevos: r.nuevos,
    costos_por_cotizacion: r.porCotizacion,
  }
  for (const [k, v] of Object.entries(r.salteados)) out[`costos_salteados_${k}`] = v
  return out
}

/** Inversa de contadoresCostos; null si la importación no aplicó costos. */
export function resumenDeContadores(c: Record<string, unknown> | null | undefined): ResumenCostos | null {
  if (!c || typeof c.costos_actualizados !== 'number') return null
  const n = (k: string) => (typeof c[k] === 'number' ? (c[k] as number) : 0)
  const salteados = { ...SALTEOS_VACIOS }
  for (const k of Object.keys(salteados) as MotivoSalteo[]) salteados[k] = n(`costos_salteados_${k}`)
  return { actualizados: n('costos_actualizados'), nuevos: n('costos_nuevos'), porCotizacion: n('costos_por_cotizacion'), salteados }
}
