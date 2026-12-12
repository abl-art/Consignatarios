// Compras > Importar lista: clasificación automática por capas (diseño 5.5).
// Pura e isomorfa (sin imports de node): la usa armarVistaPrevia en el
// servidor y la pantalla en el navegador (palabraDistintiva, propuestas).
//
// Por fila decide la plataforma (GoCelular / GoMarket) y, dentro de ella, el
// grupo (Celulares / Addons) o la categoría de GoMarket. Se usa la primera
// capa que responde:
//   1  corrección guardada (proveedor + clave de la fila)     → 100
//   2  el producto ya existe (se cruzó en forma segura)        → 100
//   3  regla aprendida: categoría del proveedor > patrón       → 90
//   4  palabras clave y marca                                  → 50 a 85
// Nunca devuelve una categoría de GoMarket que no esté en la lista recibida
// (commerce_categories en vivo): una regla o un producto que apuntan a otra
// se ignoran o quedan en rojo.

import { MARCAS_CELULARES } from '@/lib/compras-modelos-filtros'
import type { ClasifReglaRow, Plataforma } from './tipos'

export type Grupo = 'Celulares' | 'Addons'
export type Semaforo = 'verde' | 'amarillo' | 'rojo'
export type OrigenClasificacion =
  | 'correccion'
  | 'catalogo'
  | 'regla_categoria_proveedor'
  | 'regla_patron'
  | 'palabras_clave'
  | 'sin_senales'

export interface CategoriaGomarket {
  id: string
  name: string
}

/** Un destino posible para la fila (las opciones de "un clic para cambiar") */
export interface OpcionClasificacion {
  plataforma: Plataforma
  grupo: Grupo | null
  categoriaId: string | null
  categoria: string | null
}

export interface ClasificacionFila {
  plataforma: Plataforma | null
  /** Solo GoCelular */
  grupo: Grupo | null
  /** Nombre de la categoría de GoMarket (solo GoMarket) */
  categoria: string | null
  /** id de commerce_categories (lo que se guarda); solo GoMarket */
  categoriaId: string | null
  confianza: number
  semaforo: Semaforo
  origen: OrigenClasificacion
  /** Capa que respondió (1 a 4); null = sin señales */
  capa: 1 | 2 | 3 | 4 | null
  /** Alternativas a elegir (tipos superpuestos, señales que chocan). Vacío si no hay */
  opciones: OpcionClasificacion[]
  /** Explicación en palabras para la pantalla */
  motivo: string
}

export type ReglaClasif = Pick<ClasifReglaRow, 'tipo' | 'alcance' | 'valor' | 'plataforma' | 'grupo' | 'categoria' | 'updated_at'>

export interface ProductoClasif {
  id: string
  plataforma: string | null
  /** compras_productos.categoria (texto libre en GoCelular; nombre de GoMarket en GoMarket) */
  categoria: string | null
  /** compras_producto_extra.grupo, si está cargado */
  grupo: Grupo | null
}

export interface ContextoClasificacion {
  proveedorId: string
  /** compras_import_perfiles.plataforma_default */
  plataformaDefault: Plataforma | null
  /** getCategoriasGomarketConId(); [] si no se pudo leer */
  categoriasGomarket: CategoriaGomarket[]
  /** compras_clasif_reglas (exactas y por categoría del proveedor de ESTE proveedor + patrones) */
  reglas: ReglaClasif[]
  productos: ProductoClasif[]
}

export interface FilaParaClasificar {
  /** claveFila (la misma de equivalencias): valor de la regla exacta */
  clave: string
  codigo: string | null
  descripcion: string
  marca: string | null
  categoriaProveedor: string | null
  /** Producto cruzado en forma segura (null si sugerido, nuevo o ambiguo) */
  productoId: string | null
}

// ---------------------------------------------------------------------------
// Umbrales y textos
// ---------------------------------------------------------------------------

export const UMBRAL_VERDE = 85
export const UMBRAL_AMARILLO = 60

export function semaforoDe(confianza: number): Semaforo {
  if (confianza >= UMBRAL_VERDE) return 'verde'
  if (confianza >= UMBRAL_AMARILLO) return 'amarillo'
  return 'rojo'
}

export const NOMBRE_PLATAFORMA: Record<Plataforma, string> = { gocelular: 'GoCelular', gomarket: 'GoMarket' }

