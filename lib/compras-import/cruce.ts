// Compras > Importar lista: cascada de cruce de SKU (diseño 5.2). Pura: los
// catálogos llegan ya cargados (una consulta por tabla, 5.10) y se indexan una
// sola vez en diccionarios; después se cruza fila por fila en memoria.
//
// Orden (se detiene en el primer acierto):
//   1  equivalencia guardada (proveedor + clave)            → seguro
//   2  EAN contra device_model_skus / commerce_skus           → seguro
//   3  código contra device_model_skus.sku → modelo → nuestro → seguro
//   4  código contra compras_productos.codigo, si ESTE proveedor ya lo vende → seguro
//   4' mismo código, pero lo vende otro proveedor             → "¿es este?"
//   4b lista anterior del proveedor (con producto)            → seguro
//   4c clave canónica del modelo creado por 360               → sugerido
//   5  nombre normalizado (normalizarModelo)                  → sugerido
//   —  nada                                                    → nuevo
// Si un paso encuentra dos productos distintos → ambiguo (nunca elige al azar).

import { normalizarModelo } from '@/lib/inventario-indicadores'
import { mapearProductosTienda } from '@/lib/gocelular-prices'
import { claveComparacion, normalizarEan } from './normalizacion'
import type { EquivalenciaRow, FilaAnterior } from './tipos'

/** compras_productos + ids de proveedor que tienen fila en compras_precios para ese producto */
export interface ProductoCatalogo {
  id: string
  codigo: string | null
  nombre: string
  plataforma: string | null
  proveedores: string[]
}

export interface CatalogosCruce {
  /** Proveedor de la lista que se importa */
  proveedorId: string
  /** compras_equivalencias (se filtran las del proveedor) */
  equivalencias: Pick<EquivalenciaRow, 'proveedor_id' | 'clave_proveedor' | 'producto_id' | 'sku_color'>[]
  productos: ProductoCatalogo[]
  /** Réplica: device_models activos (name, model_code) */
  modelosReplica: { model_code: string; name: string }[]
  /** Réplica: device_model_skus (SKU de color + EAN por modelo) */
  skusColorReplica: { sku: string; ean: string | null; model_code: string }[]
  /** Réplica: commerce_skus (GoMarket) */
  skusComercioReplica: { sku: string; ean: string | null }[]
  /** Filas de importaciones aplicadas de ESTE proveedor */
  filasAnteriores: FilaAnterior[]
  /** compras_producto_extra.clave_modelo (modelos creados por 360) */
  clavesModelo: { producto_id: string; clave_modelo: string }[]
}

export interface FilaParaCruce {
  /** Clave de la fila (claveFila: código, código|COLOR o DESC:…): equivalencias y lista anterior */
  clave: string
  codigo: string | null
  ean: string | null
  descripcion: string
  color: string | null
}

export type NivelCruce = 'seguro' | 'sugerido' | 'es_este' | 'nuevo' | 'ambiguo'
export type PasoCruce =
  | '1_equivalencia'
  | '2_ean'
  | '3_sku_color'
  | '4_codigo'
  | '4_codigo_otro_proveedor'
  | '4b_lista_anterior'
  | '4c_clave_modelo'
  | '5_nombre'

export interface ResultadoCruce {
  nivel: NivelCruce
  /** Paso de la cascada que resolvió (null = nuevo) */
  paso: PasoCruce | null
  /** Producto cruzado. Solo con nivel 'seguro': lo demás nunca se aplica solo */
  productoId: string | null
  /** Producto propuesto en 'sugerido' / 'es_este' (se confirma con un clic → equivalencia) */
  sugeridoId: string | null
  /** Productos en conflicto cuando nivel = 'ambiguo' */
  candidatos: string[]
  /** SKU de color de GoCelular si cruzó por él o la equivalencia lo tiene */
  skuColor: string | null
  /** Solo en 'es_este': los nombres de los dos lados no comparten palabras */
  nombresNoSeParecen: boolean
  /** Explicación en palabras para la pantalla */
  motivo: string
}

