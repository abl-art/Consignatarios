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
//   - freno: fila frenada por el ±30% contra su lista anterior, o modelo cuyo
//     costo nuevo se aleja más de ±30% del costo actual (revisión I3). Se
//     destraba con «Aplicar igual este costo» (decisión por fila, la valida
//     planCostos: solo vale en esos casos);
//   - error: fila «Con error» (precio vacío, freno de ±30%, ambiguo, …);
//   - sin_cruce: fila que no cruza con el catálogo y no se da de alta;
//   - kit: Kit de Seguridad (sin producto todavía, 5.4);
//   - cruce_confirmado: un «¿es este?» / sugerido que se confirma ahora. La
//     comparación (bono, freno, costo anterior) se hizo SIN ese producto, así
//     que no hay base para escribir su costo: lo conservador es no hacerlo.

import type { DecisionFila, PlanConfirmacion } from './confirmacion'
import type { VistaPrevia } from './vista-previa'

/** Decisión 7: freno de ±30% */
export const FRENO_PCT = 30
export const MOTIVO_FRENO = 'El precio cambió más de 30%: confirmá que la moneda es correcta'

/** COMPRAS_IMPORT_APLICAR_COSTOS: apagado salvo 1 / true / on. */
export function costosHabilitados(valor: string | undefined | null): boolean {
  return ['1', 'true', 'on'].includes((valor ?? '').trim().toLowerCase())
}

export type MotivoSalteo = 'freno' | 'error' | 'sin_cruce' | 'kit' | 'cruce_confirmado'

export const SALTEOS_VACIOS: Record<MotivoSalteo, number> = { freno: 0, error: 0, sin_cruce: 0, kit: 0, cruce_confirmado: 0 }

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
  /** Se aplica por «Aplicar igual» (estaba frenado por el ±30%) */
  forzado: boolean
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
  /** Filas que no escriben costo, por motivo (freno: filas frenadas + modelos frenados contra el costo actual) */
  salteados: Record<MotivoSalteo, number>
  /** Costos frenados que se aplican igual por tilde, con su % contra el costo actual */
  forzados: { filas: number[]; porcentaje: number | null }[]
}

export interface PlanCostos {
  escribir: CostoAEscribir[]
  resumen: ResumenCostos
  /** «Aplicar igual» en una fila que no está frenada por el ±30%: no se confirma */
  bloqueos: string[]
  /** Filas aplicadas igual (se registran como «cambiado»: son base de la lista siguiente) */
  filasForzadas: number[]
  /**
   * Filas de modelos frenados contra el costo actual (I3): se registran como
   * «Con error», así no son base y la lista siguiente vuelve a frenarlas
   * (ahí contra el costo actual en pesos) hasta que se tilden o el precio vuelva.
   */
  filasFrenadas: { fila: number; motivo: string }[]
}

/** Fila frenada SOLO por el ±30% contra su lista anterior, cruzada con un producto */
function frenadaPorPrecio(f: VistaPrevia['filas'][number]): boolean {
  return f.estado === 'error' && f.cruce.nivel === 'seguro' && !!f.cruce.productoId && f.motivos.length > 0 && f.motivos.every(m => m === MOTIVO_FRENO)
}

/**
 * Filas donde vale «Aplicar igual este costo»: frenadas solo por el ±30%
 * contra su lista anterior, o de un modelo frenado contra el costo actual.
 * La pantalla muestra el tilde solo en estas; el servidor rechaza el resto.
 */
export function filasAplicarIgual(vista: Pick<VistaPrevia, 'filas' | 'modelos'>): Set<number> {
  const enModelo = new Set<number>()
  const deFrenado = new Set<number>()
  for (const m of vista.modelos) for (const n of m.filas) { enModelo.add(n); if (m.frenado) deFrenado.add(n) }
  const out = new Set<number>()
  for (const f of vista.filas) if (enModelo.has(f.fila) && (frenadaPorPrecio(f) || deFrenado.has(f.fila))) out.add(f.fila)
  return out
}

