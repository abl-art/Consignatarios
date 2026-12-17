'use server'

// Publicación de la lista de precios en GOmarket (endpoint de Pedro del
// 17/12/2026, ver lib/gomarket-prices.ts). Flujo igual al de GOcelular:
// prueba (validate, no escribe) → el usuario tilda qué publicar → apply con
// la misma referencia. Nada sale sin que alguien lo tilde y confirme.
//
// El navegador nunca manda precios para publicar: manda qué SKU tildó y qué
// precio vio. El servidor vuelve a armar las líneas desde la lista y, si el
// precio ya no es el que se vio, no publica.

import { revalidatePath } from 'next/cache'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { ahoraArgentina } from '@/lib/lista-precios'
import {
  MAX_LINEAS_PRECIOS,
  armarDiffGomarket,
  enviarPreciosGomarket,
  resultadoDudoso,
  traducirRespuestaPrecios,
  type ExcluidaGm,
  type FilaDiffGm,
} from '@/lib/gomarket-prices'
import { getListaPreciosGomarket } from './lista-precios-canales'

async function sinPermiso(): Promise<string | null> {
  try {
    await requierePermiso('canales', 'lista-precios', 'operar')
    return null
  } catch {
    return 'No tenés permiso para publicar precios'
  }
}

/** Lista + lo publicado, leídos juntos y sin tolerar lecturas fallidas. null = no se pudo leer. */
async function leerDiff(): Promise<{ diff: FilaDiffGm[]; excluidas: ExcluidaGm[] } | null> {
  try {
    const lista = await getListaPreciosGomarket({ estricto: true })
    return armarDiffGomarket(lista.filas, lista.listings)
  } catch (e) {
    console.error('[precios-gm] lectura:', e instanceof Error ? e.message : 'error')
    return null
  }
}
const ERROR_LECTURA = 'No se pudo leer la lista o los precios publicados en GOmarket. Probá de nuevo en un momento.'

export type EstadoLineaGm = { ok: boolean; texto: string }

export interface PreviewGomarket {
  error?: string
  batchReference?: string
  diff?: (FilaDiffGm & { estado: EstadoLineaGm | null })[]
  excluidas?: ExcluidaGm[]
  /** SKU que fueron a la prueba: solo esos se pueden publicar con esta referencia */
  probados?: string[]
  /** false = GOmarket rechazó la prueba: `mensaje` dice por qué y `estado` marca las líneas */
  pruebaOk?: boolean
  mensaje?: string
  requestId?: string | null
}

/**
 * Arma el diff contra lo publicado y lo prueba. `skus` limita la prueba a esos
 * productos (volver a probar sin los que GOmarket rechazó); sin él van todos
 * los que cambian.
 */
export async function previewPreciosGomarket(skus?: string[]): Promise<PreviewGomarket> {
  const error = await sinPermiso()
  if (error) return { error }
  if (skus !== undefined && (!Array.isArray(skus) || skus.length > 500 || skus.some(s => typeof s !== 'string'))) return { error: 'Datos inválidos' }

  const leido = await leerDiff()
  if (!leido) return { error: ERROR_LECTURA }
  const { diff, excluidas } = leido
  if (diff.length === 0) return { error: 'Ningún producto de la lista está publicado en GOmarket con costo cargado', excluidas }

  const elegidos = skus ? new Set(skus) : null
  let aProbar = diff.filter(d => d.cambia && (!elegidos || elegidos.has(d.sku)))
  // Más de 100 cambios: a la primera prueba van los que tienen múltiplo propio
  // (los que arrancan tildados); el resto se prueba tildándolos de a tandas
  if (!elegidos && aProbar.length > MAX_LINEAS_PRECIOS) aProbar = aProbar.filter(d => d.multiploPropio)
  if (aProbar.length > MAX_LINEAS_PRECIOS) {
    return { error: `GOmarket acepta ${MAX_LINEAS_PRECIOS} precios por vez y hay ${aProbar.length} para probar. Destildá algunos y publicá en dos tandas.`, excluidas }
  }

  const ahora = ahoraArgentina().toISOString()
  const batchReference = `LP-GM-${ahora.slice(0, 10).replace(/-/g, '')}-${ahora.slice(11, 19).replace(/:/g, '')}`
  const base = { batchReference, excluidas, probados: aProbar.map(d => d.sku) }
  if (aProbar.length === 0) return { ...base, diff: diff.map(d => ({ ...d, estado: null })), pruebaOk: true, requestId: null }

  const r = await enviarPreciosGomarket('validate', batchReference, aProbar.map(d => d.linea))
  const t = traducirRespuestaPrecios(aProbar.map(d => d.linea), r.ok, r.status, r.body)
  const algunaObservada = Object.values(t.porSku).some(e => !e.ok)
  return {
    ...base,
    diff: diff.map(d => ({ ...d, estado: t.porSku[d.sku] ?? null })),
    pruebaOk: r.ok && !algunaObservada,
    mensaje: t.mensaje || (algunaObservada ? 'GOmarket observó algunos productos. Destildalos y volvé a probar.' : undefined),
    requestId: r.body?.request_id ?? null,
  }
}

