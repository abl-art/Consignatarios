// Compras > Importar lista: lectura de la planilla YA PARSEADA (diseño 5.1).
//
// Recibe matrices de celdas (lo que devuelve XLSX.utils.sheet_to_json(hoja,
// { header: 1, blankrows: true, defval: null }) o papaparse) y resuelve:
// fila de encabezado, mapeo de columnas propuesto, firma de encabezados,
// hoja sugerida, filas de sección (categoría del proveedor) y límites.
//
// Módulo isomorfo a propósito (sin imports de node ni de `xlsx`): el paso 1b
// lo puede usar en el navegador para la pantalla "Decime qué es cada columna".

export const LIMITE_FILAS = 5000
export const LIMITE_BYTES = 5 * 1024 * 1024

export type CampoColumna =
  | 'codigo'
  | 'descripcion'
  | 'precio'
  | 'marca'
  | 'categoria_proveedor'
  | 'ean'
  | 'color'
  | 'alicuota_iva'

/** Campo → índice de columna (0-based). Es lo que se guarda en compras_import_perfiles.columnas. */
export type MapeoColumnas = Partial<Record<CampoColumna, number>>

/** Fila de datos tal como vino, con las columnas mapeadas separadas (valores crudos). */
export interface FilaCruda {
  /** Número de fila de la planilla, 1-based (índice en la matriz + 1) */
  fila: number
  codigo: unknown
  descripcion: unknown
  precio: unknown
  marca: unknown
  ean: unknown
  color: unknown
  alicuota_iva: unknown
  /** De la columna de categoría si está mapeada y tiene valor; si no, de la última fila de sección */
  categoria_proveedor: string | null
  /** Todas las celdas de la fila, con el título del encabezado como clave (para fila_original) */
  original: Record<string, unknown>
}

export interface FilaIgnorada {
  fila: number
  motivo: 'seccion' | 'total'
}

export interface ResultadoExtraccion {
  filas: FilaCruda[]
  ignoradas: FilaIgnorada[]
  /** Texto de cada fila tomada como título de sección (para que se vea si se perdió un producto) */
  secciones: { fila: number; texto: string }[]
  /** Error que impide seguir (ej. más de 5.000 filas). Con error, filas viene vacío. */
  error?: string
}

// Orden = prioridad cuando un título matchea dos campos ("Cód. barras" es EAN,
// no código; "Precio c/IVA" es precio, no alícuota).
const SINONIMOS: [CampoColumna, string[]][] = [
  ['ean', ['ean', 'ean13', 'upc', 'gtin', 'barras', 'barra', 'barcode']],
  ['codigo', ['codigo', 'cod', 'sku', 'art', 'articulo', 'part number', 'pn']],
  ['descripcion', ['descripcion', 'detalle', 'producto', 'nombre', 'desc']],
  ['precio', ['precio', 'costo', 'neto', 'usd', '$', 'u$s', 'us$', 'importe', 'valor']],
  ['marca', ['marca']],
  ['categoria_proveedor', ['categoria', 'rubro', 'familia', 'linea']],
  ['color', ['color']],
  ['alicuota_iva', ['iva', 'alicuota']],
]

function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** Título normalizado: minúsculas, sin acentos, espacios unificados. */
export function normalizarTitulo(valor: unknown): string {
  if (valor === null || valor === undefined) return ''
  return sinAcentos(String(valor)).toLowerCase().replace(/[\s\u00a0]+/g, ' ').trim()
}

function tokens(titulo: string): string[] {
  return titulo.replace(/[^a-z0-9$]+/g, ' ').trim().split(' ').filter(Boolean)
}

function contieneSecuencia(ts: string[], sinonimo: string): boolean {
  const s = sinonimo.split(' ')
  for (let i = 0; i + s.length <= ts.length; i++) {
    if (s.every((p, k) => ts[i + k] === p)) return true
  }
  return false
}

/** Qué campo parece ser una columna por su título (null si no se reconoce). */
export function detectarCampo(titulo: unknown): CampoColumna | null {
  const ts = tokens(normalizarTitulo(titulo))
  if (ts.length === 0) return null
  for (const [campo, sinonimos] of SINONIMOS) {
    if (sinonimos.some(s => contieneSecuencia(ts, s))) return campo
  }
  return null
}

/** Primera fila con al menos 3 celdas reconocibles como títulos (null = sin encabezado). */
export function detectarFilaEncabezado(matriz: unknown[][], maxFilas = 50): number | null {
  const tope = Math.min(matriz.length, maxFilas)
  for (let i = 0; i < tope; i++) {
    const fila = matriz[i] ?? []
    const reconocidas = fila.filter(c => detectarCampo(c) !== null).length
    if (reconocidas >= 3) return i
  }
  return null
}

/** Propuesta de mapeo por sinónimos. Cada campo se asigna una vez: gana la primera columna. */
export function proponerMapeo(encabezado: unknown[]): MapeoColumnas {
  const mapeo: MapeoColumnas = {}
  encabezado.forEach((titulo, j) => {
    const campo = detectarCampo(titulo)
    if (campo && mapeo[campo] === undefined) mapeo[campo] = j
  })
  return mapeo
}

