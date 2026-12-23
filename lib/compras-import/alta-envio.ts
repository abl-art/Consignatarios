// Altas listas para los endpoints de Pedro (contratos del 17/12/2026; cliente en
// lib/altas-webhook.ts). Acá se arma cada línea, se dice qué falta ANTES de
// enviar y se traducen los rechazos.
//
// Ojo: importa node:crypto → módulo de servidor.

import crypto from 'node:crypto'
import type { RespuestaAltas } from '@/lib/altas-webhook'
import { esEan13Valido } from '@/lib/ean-provisorio'
import { normalizarMarca } from '@/lib/marca'

/** Tope de la descripción en el maestro de artículos de Andreani */
export const MAX_DESCRIPCION_ALTA = 60
export const MAX_VARIANTE = 100
export const MAX_MARCA = 100
/** Tope de líneas por lote (contrato) */
export const MAX_LINEAS_LOTE = 100
/** Variante que se manda cuando ni la lista ni el nombre traen color (decisión de Emiliano, 17/12/2026) */
export const VARIANTE_UNICA = 'Único'

export interface EnvioAlta {
  sku: string
  nombre: string
  marca: string | null
  /** Color o variante: obligatorio en GoMarket */
  variante: string
  categoriaId: string | null
  /** EAN-13 real; null = provisorio 299, que lo genera Pedro */
  ean: string | null
  eanProvisorio: boolean
  llevaSerie: boolean
  /** Lo que hay que completar para que la línea no se rechace (vacío = lista) */
  faltantes: string[]
  /** Para mirar, no frena */
  avisos: string[]
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Marca guardada en el alta: la del alta o, en altas viejas, la de alguna de sus filas. */
export function marcaDeAlta(datos: Record<string, unknown>): string | null {
  const directa = texto(datos.marca)
  if (directa) return normalizarMarca(directa)
  const colores = Array.isArray(datos.colores) ? datos.colores : []
  for (const c of colores) {
    const m = c && typeof c === 'object' ? texto((c as Record<string, unknown>).marca) : null
    if (m) return normalizarMarca(m)
  }
  return null
}

/** Formato de código de GoMarket (contrato del 17/12/2026) */
export const skuValido = (sku: string): boolean => /^[A-Za-z0-9._-]{1,50}$/.test(sku.trim())

/** Propuesta de código válido: sin espacios y con guion en lugar de lo que GoMarket no acepta («QV 5.5» → «QV5.5», «AB/12» → «AB-12») */
export const skuSugerido = (sku: string): string => sku.trim().replace(/\s+/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)

/** Lo que se corrigió a mano en el panel de altas (datos.envio) */
function corregido(datos: Record<string, unknown>, campo: 'nombre' | 'marca' | 'variante'): string | null {
  const e = datos.envio
  return e && typeof e === 'object' ? texto((e as Record<string, unknown>)[campo]) : null
}

const COLORES = new Set(
  ('blanco blanca negro negra gris plateado plateada plata silver inox acero rojo roja azul celeste verde amarillo amarilla ' +
    'naranja rosa violeta lila lavanda beige crema dorado dorada marron marrón bordo bordó grafito titanio turquesa').split(' '),
)

/** Primer color escrito en el nombre: «HELADERA DREAN 280 BLANCA» → «Blanca» (los que siguen suelen ser de una parte: «GRIS-TAMBOR INOX»). null = ninguno. */
export function colorDelNombre(nombre: string): string | null {
  const c = nombre.toLowerCase().split(/[^a-záéíóúñü]+/).find(p => COLORES.has(p))
  return c ? c[0].toUpperCase() + c.slice(1) : null
}

/**
 * Línea de alta de GoMarket. El EAN real es el cargado en el producto o, si no,
 * el de la lista; sin ninguno válido lo genera Pedro (no se manda el nuestro).
 * `lleva_serie` no viene en las listas: es false salvo que el alta lo marque.
 */
export function prepararAltaGomarket(
  alta: { sku: string; ean: string | null; color?: string | null; datos: Record<string, unknown> | null },
  eanProducto: string | null = null,
): EnvioAlta {
  const datos = alta.datos ?? {}
  const sku = alta.sku.trim()
  const completo = corregido(datos, 'nombre') ?? texto(datos.nombre) ?? ''
  const marca = corregido(datos, 'marca') ?? marcaDeAlta(datos)
  const variante = corregido(datos, 'variante') ?? texto(alta.color) ?? texto(datos.colores_texto) ?? colorDelNombre(completo) ?? VARIANTE_UNICA
  // Se corta sin frenar (decisión de Emiliano, 17/12/2026). El tope de Andreani
  // es sobre «variante + nombre», que es como Pedro arma la descripción
  // (rechazo descripcion_larga en la prueba real).
  const tope = Math.max(1, MAX_DESCRIPCION_ALTA - variante.length - 1)
  const nombre = completo.slice(0, tope).trim()
  const categoriaId = texto(datos.categoria_id)
  const cargados = [texto(eanProducto), texto(alta.ean)].filter((e): e is string => !!e)
  const real = cargados.find(esEan13Valido) ?? null
  const faltantes: string[] = []
  const avisos: string[] = []
  if (!skuValido(sku)) faltantes.push('SKU de hasta 50 letras, números, punto, guion o guion bajo')
  if (!nombre) faltantes.push('nombre')
  else if (completo.length > tope) avisos.push(`El nombre tenía ${completo.length} caracteres: van los primeros ${tope}, porque Andreani admite ${MAX_DESCRIPCION_ALTA} contando la variante`)
  if (!marca) faltantes.push('marca')
  else if (marca.length > MAX_MARCA) faltantes.push(`marca de hasta ${MAX_MARCA} caracteres`)
  if (variante.length > MAX_VARIANTE) faltantes.push(`variante de hasta ${MAX_VARIANTE} caracteres`)
  if (!categoriaId) faltantes.push('categoría de GoMarket')
  if (!real && cargados.length > 0) avisos.push(`El EAN cargado (${cargados[0]}) no es válido: va uno provisorio`)
  return { sku, nombre, marca, variante, categoriaId, ean: real, eanProvisorio: !real, llevaSerie: datos.lleva_serie === true, faltantes, avisos }
}

/** Addon de GoCelular (incluye Kits de Seguridad): nace en borrador con precio 0. */
export function prepararAltaAddon(
  alta: { sku: string; ean: string | null; color?: string | null; datos: Record<string, unknown> | null },
  eanProducto: string | null = null,
): EnvioAlta {
  const e = prepararAltaGomarket(alta, eanProducto)
  const completo = corregido(alta.datos ?? {}, 'nombre') ?? texto(alta.datos?.nombre) ?? ''
  const nombre = completo.slice(0, MAX_DESCRIPCION_ALTA).trim()
  const avisos = e.avisos.filter(a => !a.startsWith('El nombre tenía'))
  if (completo.length > MAX_DESCRIPCION_ALTA) avisos.push(`El nombre tenía ${completo.length} caracteres: van los primeros ${MAX_DESCRIPCION_ALTA}`)
  return { ...e, nombre, avisos, variante: '', llevaSerie: false, faltantes: e.faltantes.filter(f => f !== 'categoría de GoMarket') }
}

const eanLinea = (e: EnvioAlta) => (e.ean ? { ean_is_provisional: false, ean: e.ean } : { ean_is_provisional: true })

/** Dos SKU con la misma marca y nombre son variantes de un mismo producto nuevo */
function productRef(e: EnvioAlta): string {
  const clave = `${e.marca}|${e.nombre}`.toLowerCase().replace(/\s+/g, ' ')
  return `p-${crypto.createHash('sha256').update(clave).digest('hex').slice(0, 16)}`
}

export function lineaGomarket(id: string, e: EnvioAlta) {
  return {
    line_reference: id,
    sku: e.sku,
    ...eanLinea(e),
    serializado: e.llevaSerie,
    variant_name: e.variante,
    product: { product_ref: productRef(e), brand: e.marca, name: e.nombre, category_id: e.categoriaId },
  }
}

export function lineaAddon(id: string, e: EnvioAlta) {
  return { line_reference: id, item_type: 'addon', sku: e.sku, ...eanLinea(e), name: e.nombre, brand: e.marca, serializado: false }
}

export function hashLineas(lineas: object[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(lineas)).digest('hex').slice(0, 16)
}

/**
 * Referencia del lote (5.6). Ante una duda (quedó enviada sin respuesta) con el
 * mismo contenido se repite la referencia: Pedro devuelve la respuesta original
 * sin volver a aplicar. Después de un rechazo, o con otro contenido, va n + 1
 * (con la misma clave devolvería otra vez el rechazo viejo).
 */
export function referenciaLote(
  plataforma: 'gomarket' | 'gocelular',
  hash: string,
  altas: { estado: string; payload_hash: string | null; lote_n: number | null }[],
): { lote: string; n: number } {
  const max = Math.max(0, ...altas.map(a => a.lote_n ?? 0))
  const enDuda = max > 0 && altas.every(a => a.estado === 'enviada' && a.payload_hash === hash && a.lote_n === max)
  const n = enDuda ? max : max + 1
  return { lote: `ALTA-${plataforma === 'gomarket' ? 'GM' : 'GC'}-${hash}-${n}`, n }
}

const MENSAJES: Record<string, string> = {
  secret_no_configurado: 'Falta configurar la clave del webhook en 360.',
  unauthorized: 'GoCelular rechazó la firma del envío.',
  andreani_unavailable: 'Andreani no está respondiendo, probá de nuevo en unos minutos. No se creó nada.',
  endpoint_disabled: 'GoCelular todavía no habilitó las altas reales. La prueba sí funciona.',
  integration_disabled: 'GoCelular todavía no habilitó las altas reales. La prueba sí funciona.',
  invalid_payload: 'GoCelular no aceptó el formato del envío.',
  idempotency_conflict: 'Ya se envió otro contenido con la misma referencia. Probá de nuevo.',
  idempotency_in_progress: 'GoCelular todavía está procesando el envío anterior. Esperá un minuto y volvé a intentar.',
  descripcion_larga: 'el nombre más la variante pasan los 60 caracteres que admite Andreani',
  codigo_invalido: 'el SKU no tiene un formato válido',
  ean_invalido: 'el EAN no es válido',
  duplicado_en_lote: 'el SKU o el EAN está repetido en el envío',
  grupo_inconsistente: 'hay productos con la misma marca y nombre pero distinta categoría',
  sku_conflict: 'el SKU ya existe con otros datos',
  codigo_en_uso: 'el SKU ya se usa en el otro catálogo',
  ean_en_uso: 'el EAN ya lo tiene otro producto',
  codigo_en_maestro: 'el SKU ya está en el maestro de Andreani y no lo dio de alta GoCelular: lo tiene que resolver Pedro',
  producto_existente: 'ya existe un producto con esa marca y nombre',
  producto_inexistente: 'el producto o modelo no existe',
  sku_inexistente: 'el SKU no existe',
  categoria_sin_perfil: 'la categoría no tiene perfil logístico en GoMarket: lo tiene que asignar Pedro',
  serializado_inconsistente: 'el producto existente usa otra política de números de serie',
}

export interface ResultadoLinea {
  id: string
  ok: boolean
  texto: string
}

const ESTADO_LINEA: Record<string, string> = {
  would_create: 'Lista para crear',
  would_complete: 'Ya existe: se completan datos',
  already_exists: 'Ya existe',
  created: 'Creado',
  completed: 'Ya existía: se completaron datos',
}

/** `ids` en el orden en que viajaron las líneas (los errores vienen como lines[2].ean) */
export function traducirRespuesta(ids: string[], ok: boolean, status: number, body: RespuestaAltas | null): { mensaje: string; lineas: ResultadoLinea[] } {
  if (ok) {
    const lineas = (body?.lines ?? []).flatMap(l =>
      l.line_reference && ids.includes(l.line_reference)
        ? [{ id: l.line_reference, ok: true, texto: ESTADO_LINEA[l.status ?? ''] ?? l.status ?? 'Aceptado' }]
        : [],
    )
    return { mensaje: '', lineas }
  }
  const porId = new Map<string, string[]>()
  const generales: string[] = []
  for (const e of body?.errors ?? []) {
    const id = ids[Number(/^lines[[.](\d+)/.exec(e.path ?? '')?.[1] ?? -1)]
    const t = (e.code && e.code !== 'invalid_payload' ? MENSAJES[e.code] : undefined) ?? e.message ?? e.code ?? 'dato no aceptado'
    if (id) porId.set(id, [...(porId.get(id) ?? []), t])
    else generales.push(t)
  }
  const lineas = [...porId].map(([id, t]) => ({ id, ok: false, texto: [...new Set(t)].join('; ') }))
  if (lineas.length && !generales.length) {
    return { mensaje: `No se aceptó el envío: ${lineas.length === 1 ? '1 producto tiene' : `${lineas.length} productos tienen`} un problema. No se creó ninguno.`, lineas }
  }
  const base = !body?.code && (status === 0 || status >= 500)
    ? 'GoCelular no respondió.'
    : MENSAJES[body?.code ?? ''] ?? `GoCelular rechazó el envío (${body?.code ?? `HTTP ${status}`}).`
  // El detalle técnico de la caída de Andreani no le sirve a quien opera
  if (body?.code === 'andreani_unavailable') return { mensaje: base, lineas }
  return { mensaje: [base, ...new Set(generales)].join(' '), lineas }
}