export interface ResultadoPreciosGomarket {
  ok: boolean
  /** true = no se sabe si se publicó: hay que volver a probar para ver qué quedó */
  dudoso?: boolean
  mensaje: string
  requestId: string | null
  porSku: Record<string, EstadoLineaGm>
}

export interface ElegidoGm {
  sku: string
  /** El precio nuevo que la persona vio al tildar ("94999.00") */
  nuevo: string
}

/**
 * Publica los productos tildados, con la referencia de la prueba. Todo o nada.
 * Las líneas se arman de nuevo acá: si la lista o lo publicado cambiaron desde
 * la prueba, no se publica.
 */
export async function aplicarPreciosGomarket(batchReference: string, elegidos: ElegidoGm[]): Promise<ResultadoPreciosGomarket> {
  const falla = (mensaje: string): ResultadoPreciosGomarket => ({ ok: false, mensaje, requestId: null, porSku: {} })
  const error = await sinPermiso()
  if (error) return falla(error)
  if (typeof batchReference !== 'string' || !/^LP-GM-\d{8}-\d{6}$/.test(batchReference)) return falla('Referencia inválida. Volvé a probar.')
  if (!Array.isArray(elegidos) || elegidos.length === 0) return falla('Elegí al menos un producto')
  if (elegidos.length > MAX_LINEAS_PRECIOS) return falla(`Se pueden publicar hasta ${MAX_LINEAS_PRECIOS} precios por vez`)
  if (elegidos.some(e => !e || typeof e.sku !== 'string' || typeof e.nuevo !== 'string') || new Set(elegidos.map(e => e.sku)).size !== elegidos.length) {
    return falla('Datos inválidos. Volvé a probar.')
  }

  const leido = await leerDiff()
  if (!leido) return falla(ERROR_LECTURA)
  const porSku = new Map(leido.diff.map(d => [d.sku, d]))
  const lineas = []
  for (const e of elegidos) {
    const d = porSku.get(e.sku)
    if (!d || !d.cambia || d.linea.new_price !== e.nuevo) {
      return falla('La lista o los precios de GOmarket cambiaron desde la prueba. No se publicó nada: volvé a probar.')
    }
    lineas.push(d.linea)
  }

  const r = await enviarPreciosGomarket('apply', batchReference, lineas)
  const t = traducirRespuestaPrecios(lineas, r.ok, r.status, r.body)
  const dudoso = resultadoDudoso(r)

  const usuario = await getUsuarioActual().then(u => u?.email ?? null).catch(() => null)
  console.info('[precios-gm] apply', JSON.stringify({
    usuario, batchReference, http: r.status, code: r.body?.code ?? null, request_id: r.body?.request_id ?? null, dudoso,
    lineas: lineas.map(l => `${l.sku}:${l.expected_price}>${l.new_price}`),
  }))

  if (r.ok || dudoso) revalidatePath('/canales/lista-precios')
  return {
    ok: r.ok,
    dudoso,
    mensaje: r.ok
      ? `Listo: se ${lineas.length === 1 ? 'publicó 1 precio' : `publicaron ${lineas.length} precios`} en GOmarket.`
      : dudoso
        ? 'GOmarket no contestó bien y no sabemos si los precios se publicaron. Tocá "Probar lo tildado": los que ya no aparezcan con cambio, se publicaron.'
        : t.mensaje,
    requestId: r.body?.request_id ?? null,
    porSku: t.porSku,
  }
}