/** "GoCelular / Addons", "GoMarket / Línea blanca", "GoMarket / sin categoría" */
export function etiquetaDestino(d: { plataforma: Plataforma | null; grupo: Grupo | null; categoria: string | null }): string {
  if (!d.plataforma) return 'Sin categoría'
  const segundo = d.plataforma === 'gocelular' ? d.grupo : d.categoria
  return `${NOMBRE_PLATAFORMA[d.plataforma]} / ${segundo ?? 'sin categoría'}`
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

function plano(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function tokens(s: string): string[] {
  return plano(s).split(/[^a-z0-9]+/).filter(Boolean)
}

/** Clave de una categoría (de GoMarket o del proveedor) para comparar: sin acentos ni signos. */
function claveCategoria(s: string): string {
  return tokens(s).join(' ')
}

/** Valor de la regla por categoría del proveedor: minúsculas, sin acentos, espacios unificados. */
export function normalizarCategoriaProveedor(s: string | null | undefined): string | null {
  if (typeof s !== 'string') return null
  const n = plano(s).replace(/\s+/g, ' ').trim()
  return n === '' ? null : n.slice(0, 200)
}

/**
 * Valor de una regla por patrón (vale para TODOS los proveedores): una palabra
 * o frase corta, normalizada como los tokens. No sirve si es corta (menos de
 * 4 caracteres), si tiene un token solo numérico o sin letras, o si no tiene
 * ninguna palabra de 4+ letras que no sea de relleno, color o marca.
 */
export function validarPatron(s: string | null | undefined): { ok: true; valor: string } | { ok: false; error: string } {
  const error = 'La palabra para la regla tiene que tener al menos 4 letras y no puede ser un número, un color, una marca ni una palabra de relleno («con», «para»…)'
  if (typeof s !== 'string') return { ok: false, error }
  const lista = tokens(s)
  const n = lista.join(' ')
  if (n.length < 4 || n.length > 40) return { ok: false, error }
  if (lista.some(t => !/[a-z]/.test(t))) return { ok: false, error }
  const util = lista.some(t => t.replace(/\d/g, '').length >= 4 && !RELLENO.has(t) && !COLORES.has(t) && !MARCAS.has(t))
  if (!util) return { ok: false, error }
  return { ok: true, valor: n }
}

export function normalizarPatron(s: string | null | undefined): string | null {
  const v = validarPatron(s)
  return v.ok ? v.valor : null
}

/** Texto preparado para buscar palabras (con plurales simples) y frases enteras. */
interface Texto {
  palabras: Set<string>
  /** tokens unidos con espacio y con espacios a los costados */
  frase: string
  lista: string[]
}

function preparar(s: string): Texto {
  const lista = tokens(s)
  const palabras = new Set<string>()
  for (const t of lista) {
    palabras.add(t)
    if (t.length > 4 && t.endsWith('es')) palabras.add(t.slice(0, -2))
    if (t.length > 3 && t.endsWith('s')) palabras.add(t.slice(0, -1))
    // "book4", "pad6": la parte de letras también cuenta como palabra
    const m = /^([a-z]{3,})\d+$/.exec(t)
    if (m) palabras.add(m[1])
  }
  return { palabras, frase: ` ${lista.join(' ')} `, lista }
}

function contiene(t: Texto, entrada: string): boolean {
  return entrada.includes(' ') ? t.frase.includes(` ${entrada} `) : t.palabras.has(entrada)
}

function coincidencias(t: Texto, entradas: readonly string[]): string[] {
  return entradas.filter(e => contiene(t, e))
}

// ---------------------------------------------------------------------------
// Diccionarios de la capa 4 (vocabulario general de cada rubro, no copiado de
// SKU concretos: ver la medición de 5.11)
// ---------------------------------------------------------------------------

/** Palabras de accesorio: si aparecen, las palabras de producto se ignoran */
const ACCESORIO = [
  'funda', 'cargador', 'vidrio', 'templado', 'cable', 'soporte', 'control remoto', 'repuesto', 'adaptador',
  'protector', 'film', 'estuche', 'correa', 'mochila', 'kit de seguridad', 'accesorio', 'hidrogel', 'case',
  // Almacenamiento: tienen marca de celular y "128GB", pero no son celulares
  'micro sd', 'microsd', 'sd', 'ssd', 'pendrive', 'memoria', 'hdd', 'disco externo',
] as const

const MARCAS = new Set([...MARCAS_CELULARES.map(m => m.toLowerCase()), 'moto', 'redmi'])
const PALABRAS_CELULAR = ['celular', 'smartphone', '5g', 'dual sim', 'iphone', 'telefonia'] as const
/** Memoria con unidad (128GB, 1TB) o par RAM/almacenamiento plausible (4/64, 8+256, 12/512); "8/10 kg" no */
const MEMORIA_UNIDAD = /\b\d{1,4} ?(gb|tb)\b/
const MEMORIA_PAR = /\b(\d{1,2}) ?[/+] ?(\d{2,4})\b(?! ?(kg|kgs|l|lt|lts|w|cm|mm|v|hp)\b)/g
const RAM = new Set([1, 2, 3, 4, 6, 8, 12, 16, 18, 24, 32])
const ALMACENAMIENTO = new Set([16, 32, 64, 128, 256, 512, 1024])

function tieneMemoria(texto: string): boolean {
  if (MEMORIA_UNIDAD.test(texto)) return true
  for (const m of texto.matchAll(MEMORIA_PAR)) {
    if (RAM.has(Number(m[1])) && ALMACENAMIENTO.has(Number(m[2]))) return true
  }
  return false
}

/** Modelo típico de celular: A36, G35, S24, X8b, "Note 14", "Edge 50" */
function tieneModeloCelular(lista: string[]): boolean {
  return lista.some((t, i) => /^[a-z]{1,2}\d{1,3}[a-z]{0,2}$/.test(t) || ((t === 'note' || t === 'edge') && /^\d{1,3}$/.test(lista[i + 1] ?? '')))
}

/** Tipos que existen en los dos catálogos (decisión 11) → categoría de GoMarket que les corresponde */
const SUPERPUESTOS: { tipo: string; palabras: readonly string[]; gomarket: string }[] = [
  { tipo: 'smartwatch', palabras: ['smartwatch', 'watch', 'reloj', 'pulsera', 'band', 'smartband'], gomarket: 'tv sonido y electronicos' },
  { tipo: 'auricular', palabras: ['auricular', 'buds', 'earbuds', 'earphone', 'headphone', 'headset', 'airpods'], gomarket: 'tv sonido y electronicos' },
  { tipo: 'parlante', palabras: ['parlante', 'speaker', 'bocina', 'altavoz', 'jbl'], gomarket: 'tv sonido y electronicos' },
  { tipo: 'tablet', palabras: ['tablet', 'tab', 'ipad', 'pad', 'matepad'], gomarket: 'tablets y computadoras' },
]

/** Categorías de GoMarket por su nombre normalizado. Solo se usan las que vienen en la lista. */
const GOMARKET: Record<string, readonly string[]> = {
  'linea blanca': ['heladera', 'refrigerador', 'freezer', 'lavarropas', 'lavasecarropas', 'secarropas', 'lavavajillas', 'cocina', 'anafe', 'no frost'],
  climatizacion: ['aire', 'acondicionado', 'split', 'estufa', 'ventilador', 'calefactor', 'caloventor', 'climatizador', 'frigorias'],
  movilidad: ['monopatin', 'bicicleta', 'bici', 'scooter', 'patineta', 'rodado'],
  'tv sonido y electronicos': ['tv', 'televisor', 'smart tv', 'barra de sonido', 'soundbar', 'home theater', 'proyector', 'projector', 'minicomponente'],
  'tablets y computadoras': ['notebook', 'laptop', 'computadora', 'pc', 'monitor', 'impresora', 'chromebook', 'all in one', 'book', 'magicbook', 'macbook'],
  'pequenos electrodomesticos': [
    'microondas', 'licuadora', 'cafetera', 'pava', 'tostadora', 'batidora', 'aspiradora', 'plancha', 'freidora',
    'secador', 'procesadora', 'minipimer', 'sandwichera', 'exprimidor', 'horno electrico', 'robot', 'vacuum',
  ],
}

/** Palabras de producto para la construcción "… para <producto>" */
const PRODUCTOS_PARA = [
  ...PALABRAS_CELULAR, 'tablet', 'notebook', 'tv', 'televisor', 'heladera', 'auto', 'moto', 'bicicleta', 'monopatin',
  ...SUPERPUESTOS.flatMap(s => s.palabras), ...Object.values(GOMARKET).flat(),
]

// ---------------------------------------------------------------------------
// Preparación (una vez por vista previa)
// ---------------------------------------------------------------------------

export interface Clasificador {
  proveedorId: string
  plataformaDefault: Plataforma | null
  categoriaPorId: Map<string, CategoriaGomarket>
  /** clave normalizada del nombre → categoría */
  categoriaPorClave: Map<string, CategoriaGomarket>
  exactas: Map<string, ReglaClasif>
  porCategoriaProveedor: Map<string, ReglaClasif>
  patrones: ReglaClasif[]
  productos: Map<string, ProductoClasif>
}

function masNueva(a: ReglaClasif | undefined, b: ReglaClasif): ReglaClasif {
  return !a || (b.updated_at ?? '') > (a.updated_at ?? '') ? b : a
}

export function prepararClasificador(c: ContextoClasificacion): Clasificador {
  const categoriaPorId = new Map<string, CategoriaGomarket>()
  const categoriaPorClave = new Map<string, CategoriaGomarket>()
  for (const cat of c.categoriasGomarket) {
    if (!cat || typeof cat.id !== 'string' || typeof cat.name !== 'string' || !cat.id || !cat.name) continue
    categoriaPorId.set(cat.id, cat)
    categoriaPorClave.set(claveCategoria(cat.name), cat)
  }
  const exactas = new Map<string, ReglaClasif>()
  const porCategoriaProveedor = new Map<string, ReglaClasif>()
  const patrones: ReglaClasif[] = []
  for (const r of c.reglas) {
    if (r.tipo === 'exacta' && r.alcance === c.proveedorId) exactas.set(r.valor, masNueva(exactas.get(r.valor), r))
    else if (r.tipo === 'categoria_proveedor' && r.alcance === c.proveedorId) {
      const v = normalizarCategoriaProveedor(r.valor)
      if (v) porCategoriaProveedor.set(v, masNueva(porCategoriaProveedor.get(v), r))
    } else if (r.tipo === 'patron') {
      const v = normalizarPatron(r.valor)
      if (v) patrones.push({ ...r, valor: v })
    }
  }
  // A igualdad de especificidad, la más nueva primero
  patrones.sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
  return {
    proveedorId: c.proveedorId,
    plataformaDefault: c.plataformaDefault,
    categoriaPorId,
    categoriaPorClave,
    exactas,
    porCategoriaProveedor,
    patrones,
    productos: new Map(c.productos.map(p => [p.id, p])),
  }
}

// ---------------------------------------------------------------------------
// Clasificación
// ---------------------------------------------------------------------------

function resultado(
  destino: OpcionClasificacion | { plataforma: Plataforma | null; grupo: Grupo | null; categoriaId: string | null; categoria: string | null },
  confianza: number,
  origen: OrigenClasificacion,
  capa: ClasificacionFila['capa'],
  motivo: string,
  opciones: OpcionClasificacion[] = [],
): ClasificacionFila {
  const semaforo = semaforoDe(confianza)
  // Rojo = sin categoría: no se muestra un destino propuesto. La plataforma
  // queda solo si todas las opciones coinciden en ella.
  const rojo = semaforo === 'rojo'
  const plataforma = rojo && opciones.some(o => o.plataforma !== destino.plataforma) ? null : destino.plataforma
  return {
    plataforma,
    grupo: rojo ? null : destino.grupo,
    categoria: rojo ? null : destino.categoria,
    categoriaId: rojo ? null : destino.categoriaId,
    confianza,
    semaforo,
    origen,
    capa,
    opciones,
    motivo,
  }
}

/** Destino de una regla, validado contra las opciones reales. null = la regla no sirve (se ignora). */
function destinoDeRegla(r: ReglaClasif, k: Clasificador): OpcionClasificacion | null {
  if (r.plataforma === 'gocelular') {
    if (r.grupo !== 'Celulares' && r.grupo !== 'Addons') return null
    return { plataforma: 'gocelular', grupo: r.grupo, categoriaId: null, categoria: null }
  }
  if (r.plataforma === 'gomarket') {
    const cat = r.categoria ? k.categoriaPorId.get(r.categoria) : undefined
    if (!cat) return null
    return { plataforma: 'gomarket', grupo: null, categoriaId: cat.id, categoria: cat.name }
  }
  return null
}

const GOCELULAR = (grupo: Grupo): OpcionClasificacion => ({ plataforma: 'gocelular', grupo, categoriaId: null, categoria: null })
const gomarket = (cat: CategoriaGomarket): OpcionClasificacion => ({ plataforma: 'gomarket', grupo: null, categoriaId: cat.id, categoria: cat.name })

function mismoDestino(a: OpcionClasificacion, b: OpcionClasificacion): boolean {
  return a.plataforma === b.plataforma && a.grupo === b.grupo && a.categoriaId === b.categoriaId
}

/** Puntaje de 5.5: una señal 60, dos 75, tres o más 85; señal + categoría del proveedor que coincide = 85 */
function puntaje(senales: number, coincideCategoriaProveedor: boolean): number {
  if (senales >= 3 || (senales >= 1 && coincideCategoriaProveedor)) return 85
  if (senales === 2) return 75
  return 60
}

/** Distancia de edición (Levenshtein) con corte: devuelve tope + 1 si la pasa. */
export function distanciaEdicion(a: string, b: string, tope: number): number {
  if (Math.abs(a.length - b.length) > tope) return tope + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let minFila = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (cur[j] < minFila) minFila = cur[j]
    }
    if (minFila > tope) return tope + 1
    prev = cur
  }
  return prev[b.length]
}

