// Compras > Importar lista: armado de catálogos a partir de filas de base y
// validación del input que llega del navegador (paso 1b). Funciones puras: la
// server action (lib/actions/compras-import.ts) hace las consultas y delega acá.
//
// Todo lo que llega del navegador sale de un Excel de terceros: contenido no
// confiable. Se valida tipo y tamaño de cada campo y se arma un objeto nuevo
// (nunca se pasa el input tal cual a la base ni a armarVistaPrevia).

import { LIMITE_FILAS, type CampoColumna, type FilaCruda, type MapeoColumnas } from './lectura'
import type { FilaAnterior, Moneda, Plataforma } from './tipos'

// ---------------------------------------------------------------------------
// Tablas nuevas que todavía pueden no existir
// ---------------------------------------------------------------------------

export const AVISO_TABLAS_FALTANTES =
  'Faltan crear las tablas de importación en la base: la vista previa funciona, pero sin perfiles guardados, equivalencias ni lista anterior del proveedor.'

/** Error de supabase-js/PostgREST porque la tabla no existe (migración sin aplicar). */
export function esTablaFaltante(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') return true
  const m = (error.message ?? '').toLowerCase()
  return (m.includes('relation') && m.includes('does not exist')) || m.includes('could not find the table')
}

// ---------------------------------------------------------------------------
// Catálogos
// ---------------------------------------------------------------------------

export interface ProductoRow {
  id: string
  codigo: string | null
  nombre: string | null
  plataforma: string | null
  /** Para la clasificación (capa 2); opcional para no cambiar a quien no la lee */
  categoria?: string | null
}

/** compras_productos + ids de proveedor que tienen precio (compras_precios) para cada uno. */
export function armarProductosCatalogo(
  productos: ProductoRow[],
  precios: { producto_id: string; proveedor_id: string }[],
): { id: string; codigo: string | null; nombre: string; plataforma: string | null; proveedores: string[] }[] {
  const prov = new Map<string, Set<string>>()
  for (const p of precios) {
    const s = prov.get(p.producto_id) ?? new Set<string>()
    s.add(p.proveedor_id)
    prov.set(p.producto_id, s)
  }
  return productos.map(p => ({
    id: p.id,
    codigo: p.codigo,
    nombre: p.nombre ?? '',
    plataforma: p.plataforma,
    proveedores: [...(prov.get(p.id) ?? [])],
  }))
}

/**
 * "Lista anterior" (5.3): filas de compras_importacion_filas de importaciones
 * APLICADAS del proveedor, con la fecha de aplicación de su importación. Las
 * filas de importaciones que no están en el mapa (no aplicadas) se descartan,
 * y también las «Con error» (revisión C1): una fila frenada por el ±30% no
 * puede ser la base de la lista siguiente. Una fila aplicada igual con tilde
 * se guarda como «cambiado», así que sí cuenta.
 */
export function armarFilasAnteriores(
  importaciones: { id: string; aplicada_at: string | null; estado?: string | null; contadores?: Record<string, unknown> | null }[],
  filas: (Omit<FilaAnterior, 'aplicada_at' | 'aplico_costos'> & { importacion_id: string; resultado?: string | null })[],
): FilaAnterior[] {
  const fecha = new Map<string, string>()
  const conCostos = new Map<string, boolean>()
  for (const i of importaciones) {
    if (i.estado !== undefined && i.estado !== null && i.estado !== 'aplicada') continue
    if (i.aplicada_at) fecha.set(i.id, i.aplicada_at)
    if (i.contadores !== undefined) conCostos.set(i.id, typeof i.contadores?.costos_actualizados === 'number')
  }
  const out: FilaAnterior[] = []
  for (const f of filas) {
    const aplicada = fecha.get(f.importacion_id)
    if (!aplicada) continue
    if (f.resultado === 'error') continue
    const aplico = conCostos.get(f.importacion_id)
    out.push({
      clave_comparacion: f.clave_comparacion,
      producto_id: f.producto_id,
      precio_original: f.precio_original === null ? null : Number(f.precio_original),
      moneda: f.moneda,
      incluye_iva: f.incluye_iva,
      alicuota_iva: f.alicuota_iva === null ? null : Number(f.alicuota_iva),
      cotizacion: f.cotizacion === null ? null : Number(f.cotizacion),
      costo_pesos: f.costo_pesos === null ? null : Number(f.costo_pesos),
      aplicada_at: aplicada,
      ...(aplico === undefined ? {} : { aplico_costos: aplico }),
    })
  }
  return out
}

