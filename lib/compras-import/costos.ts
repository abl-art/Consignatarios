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
// Los modelos con bono se escriben igual que el resto ([Cambio del 12/12/2026
// a pedido de Emiliano]: el bono toca el precio de venta, no el costo); solo
// se cuentan para el aviso «N modelos tienen bono…». Si las campañas no se
// pudieron leer no se bloquea nada: se avisa que no se pudo verificar.
// Qué NO escribe, y por qué:
//   - error: fila «Con error» (precio vacío, freno de ±30%, ambiguo, …);
//   - sin_cruce: fila que no cruza con el catálogo y no se da de alta;
//   - kit: Kit de Seguridad (sin producto todavía, 5.4);
//   - cruce_confirmado: un «¿es este?» / sugerido que se confirma ahora. La
//     comparación (bono, freno, costo anterior) se hizo SIN ese producto, así
//     que no hay base para escribir su costo: lo conservador es no hacerlo.

import type { PlanConfirmacion } from './confirmacion'
import type { VistaPrevia } from './vista-previa'

/** COMPRAS_IMPORT_APLICAR_COSTOS: apagado salvo 1 / true / on. */
export function costosHabilitados(valor: string | undefined | null): boolean {
  return ['1', 'true', 'on'].includes((valor ?? '').trim().toLowerCase())
}

export type MotivoSalteo = 'error' | 'sin_cruce' | 'kit' | 'cruce_confirmado'

export const SALTEOS_VACIOS: Record<MotivoSalteo, number> = { error: 0, sin_cruce: 0, kit: 0, cruce_confirmado: 0 }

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
  /** De esos, modelos con bono (solo aviso, 12/12/2026) */
  conBono: number
  /** No se pudieron leer las campañas de bono: no se sabe cuáles tienen */
  bonosSinVerificar: boolean
  /** Filas que no escriben costo, por motivo */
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
  /** No se pudieron leer las campañas de bono (no bloquea: solo cambia el aviso) */
  sinBonos: boolean
}): PlanCostos {
  const salteados = { ...SALTEOS_VACIOS }
  const escribir: CostoAEscribir[] = []

  // 1. Modelos cruzados (seguro) cuyo costo cambia (con o sin bono)
  let conBono = 0
  for (const m of e.vista.modelos) {
    if (!m.cambia || m.costoNuevo === null) continue
    if (m.conBono) conBono++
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
    if (pid) continue
    if (pf?.accion === 'crear_producto') continue
    if (pf?.accion === 'alta_pendiente') { salteados.kit++; continue }
    if (pf?.accion === 'equivalencia' || (pf?.accion === 'existente' && pf.productoId)) { salteados.cruce_confirmado++; continue }
    salteados.sin_cruce++
  }
  return {
    escribir,
    resumen: {
      actualizados: escribir.length,
      nuevos: escribir.filter(x => x.nuevo).length,
      porCotizacion: escribir.filter(x => x.porCotizacion).length,
      conBono,
      bonosSinVerificar: e.sinBonos,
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
    costos_con_bono: r.conBono,
    costos_bonos_sin_verificar: r.bonosSinVerificar ? 1 : 0,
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
  return {
    actualizados: n('costos_actualizados'), nuevos: n('costos_nuevos'), porCotizacion: n('costos_por_cotizacion'),
    conBono: n('costos_con_bono'), bonosSinVerificar: n('costos_bonos_sin_verificar') > 0, salteados,
  }
}
