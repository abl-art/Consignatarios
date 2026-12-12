// Compras > Importar lista: comparación de precios y estado de la fila (5.3).
//
// Cada fila se compara contra lo que ESE proveedor mandó la vez anterior para
// esa misma clave (ese color), en la moneda del proveedor y neto de IVA. Si no
// hay lista anterior, contra el costo en pesos de compras_precios. El costo del
// modelo es el máximo de sus colores (decisión 5) y se calcula aparte.

import { netoDeIva, redondear2 } from './normalizacion'
import type { FilaAnterior, Moneda } from './tipos'

export interface Tolerancia {
  /** Diferencia mínima en pesos ($1) */
  absolutaArs: number
  /** Diferencia mínima en dólares (USD 0,01) */
  absolutaUsd: number
  /** Diferencia relativa (0,05% = 0.0005) */
  relativa: number
}

/** Decisión 6: menos de $1 o 0,05%, lo que sea mayor (en dólares, 0,01). */
export const TOLERANCIA_DEFAULT: Tolerancia = { absolutaArs: 1, absolutaUsd: 0.01, relativa: 0.0005 }
/** Decisión 7: freno de ±30% */
// Isomorfos (los usa también la pantalla): viven en costos.ts
import { FRENO_PCT, MOTIVO_FRENO } from './costos'
export { FRENO_PCT, MOTIVO_FRENO }
/**
 * [Cambio del 12/12/2026 a pedido de Emiliano] Un modelo con bono NO se
 * bloquea: su costo se aplica como el de cualquier otro (el bono toca el
 * precio de venta, no el costo). Queda solo este aviso.
 */
export const AVISO_BONO = 'Este modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.'
export const AVISO_COSTO_MANUAL = 'costo cargado a mano'

export type EstadoFila = 'nuevo' | 'cambiado' | 'sin_cambios' | 'error'

/** Se compara en centavos enteros: en binario 10,01 − 10,00 da 0,00999… y pasaría por "sin cambios". */
export function sinCambios(anterior: number, nuevo: number, moneda: Moneda, tol: Tolerancia = TOLERANCIA_DEFAULT): boolean {
  const absoluta = moneda === 'USD' ? tol.absolutaUsd : tol.absolutaArs
  const umbralCentavos = Math.max(absoluta, Math.abs(anterior) * tol.relativa) * 100
  const difCentavos = Math.abs(Math.round(nuevo * 100) - Math.round(anterior * 100))
  return difCentavos < umbralCentavos - 1e-6
}

/** Variación en %; null si el anterior no es mayor a cero (nunca Infinity). */
export function variacionPct(anterior: number, nuevo: number): number | null {
  if (!(anterior > 0)) return null
  return redondear2((nuevo / anterior - 1) * 100)
}

/** Freno de ±30% (decisión 7): vale contra la lista anterior y contra el costo en pesos. */
function frena(pct: number | null): boolean {
  return pct !== null && Math.abs(pct) > FRENO_PCT
}

/** Precio neto de IVA de una fila de la lista anterior, en su moneda. */
export function precioNetoAnterior(f: FilaAnterior): number {
  return netoDeIva(Number(f.precio_original), f.incluye_iva === true, Number(f.alicuota_iva ?? 21))
}

export interface EntradaComparacion {
  /** Precio de esta lista, neto de IVA, en la moneda del proveedor */
  precioNeto: number
  moneda: Moneda
  incluyeIva: boolean
  /** Costo en pesos que resulta (null si es USD sin cotización) */
  costoPesos: number | null
  /** Producto cruzado con nivel seguro (null en nuevo / sugerido / ambiguo) */
  productoId: string | null
  /** Fila más reciente de la lista anterior con esta clave */
  anterior: FilaAnterior | null
  /** compras_precios.precio para (producto, proveedor) */
  costoActual: number | null
  /** El costo de modelo que escribió la última importación que lo tocó (compras_precios_historial) */
  costoDejadoPorImportacion: number | null
  conBono: boolean
  tolerancia: Tolerancia
}