/** Cotización de la importación aplicada más reciente del proveedor en dólares (referencia del campo). */
export function cotizacionAnterior(filas: FilaAnterior[]): { valor: number; fecha: string } | null {
  let mejor: { valor: number; fecha: string } | null = null
  for (const f of filas) {
    if (f.moneda !== 'USD' || f.cotizacion === null || f.cotizacion === undefined || !(Number(f.cotizacion) > 0)) continue
    if (!mejor || f.aplicada_at > mejor.fecha) mejor = { valor: Number(f.cotizacion), fecha: f.aplicada_at }
  }
  return mejor
}

/**
 * Productos con bono (5.3; desde el 12/12/2026 solo para el aviso, no bloquean): toda campaña que no terminó por fecha
 * (sin `hasta`, o `hasta` >= hoy, fecha argentina: el bono vale hasta las
 * 23:59 del día `hasta`) y además toda campaña cuyo precio pleno todavía no se
 * repuso en la tienda (`precioRepuestoAt` vacío), sea cual sea su fecha: el
 * cron de reajuste (bonosParaReajustar) republica esas vencidas con el costo
 * vigente. El cupo agotado no se puede saber sin las ventas, así que una
 * campaña con cupo cuenta igual: criterio conservador, marca de más.
 */
export function productosConBonoNoTerminado(
  registros: { productoId: string; hasta?: string | null; precioRepuestoAt?: string | null }[],
  hoy: string,
): string[] {
  const ids = new Set<string>()
  for (const r of registros) {
    if (!r.productoId) continue
    if (!r.hasta || r.hasta.slice(0, 10) >= hoy || !r.precioRepuestoAt) ids.add(r.productoId)
  }
  return [...ids]
}

// ---------------------------------------------------------------------------
// Validación del input del navegador
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Largo máximo de una celda de texto que se acepta (armarVistaPrevia recorta a 300) */
export const MAX_CELDA = 500
const CAMPOS_CELDA = ['codigo', 'descripcion', 'precio', 'marca', 'ean', 'color', 'alicuota_iva'] as const
export const CAMPOS_COLUMNA: CampoColumna[] = [
  'codigo', 'descripcion', 'precio', 'marca', 'categoria_proveedor', 'ean', 'color', 'alicuota_iva',
]

type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string }

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function esUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

/** Celda cruda: null, número finito, booleano o texto (recortado). Cualquier otra cosa invalida la fila. */
function celda(v: unknown): { ok: true; valor: string | number | boolean | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, valor: null }
  if (typeof v === 'number') return Number.isFinite(v) ? { ok: true, valor: v } : { ok: false }
  if (typeof v === 'boolean') return { ok: true, valor: v }
  if (typeof v === 'string') return { ok: true, valor: v.slice(0, MAX_CELDA) }
  return { ok: false }
}

export interface PerfilPrecioInput {
  moneda: Moneda
  incluyeIva: boolean
  alicuotaIva: number
  formatoNumero: 'coma' | 'punto' | null
}