/** Distintos en centavos (la tolerancia fina no hace falta: la fila se tildó a mano) */
function difieren(a: number | null, b: number): boolean {
  return a === null || Math.round(a * 100) !== Math.round(b * 100)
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
  /** Solo se mira «Aplicar igual» */
  decisiones?: Pick<DecisionFila, 'fila' | 'aplicarIgual'>[]
}): PlanCostos {
  const salteados = { ...SALTEOS_VACIOS }
  const escribir: CostoAEscribir[] = []
  const bloqueos: string[] = []
  const forzados: ResumenCostos['forzados'] = []
  const filasForzadas: number[] = []
  const filasFrenadas: PlanCostos['filasFrenadas'] = []

  // «Aplicar igual»: solo en una fila frenada por el ±30% o de un modelo frenado contra el costo actual
  const porFila = new Map(e.vista.filas.map(f => [f.fila, f]))
  const posibles = filasAplicarIgual(e.vista)
  const validas = new Set<number>()
  for (const d of e.decisiones ?? []) {
    if (!d.aplicarIgual) continue
    if (posibles.has(d.fila)) validas.add(d.fila)
    else bloqueos.push(`Fila ${d.fila}: «Aplicar igual» solo vale para un costo frenado por el ±30% (no para otros errores ni para filas sin cruzar).`)
  }

  // 1. Modelos cruzados (seguro) cuyo costo cambia (con o sin bono)
  let conBono = 0
  for (const m of e.vista.modelos) {
    const tildadas = m.filas.filter(n => validas.has(n))
    if (tildadas.length) {
      // Se recalcula el máximo con el costo real de las filas tildadas
      // Una fila frenada por precio aporta su costo real; en un modelo frenado
      // contra el costo actual los colores ya traen el valor que se escribiría
      const real = (n: number) => {
        const f = porFila.get(n)
        return f && frenadaPorPrecio(f) ? f.precio.costoPesos : undefined
      }
      const valores = m.colores.map(c => (tildadas.includes(c.fila) && real(c.fila) !== undefined ? real(c.fila) ?? null : c.costo))
      const todos = [...valores, m.costoOtrosColores].filter((v): v is number => v !== null && v !== undefined)
      const nuevo = todos.length ? Math.max(...todos) : null
      if (nuevo === null || !difieren(m.costoActual, nuevo)) continue
      const porcentaje = pct(m.costoActual, nuevo)
      if (m.conBono) conBono++
      forzados.push({ filas: tildadas, porcentaje })
      filasForzadas.push(...tildadas.filter(n => porFila.get(n)?.estado === 'error'))
      escribir.push({ productoId: m.productoId, sku: null, costoAnterior: m.costoActual, costoNuevo: nuevo, porcentaje, nuevo: false, porCotizacion: false, forzado: true, filas: m.filas })
      continue
    }
    if (!m.cambia || m.costoNuevo === null) continue
    if (m.frenado) {
      salteados.freno++
      const pctTxt = m.variacionPct === null ? 'más de 30%' : `${m.variacionPct > 0 ? '+' : ''}${String(Number(m.variacionPct.toFixed(1))).replace('.', ',')}%`
      const motivo = `El costo del modelo cambiaría ${pctTxt} contra el costo actual: no se aplicó`
      for (const n of m.filas) if (porFila.get(n)?.estado !== 'error') filasFrenadas.push({ fila: n, motivo })
      continue
    }
    if (m.conBono) conBono++
    escribir.push({
      productoId: m.productoId, sku: null, costoAnterior: m.costoActual, costoNuevo: m.costoNuevo,
      porcentaje: m.variacionPct, nuevo: false, porCotizacion: m.porCotizacion, forzado: false, filas: m.filas,
    })
  }

  // 2. Productos que se crean ahora: su primer costo
  for (const p of e.plan.productos) {
    if (p.costoPesos === null) continue
    escribir.push({
      productoId: null, sku: p.sku, costoAnterior: null, costoNuevo: p.costoPesos, porcentaje: pct(null, p.costoPesos),
      nuevo: true, porCotizacion: false, forzado: false, filas: p.filas,
    })
  }

  // 3. Por qué no escribe cada fila restante (una sola razón por fila)
  const planPorFila = new Map(e.plan.filas.map(x => [x.fila, x]))
  for (const f of e.vista.filas) {
    const pf = planPorFila.get(f.fila)
    const pid = f.cruce.nivel === 'seguro' ? f.cruce.productoId : null
    if (f.estado === 'error') {
      if (validas.has(f.fila)) continue
      if (frenadaPorPrecio(f)) salteados.freno++
      else salteados.error++
      continue
    }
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
      forzados,
    },
    bloqueos,
    filasForzadas,
    filasFrenadas,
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
    costos_forzados: r.forzados.length,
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
    // El detalle por fila no se guarda: una confirmación repetida solo muestra los totales
    forzados: [],
  }
}