export interface ResultadoComparacion {
  estado: EstadoFila
  motivoError: string | null
  avisos: string[]
  /** Contra qué se comparó: lista anterior (moneda del proveedor) o costo en pesos */
  comparadoContra: 'lista_anterior' | 'costo_pesos' | null
  /** Precio anterior en la unidad comparada (neto en moneda del proveedor, o pesos) */
  precioAnterior: number | null
  variacionPct: number | null
  /** Costo actual en pesos → costo nuevo en pesos, % (si hay producto y ambos costos) */
  variacionPesosPct: number | null
  costoCargadoAMano: boolean
  /** Tilde inicial: "Precio cambiado" (con o sin bono, cambio del 12/12/2026) */
  aplicarPorDefecto: boolean
}

export function compararFila(e: EntradaComparacion): ResultadoComparacion {
  const avisos: string[] = []
  let estado: EstadoFila
  let motivoError: string | null = null
  let comparadoContra: ResultadoComparacion['comparadoContra'] = null
  let precioAnterior: number | null = null
  let pct: number | null = null

  const ant = e.anterior
  const mismaMoneda = ant !== null && (ant.moneda ?? 'ARS') === e.moneda
  if (ant && !mismaMoneda) {
    avisos.push(`La lista anterior estaba en ${ant.moneda} y esta en ${e.moneda}: se compara el costo en pesos`)
  }

  if (ant && mismaMoneda) {
    comparadoContra = 'lista_anterior'
    precioAnterior = precioNetoAnterior(ant)
    pct = variacionPct(precioAnterior, e.precioNeto)
    if ((ant.incluye_iva === true) !== e.incluyeIva) {
      avisos.push(`La lista anterior se leyó ${ant.incluye_iva ? 'con' : 'sin'} IVA y esta ${e.incluyeIva ? 'con' : 'sin'} IVA: el cambio puede ser por el criterio de IVA`)
    }
    if (frena(pct)) {
      estado = 'error'
      motivoError = MOTIVO_FRENO
    } else if (!e.productoId) {
      estado = 'nuevo'
    } else {
      estado = sinCambios(precioAnterior, e.precioNeto, e.moneda, e.tolerancia) ? 'sin_cambios' : 'cambiado'
    }
  } else if (!e.productoId) {
    estado = 'nuevo'
  } else if (e.costoActual === null) {
    estado = 'cambiado'
    avisos.push('Primer costo de este producto para este proveedor')
  } else if (e.costoPesos === null) {
    estado = 'error'
    motivoError = 'Falta la cotización del dólar para comparar con el costo en pesos'
  } else {
    comparadoContra = 'costo_pesos'
    precioAnterior = e.costoActual
    pct = variacionPct(e.costoActual, e.costoPesos)
    if (frena(pct)) {
      // Primera importación: sin lista anterior, el freno se aplica contra el costo en pesos
      estado = 'error'
      motivoError = MOTIVO_FRENO
    } else {
      estado = sinCambios(e.costoActual, e.costoPesos, 'ARS', e.tolerancia) ? 'sin_cambios' : 'cambiado'
    }
  }

  const costoCargadoAMano =
    e.productoId !== null && ant !== null && e.costoActual !== null && e.costoDejadoPorImportacion !== null &&
    !sinCambios(e.costoDejadoPorImportacion, e.costoActual, 'ARS', e.tolerancia)
  if (costoCargadoAMano) avisos.push(AVISO_COSTO_MANUAL)

  const conBono = e.conBono && e.productoId !== null
  if (conBono) avisos.push(AVISO_BONO)

  const variacionPesosPct =
    e.productoId !== null && e.costoActual !== null && e.costoPesos !== null
      ? variacionPct(e.costoActual, e.costoPesos)
      : null

  return {
    estado,
    motivoError,
    avisos,
    comparadoContra,
    precioAnterior,
    variacionPct: pct,
    variacionPesosPct,
    costoCargadoAMano,
    aplicarPorDefecto: estado === 'cambiado',
  }
}