/** Títulos normalizados unidos por "|", sin vacíos al final. Si coincide, el perfil se aplica solo. */
export function firmaEncabezados(encabezado: unknown[]): string {
  const titulos = encabezado.map(normalizarTitulo)
  while (titulos.length && titulos[titulos.length - 1] === '') titulos.pop()
  return titulos.join('|')
}

function vacia(c: unknown): boolean {
  return c === null || c === undefined || (typeof c === 'string' && c.replace(/[\s\u00a0\u200b\ufeff]/g, '') === '')
}

function pareceNumero(c: unknown): boolean {
  if (typeof c === 'number') return Number.isFinite(c)
  return typeof c === 'string' && /^[\s$a-zA-Z]*-?[\d.,\s]+$/.test(c.trim()) && /\d/.test(c)
}

/** Hoja propuesta: la que tiene más filas con precio. Empate o ninguna: la primera. */
export function elegirHoja(hojas: { nombre: string; matriz: unknown[][] }[]): string | null {
  if (hojas.length === 0) return null
  let mejor = hojas[0].nombre
  let mejorCuenta = 0
  for (const h of hojas) {
    const enc = detectarFilaEncabezado(h.matriz)
    if (enc === null) continue
    const col = proponerMapeo(h.matriz[enc]).precio
    if (col === undefined) continue
    let cuenta = 0
    for (let i = enc + 1; i < h.matriz.length; i++) {
      const c = h.matriz[i]?.[col]
      if (!vacia(c) && pareceNumero(c)) cuenta++
    }
    if (cuenta > mejorCuenta) {
      mejor = h.nombre
      mejorCuenta = cuenta
    }
  }
  return mejor
}

/** 5000 → "5.000" (sin depender del ICU del runtime) */
function miles(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function texto(c: unknown): string | null {
  if (vacia(c)) return null
  return String(c).replace(/[\s\u00a0]+/g, ' ').trim()
}

/**
 * Filas de datos debajo del encabezado. Se ignoran:
 * - vacías (sin registro);
 * - sección: una sola celda con texto no numérico y sin precio, fuera de la
 *   columna de descripción → su texto pasa a ser la categoría del proveedor de
 *   las filas siguientes (texto solo en la descripción = producto sin precio);
 * - totales: la primera celda con texto empieza con "total"/"subtotal".
 */
export function extraerFilas(
  matriz: unknown[][],
  filaEncabezado: number,
  columnas: MapeoColumnas,
): ResultadoExtraccion {
  const encabezado = matriz[filaEncabezado] ?? []
  const titulos = encabezado.map((t, j) => texto(t) ?? `col${j + 1}`)
  const filas: FilaCruda[] = []
  const ignoradas: FilaIgnorada[] = []
  const secciones: { fila: number; texto: string }[] = []
  let seccion: string | null = null

  const celda = (row: unknown[], campo: CampoColumna): unknown => {
    const j = columnas[campo]
    if (j === undefined) return null
    const v = row[j]
    return vacia(v) ? null : v
  }

  for (let i = filaEncabezado + 1; i < matriz.length; i++) {
    const row = matriz[i] ?? []
    const noVacias = row.map((c, j) => ({ c, j })).filter(x => !vacia(x.c))
    if (noVacias.length === 0) continue

    const primera = noVacias[0].c
    if (typeof primera === 'string' && /^(sub\s*)?total(es)?\b/.test(normalizarTitulo(primera))) {
      ignoradas.push({ fila: i + 1, motivo: 'total' })
      continue
    }
    // Sección: una sola celda de texto, sin precio, que NO está en la columna de
    // descripción. Un texto solo en la descripción es un producto sin precio
    // (sale "Con error: Precio vacío"): mejor una fila de más que un producto perdido.
    const enDescripcion = columnas.descripcion !== undefined && noVacias[0].j === columnas.descripcion
    if (noVacias.length === 1 && typeof primera === 'string' && !pareceNumero(primera) && celda(row, 'precio') === null && !enDescripcion) {
      seccion = texto(primera)
      ignoradas.push({ fila: i + 1, motivo: 'seccion' })
      if (seccion) secciones.push({ fila: i + 1, texto: seccion })
      continue
    }

    const original: Record<string, unknown> = {}
    const ancho = Math.max(titulos.length, row.length)
    for (let j = 0; j < ancho; j++) {
      let clave = titulos[j] ?? `col${j + 1}`
      if (clave in original) clave = `${clave} (${j + 1})`
      original[clave] = row[j] ?? null
    }

    const catColumna = texto(celda(row, 'categoria_proveedor'))
    filas.push({
      fila: i + 1,
      codigo: celda(row, 'codigo'),
      descripcion: celda(row, 'descripcion'),
      precio: celda(row, 'precio'),
      marca: celda(row, 'marca'),
      ean: celda(row, 'ean'),
      color: celda(row, 'color'),
      alicuota_iva: celda(row, 'alicuota_iva'),
      categoria_proveedor: catColumna ?? seccion,
      original,
    })
  }

  if (filas.length > LIMITE_FILAS) {
    return {
      filas: [],
      ignoradas,
      secciones,
      error: `La planilla tiene ${miles(filas.length)} filas de datos y el máximo es ${miles(LIMITE_FILAS)} filas. Dividila en partes.`,
    }
  }
  return { filas, ignoradas, secciones }
}
