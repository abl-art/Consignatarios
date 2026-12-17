'use server'

// Publicación de la lista de precios en GOmarket (endpoint de Pedro del
// 17/12/2026, ver lib/gomarket-prices.ts). Flujo igual al de GOcelular:
// prueba (validate, no escribe) → el usuario tilda qué publicar → apply con
// la misma referencia. Nada sale sin que alguien lo tilde y confirme.

import { revalidatePath } from 'next/cache'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { fetchListingsGomarketVivo } from '@/lib/gocelular'
import { ahoraArgentina } from '@/lib/lista-precios'
import {
  MAX_LINEAS_PRECIOS,
  armarDiffGomarket,
  enviarPreciosGomarket,
  traducirRespuestaPrecios,
  type ExcluidaGm,
  type FilaDiffGm,
  type LineaPrecioGm,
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

export type EstadoLineaGm = { ok: boolean; texto: string }

export interface PreviewGomarket {
  error?: string
  batchReference?: string
  diff?: (FilaDiffGm & { estado: EstadoLineaGm | null })[]
  excluidas?: ExcluidaGm[]
  /** false = GOmarket rechazó la prueba: `mensaje` dice por qué y `estado` marca las líneas */
  pruebaOk?: boolean
  mensaje?: string
  requestId?: string | null
}

/**
 * Arma el diff contra lo publicado y lo prueba. `skus` limita la prueba a esos
 * productos (volver a probar sin los que GOmarket rechazó); sin él van todos.
 */
export async function previewPreciosGomarket(skus?: string[]): Promise<PreviewGomarket> {
  const error = await sinPermiso()
  if (error) return { error }
  if (skus !== undefined && (!Array.isArray(skus) || skus.some(s => typeof s !== 'string'))) return { error: 'Datos inválidos' }

  let lista: Awaited<ReturnType<typeof getListaPreciosGomarket>>
  let vigentes: Awaited<ReturnType<typeof fetchListingsGomarketVivo>>
  try {
    ;[lista, vigentes] = await Promise.all([getListaPreciosGomarket({ estricto: true }), fetchListingsGomarketVivo()])
  } catch (e) {
    console.error('[precios-gm] lectura:', e instanceof Error ? e.message : 'error')
    return { error: 'No se pudieron leer los precios publicados en GOmarket. Probá de nuevo en un momento.' }
  }

  const { diff, excluidas } = armarDiffGomarket(lista.filas, vigentes)
  if (diff.length === 0) return { error: 'Ningún producto de la lista está publicado en GOmarket con costo cargado', excluidas }

  // A la prueba van las que cambian (las iguales no hace falta validarlas)
  const elegidos = skus ? new Set(skus) : null
  const aProbar = diff.filter(d => d.cambia && (!elegidos || elegidos.has(d.sku)))
  if (aProbar.length > MAX_LINEAS_PRECIOS) {
    return { error: `Hay ${aProbar.length} precios para cambiar y GOmarket acepta ${MAX_LINEAS_PRECIOS} por vez. Avisale a sistemas para publicarlos por tandas.`, excluidas }
  }

  const ahora = ahoraArgentina().toISOString()
  const batchReference = `LP-GM-${ahora.slice(0, 10).replace(/-/g, '')}-${ahora.slice(11, 19).replace(/:/g, '')}`
  if (aProbar.length === 0) {
    return { batchReference, diff: diff.map(d => ({ ...d, estado: null })), excluidas, pruebaOk: true, requestId: null }
  }

  const r = await enviarPreciosGomarket('validate', batchReference, aProbar.map(d => d.linea))
  const t = traducirRespuestaPrecios(aProbar.map(d => d.linea), r.ok, r.status, r.body)
  return {
    batchReference,
    diff: diff.map(d => ({ ...d, estado: t.porSku[d.sku] ?? null })),
    excluidas,
    pruebaOk: r.ok,
    mensaje: t.mensaje || undefined,
    requestId: r.body?.request_id ?? null,
  }
}

export interface ResultadoPreciosGomarket {
  ok: boolean
  mensaje: string
  requestId: string | null
  porSku: Record<string, EstadoLineaGm>
}

const MONTO = /^\d{1,12}\.\d{2}$/
const lineaValida = (l: LineaPrecioGm): boolean =>
  !!l && typeof l.sku === 'string' && l.sku.length > 0 && l.sku.length <= 100
  && typeof l.line_reference === 'string' && /^\d{1,4}$/.test(l.line_reference)
  && MONTO.test(l.expected_price) && MONTO.test(l.new_price)
  && (l.expected_compare_at_price === null || MONTO.test(l.expected_compare_at_price))
  && (l.new_compare_at_price === null || MONTO.test(l.new_compare_at_price))

/** Publica las líneas tildadas, con la referencia de la prueba. Todo o nada. */
export async function aplicarPreciosGomarket(batchReference: string, lineas: LineaPrecioGm[]): Promise<ResultadoPreciosGomarket> {
  const falla = (mensaje: string): ResultadoPreciosGomarket => ({ ok: false, mensaje, requestId: null, porSku: {} })
  const error = await sinPermiso()
  if (error) return falla(error)
  if (typeof batchReference !== 'string' || !/^LP-GM-\d{8}-\d{6}$/.test(batchReference)) return falla('Referencia inválida. Volvé a probar.')
  if (!Array.isArray(lineas) || lineas.length === 0) return falla('Elegí al menos un producto')
  if (lineas.length > MAX_LINEAS_PRECIOS) return falla(`Se pueden publicar hasta ${MAX_LINEAS_PRECIOS} precios por vez`)
  if (!lineas.every(lineaValida) || new Set(lineas.map(l => l.sku)).size !== lineas.length) return falla('Datos inválidos. Volvé a probar.')

  // Solo los campos del contrato: un campo de más da 400
  const limpias: LineaPrecioGm[] = lineas.map(l => ({
    line_reference: l.line_reference,
    sku: l.sku,
    expected_price: l.expected_price,
    expected_compare_at_price: l.expected_compare_at_price,
    new_price: l.new_price,
    new_compare_at_price: l.new_compare_at_price,
  }))
  const r = await enviarPreciosGomarket('apply', batchReference, limpias)
  const t = traducirRespuestaPrecios(limpias, r.ok, r.status, r.body)

  const usuario = await getUsuarioActual().then(u => u?.email ?? null).catch(() => null)
  console.info('[precios-gm] apply', JSON.stringify({ usuario, batchReference, lineas: limpias.length, http: r.status, code: r.body?.code ?? null, request_id: r.body?.request_id ?? null }))

  if (r.ok) revalidatePath('/canales/lista-precios')
  return {
    ok: r.ok,
    mensaje: r.ok ? `Listo: se publicaron ${limpias.length === 1 ? '1 precio' : `${limpias.length} precios`} en GOmarket.` : t.mensaje,
    requestId: r.body?.request_id ?? null,
    porSku: t.porSku,
  }
}