function validarPerfilPrecio(p: unknown): Resultado<PerfilPrecioInput> {
  if (!esObjeto(p)) return { ok: false, error: 'Falta el perfil de la lista' }
  if (p.moneda !== 'ARS' && p.moneda !== 'USD') return { ok: false, error: 'La moneda tiene que ser pesos o dólares' }
  if (typeof p.incluyeIva !== 'boolean') return { ok: false, error: 'Falta indicar si el precio incluye IVA' }
  if (typeof p.alicuotaIva !== 'number' || !Number.isFinite(p.alicuotaIva) || p.alicuotaIva < 0 || p.alicuotaIva > 100) {
    return { ok: false, error: 'La alícuota de IVA tiene que estar entre 0 y 100' }
  }
  if (p.formatoNumero !== 'coma' && p.formatoNumero !== 'punto' && p.formatoNumero !== null) {
    return { ok: false, error: 'Formato de número inválido' }
  }
  return { ok: true, valor: { moneda: p.moneda, incluyeIva: p.incluyeIva, alicuotaIva: p.alicuotaIva, formatoNumero: p.formatoNumero } }
}

export interface PrevisualizarInput {
  proveedorId: string
  filas: FilaCruda[]
  perfil: PerfilPrecioInput
  cotizacion: number | null
  recalcularPorCotizacion: boolean
  /** plataforma_default del perfil (clasificación, 5.5); viaja dentro de `perfil`, opcional */
  plataformaDefault: Plataforma | null
}

/** Valida y copia el input de previsualizarLista. `original` no viaja en el paso 1 (queda {}). */
export function validarPrevisualizar(input: unknown): Resultado<PrevisualizarInput> {
  if (!esObjeto(input)) return { ok: false, error: 'Datos inválidos' }
  if (!esUuid(input.proveedorId)) return { ok: false, error: 'Elegí un proveedor' }
  if (!Array.isArray(input.filas)) return { ok: false, error: 'No llegaron filas de la lista' }
  if (input.filas.length === 0) return { ok: false, error: 'La lista no tiene filas con datos' }
  if (input.filas.length > LIMITE_FILAS) {
    return { ok: false, error: `La lista tiene ${input.filas.length} filas y el máximo es ${LIMITE_FILAS}` }
  }
  const perfil = validarPerfilPrecio(input.perfil)
  if (!perfil.ok) return perfil
  const cot = input.cotizacion
  if (cot !== null && cot !== undefined && (typeof cot !== 'number' || !Number.isFinite(cot) || cot <= 0 || cot > 1e7)) {
    return { ok: false, error: 'La cotización tiene que ser un número mayor a cero' }
  }
  if (typeof input.recalcularPorCotizacion !== 'boolean') return { ok: false, error: 'Datos inválidos' }
  const pd = (input.perfil as Record<string, unknown>).plataformaDefault
  if (pd !== null && pd !== undefined && pd !== 'gocelular' && pd !== 'gomarket') return { ok: false, error: 'Plataforma inválida' }

  const vistas = new Set<number>()
  const filas: FilaCruda[] = []
  for (let i = 0; i < input.filas.length; i++) {
    const f = input.filas[i]
    if (!esObjeto(f)) return { ok: false, error: `Fila ${i + 1} inválida` }
    const n = f.fila
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 1_000_000) return { ok: false, error: `Fila ${i + 1} sin número de fila válido` }
    if (vistas.has(n)) return { ok: false, error: `La fila ${n} llegó dos veces` }
    vistas.add(n)
    const out: Record<string, unknown> = { fila: n }
    for (const campo of CAMPOS_CELDA) {
      const c = celda(f[campo])
      if (!c.ok) return { ok: false, error: `Fila ${n}: valor inválido en ${campo}` }
      out[campo] = c.valor
    }
    const cat = f.categoria_proveedor
    if (cat !== null && cat !== undefined && typeof cat !== 'string') return { ok: false, error: `Fila ${n}: categoría inválida` }
    out.categoria_proveedor = typeof cat === 'string' ? cat.slice(0, MAX_CELDA) : null
    out.original = {}
    filas.push(out as unknown as FilaCruda)
  }

  return {
    ok: true,
    valor: {
      proveedorId: input.proveedorId,
      filas,
      perfil: perfil.valor,
      cotizacion: cot === null || cot === undefined ? null : cot,
      recalcularPorCotizacion: input.recalcularPorCotizacion,
      plataformaDefault: (pd ?? null) as Plataforma | null,
    },
  }
}