// ---------------------------------------------------------------------------
// Costo del modelo = máximo de sus colores (decisión 5)
// ---------------------------------------------------------------------------

export interface FilaParaCostoModelo {
  fila: number
  /** Producto cruzado (seguro) */
  productoId: string
  clave: string
  estado: EstadoFila
  costoPesos: number | null
  /** Tilde de la fila (por defecto aplicarPorDefecto; el usuario la cambia en la pantalla) */
  aplicar: boolean
}

export interface CostoModelo {
  productoId: string
  costoActual: number | null
  /** Máximo de los colores (esta lista + colores de la anterior que esta no menciona) */
  costoNuevo: number | null
  /** Si al confirmar se escribiría compras_precios (una fila de historial por modelo) */
  cambia: boolean
  variacionPct: number | null
  /** Filas de esta lista que son colores del modelo */
  filas: number[]
  /** Colores de esta lista cuyo costo difiere del costo del modelo */
  coloresConPrecioDistinto: number
  conBono: boolean
  /** Cambia solo por recalcular con la cotización nueva (interruptor prendido) */
  porCotizacion: boolean
  /**
   * Revisión I3: el costo nuevo difiere más de ±30% del costo actual en pesos
   * (por ejemplo, uno cargado a mano). No se escribe salvo «Aplicar igual».
   * Nunca por un cambio que es solo de cotización con el interruptor prendido.
   */
  frenado: boolean
  /** Valor que aporta cada fila de esta lista al máximo (para recalcular con «Aplicar igual») */
  colores: { fila: number; costo: number | null }[]
  /** Máximo de los colores de la última lista que esta no menciona */
  costoOtrosColores: number | null
}

/**
 * Costo por modelo (máximo de sus colores, decisión 5). Por cada color:
 *   - fila «Con error» (freno ±30% y otros): el costo de su último precio SIN
 *     error; nunca el valor frenado (revisión C1);
 *   - fila que se aplica («Precio cambiado»): su costo nuevo;
 *   - fila «Sin cambios»: el costo que dejó la lista anterior (con el
 *     interruptor de cotización, o sin base, el de esta lista).
 * Los colores que la lista no menciona salen de la última importación aplicada.
 *
 * Cuándo cambia (se escribe):
 *   - no hay costo de este proveedor → siempre que haya costo nuevo (I1: no
 *     pisa nada);
 *   - «sin base»: ninguna fila del modelo tiene lista anterior de una
 *     importación que haya aplicado costos (primera vez, o importaciones con
 *     el flag apagado: transición de I1) → si el costo nuevo difiere del actual;
 *   - con base: solo si alguna fila se aplica o recalcula por cotización (así
 *     no pisa un costo cargado a mano si el proveedor no cambió el precio).
 * Frenado (I3): cambia y difiere más de ±30% del costo actual, salvo que la
 * diferencia sea solo por cotización (interruptor prendido, ninguna fila con
 * precio cambiado y el costo actual igual al que dejó la lista anterior). Los modelos con bono siguen la misma regla (12/12/2026).
 */