/** Tope de errores de tipeo según el largo: nada en textos cortos, 1 hasta 11 letras, 2 desde 12. */
function topeTipeo(largo: number): number {
  if (largo < 6) return 0
  return largo < 12 ? 1 : 2
}

/**
 * Categoría de GoMarket por su NOMBRE escrito en la lista: igual sin acentos,
 * signos ni mayúsculas, o con un error de tipeo chico ("Prquenos
 * Electrodomesticos"). Tiene que haber una sola candidata a la menor
 * distancia; si dos empatan, no se elige.
 */
export function categoriaPorNombre(texto: string | null, k: Pick<Clasificador, 'categoriaPorClave'>): CategoriaGomarket | null {
  if (!texto) return null
  const c = claveCategoria(texto)
  if (!c) return null
  const exacta = k.categoriaPorClave.get(c)
  if (exacta) return exacta
  const tope = topeTipeo(c.length)
  if (tope === 0) return null
  let mejor: CategoriaGomarket | null = null
  let mejorD = tope + 1
  let empate = false
  for (const [clave, cat] of k.categoriaPorClave) {
    const d = distanciaEdicion(c, clave, tope)
    if (d < mejorD) { mejor = cat; mejorD = d; empate = false }
    else if (d === mejorD && d <= tope) empate = true
  }
  return mejorD <= tope && !empate ? mejor : null
}

