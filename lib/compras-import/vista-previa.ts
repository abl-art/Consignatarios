// Compras > Importar lista: vista previa (solo lectura). Encadena
// normalización (5.2) → duplicados → cascada de cruce (5.2) → comparación
// (5.3) → costo por modelo y avisos globales. Es el contrato con el paso 1b:
// la server action carga los catálogos (una consulta por tabla) y llama a
// armarVistaPrevia; la pantalla pinta el resultado. No escribe nada.
//
// La lectura del Excel (lectura.ts) corre en el navegador y entrega FilaCruda[];
// esta función corre en el servidor (usa node:crypto vía ean-provisorio).

import {
  agruparDuplicados,
  claveFila,
  codigoMostrado,
  codigoProvisorio,
  costoEnPesos,
  leerAlicuota,
  leerPrecio,
  netoDeIva,
  normalizarEan,
  type FormatoNumero,
} from './normalizacion'
import { cruzarFila, prepararIndicesCruce, MOTIVO_AMBIGUO, type CatalogosCruce, type ResultadoCruce } from './cruce'
import {
  avisoCotizacion,
  avisoFrenoCostoActual,
  avisoMapeo,
  compararFila,
  costosPorModelo,
  TOLERANCIA_DEFAULT,
  type AvisoGlobal,
  type CostoModelo,
  type EstadoFila,
  type Tolerancia,
} from './comparacion'
import { LIMITE_FILAS, type FilaCruda } from './lectura'
import { clasificarFila, prepararClasificador, type ClasificacionFila, type ContextoClasificacion } from './clasificacion'
import type { Moneda } from './tipos'

export type { FilaCruda } from './lectura'
export type { CatalogosCruce, ProductoCatalogo, ResultadoCruce, NivelCruce, PasoCruce } from './cruce'
export type { AvisoGlobal, CostoModelo, EstadoFila, Tolerancia } from './comparacion'
export type { ClasificacionFila, OpcionClasificacion, Semaforo, OrigenClasificacion } from './clasificacion'

/** Datos del perfil que hacen falta para normalizar el precio */
export interface PerfilPrecio {
  moneda: Moneda
  incluyeIva: boolean
  /** Alícuota en porcentaje (21, 10.5). Una columna de IVA en la fila la pisa */
  alicuotaIva: number
  /** 'coma' = coma decimal (1.234,56); 'punto' = punto decimal; null = sin definir */
  formatoNumero: FormatoNumero
}

export interface EntradaVistaPrevia {
  proveedorId: string
  /** Salida de extraerFilas (lectura.ts) sobre la hoja elegida */
  filas: FilaCruda[]
  perfil: PerfilPrecio
  /** Cotización del dólar cargada por el usuario (obligatoria si la lista es en USD) */
  cotizacion: number | null
  /** Paso 3b encendido (COMPRAS_IMPORT_APLICAR_COSTOS): agrega el aviso del freno contra el costo actual */
  conCostos?: boolean
  /** Interruptor "Actualizar costos en pesos por la nueva cotización" (decisión 12: apagado) */
  recalcularPorCotizacion: boolean
  catalogos: Omit<CatalogosCruce, 'proveedorId'>
  /** compras_precios (se usan las del proveedor) */
  costosActuales: { producto_id: string; proveedor_id: string; precio: number }[]
  /** producto_id de modelos con bono (productosConBonoNoTerminado): solo para el aviso, no bloquean (12/12/2026) */
  productosConBono: string[]
  /**
   * compras_precios_historial de ESTE proveedor escrito por importaciones
   * (importacion_id no nulo): el costo que efectivamente dejó cada una. El más
   * reciente por producto es "el costo que dejó la última importación"
   * (para el aviso "costo cargado a mano").
   */
  costosDejadosPorImportacion: { producto_id: string | null; costo_nuevo: number; created_at: string }[]
  tolerancia?: Tolerancia
  /**
   * Datos para clasificar (paso 2a, 5.5): reglas, categorías de GoMarket,
   * plataforma del perfil y catálogo con su categoría. Sin esto, cada fila
   * sale con `clasificacion: null` (como en el paso 1).
   */
  clasificacion?: Omit<ContextoClasificacion, 'proveedorId'>
}


export interface PrecioFila {
  /** Número leído de la lista (con IVA si el perfil dice que lo incluye) → precio_original */
  original: number | null
  /** Neto de IVA, en la moneda del proveedor, 2 decimales */
  neto: number | null
  moneda: Moneda
  incluyeIva: boolean
  alicuotaIva: number
  cotizacion: number | null
  /** Costo en pesos neto de IVA (null si USD sin cotización o precio con error) */
  costoPesos: number | null
}

