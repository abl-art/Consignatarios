// Datos de un alta de GoMarket listos para el endpoint de altas que está
// armando Pedro (respuestas del 14/12/2026, P7): por línea exige código de
// SKU, EAN (real o provisorio 299), descripción de hasta 60 caracteres, si
// lleva número de serie, marca y categoría; si falta uno, la línea se rechaza.
// Acá se arma esa línea y se dice qué falta, para corregirlo ANTES de enviar.
//
// Ojo: importa lib/ean-provisorio (node:crypto) → módulo de servidor.

import { eanProvisorio, esEan13Valido } from '@/lib/ean-provisorio'
import { normalizarMarca } from '@/lib/marca'

/** Tope de la descripción en el maestro de artículos de Andreani */
export const MAX_DESCRIPCION_ALTA = 60

export interface EnvioAlta {
  sku: string
  nombre: string
  marca: string | null
  categoriaId: string | null
  /** EAN-13 que se enviaría: el real si es válido, si no el provisorio 299 del SKU */
  ean: string
  eanProvisorio: boolean
  llevaSerie: boolean
  /** Lo que hay que completar para que la línea no se rechace (vacío = lista) */
  faltantes: string[]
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

/**
 * Línea de alta de GoMarket. El EAN sigue la misma regla que el informe de
 * compra (armarLineasGomarket): el cargado en el producto gana, después el de
 * la lista, y sin ninguno válido el provisorio 299 determinístico del SKU — así
 * el alta y la compra mandan siempre el mismo código a Andreani.
 * `lleva_serie` no viene en las listas: es false salvo que el alta lo marque.
 */
export function prepararAltaGomarket(
  alta: { sku: string; ean: string | null; datos: Record<string, unknown> | null },
  eanProducto: string | null = null,
): EnvioAlta {
  const datos = alta.datos ?? {}
  const sku = alta.sku.trim()
  const nombre = texto(datos.nombre) ?? ''
  const marca = marcaDeAlta(datos)
  const categoriaId = texto(datos.categoria_id)
  const cargados = [texto(eanProducto), texto(alta.ean)].filter((e): e is string => !!e)
  const real = cargados.find(esEan13Valido) ?? null
  const faltantes: string[] = []
  if (!nombre) faltantes.push('nombre')
  else if (nombre.length > MAX_DESCRIPCION_ALTA) faltantes.push(`nombre de hasta ${MAX_DESCRIPCION_ALTA} caracteres (tiene ${nombre.length})`)
  if (!marca) faltantes.push('marca')
  if (!categoriaId) faltantes.push('categoría de GoMarket')
  if (!real && cargados.length > 0) faltantes.push(`EAN válido (el cargado, ${cargados[0]}, no es un EAN-13; se enviaría el provisorio)`)
  return {
    sku,
    nombre,
    marca,
    categoriaId,
    ean: real ?? eanProvisorio(sku),
    eanProvisorio: !real,
    llevaSerie: datos.lleva_serie === true,
    faltantes,
  }
}
