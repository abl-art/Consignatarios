// Compras > Importar lista, paso 3a: plan de "Confirmar sin tocar costos"
// (diseño 4.2, 4.3, 5.4, 5.6). Pura e isomorfa (sin imports de node): la usa la
// pantalla para el resumen y el botón, y el servidor sobre la vista previa que
// RECALCULA él mismo (nunca la del navegador). Lo que llega del navegador son
// solo decisiones: cantidad, tilde, cruce confirmado o rechazado, SKU, nombre y
// categoría de los productos nuevos.
//
// Qué decide, por fila:
//   - elegida = cantidad > 0 o tildada (decisión 2: solo se da de alta lo que se compra);
//   - un «¿es este?» / sugerido confirmado → equivalencia (se compre o no);
//   - elegida y ya cruzada → no se crea nada;
//   - elegida y nueva → producto en 360 (GoCelular y, desde el 12/12/2026 a
//     pedido de Emiliano, también GoMarket: queda además pendiente de crear en
//     GoMarket) o alta pendiente sin producto (Kits de Seguridad, 5.4).
// No decide nada de costos: compras_precios es el paso 3b.

import { categoriaAccesorio } from '@/lib/categoria-accesorio'
import { CATEGORIA_GOMARKET_DEFAULT } from '@/lib/gomarket-catalogo'
import type { ClasificacionFila, Grupo } from './clasificacion'
import type { CostoModelo, FilaVistaPrevia, VistaPrevia } from './vista-previa'
import type { Plataforma } from './tipos'

/** Las categorías del alta manual (CATEGORIAS de ModelosClient) */
export const CATEGORIAS_GOCELULAR = ['Celulares', 'Tablets', 'Smartwatches', 'Parlantes', 'Auriculares', 'Accesorios', 'Otros'] as const
export type CategoriaGocelular = (typeof CATEGORIAS_GOCELULAR)[number]

export const MAX_SKU = 60
export const MAX_NOMBRE = 200
export const MAX_CANTIDAD = 1_000_000

type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string }

// ---------------------------------------------------------------------------
// Decisiones del usuario (lo único que se acepta del navegador)
// ---------------------------------------------------------------------------

export interface DecisionFila {
  fila: number
  /** Cantidad a comprar (va a la nota en el paso 5); null = sin cargar */
  cantidad: number | null
  /** Tilde "dar de alta" aunque no tenga cantidad */
  tildada: boolean
  /** Sobre el cruce sugerido / «¿es este?» de la fila */
  cruce: 'confirmar' | 'rechazar' | null
  /**
   * El producto sugerido sobre el que se dijo sí/no (obligatorio si hay
   * cruce): el servidor exige que sea el mismo que calcula él, así una
   * decisión no se aplica a otra sugerencia si la vista cambió.
   */
  sugeridoId?: string | null
  /** SKU del producto nuevo (null = el sugerido) */
  sku: string | null
  /** Nombre del producto nuevo (null = el sugerido) */
  nombre: string | null
  /** Categoría fina de GoCelular del producto nuevo (null = la sugerida) */
  categoria: string | null
  /**
   * Paso 3b (revisión C1/I3): «Aplicar igual este costo». Solo vale en una fila
   * frenada por el ±30% (contra la lista anterior o contra el costo actual);
   * lo valida el servidor (planCostos). Se omite cuando es false.
   */
  aplicarIgual?: boolean
}

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function textoOpcional(v: unknown, max: number): { ok: true; valor: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, valor: null }
  if (typeof v !== 'string' || v.length > max) return { ok: false }
  return { ok: true, valor: v }
}