export interface FilaVistaPrevia {
  /** Fila de la planilla (1-based) */
  fila: number
  /** Otras filas idénticas (misma clave y precio) fusionadas en esta */
  filasFusionadas: number[]
  /** Código mostrado (null si la fila no trae) */
  codigo: string | null
  /** PROV-… para filas sin código (5.4) */
  codigoProvisorio: string | null
  /** claveFila: código, código|COLOR (con columna Color) o DESC:… → clave_comparacion / clave_proveedor */
  clave: string
  descripcion: string
  marca: string | null
  color: string | null
  categoriaProveedor: string | null
  ean: string | null
  precio: PrecioFila
  cruce: ResultadoCruce
  estado: EstadoFila
  /** Motivos de "Con error", en palabras */
  motivos: string[]
  avisos: string[]
  comparadoContra: 'lista_anterior' | 'costo_pesos' | null
  /** Anterior en la unidad comparada (neto en moneda del proveedor, o pesos) */
  precioAnterior: number | null
  variacionPct: number | null
  /** compras_precios.precio del producto cruzado para este proveedor */
  costoActual: number | null
  variacionPesosPct: number | null
  /** Fecha de la importación de la que sale el precio anterior ("visto el 3/12") */
  vistoEl: string | null
  costoCargadoAMano: boolean
  conBono: boolean
  /** Tilde inicial de "Aplicar" */
  aplicarPorDefecto: boolean
  clasificacion: ClasificacionFila | null
  original: Record<string, unknown>
}

export interface ContadoresVistaPrevia {
  nuevo: number
  cambiado: number
  sin_cambios: number
  error: number
}

export interface VistaPrevia {
  filas: FilaVistaPrevia[]
  contadores: ContadoresVistaPrevia
  /** Un costo por modelo (máximo de sus colores); `cambia` = escribiría compras_precios */
  modelos: CostoModelo[]
  avisos: AvisoGlobal[]
  bloqueaConfirmar: boolean
  /** Error que impide armar la vista previa (filas vacías) */
  errorGeneral: string | null
}

const MAX_TEXTO = 300

function texto(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/[\s\u00a0]+/g, ' ').trim()
  return s === '' ? null : s.slice(0, MAX_TEXTO)
}

function listaFilas(filas: (number | string)[]): string {
  return filas.length === 1 ? String(filas[0]) : `${filas.slice(0, -1).join(', ')} y ${filas[filas.length - 1]}`
}

function vacia(errorGeneral: string): VistaPrevia {
  return {
    filas: [],
    contadores: { nuevo: 0, cambiado: 0, sin_cambios: 0, error: 0 },
    modelos: [],
    avisos: [],
    bloqueaConfirmar: true,
    errorGeneral,
  }
}

function validarEntrada(e: EntradaVistaPrevia): string | null {
  if (!Array.isArray(e.filas)) return 'No llegaron filas'
  if (!Array.isArray(e.costosDejadosPorImportacion)) return 'Falta el historial de costos de importación'
  if (e.filas.length > LIMITE_FILAS) return `La lista tiene ${e.filas.length} filas y el máximo es ${LIMITE_FILAS}`
  if (typeof e.proveedorId !== 'string' || e.proveedorId === '') return 'Falta el proveedor'
  if (e.perfil.moneda !== 'ARS' && e.perfil.moneda !== 'USD') return 'Moneda inválida en el perfil'
  if (!(e.perfil.alicuotaIva >= 0 && e.perfil.alicuotaIva <= 100)) return 'Alícuota de IVA inválida en el perfil'
  if (e.cotizacion !== null && !(Number.isFinite(e.cotizacion) && e.cotizacion > 0)) return 'La cotización tiene que ser un número mayor a cero'
  return null
}