export function costosPorModelo(p: {
  filas: FilaParaCostoModelo[]
  anterior: Map<string, FilaAnterior>
  costosActuales: Map<string, number>
  productosConBono: Set<string>
  recalcularPorCotizacion: boolean
  tolerancia?: Tolerancia
}): CostoModelo[] {
  const tol = p.tolerancia ?? TOLERANCIA_DEFAULT
  const porProducto = new Map<string, FilaParaCostoModelo[]>()
  for (const f of p.filas) {
    const g = porProducto.get(f.productoId) ?? []
    g.push(f)
    porProducto.set(f.productoId, g)
  }
  const anterioresPorProducto = new Map<string, FilaAnterior[]>()
  for (const a of p.anterior.values()) {
    if (!a.producto_id) continue
    const g = anterioresPorProducto.get(a.producto_id) ?? []
    g.push(a)
    anterioresPorProducto.set(a.producto_id, g)
  }

  // Colores que esta lista no menciona: solo los de la ÚLTIMA importación
  // aplicada del proveedor (un color que dejó de mandar no arrastra su costo).
  let ultimaAplicada = ''
  for (const a of p.anterior.values()) if (a.aplicada_at > ultimaAplicada) ultimaAplicada = a.aplicada_at

  const res: CostoModelo[] = []
  for (const [productoId, filas] of porProducto) {
    const conBono = p.productosConBono.has(productoId)
    const recalcularModelo = p.recalcularPorCotizacion
    const conBase = filas.some(f => {
      const a = p.anterior.get(f.clave)
      return !!a && a.aplico_costos !== false
    })
    const valor = (f: FilaParaCostoModelo): number | null => {
      const ant = p.anterior.get(f.clave)
      const costoAnt = ant?.costo_pesos ?? null
      if (f.estado === 'error') return costoAnt
      if (f.aplicar) return f.costoPesos
      if (f.estado === 'sin_cambios') return recalcularModelo || !conBase ? f.costoPesos : costoAnt ?? f.costoPesos
      return costoAnt
    }
    const enLista = new Set(filas.map(f => f.clave))
    const valoresLista = filas.map(valor)
    const valoresAnt = (anterioresPorProducto.get(productoId) ?? [])
      .filter(a => !enLista.has(a.clave_comparacion as string) && a.aplicada_at === ultimaAplicada)
      .map(a => a.costo_pesos)
    const otros = valoresAnt.filter((v): v is number => v !== null && v !== undefined)
    const valores = [...valoresLista, ...otros].filter((v): v is number => v !== null && v !== undefined)
    const costoNuevo = valores.length ? Math.max(...valores) : null
    const costoActual = p.costosActuales.get(productoId) ?? null

    const algunaAplicada = filas.some(f => f.aplicar)
    const recalcula = recalcularModelo && filas.some(f => f.estado === 'sin_cambios' && f.costoPesos !== null)
    let cambia = false
    if (costoNuevo !== null) {
      if (costoActual === null) cambia = true
      else if (!sinCambios(costoActual, costoNuevo, 'ARS', tol)) cambia = conBase ? algunaAplicada || recalcula : true
    }
    const porCotizacion = cambia && conBase && costoActual !== null && recalcula && !algunaAplicada
    // La diferencia contra el actual se explica SOLO por la cotización si el
    // costo actual es el que habría quedado sin recalcular (el de la lista
    // anterior). Si no (costo cargado a mano), se frena igual.
    let soloCotizacion = false
    if (porCotizacion && costoActual !== null) {
      const sinRecalculo = filas
        .map(f => (f.estado === 'sin_cambios' ? p.anterior.get(f.clave)?.costo_pesos ?? f.costoPesos : valor(f)))
        .concat(otros)
        .filter((v): v is number => v !== null && v !== undefined)
      soloCotizacion = sinRecalculo.length > 0 && sinCambios(costoActual, Math.max(...sinRecalculo), 'ARS', tol)
    }
    const pctActual = costoActual !== null && costoNuevo !== null ? variacionPct(costoActual, costoNuevo) : null

    res.push({
      productoId,
      costoActual,
      costoNuevo,
      cambia,
      variacionPct: pctActual,
      filas: filas.map(f => f.fila),
      coloresConPrecioDistinto: valoresLista.filter(v => v !== null && v !== costoNuevo).length,
      conBono,
      porCotizacion,
      frenado: cambia && !soloCotizacion && frena(pctActual),
      colores: filas.map((f, i) => ({ fila: f.fila, costo: valoresLista[i] })),
      costoOtrosColores: otros.length ? Math.max(...otros) : null,
    })
  }
  return res
}