/** A qué destino apunta la categoría del proveedor por sí sola (o un tipo superpuesto) */
function destinoCategoriaProveedor(
  cp: string | null,
  k: Clasificador,
): { destino: OpcionClasificacion | null; superpuesto: (typeof SUPERPUESTOS)[number] | null; porNombre: boolean } {
  if (!cp) return { destino: null, superpuesto: null, porNombre: false }
  const porNombre = categoriaPorNombre(cp, k)
  if (porNombre) return { destino: gomarket(porNombre), superpuesto: null, porNombre: true }
  const t = preparar(cp)
  const sup = SUPERPUESTOS.find(s => coincidencias(t, s.palabras).length > 0) ?? null
  if (sup) return { destino: null, superpuesto: sup, porNombre: false }
  if (coincidencias(t, ACCESORIO).length) return { destino: GOCELULAR('Addons'), superpuesto: null, porNombre: false }
  if (coincidencias(t, PALABRAS_CELULAR).length) return { destino: GOCELULAR('Celulares'), superpuesto: null, porNombre: false }
  for (const [clave, palabras] of Object.entries(GOMARKET)) {
    const cat = k.categoriaPorClave.get(clave)
    if (cat && coincidencias(t, palabras).length) return { destino: gomarket(cat), superpuesto: null, porNombre: false }
  }
  return { destino: null, superpuesto: null, porNombre: false }
}