export function validarDecisiones(input: unknown, maxFilas = 5000): Resultado<DecisionFila[]> {
  if (!Array.isArray(input)) return { ok: false, error: 'Faltan las decisiones de la confirmación' }
  if (input.length > maxFilas) return { ok: false, error: 'Demasiadas decisiones' }
  const vistas = new Set<number>()
  const out: DecisionFila[] = []
  for (const x of input) {
    if (!esObjeto(x)) return { ok: false, error: 'Decisión inválida' }
    const n = x.fila
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 1_000_000) return { ok: false, error: 'Decisión sin fila válida' }
    if (vistas.has(n)) return { ok: false, error: `La fila ${n} llegó dos veces` }
    vistas.add(n)
    const c = x.cantidad
    if (c !== null && c !== undefined && (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c > MAX_CANTIDAD)) {
      return { ok: false, error: `Fila ${n}: la cantidad tiene que ser un número entero mayor o igual a cero` }
    }
    if (x.tildada !== undefined && typeof x.tildada !== 'boolean') return { ok: false, error: `Fila ${n}: tilde inválido` }
    if (x.aplicarIgual !== undefined && typeof x.aplicarIgual !== 'boolean') return { ok: false, error: `Fila ${n}: «Aplicar igual» inválido` }
    const cruce = x.cruce
    if (cruce !== null && cruce !== undefined && cruce !== 'confirmar' && cruce !== 'rechazar') return { ok: false, error: `Fila ${n}: cruce inválido` }
    const sug = x.sugeridoId
    if (cruce && (typeof sug !== 'string' || !sug || sug.length > 100)) return { ok: false, error: `Fila ${n}: falta el producto sugerido del cruce` }
    const sku = textoOpcional(x.sku, 200)
    const nombre = textoOpcional(x.nombre, 500)
    const cat = textoOpcional(x.categoria, 100)
    if (!sku.ok || !nombre.ok || !cat.ok) return { ok: false, error: `Fila ${n}: texto inválido` }
    if (cat.valor !== null && !(CATEGORIAS_GOCELULAR as readonly string[]).includes(cat.valor)) {
      return { ok: false, error: `Fila ${n}: categoría inválida` }
    }
    out.push({
      fila: n,
      cantidad: c === undefined ? null : (c as number | null),
      tildada: x.tildada === true,
      cruce: (cruce ?? null) as DecisionFila['cruce'],
      sugeridoId: cruce ? (sug as string) : null,
      sku: sku.valor,
      nombre: nombre.valor,
      categoria: cat.valor,
      ...(x.aplicarIgual === true ? { aplicarIgual: true } : {}),
    })
  }
  return { ok: true, valor: out }
}

export function filaElegida(d: Pick<DecisionFila, 'cantidad' | 'tildada'> | undefined): boolean {
  return !!d && ((d.cantidad ?? 0) > 0 || d.tildada)
}

// ---------------------------------------------------------------------------
// SKU, nombre y categoría sugeridos (5.4: siempre se ven y se editan)
// ---------------------------------------------------------------------------

/**
 * Clave para comparar SKU: la MISMA regla que claveComparacion de
 * normalizacion.ts (que no se puede importar acá: arrastra node:crypto). Hay un
 * test que las compara.
 */
export function claveSku(s: string): string {
  return s.toUpperCase().replace(/[-/.\s]/g, '').replace(/^0+(?=.)/, '')
}