export interface PerfilInput {
  proveedorId: string
  nombre: string | null
  firmaEncabezados: string
  hoja: string | null
  filaEncabezado: number | null
  columnas: MapeoColumnas
  moneda: Moneda
  incluyeIva: boolean
  alicuotaIva: number
  formatoNumero: 'coma' | 'punto' | null
  plataformaDefault: Plataforma | null
  plazoDefault: string | null
}

function textoOpcional(v: unknown, max: number): Resultado<string | null> {
  if (v === null || v === undefined) return { ok: true, valor: null }
  if (typeof v !== 'string') return { ok: false, error: 'Texto inválido' }
  const s = v.trim()
  if (s.length > max) return { ok: false, error: `Texto de más de ${max} caracteres` }
  return { ok: true, valor: s === '' ? null : s }
}

/** Valida el perfil de columnas a guardar. Exige descripción y precio (supuesto S1: el código puede faltar). */
export function validarPerfil(input: unknown): Resultado<PerfilInput> {
  if (!esObjeto(input)) return { ok: false, error: 'Datos inválidos' }
  if (!esUuid(input.proveedorId)) return { ok: false, error: 'Elegí un proveedor' }
  if (typeof input.firmaEncabezados !== 'string' || input.firmaEncabezados.length === 0 || input.firmaEncabezados.length > 5000) {
    return { ok: false, error: 'Encabezados inválidos' }
  }
  const nombre = textoOpcional(input.nombre, 100)
  if (!nombre.ok) return nombre
  const hoja = textoOpcional(input.hoja, 200)
  if (!hoja.ok) return hoja
  const plazo = textoOpcional(input.plazoDefault, 50)
  if (!plazo.ok) return plazo
  const fe = input.filaEncabezado
  if (fe !== null && fe !== undefined && (typeof fe !== 'number' || !Number.isInteger(fe) || fe < 0 || fe > 10000)) {
    return { ok: false, error: 'Fila de encabezado inválida' }
  }
  if (!esObjeto(input.columnas)) return { ok: false, error: 'Falta el mapeo de columnas' }
  const columnas: MapeoColumnas = {}
  const usadas = new Set<number>()
  for (const [k, v] of Object.entries(input.columnas)) {
    if (!(CAMPOS_COLUMNA as string[]).includes(k)) return { ok: false, error: `Columna desconocida: ${k.slice(0, 40)}` }
    if (v === null || v === undefined) continue
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 500) return { ok: false, error: 'Índice de columna inválido' }
    if (usadas.has(v)) return { ok: false, error: 'Una misma columna no puede ser dos cosas' }
    usadas.add(v)
    columnas[k as CampoColumna] = v
  }
  if (columnas.descripcion === undefined) return { ok: false, error: 'Indicá qué columna es la descripción' }
  if (columnas.precio === undefined) return { ok: false, error: 'Indicá qué columna es el precio' }
  const precio = validarPerfilPrecio(input)
  if (!precio.ok) return precio
  const pd = input.plataformaDefault
  if (pd !== null && pd !== undefined && pd !== 'gocelular' && pd !== 'gomarket') return { ok: false, error: 'Plataforma inválida' }

  return {
    ok: true,
    valor: {
      proveedorId: input.proveedorId,
      nombre: nombre.valor,
      firmaEncabezados: input.firmaEncabezados,
      hoja: hoja.valor,
      filaEncabezado: fe === undefined ? null : (fe as number | null),
      columnas,
      ...precio.valor,
      plataformaDefault: (pd ?? null) as Plataforma | null,
      plazoDefault: plazo.valor,
    },
  }
}