interface Accesorio {
  palabras: string[]
  construccionPara: boolean
  esKit: boolean
}

/** Accesorio (palabra de accesorio, "… para <producto>" o kit KS-), o null */
function detectarAccesorio(f: Pick<FilaParaClasificar, 'descripcion' | 'marca' | 'codigo'>): Accesorio | null {
  const t = preparar([f.descripcion, f.marca ?? ''].join(' '))
  const palabras = coincidencias(t, ACCESORIO)
  const iPara = t.lista.indexOf('para')
  const construccionPara = iPara >= 0 && PRODUCTOS_PARA.some(p => contiene(preparar(t.lista.slice(iPara + 1).join(' ')), p))
  const esKit = (f.codigo ?? '').toUpperCase().startsWith('KS-')
  return palabras.length || construccionPara || esKit ? { palabras, construccionPara, esKit } : null
}

function capa4(f: FilaParaClasificar, k: Clasificador): ClasificacionFila {
  const t = preparar([f.descripcion, f.marca ?? ''].join(' '))
  const cp = destinoCategoriaProveedor(f.categoriaProveedor, k)
  const motivoCp = f.categoriaProveedor ? ` + categoría del proveedor «${f.categoriaProveedor}»` : ''

  // Señales de producto
  const acc = detectarAccesorio(f)
  const accesorio = acc?.palabras ?? []
  const construccionPara = acc?.construccionPara ?? false
  const esKit = acc?.esKit ?? false
  const superpuesto = SUPERPUESTOS.find(s => coincidencias(t, s.palabras).length > 0) ?? null
  const gm = new Map<string, { cat: CategoriaGomarket | null; palabras: string[] }>()
  for (const [clave, palabras] of Object.entries(GOMARKET)) {
    const m = coincidencias(t, palabras)
    if (m.length) gm.set(clave, { cat: k.categoriaPorClave.get(clave) ?? null, palabras: m })
  }
  const marca = t.lista.some(x => MARCAS.has(x))
  const memoria = tieneMemoria(plano(f.descripcion))
  const modeloCelular = tieneModeloCelular(t.lista)
  const palabrasCelular = coincidencias(t, PALABRAS_CELULAR)

  // 1. Accesorios (incluidos los que nombran otro producto): siempre GoCelular / Addons
  if (accesorio.length || construccionPara || esKit) {
    const senales = accesorio.length + (esKit ? 1 : 0) + (construccionPara && accesorio.length === 0 ? 1 : 0)
    const nombraOtro = superpuesto !== null || gm.size > 0 || palabrasCelular.length > 0 || construccionPara
    const dest = GOCELULAR('Addons')
    const coincide = cp.destino !== null && mismoDestino(cp.destino, dest)
    // Un accesorio que nombra otro producto nunca sale en verde
    const conf = nombraOtro ? Math.min(60, puntaje(senales, coincide)) : puntaje(senales, coincide)
    const que = esKit ? 'kit de seguridad' : accesorio.length ? `accesorio («${accesorio.join('», «')}»)` : 'accesorio («… para …»)'
    return resultado(dest, conf, 'palabras_clave', 4, `Es ${que}${nombraOtro ? ': nombra otro producto, revisalo' : ''}${coincide ? motivoCp : ''}`)
  }

  // 2. Tipos que existen en los dos catálogos: nunca en verde sin elección (decisión 11)
  if (superpuesto) {
    const catGm = k.categoriaPorClave.get(superpuesto.gomarket) ?? null
    const otrosGm = [...gm.entries()].filter(([clave]) => clave !== superpuesto.gomarket)
    const opciones: OpcionClasificacion[] = [GOCELULAR('Addons')]
    if (catGm) opciones.push(gomarket(catGm))
    const elegido = k.plataformaDefault === 'gomarket' && catGm ? opciones[1] : opciones[0]
    const conf = otrosGm.length ? 50 : 60
    return resultado(
      elegido,
      conf,
      'palabras_clave',
      4,
      `«${superpuesto.tipo}» existe en GoCelular y en GoMarket: elegí dónde va (la elección se puede guardar para todos)`,
      opciones,
    )
  }

  // 3. Celulares vs GoMarket
  const celSenales = (marca ? 1 : 0) + (memoria ? 1 : 0) + (palabrasCelular.length ? 1 : 0)
  const candidatosGm = [...gm.values()]
  if (celSenales > 0 && candidatosGm.length > 0 && !(marca && celSenales === 1)) {
    // "Samsung" + "heladera": la marca sola no cuenta; memoria o "celular" + palabras de GoMarket = choque
    const opciones = [GOCELULAR('Celulares'), ...candidatosGm.filter(c => c.cat).map(c => gomarket(c.cat as CategoriaGomarket))]
    return resultado(opciones[0], 50, 'palabras_clave', 4, 'Hay señales de celular y de GoMarket a la vez: elegí', opciones)
  }
  if (candidatosGm.length > 0) {
    const conCat = candidatosGm.filter(c => c.cat)
    if (conCat.length === 0) {
      return resultado(
        { plataforma: 'gomarket', grupo: null, categoriaId: null, categoria: null },
        0,
        'palabras_clave',
        4,
        'Parece de GoMarket, pero no hay una categoría de GoMarket que le corresponda en la lista actual',
      )
    }
    if (candidatosGm.length > 1) {
      const opciones = conCat.map(c => gomarket(c.cat as CategoriaGomarket))
      return resultado(opciones[0], 50, 'palabras_clave', 4, 'Las palabras apuntan a categorías distintas: elegí', opciones)
    }
    const { cat, palabras } = conCat[0]
    const dest = gomarket(cat as CategoriaGomarket)
    const coincide = cp.destino !== null && mismoDestino(cp.destino, dest)
    return resultado(dest, puntaje(palabras.length, coincide), 'palabras_clave', 4, `Palabras de «${dest.categoria}»: ${palabras.join(', ')}${coincide ? motivoCp : ''}`)
  }
  if (celSenales > 0 && cp.porNombre && cp.destino && !(marca && celSenales === 1)) {
    const opciones = [GOCELULAR('Celulares'), cp.destino]
    return resultado(opciones[0], 50, 'palabras_clave', 4, `Parece celular, pero la categoría del proveedor dice «${f.categoriaProveedor}»: elegí`, opciones)
  }
  if (celSenales > 0 && !(marca && celSenales === 1 && cp.porNombre)) {
    const dest = GOCELULAR('Celulares')
    const coincide = cp.destino !== null && mismoDestino(cp.destino, dest)
    // Celular = marca + memoria + (modelo de celular o palabra de celular), sin
    // palabras de accesorio, tablet, notebook ni almacenamiento: 85. Solo marca
    // + memoria: 75 (una tablet o un pendrive también los tienen).
    const conf = marca && memoria && (modeloCelular || palabrasCelular.length > 0) ? 85 : Math.min(75, puntaje(celSenales, coincide))
    const senal = [marca && 'marca de celulares', memoria && 'memoria', palabrasCelular.length && 'palabra de celular'].filter(Boolean).join(' + ')
    return resultado(dest, conf, 'palabras_clave', 4, `Parece celular (${senal})${coincide ? motivoCp : ''}`)
  }

  // 4. Solo la categoría del proveedor
  if (cp.superpuesto) {
    const catGm = k.categoriaPorClave.get(cp.superpuesto.gomarket) ?? null
    const opciones: OpcionClasificacion[] = [GOCELULAR('Addons')]
    if (catGm) opciones.push(gomarket(catGm))
    const elegido = k.plataformaDefault === 'gomarket' && catGm ? opciones[1] : opciones[0]
    return resultado(elegido, 60, 'palabras_clave', 4, `La categoría del proveedor dice «${f.categoriaProveedor}», que existe en los dos catálogos: elegí`, opciones)
  }
  if (cp.destino && cp.porNombre) {
    // La lista trae el nombre de una categoría de GoMarket (aunque sea sin acentos o con un error chico)
    return resultado(cp.destino, 85, 'palabras_clave', 4, `La categoría del proveedor «${f.categoriaProveedor?.trim()}» es «${cp.destino.categoria}»`)
  }
  if (cp.destino) {
    return resultado(cp.destino, 60, 'palabras_clave', 4, `Solo por la categoría del proveedor «${f.categoriaProveedor}»`)
  }

  return resultado(
    { plataforma: k.plataformaDefault, grupo: null, categoriaId: null, categoria: null },
    0,
    'sin_senales',
    null,
    'Sin señales: elegí la categoría solo si lo vas a dar de alta',
  )
}