/** SKU de un producto nuevo: mayúsculas, sin espacios repetidos, 1 a 60 caracteres, empieza con letra o número. */
export function validarSku(s: string | null | undefined): Resultado<string> {
  const v = (s ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
  if (!v) return { ok: false, error: 'falta el SKU' }
  if (v.length > MAX_SKU) return { ok: false, error: `el SKU tiene más de ${MAX_SKU} caracteres` }
  if (!/^[A-Z0-9][A-Z0-9 ._/-]*$/.test(v)) return { ok: false, error: 'el SKU solo puede tener letras, números, espacios, guiones, puntos y barras, y empezar con letra o número' }
  return { ok: true, valor: v }
}

/** Prefijos verificados en supabase/migrations/20260720_add_sku_codigos_productos.sql. Otra marca: sin propuesta. */
const PREFIJO_MARCA: Record<string, string> = { motorola: 'MOTO', samsung: 'SAM', xiaomi: 'XIA', nubia: 'NUB' }
/** Palabras que no entran en el modelo (marca comercial repetida, conectividad, relleno) */
const FUERA_DEL_MODELO = new Set([
  'moto', 'galaxy', 'redmi', 'celular', 'smartphone', 'telefono', 'movil', '5g', '4g', 'lte', 'dual', 'sim', 'ds', 'ram', 'gb', 'tb', 'nfc',
])
/** Colores frecuentes (mismo criterio que claveModelo en cruce.ts) */
const COLORES = new Set([
  'negro', 'black', 'blanco', 'white', 'azul', 'blue', 'celeste', 'verde', 'green', 'rojo', 'red',
  'gris', 'gray', 'grey', 'grafito', 'graphite', 'lavanda', 'lavender', 'violeta', 'violet', 'purple',
  'morado', 'lila', 'rosa', 'rosado', 'pink', 'dorado', 'gold', 'plateado', 'plata', 'silver',
  'amarillo', 'yellow', 'naranja', 'orange', 'menta', 'mint', 'coral', 'beige', 'crema', 'cream',
  'medianoche', 'midnight', 'marino', 'oscuro', 'claro', 'hielo',
])

function plano(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * SKU interno de un celular nuevo, MARCA-MODELO-MEMORIA (5.4): marca por tabla
 * fija, "Pro" → P pegada, "Plus" entero, sin RAM ni color. null = marca sin
 * prefijo conocido o sin modelo: el usuario lo escribe.
 */
export function skuCelular(descripcion: string, color: string | null): string | null {
  let t = plano(descripcion)
  // Memoria: el número más grande de "8/256GB", "8+256GB", "256 GB", "1TB"
  let memoria: string | null = null
  let maxGb = 0
  const anotar = (n: number, tb: boolean) => {
    const gb = tb ? n * 1024 : n
    if (gb > maxGb) { maxGb = gb; memoria = tb ? `${n}TB` : String(n) }
  }
  t = t.replace(/(\d+)\s*(?:gb)?\s*[/+]\s*(\d+)\s*(gb|tb)?/g, (_, a, b, u) => { anotar(Number(a), false); anotar(Number(b), u === 'tb'); return ' ' })
  t = t.replace(/(\d+)\s*(gb|tb)\b/g, (_, a, u) => { anotar(Number(a), u === 'tb'); return ' ' })
  const delColor = new Set(color ? plano(color).split(/[^a-z0-9]+/).filter(Boolean) : [])
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean)
  const iMarca = tokens.findIndex(x => PREFIJO_MARCA[x])
  if (iMarca < 0) return null
  const prefijo = PREFIJO_MARCA[tokens[iMarca]]
  const partes: string[] = []
  for (const x of tokens.slice(iMarca + 1)) {
    if (PREFIJO_MARCA[x] || FUERA_DEL_MODELO.has(x) || COLORES.has(x) || delColor.has(x)) continue
    if (x === 'pro' && partes.length) { partes[partes.length - 1] += 'P'; continue }
    if (x === 'plus' && partes.length) { partes[partes.length - 1] += 'PLUS'; continue }
    partes.push(x.toUpperCase())
  }
  const modelo = partes.join('')
  if (!modelo) return null
  return [prefijo, modelo, memoria].filter(Boolean).join('-')
}

type FilaBase = Pick<FilaVistaPrevia, 'codigo' | 'codigoProvisorio' | 'descripcion' | 'color'>

/** Celulares: MARCA-MODELO-MEMORIA; el resto: el SKU del proveedor, o el provisorio PROV-… si no trae. */
export function skuSugerido(f: FilaBase, grupo: Grupo | null): string | null {
  if (grupo === 'Celulares') return skuCelular(f.descripcion, f.color)
  return f.codigo ?? f.codigoProvisorio ?? null
}

/** Nombre propuesto: la descripción del proveedor; en celulares, sin el color (el producto es el modelo). */
export function nombreSugerido(f: Pick<FilaVistaPrevia, 'descripcion' | 'color'>, grupo: Grupo | null): string {
  if (grupo !== 'Celulares') return f.descripcion.trim()
  const delColor = new Set(f.color ? plano(f.color).split(/[^a-z0-9]+/).filter(Boolean) : [])
  return f.descripcion
    .split(/\s+/)
    .filter(p => {
      const k = plano(p).replace(/[^a-z0-9]/g, '')
      return !COLORES.has(k) && !delColor.has(k)
    })
    .join(' ')
    .trim()
}

/**
 * Categoría fina de compras_productos para un producto nuevo de GoCelular.
 * Nunca propone "Tablets" sola (decide IMEI/serie en el informe de compra):
 * una tablet se elige a mano.
 */
export function categoriaSugerida(grupo: Grupo, descripcion: string): CategoriaGocelular {
  if (grupo === 'Celulares') return 'Celulares'
  const c = categoriaAccesorio('', descripcion)
  return c === 'smartwatch' ? 'Smartwatches' : c === 'auricular' ? 'Auriculares' : c === 'parlante' ? 'Parlantes' : 'Accesorios'
}

/** Kits de Seguridad (KS-*): no se crean en compras_productos (syncKitsGocelular los ocultaría para siempre, 5.4). */
export function esKitSeguridad(codigo: string | null, descripcion: string): boolean {
  if ((codigo ?? '').trim().toUpperCase().startsWith('KS-')) return true
  return /\bkits?\s+(de\s+)?seguridad\b/.test(plano(descripcion))
}

/** Motivo por el que la clasificación no alcanza para dar de alta (null = alcanza). Amarillo con una sola plataforma posible sí alcanza. */
export function clasificacionSinResolver(c: ClasificacionFila | null): string | null {
  if (!c || !c.plataforma || c.semaforo === 'rojo') return 'elegí la categoría antes de darla de alta'
  if (c.semaforo !== 'verde' && new Set(c.opciones.map(o => o.plataforma)).size > 1) {
    return 'elegí si va a GoCelular o a GoMarket antes de darla de alta'
  }
  if (c.plataforma === 'gomarket' && !c.categoriaId) return 'elegí la categoría de GoMarket antes de darla de alta'
  if (c.plataforma === 'gocelular' && !c.grupo) return 'elegí Celulares o Addons antes de darla de alta'
  return null
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export type AccionFila =
  | 'ninguna'          // no se compra y no hay cruce que guardar
  | 'existente'        // se compra y ya está en el catálogo
  | 'equivalencia'     // se confirmó el cruce sugerido (y no hace falta más)
  | 'crear_producto'   // producto nuevo en 360 (GoCelular no kit, o GoMarket)
  | 'alta_pendiente'   // kit: solo compras_altas
  | 'bloqueada'

export interface PlanFila {
  fila: number
  elegida: boolean
  cantidad: number | null
  accion: AccionFila
  /** Producto que queda ligado a la fila (existente o confirmado); los nuevos se ligan al crearlos (por SKU) */
  productoId: string | null
  /** SKU del producto o alta nueva a la que pertenece la fila */
  sku: string | null
}

export interface ColorAlta {
  fila: number
  color: string | null
  codigo: string | null
  ean: string | null
  descripcion: string
  /** Marca de la columna Marca de la lista (null si la lista no la trae) */
  marca?: string | null
  costoPesos: number | null
  precioOriginal: number | null
}

interface GrupoNuevo {
  sku: string
  filas: number[]
  claves: string[]
  colores: ColorAlta[]
  /** Máximo costo en pesos de sus filas (decisión 5); solo informativo hasta el paso 3b */
  costoPesos: number | null
  moneda: string
}

export interface ProductoACrear extends GrupoNuevo {
  /** GoMarket desde el 12/12/2026: se crea en 360 y queda pendiente de crear en GoMarket */
  plataforma: Plataforma
  nombre: string
  /** GoCelular: categoría fina (CATEGORIAS_GOCELULAR); GoMarket: el NOMBRE de su categoría (como lo escribe planSyncGomarket) */
  categoria: string
  /** Solo GoMarket */
  categoriaId: string | null
  /** null en GoMarket (compras_producto_extra.grupo es Celulares / Addons) */
  grupo: Grupo | null
  ean: string | null
  confianza: number | null
  origen: string | null
  /** compras_producto_extra.clave_modelo (solo celulares, calculada en el servidor) */
  claveModelo: string | null
  /** Reintento: el producto ya lo creó un intento anterior de ESTA importación */
  productoExistente: string | null
}

/** Solo Kits de Seguridad (los de GoMarket son ProductoACrear desde el 12/12/2026) */
export interface AltaACrear extends GrupoNuevo {
  tipo: 'gomarket' | 'kit'
  plataforma: Plataforma
  nombre: string
  categoria: string | null
  categoriaId: string | null
  grupo: Grupo | null
  ean: string | null
  /** Ya había un alta con esta plataforma + SKU: no se toca */
  yaPendiente: boolean
}

export interface EquivalenciaACrear {
  fila: number
  clave: string
  productoId: string
  skuColor: string | null
}

export interface AltaExistente {
  plataforma: string
  sku: string
  producto_id: string | null
  importacion_id: string | null
}

interface Candidato {
  f: FilaVistaPrevia
  pf: PlanFila
  cl: ClasificacionFila
  tipo: 'producto' | 'gomarket' | 'kit'
  plataforma: Plataforma
  grupo: Grupo | null
  sku: string
  k: string
  nombre: string
  categoria: CategoriaGocelular | null
  reanuda: string | null
  yaPendiente: boolean
}

export interface EntradaPlan {
  vista: Pick<VistaPrevia, 'filas' | 'avisos' | 'bloqueaConfirmar' | 'errorGeneral'>
  decisiones: DecisionFila[]
  /** claveSku de cada compras_productos.codigo (un SKU nuevo no puede repetir uno existente) */
  codigosCatalogo: string[]
  /** compras_altas existentes (servidor) */
  altasExistentes?: AltaExistente[]
  /** Importación que se está reintentando (servidor) */
  importacionId?: string | null
  /** claveModelo de cruce.ts (servidor; en el navegador no está) */
  claveModeloDe?: (f: FilaVistaPrevia) => string | null
  /** compras_producto_extra.clave_modelo → producto_id */
  clavesModeloExistentes?: Map<string, string>
}

export interface ResumenConfirmacion {
  filas: number
  elegidas: number
  unidades: number
  /** Productos que se crean en 360 (GoCelular y GoMarket) */
  productosNuevos: number
  /** De esos, los de GoMarket: quedan pendientes de crear en GoMarket */
  productosGomarket: number
  /** Altas sin producto (Kits de Seguridad) */
  altasPendientes: number
  altasYaPendientes: number
  equivalencias: number
  /** Elegidas que ya estaban en el catálogo */
  existentes: number
  /** Filas que no se compran: quedan registradas como lista del proveedor */
  noElegidas: number
}

export interface PlanConfirmacion {
  filas: PlanFila[]
  productos: ProductoACrear[]
  altas: AltaACrear[]
  equivalencias: EquivalenciaACrear[]
  bloqueos: string[]
  puedeConfirmar: boolean
  resumen: ResumenConfirmacion
}

function listaFilas(filas: number[]): string {
  return filas.length === 1 ? String(filas[0]) : `${filas.slice(0, -1).join(', ')} y ${filas[filas.length - 1]}`
}

export function planConfirmacion(e: EntradaPlan): PlanConfirmacion {
  const bloqueos: string[] = []
  if (e.vista.errorGeneral) bloqueos.push(e.vista.errorGeneral)
  for (const a of e.vista.avisos) if (a.bloqueaConfirmar) bloqueos.push(a.mensaje)
  if (e.vista.bloqueaConfirmar && !e.vista.avisos.some(a => a.bloqueaConfirmar) && !e.vista.errorGeneral) {
    bloqueos.push('La vista previa tiene un aviso que bloquea Confirmar.')
  }

  const porFila = new Map(e.vista.filas.map(f => [f.fila, f]))
  const decision = new Map(e.decisiones.map(d => [d.fila, d]))
  for (const d of e.decisiones) if (!porFila.has(d.fila)) bloqueos.push(`La fila ${d.fila} no está en la lista.`)

  const codigos = new Set(e.codigosCatalogo)
  const altasExist = new Map((e.altasExistentes ?? []).map(a => [`${a.plataforma}|${claveSku(a.sku)}`, a]))

  const filas: PlanFila[] = []
  const equivalencias: EquivalenciaACrear[] = []
  const candidatos: Candidato[] = []
  let unidades = 0

  // 1. Por fila: elegida, cruce confirmado, bloqueos y, si es nueva, su candidato a alta
  for (const f of e.vista.filas) {
    const d = decision.get(f.fila)
    const elegida = filaElegida(d)
    const cantidad = d?.cantidad ?? null
    if (elegida) unidades += cantidad ?? 0
    const pf: PlanFila = { fila: f.fila, elegida, cantidad, accion: 'ninguna', productoId: null, sku: null }
    filas.push(pf)
    const bloquear = (m: string) => { bloqueos.push(`Fila ${f.fila}: ${m}`); pf.accion = 'bloqueada' }

    const c = f.cruce
    if (c.nivel === 'seguro' && c.productoId) pf.productoId = c.productoId
    const haySugerido = (c.nivel === 'sugerido' || c.nivel === 'es_este') && !!c.sugeridoId
    if (haySugerido && d?.cruce === 'confirmar' && f.clave) {
      equivalencias.push({ fila: f.fila, clave: f.clave, productoId: c.sugeridoId as string, skuColor: c.skuColor })
      pf.productoId = c.sugeridoId
      pf.accion = 'equivalencia'
    }

    if (!elegida) continue
    if (f.estado === 'error') {
      bloquear(`tiene un error (${f.motivos[0] ?? 'revisala'}). Corregilo en la lista o sacale la cantidad y el tilde.`)
      continue
    }
    if (pf.productoId) { pf.accion = 'existente'; continue }
    if (haySugerido && d?.cruce !== 'rechazar') { bloquear('decí si es el producto sugerido o si es otro producto.'); continue }

    // Nueva: producto local o alta pendiente
    const sinResolver = clasificacionSinResolver(f.clasificacion)
    if (sinResolver) { bloquear(`${sinResolver}.`); continue }
    const cl = f.clasificacion as ClasificacionFila
    const grupo = cl.plataforma === 'gocelular' ? cl.grupo : null
    const skuV = validarSku(d?.sku ?? skuSugerido(f, grupo))
    if (!skuV.ok) {
      bloquear(skuV.error === 'falta el SKU' ? 'escribí el SKU del producto nuevo.' : `${skuV.error}.`)
      continue
    }
    const sku = skuV.valor
    const k = claveSku(sku)
    const nombre = (d?.nombre ?? nombreSugerido(f, grupo)).replace(/\s+/g, ' ').trim().slice(0, MAX_NOMBRE)
    if (!nombre) { bloquear('escribí el nombre del producto nuevo.'); continue }

    const tipo: Candidato['tipo'] =
      cl.plataforma === 'gomarket' ? 'gomarket' : esKitSeguridad(f.codigo, f.descripcion) || esKitSeguridad(sku, '') ? 'kit' : 'producto'
    const plataforma: Plataforma = tipo === 'gomarket' ? 'gomarket' : 'gocelular'
    const existente = altasExist.get(`${plataforma}|${k}`)
    const deEstaImportacion = !!existente && !!e.importacionId && existente.importacion_id === e.importacionId
    const reanuda = tipo !== 'kit' && deEstaImportacion ? existente?.producto_id ?? null : null

    if (codigos.has(k) && !reanuda) {
      bloquear(`ya existe un producto con el SKU ${sku}. Si es el mismo, cruzalo; si no, usá otro SKU.`)
      continue
    }
    if (tipo !== 'kit' && existente && !deEstaImportacion) {
      bloquear(`el SKU ${sku} ya tiene un alta pendiente de otra importación.`)
      continue
    }
    // GoMarket exige la marca para dar de alta el producto (Pedro, 14/12/2026): sale
    // sí o sí de la columna Marca del Excel. Un reintento de esta importación no se frena.
    if (tipo === 'gomarket' && !reanuda && !f.marca?.trim()) {
      bloquear('falta la marca. Agregá la columna Marca en el Excel y volvé a subir la lista: GoMarket la exige para crear el producto.')
      continue
    }
    let categoria: CategoriaGocelular | null = null
    if (tipo === 'producto') {
      categoria = (d?.categoria ?? categoriaSugerida(grupo as Grupo, f.descripcion)) as CategoriaGocelular
      if ((grupo === 'Celulares') !== (categoria === 'Celulares')) {
        bloquear(grupo === 'Celulares' ? 'un celular va con la categoría Celulares.' : 'la categoría Celulares es solo para el grupo Celulares.')
        continue
      }
    }
    pf.sku = sku
    pf.accion = tipo === 'kit' ? 'alta_pendiente' : 'crear_producto'
    candidatos.push({ f, pf, cl, tipo, plataforma, grupo, sku, k, nombre, categoria, reanuda, yaPendiente: !!existente && !deEstaImportacion })
  }

  // 2. Agrupar por SKU: filas con el mismo SKU son el mismo producto (colores
  // del mismo modelo); si no coinciden en tipo / grupo / categoría, es un error
  const porSku = new Map<string, Candidato[]>()
  for (const x of candidatos) porSku.set(x.k, [...(porSku.get(x.k) ?? []), x])
  const productos: ProductoACrear[] = []
  const altas: AltaACrear[] = []
  for (const grupoSku of porSku.values()) {
    const [x] = grupoSku
    const firma = (y: Candidato) => `${y.tipo}|${y.grupo ?? ''}|${y.cl.categoriaId ?? ''}|${y.categoria ?? ''}`
    if (grupoSku.some(y => firma(y) !== firma(x))) {
      for (const y of grupoSku) { y.pf.accion = 'bloqueada'; y.pf.sku = null }
      bloqueos.push(`El SKU ${x.sku} está en filas que no son el mismo producto (${listaFilas(grupoSku.map(y => y.f.fila))}). Usá un SKU distinto para cada uno.`)
      continue
    }
    const base: GrupoNuevo = { sku: x.sku, filas: [], claves: [], colores: [], costoPesos: null, moneda: x.f.precio.moneda }
    for (const y of grupoSku) {
      base.filas.push(y.f.fila)
      if (y.f.clave) base.claves.push(y.f.clave)
      base.colores.push({
        fila: y.f.fila, color: y.f.color, codigo: y.f.codigo, ean: y.f.ean, descripcion: y.f.descripcion, marca: y.f.marca,
        costoPesos: y.f.precio.costoPesos, precioOriginal: y.f.precio.original,
      })
      const cp = y.f.precio.costoPesos
      if (cp !== null && (base.costoPesos === null || cp > base.costoPesos)) base.costoPesos = cp
    }
    const ean = grupoSku.length === 1 ? x.f.ean : null
    if (x.tipo !== 'kit') {
      const gm = x.tipo === 'gomarket'
      productos.push({
        ...base, plataforma: x.plataforma, nombre: x.nombre,
        categoria: gm ? x.cl.categoria ?? CATEGORIA_GOMARKET_DEFAULT : (x.categoria as CategoriaGocelular),
        categoriaId: gm ? x.cl.categoriaId : null,
        grupo: x.grupo,
        ean, confianza: x.cl.confianza, origen: x.cl.origen,
        claveModelo: x.grupo === 'Celulares' ? e.claveModeloDe?.(x.f) || null : null,
        productoExistente: x.reanuda,
      })
    } else {
      altas.push({
        ...base, tipo: x.tipo, plataforma: x.plataforma, nombre: x.nombre, categoria: x.cl.categoria, categoriaId: x.cl.categoriaId,
        grupo: x.grupo, ean, yaPendiente: x.yaPendiente,
      })
    }
  }

  // Candado de modelo (5.4): una clave de modelo existente o repetida entre dos productos nuevos
  const porClave = new Map<string, ProductoACrear>()
  for (const p of productos) {
    if (!p.claveModelo || p.productoExistente) continue
    const otro = e.clavesModeloExistentes?.get(p.claveModelo)
    if (otro) {
      bloqueos.push(`Fila ${p.filas[0]}: ya existe un modelo con la misma descripción (marca, modelo y capacidad). Si es el mismo, confirmá el cruce sugerido.`)
      continue
    }
    const previo = porClave.get(p.claveModelo)
    if (previo) {
      bloqueos.push(`Filas ${listaFilas([...previo.filas, ...p.filas])}: parecen el mismo modelo con SKU distintos (${previo.sku} y ${p.sku}). Usá el mismo SKU.`)
      continue
    }
    porClave.set(p.claveModelo, p)
  }

  const productosL = productos
  const altasL = altas
  const elegidas = filas.filter(f => f.elegida)
  return {
    filas,
    productos: productosL,
    altas: altasL,
    equivalencias,
    bloqueos,
    puedeConfirmar: bloqueos.length === 0,
    resumen: {
      filas: filas.length,
      elegidas: elegidas.length,
      unidades,
      productosNuevos: productosL.filter(p => !p.productoExistente).length,
      productosGomarket: productosL.filter(p => !p.productoExistente && p.plataforma === 'gomarket').length,
      altasPendientes: altasL.filter(a => !a.yaPendiente).length,
      altasYaPendientes: altasL.filter(a => a.yaPendiente).length,
      equivalencias: equivalencias.length,
      existentes: elegidas.filter(f => f.accion === 'existente').length,
      noElegidas: filas.length - elegidas.length,
    },
  }
}

// ---------------------------------------------------------------------------
// Pendientes de crear en GoMarket (cambio del 12/12/2026: aviso, no freno)
// ---------------------------------------------------------------------------

/** Resultado de Confirmar: los de GoMarket creados en 360 en esta confirmación */
export function avisoPendientesGomarket(n: number): string {
  return n === 1
    ? '1 producto de GoMarket quedó creado en 360 y pendiente de crear en GoMarket: ya se puede pedir; el informe de la compra a GoMarket espera a que exista allá.'
    : `${n.toLocaleString('es-AR')} productos de GoMarket quedaron creados en 360 y pendientes de crear en GoMarket: ya se pueden pedir; el informe de la compra a GoMarket espera a que existan allá.`
}

/**
 * «N productos pendientes de crear en GoMarket», a partir de las altas
 * pendientes o enviadas (getAltasPendientes). null = ninguno.
 */
export function textoPendientesGomarket(altas: Pick<AltaParaPlanilla, 'plataforma' | 'estado'>[]): string | null {
  const n = altas.filter(a => a.plataforma === 'gomarket' && (a.estado === 'pendiente' || a.estado === 'enviada')).length
  if (!n) return null
  return n === 1 ? '1 producto pendiente de crear en GoMarket' : `${n.toLocaleString('es-AR')} productos pendientes de crear en GoMarket`
}

// ---------------------------------------------------------------------------
// Huella de la vista (lo que vio el usuario)
// ---------------------------------------------------------------------------

/**
 * Huella corta de lo que decide la confirmación en cada fila: estado, cruce y
 * destino de la clasificación. El navegador la manda con lo que vio y el
 * servidor la compara con la vista que recalcula: si alguien cambió el
 * catálogo o las reglas en el medio, no se confirma algo distinto de lo que se
 * mostró. No es seguridad (el servidor nunca usa la vista del navegador), es
 * "confirmás lo que viste". FNV-1a de 32 bits, isomorfa.
 */
export function huellaVista(filas: FilaVistaPrevia[], modelos?: CostoModelo[]): string {
  let h = 0x811c9dc5
  const sumar = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
  }
  for (const f of filas) {
    const c = f.clasificacion
    sumar([f.fila, f.estado, f.cruce.nivel, f.cruce.productoId ?? '', f.cruce.sugeridoId ?? '', c?.plataforma ?? '', c?.grupo ?? '', c?.categoriaId ?? ''].join('|'))
    sumar('\n')
  }
  // Paso 3b (solo con el flag encendido): el costo que se vio por modelo. Si
  // alguien cambió un costo a mano o un bono en el medio, no se pisa: se pide
  // actualizar la vista (5.6, «datos que cambiaron»).
  if (modelos) {
    sumar('#costos\n')
    for (const m of modelos) sumar(`${[m.productoId, m.costoActual ?? '', m.costoNuevo ?? '', m.cambia, m.conBono].join('|')}\n`)
  }
  return `${filas.length}-${h.toString(16).padStart(8, '0')}`
}

// ---------------------------------------------------------------------------
// Planilla "Descargar altas pendientes" (5.4, flag apagado)
// ---------------------------------------------------------------------------

export interface AltaParaPlanilla {
  plataforma: string
  sku: string
  color: string | null
  ean: string | null
  estado: string
  created_at: string
  datos: Record<string, unknown>
  /** Solo GoMarket: la línea lista para el endpoint de altas (la arma el servidor, alta-envio.ts) */
  envio?: {
    marca: string | null
    /** null = provisorio 299, lo genera Pedro (contrato del 17/12/2026) */
    ean: string | null
    eanProvisorio: boolean
    llevaSerie: boolean
    faltantes: string[]
  }
}

/** Una celda que empieza con = + - @ (o tab / retorno) se escapa con ' para que no se ejecute como fórmula. */
export function celdaSegura(v: unknown): string | number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = Array.isArray(v) ? v.filter(x => x !== null && x !== undefined).join(', ') : String(v)
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

export const ENCABEZADOS_PLANILLA_ALTAS = [
  'Plataforma', 'Tipo', 'SKU', 'Nombre', 'Categoría', 'Color', 'EAN', 'SKU del proveedor',
  'Descripción del proveedor', 'Costo en pesos (sin IVA)', 'Proveedor', 'Estado', 'Fecha',
  'Marca', 'EAN a enviar', 'Lleva número de serie', 'Falta para el alta',
]

const TIPO_ALTA: Record<string, string> = {
  producto: 'Producto de GoCelular',
  gomarket: 'GoMarket: ya está en 360, pendiente de crear en GoMarket',
  kit: 'Kit de Seguridad',
}

/** Columnas de «listo para enviar» (solo GoMarket; el resto queda vacío). */
function columnasEnvio(e: AltaParaPlanilla['envio']): (string | number | null)[] {
  if (!e) return [null, null, null, null]
  return [
    celdaSegura(e.marca),
    e.ean ? celdaSegura(e.ean) : 'Provisorio (lo genera GoMarket)',
    e.llevaSerie ? 'Sí' : 'No',
    celdaSegura(e.faltantes.length ? e.faltantes.join('; ') : 'Nada: listo para enviar'),
  ]
}

export function filasPlanillaAltas(altas: AltaParaPlanilla[]): (string | number | null)[][] {
  const out: (string | number | null)[][] = [ENCABEZADOS_PLANILLA_ALTAS]
  for (const a of altas) {
    const x = a.datos ?? {}
    out.push([
      a.plataforma === 'gomarket' ? 'GoMarket' : 'GoCelular',
      TIPO_ALTA[String(x.tipo)] ?? String(x.tipo ?? ''),
      celdaSegura(a.sku),
      celdaSegura(x.nombre),
      celdaSegura(x.categoria),
      celdaSegura(a.color ?? x.colores_texto ?? null),
      celdaSegura(a.ean),
      celdaSegura(x.codigos_proveedor),
      celdaSegura(x.descripcion_proveedor),
      celdaSegura(typeof x.costo_pesos === 'number' ? x.costo_pesos : null),
      celdaSegura(x.proveedor_nombre),
      celdaSegura(a.estado),
      celdaSegura(a.created_at ? a.created_at.slice(0, 10) : null),
      ...columnasEnvio(a.envio),
    ])
  }
  return out
}