export const MOTIVO_AMBIGUO = 'Coincide con dos productos del catálogo'

const COLORES = new Set([
  'negro', 'black', 'blanco', 'white', 'azul', 'blue', 'celeste', 'verde', 'green', 'rojo', 'red',
  'gris', 'gray', 'grey', 'grafito', 'graphite', 'lavanda', 'lavender', 'violeta', 'violet', 'purple',
  'morado', 'lila', 'rosa', 'rosado', 'pink', 'dorado', 'gold', 'plateado', 'plata', 'silver',
  'amarillo', 'yellow', 'naranja', 'orange', 'menta', 'mint', 'coral', 'beige', 'crema', 'cream',
  'medianoche', 'midnight', 'marino', 'oscuro', 'claro',
])

function sinAcentosMin(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/**
 * Clave canónica del modelo (5.4): descripción sin el color (diccionario +
 * columna de color) pasada por normalizarModelo (marca + modelo + capacidad).
 * El paso 3a tiene que guardar compras_producto_extra.clave_modelo con ESTA función.
 */
export function claveModelo(descripcion: string, color: string | null): string {
  const delColor = new Set(color ? sinAcentosMin(color).split(/\s+/).filter(Boolean) : [])
  const palabras = descripcion.split(/\s+/).filter(p => {
    const t = sinAcentosMin(p).replace(/[^a-z0-9]/g, '')
    return !COLORES.has(t) && !delColor.has(t)
  })
  return normalizarModelo(palabras.join(' '))
}

const VACIAS = new Set(['para', 'con', 'sin', 'por', 'del', 'los', 'las', 'the', 'and', 'for', 'with'])

/** "Se parecen" = comparten al menos una palabra de 3+ letras que no sea de relleno. */
export function nombresSeParecen(a: string, b: string): boolean {
  const pal = (s: string) =>
    new Set(sinAcentosMin(s).split(/[^a-z0-9]+/).filter(t => t.length >= 3 && /[a-z]/.test(t) && !VACIAS.has(t)))
  const pa = pal(a)
  for (const t of pal(b)) if (pa.has(t)) return true
  return false
}

/** "La lista anterior" (5.3): por clave, la fila más reciente con precio de las importaciones aplicadas. */
export function listaAnteriorPorClave(filas: FilaAnterior[]): Map<string, FilaAnterior> {
  const m = new Map<string, FilaAnterior>()
  for (const f of filas) {
    if (!f.clave_comparacion || f.precio_original === null || f.precio_original === undefined) continue
    const actual = m.get(f.clave_comparacion)
    if (!actual || f.aplicada_at > actual.aplicada_at) m.set(f.clave_comparacion, f)
  }
  return m
}

export interface IndicesCruce {
  proveedorId: string
  productos: Map<string, ProductoCatalogo>
  equivalencia: Map<string, { producto_id: string; sku_color: string | null }>
  /** ean → producto → sku de color (null si vino de commerce_skus) */
  porEan: Map<string, Map<string, string | null>>
  /** clave del SKU de color → producto → sku */
  porSkuColor: Map<string, Map<string, string>>
  /** clave de compras_productos.codigo → ids */
  porCodigo: Map<string, Set<string>>
  anterior: Map<string, FilaAnterior>
  porClaveModelo: Map<string, Set<string>>
  porNombre: Map<string, Set<string>>
}

function agregar<K, V>(m: Map<K, Set<V>>, k: K, v: V) {
  const s = m.get(k) ?? new Set<V>()
  s.add(v)
  m.set(k, s)
}

/** Arma los diccionarios una sola vez por importación. */
export function prepararIndicesCruce(c: CatalogosCruce): IndicesCruce {
  const productos = new Map(c.productos.map(p => [p.id, p]))

  const equivalencia = new Map<string, { producto_id: string; sku_color: string | null }>()
  for (const e of c.equivalencias) {
    if (e.proveedor_id !== c.proveedorId) continue
    equivalencia.set(e.clave_proveedor, { producto_id: e.producto_id, sku_color: e.sku_color })
  }

  const porCodigo = new Map<string, Set<string>>()
  const porNombre = new Map<string, Set<string>>()
  for (const p of c.productos) {
    if (p.codigo) agregar(porCodigo, claveComparacion(p.codigo), p.id)
    agregar(porNombre, normalizarModelo(p.nombre), p.id)
  }

  // Modelo de Pedro → nuestro producto: misma lógica que la publicación de
  // precios (codigo == model_code, si no por nombre normalizado).
  // mapearProductosTienda le da cada modelo al PRIMER producto que lo reclama;
  // con códigos repetidos en el catálogo eso elegiría al azar. Se vuelve a
  // pasar con los productos que quedaron sin mapear: si alguno reclama un
  // modelo ya tomado, ese modelo queda con dos productos (→ ambiguo).
  const modelos = c.modelosReplica.map(m => ({ store_product_id: m.model_code, model_code: m.model_code, display_name: m.name }))
  const productosDeModelo = new Map<string, Set<string>>()
  let resto = c.productos.filter(p => p.plataforma !== 'gomarket').map(p => ({ codigo: p.codigo, nombre: p.nombre, id: p.id }))
  while (resto.length && modelos.length) {
    const { mapeadas, sinMapear } = mapearProductosTienda(resto, modelos)
    if (mapeadas.length === 0) break
    for (const x of mapeadas) agregar(productosDeModelo, x.producto.model_code, x.fila.id)
    resto = sinMapear
  }

  // EAN de la réplica con la misma normalización que el de la lista (UPC 12 → 13)
  const eanReplica = (v: string | null) => (v ? normalizarEan(v).ean : null)
  const porEan = new Map<string, Map<string, string | null>>()
  const porSkuColor = new Map<string, Map<string, string>>()
  for (const s of c.skusColorReplica) {
    const pids = productosDeModelo.get(s.model_code)
    if (!pids) continue
    const k = claveComparacion(s.sku)
    const m = porSkuColor.get(k) ?? new Map<string, string>()
    for (const pid of pids) m.set(pid, s.sku)
    porSkuColor.set(k, m)
    const ean = eanReplica(s.ean)
    if (ean) {
      const e = porEan.get(ean) ?? new Map<string, string | null>()
      for (const pid of pids) e.set(pid, s.sku)
      porEan.set(ean, e)
    }
  }
  // commerce_skus es de GoMarket: une solo con productos de GoMarket y por SKU
  // exacto (sin la clave de comparación, que quita ceros y guiones y juntaría
  // el "001001" de GoMarket con el "1001" de otro proveedor).
  const gomarketPorSku = new Map<string, Set<string>>()
  for (const p of c.productos) {
    if (p.plataforma === 'gomarket' && p.codigo) agregar(gomarketPorSku, p.codigo.trim().toUpperCase(), p.id)
  }
  for (const s of c.skusComercioReplica) {
    const ean = eanReplica(s.ean)
    if (!ean) continue
    for (const pid of gomarketPorSku.get(s.sku.trim().toUpperCase()) ?? []) {
      const e = porEan.get(ean) ?? new Map<string, string | null>()
      if (!e.has(pid)) e.set(pid, null)
      porEan.set(ean, e)
    }
  }

  const porClaveModelo = new Map<string, Set<string>>()
  for (const k of c.clavesModelo) if (k.clave_modelo) agregar(porClaveModelo, k.clave_modelo, k.producto_id)

  return {
    proveedorId: c.proveedorId,
    productos,
    equivalencia,
    porEan,
    porSkuColor,
    porCodigo,
    anterior: listaAnteriorPorClave(c.filasAnteriores),
    porClaveModelo,
    porNombre,
  }
}

const base = { productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false }

function ambiguo(paso: PasoCruce, ids: Iterable<string>): ResultadoCruce {
  return { ...base, nivel: 'ambiguo', paso, candidatos: [...ids], motivo: MOTIVO_AMBIGUO }
}

function seguro(paso: PasoCruce, productoId: string, motivo: string, skuColor: string | null = null): ResultadoCruce {
  return { ...base, nivel: 'seguro', paso, productoId, skuColor, motivo }
}

export function cruzarFila(fila: FilaParaCruce, idx: IndicesCruce): ResultadoCruce {
  const nombre = (id: string) => idx.productos.get(id)?.nombre ?? id

  // 1. Equivalencia guardada
  const eq = idx.equivalencia.get(fila.clave)
  if (eq) return seguro('1_equivalencia', eq.producto_id, 'Equivalencia guardada para este proveedor', eq.sku_color)

  // 2. EAN
  if (fila.ean) {
    const m = idx.porEan.get(fila.ean)
    if (m && m.size > 1) return ambiguo('2_ean', m.keys())
    if (m && m.size === 1) {
      const [[pid, sku]] = [...m.entries()]
      return seguro('2_ean', pid, `EAN ${fila.ean} de la réplica de GoCelular/GoMarket`, sku)
    }
  }

  if (fila.codigo) {
    // Los pasos 3 y 4 cruzan por el código solo (la clave de la fila puede llevar el color)
    const claveCodigo = claveComparacion(fila.codigo)
    // 3. SKU de color de GoCelular
    const sc = idx.porSkuColor.get(claveCodigo)
    if (sc && sc.size > 1) return ambiguo('3_sku_color', sc.keys())
    if (sc && sc.size === 1) {
      const [[pid, sku]] = [...sc.entries()]
      return seguro('3_sku_color', pid, `SKU de color ${sku} de GoCelular`, sku)
    }

    // 4 / 4'. Código de compras_productos, acotado al proveedor
    const ids = [...(idx.porCodigo.get(claveCodigo) ?? [])]
    const propios = ids.filter(id => idx.productos.get(id)?.proveedores.includes(idx.proveedorId))
    if (propios.length > 1) return ambiguo('4_codigo', propios)
    if (propios.length === 1) return seguro('4_codigo', propios[0], 'Mismo código que un producto que este proveedor ya vende')
    if (ids.length > 1) return ambiguo('4_codigo_otro_proveedor', ids)
    if (ids.length === 1) {
      const noSeParecen = !nombresSeParecen(fila.descripcion, nombre(ids[0]))
      return {
        ...base,
        nivel: 'es_este',
        paso: '4_codigo_otro_proveedor',
        sugeridoId: ids[0],
        nombresNoSeParecen: noSeParecen,
        motivo: `¿Es este? «${nombre(ids[0])}» tiene el mismo código pero lo vende otro proveedor` +
          (noSeParecen ? ' (los nombres no se parecen)' : ''),
      }
    }
  }

  // 4b. Lista anterior del proveedor (solo si esa fila quedó ligada a un producto)
  const ant = idx.anterior.get(fila.clave)
  if (ant?.producto_id) return seguro('4b_lista_anterior', ant.producto_id, 'Ya estaba en una lista anterior de este proveedor')

  const cm = claveModelo(fila.descripcion, fila.color)
  if (cm) {
    // 4c. Clave canónica del modelo creado por 360
    const porClave = idx.porClaveModelo.get(cm)
    if (porClave && porClave.size > 1) return ambiguo('4c_clave_modelo', porClave)
    if (porClave && porClave.size === 1) {
      const [pid] = [...porClave]
      return { ...base, nivel: 'sugerido', paso: '4c_clave_modelo', sugeridoId: pid, motivo: `¿Es este? Mismo modelo que «${nombre(pid)}», creado con la lista de otro proveedor` }
    }

    // 5. Nombre normalizado
    const porNombre = idx.porNombre.get(cm)
    if (porNombre && porNombre.size > 1) return ambiguo('5_nombre', porNombre)
    if (porNombre && porNombre.size === 1) {
      const [pid] = [...porNombre]
      return { ...base, nivel: 'sugerido', paso: '5_nombre', sugeridoId: pid, motivo: `¿Es este? Nombre parecido a «${nombre(pid)}»` }
    }
  }

  return { ...base, nivel: 'nuevo', paso: null, motivo: 'No coincide con ningún producto' }
}