/** ¿La descripción contiene el patrón (palabra entera, plural simple, o frase)? */
export function coincidePatron(descripcion: string, patron: string): boolean {
  return contiene(preparar(descripcion), patron)
}

/**
 * Resultado de una regla de capa 3 (90). Un accesorio, o algo "… para
 * <producto>", no sale en verde por una regla que lo manda fuera de
 * GoCelular / Addons: queda en 60 (amarillo) con las dos opciones.
 */
export function resultadoDeRegla(
  f: Pick<FilaParaClasificar, 'descripcion' | 'marca' | 'codigo'>,
  tipo: 'categoria_proveedor' | 'patron',
  d: OpcionClasificacion,
  motivo: string,
): ClasificacionFila {
  const origen: OrigenClasificacion = tipo === 'patron' ? 'regla_patron' : 'regla_categoria_proveedor'
  const esAddons = d.plataforma === 'gocelular' && d.grupo === 'Addons'
  if (!esAddons && detectarAccesorio(f)) {
    const addons = GOCELULAR('Addons')
    return resultado(addons, 60, origen, 3, `${motivo}, pero parece un accesorio: revisalo`, [addons, d])
  }
  return resultado(d, 90, origen, 3, motivo)
}

export function clasificarFila(f: FilaParaClasificar, k: Clasificador): ClasificacionFila {
  // Capa 1: corrección guardada para este proveedor + esta fila
  const exacta = f.clave ? k.exactas.get(f.clave) : undefined
  const dExacta = exacta ? destinoDeRegla(exacta, k) : null
  if (dExacta) return resultado(dExacta, 100, 'correccion', 1, 'Corrección guardada para este proveedor y SKU')
  if (exacta) {
    // La corrección apunta a una categoría de GoMarket que ya no está: no se
    // ignora en silencio (otra capa podría dar otro destino en verde)
    const resto = clasificarFila({ ...f, clave: '' }, k)
    const opciones = resto.plataforma && (resto.grupo || resto.categoriaId)
      ? [{ plataforma: resto.plataforma, grupo: resto.grupo, categoriaId: resto.categoriaId, categoria: resto.categoria }, ...resto.opciones.filter(o => o.plataforma !== resto.plataforma || o.grupo !== resto.grupo || o.categoriaId !== resto.categoriaId)]
      : resto.opciones
    return resultado(
      { plataforma: exacta.plataforma === 'gocelular' || exacta.plataforma === 'gomarket' ? exacta.plataforma : null, grupo: null, categoriaId: null, categoria: null },
      60,
      'correccion',
      1,
      'Revisala: tu corrección apuntaba a una categoría que ya no existe',
      opciones,
    )
  }

  // Capa 2: el producto ya existe en el catálogo
  const prod = f.productoId ? k.productos.get(f.productoId) : undefined
  if (prod) {
    if (prod.plataforma === 'gomarket') {
      const cat = prod.categoria ? k.categoriaPorClave.get(claveCategoria(prod.categoria)) : undefined
      if (cat) return resultado(gomarket(cat), 100, 'catalogo', 2, 'Categoría del producto en el catálogo')
      return resultado(
        { plataforma: 'gomarket', grupo: null, categoriaId: null, categoria: null },
        0,
        'catalogo',
        2,
        prod.categoria
          ? `La categoría del producto en el catálogo («${prod.categoria}») no está entre las de GoMarket`
          : 'El producto del catálogo no tiene categoría de GoMarket',
      )
    }
    // Tabla fija (5.5): Celulares → Celulares; todo lo demás → Addons (decisión 3)
    const cat = prod.categoria ? claveCategoria(prod.categoria) : ''
    const grupo: Grupo = prod.grupo ?? (cat === 'celulares' || cat === 'celular' ? 'Celulares' : 'Addons')
    return resultado(GOCELULAR(grupo), 100, 'catalogo', 2, 'Grupo del producto en el catálogo')
  }

  // Capa 3: reglas aprendidas (categoría del proveedor > patrón; a igualdad, la más nueva)
  const cp = normalizarCategoriaProveedor(f.categoriaProveedor)
  const rCp = cp ? k.porCategoriaProveedor.get(cp) : undefined
  const dCp = rCp ? destinoDeRegla(rCp, k) : null
  if (dCp) return resultadoDeRegla(f, 'categoria_proveedor', dCp, `Regla: lo que este proveedor llama «${f.categoriaProveedor?.trim()}»`)
  if (k.patrones.length) {
    for (const r of k.patrones) {
      if (!coincidePatron(f.descripcion, r.valor)) continue
      const d = destinoDeRegla(r, k)
      if (d) return resultadoDeRegla(f, 'patron', d, `Regla: todo lo que contiene «${r.valor}»`)
    }
  }

  // Capa 4: palabras clave y marca
  return capa4(f, k)
}