/** Aviso de fila de un modelo frenado contra el costo actual (revisión I3) */
export function avisoFrenoCostoActual(actual: number, nuevo: number, pct: number | null): string {
  const p = pct === null ? '' : ` (${pct > 0 ? '+' : ''}${formatoAr(pct, 1)}%)`
  return `El costo del modelo pasaría de $ ${formatoAr(actual)} a $ ${formatoAr(nuevo)}${p}, más de 30% contra el costo actual (¿cargado a mano?): no se aplica salvo que tildes «Aplicar igual este costo».`
}

// ---------------------------------------------------------------------------
// Avisos globales
// ---------------------------------------------------------------------------

export type TipoAvisoGlobal =
  | 'mapeo_sospechoso'
  | 'cotizacion_distinta'
  | 'cotizacion_muy_distinta'
  | 'sin_cotizacion'

export interface AvisoGlobal {
  tipo: TipoAvisoGlobal
  mensaje: string
  /** Confirmar queda bloqueado hasta corregir el perfil o confirmar expresamente */
  bloqueaConfirmar: boolean
}

export const MENSAJE_MAPEO = 'Casi toda la lista varía cerca de 21% (o más de 30%): ¿cambió el IVA, la moneda o la columna de precio?'
const FACTOR_IVA = 1.21
const MARGEN_FACTOR = 0.015

/**
 * Aviso global de mapeo (5.3): de las filas con precio anterior (variaciones
 * en %), si más de la mitad y al menos 5 varían en la MISMA dirección por un
 * factor parecido a 1,21 (o 1/1,21) o más de 30%, el problema es el perfil.
 */
export function avisoMapeo(variaciones: number[]): AvisoGlobal | null {
  let suben = 0
  let bajan = 0
  for (const pct of variaciones) {
    const r = 1 + pct / 100
    if (Math.abs(r / FACTOR_IVA - 1) <= MARGEN_FACTOR || pct > FRENO_PCT) suben++
    else if (Math.abs(r * FACTOR_IVA - 1) <= MARGEN_FACTOR || pct < -FRENO_PCT) bajan++
  }
  const max = Math.max(suben, bajan)
  if (max >= 5 && max > variaciones.length / 2) {
    return { tipo: 'mapeo_sospechoso', mensaje: MENSAJE_MAPEO, bloqueaConfirmar: true }
  }
  return null
}

/** 1150 → "1.150", 4.5 → "4,5" */
export function formatoAr(n: number, decimales = 2): string {
  const [ent, dec] = String(Number(n.toFixed(decimales))).split('.')
  const conMiles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return dec ? `${conMiles},${dec}` : conMiles
}

/** Diferencia de cotización contra la de la importación anterior (5.3, "Dólares"). */
export function avisoCotizacion(cotizacion: number, anterior: number | null, productosARecalcular: number): AvisoGlobal | null {
  if (anterior === null || !(anterior > 0) || cotizacion === anterior) return null
  const pct = (Math.abs(cotizacion - anterior) / anterior) * 100
  const recalculo = `Los costos en pesos de ${productosARecalcular} productos se recalcularían.`
  if (pct > 10) {
    return {
      tipo: 'cotizacion_muy_distinta',
      mensaje: `¿${formatoAr(cotizacion)} y no ${formatoAr(anterior)}? La cotización que cargaste es ${formatoAr(pct, 1)}% distinta de la de la lista anterior: confirmala. ${recalculo}`,
      bloqueaConfirmar: true,
    }
  }
  return {
    tipo: 'cotizacion_distinta',
    mensaje: `La cotización que cargaste (${formatoAr(cotizacion)}) es ${formatoAr(pct, 1)}% distinta de la de la lista anterior (${formatoAr(anterior)}). ${recalculo}`,
    bloqueaConfirmar: false,
  }
}