export function armarVistaPrevia(e: EntradaVistaPrevia): VistaPrevia {
  const invalida = validarEntrada(e)
  if (invalida) return vacia(invalida)

  const tol = e.tolerancia ?? TOLERANCIA_DEFAULT
  const { moneda, incluyeIva, alicuotaIva, formatoNumero } = e.perfil
  const cotizacion = moneda === 'USD' ? e.cotizacion : null

  // 1. Normalización por fila
  const normalizadas = e.filas.map(f => {
    const motivos: string[] = []
    const avisos: string[] = []
    const cod = codigoMostrado(f.codigo)
    if (cod.error) motivos.push(cod.error)
    const descripcion = texto(f.descripcion) ?? ''
    const color = texto(f.color)
    let ean = normalizarEan(f.ean)
    if (ean.error) motivos.push(ean.error)
    if (ean.aviso) avisos.push(ean.aviso)
    if (!ean.ean && f.ean === null && cod.codigo && /^\d{12,13}$/.test(cod.codigo)) {
      // Sin columna de EAN, un código que ES un EAN válido también sirve para cruzar
      const comoEan = normalizarEan(cod.codigo)
      if (comoEan.ean) ean = comoEan
    }
    const p = leerPrecio(f.precio, formatoNumero)
    if (p.error) motivos.push(p.error)
    const alic = leerAlicuota(f.alicuota_iva) ?? alicuotaIva
    const neto = p.precio !== null ? netoDeIva(p.precio, incluyeIva, alic) : null
    const costoPesos = neto !== null ? costoEnPesos(neto, moneda, cotizacion) : null
    if (!cod.codigo && !descripcion && !cod.error) motivos.push('Falta SKU y descripción')

    const clave = claveFila(cod.codigo, descripcion, color)
    return {
      cruda: f,
      motivos,
      avisos,
      codigo: cod.codigo,
      codigoProvisorio: !cod.codigo && !cod.error && descripcion ? codigoProvisorio(e.proveedorId, color ? `${descripcion} ${color}` : descripcion) : null,
      clave,
      descripcion,
      color,
      ean: ean.ean,
      precio: { original: p.precio, neto, moneda, incluyeIva, alicuotaIva: alic, cotizacion, costoPesos } as PrecioFila,
    }
  })

  // 2. Duplicados dentro de la lista
  const dup = agruparDuplicados(
    normalizadas
      .filter(n => n.clave && n.precio.neto !== null)
      .map(n => ({ fila: n.cruda.fila, clave: n.clave, precioNeto: n.precio.neto as number })),
  )

  // 3 y 4. Cruce y comparación
  const catalogos: CatalogosCruce = { ...e.catalogos, proveedorId: e.proveedorId }
  const idx = prepararIndicesCruce(catalogos)
  const costoActual = new Map(
    e.costosActuales.filter(c => c.proveedor_id === e.proveedorId).map(c => [c.producto_id, Number(c.precio)]),
  )
  const conBono = new Set(e.productosConBono)
  // Solo lo que una importación escribió de verdad (historial), no el costo de
  // cualquier fila anterior: una fila con error o sin tilde no escribió nada.
  const dejado = new Map<string, { costo: number; fecha: string }>()
  for (const h of e.costosDejadosPorImportacion) {
    if (!h.producto_id) continue
    const actual = dejado.get(h.producto_id)
    if (!actual || h.created_at > actual.fecha) dejado.set(h.producto_id, { costo: Number(h.costo_nuevo), fecha: h.created_at })
  }

  const clasificador = e.clasificacion ? prepararClasificador({ ...e.clasificacion, proveedorId: e.proveedorId }) : null

  const filas: FilaVistaPrevia[] = []
  for (const n of normalizadas) {
    const d = dup.get(n.cruda.fila)
    if (d?.rol === 'fusionada') continue
    const motivos = [...n.motivos]
    const avisos = [...n.avisos]
    if (d?.rol === 'principal') avisos.push(`repetido en filas ${listaFilas([n.cruda.fila, ...d.otras])}`)
    if (d?.rol === 'conflicto') {
      const todas = [n.cruda.fila, ...d.otras].sort((a, b) => a - b).map(x => `fila ${x}`)
      const que = n.codigo ? 'SKU' : 'Producto'
      motivos.push(`${que} repetido en la lista con dos precios distintos (${listaFilas(todas)})`)
    }

    const cruce: ResultadoCruce = n.clave
      ? cruzarFila({ clave: n.clave, codigo: n.codigo, ean: n.ean, descripcion: n.descripcion, color: n.color }, idx)
      : { nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: 'No coincide con ningún producto' }
    if (cruce.nivel === 'ambiguo') motivos.push(MOTIVO_AMBIGUO)

    const productoId = cruce.productoId
    const anterior = n.clave ? idx.anterior.get(n.clave) ?? null : null
    const actual = productoId ? costoActual.get(productoId) ?? null : null
    const tieneBono = productoId !== null && conBono.has(productoId)

    let cmp: ReturnType<typeof compararFila> | null = null
    if (n.precio.neto !== null) {
      cmp = compararFila({
        precioNeto: n.precio.neto,
        moneda,
        incluyeIva,
        costoPesos: n.precio.costoPesos,
        productoId,
        anterior,
        costoActual: actual,
        costoDejadoPorImportacion: productoId ? dejado.get(productoId)?.costo ?? null : null,
        conBono: tieneBono,
        tolerancia: tol,
      })
      if (cmp.motivoError) motivos.push(cmp.motivoError)
      avisos.push(...cmp.avisos)
    }

    const estado: EstadoFila = motivos.length ? 'error' : (cmp?.estado ?? 'error')
    filas.push({
      fila: n.cruda.fila,
      filasFusionadas: d?.rol === 'principal' ? d.otras : [],
      codigo: n.codigo,
      codigoProvisorio: n.codigoProvisorio,
      clave: n.clave,
      descripcion: n.descripcion,
      marca: texto(n.cruda.marca),
      color: n.color,
      categoriaProveedor: n.cruda.categoria_proveedor,
      ean: n.ean,
      precio: n.precio,
      cruce,
      estado,
      motivos,
      avisos,
      comparadoContra: cmp?.comparadoContra ?? null,
      precioAnterior: cmp?.precioAnterior ?? null,
      variacionPct: cmp?.variacionPct ?? null,
      costoActual: actual,
      variacionPesosPct: cmp?.variacionPesosPct ?? null,
      vistoEl: anterior?.aplicada_at ?? null,
      costoCargadoAMano: cmp?.costoCargadoAMano ?? false,
      conBono: tieneBono,
      aplicarPorDefecto: estado !== 'error' && (cmp?.aplicarPorDefecto ?? false),
      clasificacion: clasificador
        ? clasificarFila(
            {
              clave: n.clave,
              codigo: n.codigo,
              descripcion: n.descripcion,
              marca: texto(n.cruda.marca),
              categoriaProveedor: n.cruda.categoria_proveedor,
              // Solo un cruce seguro dice "el producto ya existe" (capa 2)
              productoId: cruce.nivel === 'seguro' ? cruce.productoId : null,
            },
            clasificador,
          )
        : null,
      original: n.cruda.original,
    })
  }

  // Costo por modelo (máximo de sus colores)
  const modelos = costosPorModelo({
    filas: filas
      .filter(f => f.cruce.productoId)
      .map(f => ({
        fila: f.fila,
        productoId: f.cruce.productoId as string,
        clave: f.clave,
        estado: f.estado,
        costoPesos: f.precio.costoPesos,
        aplicar: f.aplicarPorDefecto,
      })),
    anterior: idx.anterior,
    costosActuales: costoActual,
    productosConBono: conBono,
    recalcularPorCotizacion: e.recalcularPorCotizacion,
    tolerancia: tol,
  })

  // Revisión I3: modelo cuyo costo nuevo se aleja más de ±30% del actual
  for (const m of e.conCostos ? modelos : []) {
    if (!m.frenado || m.costoActual === null || m.costoNuevo === null) continue
    const aviso = avisoFrenoCostoActual(m.costoActual, m.costoNuevo, m.variacionPct)
    for (const f of filas) if (m.filas.includes(f.fila)) f.avisos.push(aviso)
  }

  // Avisos globales
  const avisos: AvisoGlobal[] = []
  // Filas con precio anterior: de la lista anterior o, en la primera importación, el costo en pesos
  const mapeo = avisoMapeo(filas.filter(f => f.comparadoContra !== null && f.variacionPct !== null).map(f => f.variacionPct as number))
  if (mapeo) avisos.push(mapeo)
  if (moneda === 'USD') {
    if (cotizacion === null) {
      avisos.push({ tipo: 'sin_cotizacion', mensaje: 'Falta la cotización del dólar: sin ella no se pueden calcular los costos en pesos.', bloqueaConfirmar: true })
    } else {
      let cotAnterior: { valor: number; fecha: string } | null = null
      for (const a of idx.anterior.values()) {
        if (a.moneda !== 'USD' || a.cotizacion === null || a.cotizacion === undefined) continue
        if (!cotAnterior || a.aplicada_at > cotAnterior.fecha) cotAnterior = { valor: Number(a.cotizacion), fecha: a.aplicada_at }
      }
      const aRecalcular = new Set(
        filas.filter(f => f.estado === 'sin_cambios' && f.cruce.productoId).map(f => f.cruce.productoId),
      ).size
      const cot = avisoCotizacion(cotizacion, cotAnterior?.valor ?? null, aRecalcular)
      if (cot) avisos.push(cot)
    }
  }

  const contadores: ContadoresVistaPrevia = { nuevo: 0, cambiado: 0, sin_cambios: 0, error: 0 }
  for (const f of filas) contadores[f.estado]++

  return {
    filas,
    contadores,
    modelos,
    avisos,
    bloqueaConfirmar: avisos.some(a => a.bloqueaConfirmar),
    errorGeneral: null,
  }
}