// ---------------------------------------------------------------------------
// Apoyo al aprendizaje (pantalla)
// ---------------------------------------------------------------------------

const RELLENO = new Set(['para', 'con', 'sin', 'por', 'del', 'los', 'las', 'the', 'and', 'for', 'with', 'nuevo', 'nueva', 'pack', 'unidad', 'unidades'])
const COLORES = new Set([
  'negro', 'black', 'blanco', 'white', 'azul', 'blue', 'celeste', 'verde', 'green', 'rojo', 'red', 'gris', 'gray', 'grey',
  'grafito', 'lavanda', 'violeta', 'purple', 'rosa', 'pink', 'dorado', 'gold', 'plateado', 'plata', 'silver', 'amarillo', 'naranja',
])
const DICCIONARIO = [
  ...ACCESORIO.filter(a => !a.includes(' ')),
  ...SUPERPUESTOS.flatMap(s => s.palabras),
  ...Object.values(GOMARKET).flat().filter(a => !a.includes(' ')),
]

/**
 * Palabra que la pantalla propone para "aplicar a todo lo que contenga…": la
 * primera palabra de tipo de producto que aparezca; si no hay, la más larga de
 * 4+ letras que no sea color, número ni relleno.
 */
export function palabraDistintiva(descripcion: string): string | null {
  const lista = tokens(descripcion)
  const conocida = lista.find(x => DICCIONARIO.includes(x) && validarPatron(x).ok)
  if (conocida) return conocida
  let mejor: string | null = null
  for (const x of lista) {
    if (x.length < 4 || !/[a-z]/.test(x) || /\d/.test(x) || RELLENO.has(x) || COLORES.has(x) || MARCAS.has(x)) continue
    if (!mejor || x.length > mejor.length) mejor = x
  }
  return mejor
}

export interface DestinoCorreccion {
  plataforma: Plataforma
  grupo: Grupo | null
  categoriaId: string | null
}

export interface PropuestaReglaCategoria {
  /** Normalizada (valor de la regla) */
  categoriaProveedor: string
  /** Como vino en la lista (para el texto de la pantalla) */
  texto: string
  destino: DestinoCorreccion
  cantidad: number
}

/**
 * 5.5, punto 2: si corregiste dos o más filas de la misma categoría del
 * proveedor hacia el mismo destino, se ofrece la regla por categoría.
 */
export function propuestasReglaCategoria(
  correcciones: { categoriaProveedor: string | null; destino: DestinoCorreccion }[],
): PropuestaReglaCategoria[] {
  const grupos = new Map<string, PropuestaReglaCategoria>()
  for (const c of correcciones) {
    const cp = normalizarCategoriaProveedor(c.categoriaProveedor)
    if (!cp) continue
    const k = `${cp}|${c.destino.plataforma}|${c.destino.grupo ?? ''}|${c.destino.categoriaId ?? ''}`
    const g = grupos.get(k)
    if (g) g.cantidad++
    else grupos.set(k, { categoriaProveedor: cp, texto: (c.categoriaProveedor as string).trim(), destino: c.destino, cantidad: 1 })
  }
  return [...grupos.values()].filter(g => g.cantidad >= 2)
}
