// Compras > Importar lista: normalización de código, EAN, números e IVA
// (diseño 5.2 y 5.3, pasos 1 a 3). Funciones puras.
//
// Ojo: importa lib/ean-provisorio (que usa node:crypto) → módulo de servidor.

import { esEan13Valido } from '@/lib/ean-provisorio'
import type { Moneda } from './tipos'

export type FormatoNumero = 'coma' | 'punto' | null

const INVISIBLES = /[\u00a0\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff\r\n\t\v\f]/g
const CIENTIFICO = /^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i

function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** Redondeo a 2 decimales sin el error clásico de 1.005 → 1.00 */
export function redondear2(n: number): number {
  const r = Number(Math.round(Number(`${n}e2`)) + 'e-2')
  return Number.isFinite(r) ? r : Math.round(n * 100) / 100
}

/** Celda → texto, sin ".0" ni notación científica. null si el número perdió dígitos. */
function celdaATexto(valor: unknown): { texto: string | null; perdido: boolean } {
  if (valor === null || valor === undefined) return { texto: null, perdido: false }
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return { texto: null, perdido: true }
    if (Number.isInteger(valor)) {
      if (!Number.isSafeInteger(valor)) return { texto: null, perdido: true }
      return { texto: BigInt(valor).toString(), perdido: false }
    }
    return { texto: String(valor), perdido: false }
  }
  return { texto: String(valor), perdido: false }
}

/**
 * Código mostrado (5.2): texto, sin espacios en los extremos ni invisibles,
 * mayúsculas, espacios internos unificados. Un código en notación científica
 * ("7.79E+12") perdió dígitos: es error.
 */
export function codigoMostrado(valor: unknown): { codigo: string | null; error: string | null } {
  const { texto, perdido } = celdaATexto(valor)
  if (perdido) {
    return { codigo: null, error: `Código en notación científica o con dígitos perdidos (${String(valor)}): corregí la celda en el Excel` }
  }
  if (texto === null) return { codigo: null, error: null }
  const limpio = texto.replace(INVISIBLES, ' ').replace(/ +/g, ' ').trim().toUpperCase()
  if (limpio === '') return { codigo: null, error: null }
  if (CIENTIFICO.test(limpio)) {
    return { codigo: null, error: `Código en notación científica (${limpio}): se perdieron dígitos, corregí la celda en el Excel` }
  }
  return { codigo: limpio, error: null }
}

/** Clave de comparación: sin guiones, barras, puntos ni espacios, y sin ceros a la izquierda. */
export function claveComparacion(codigo: string): string {
  const sinSeparadores = codigo.toUpperCase().replace(/[-/.\s]/g, '')
  return sinSeparadores.replace(/^0+(?=.)/, '')
}

function textoNormalizado(s: string): string {
  return sinAcentos(s).toUpperCase().replace(INVISIBLES, ' ').replace(/[^A-Z0-9]+/g, ' ').trim()
}

/**
 * Identidad de una fila SIN código (supuesto S1): descripción normalizada
 * (+ color si viene en columna aparte). Se guarda como clave_comparacion.
 */
export function claveDescripcion(descripcion: string, color: string | null): string {
  return 'DESC:' + textoNormalizado(color ? `${descripcion} ${color}` : descripcion)
}

/**
 * Clave de comparación de una fila de la lista (la única regla: la usan los
 * duplicados, el cruce por equivalencia y lista anterior, y es lo que se guarda
 * en clave_comparacion / compras_equivalencias.clave_proveedor):
 * - con código y color (columna Color mapeada y con valor): `clave|COLOR`, porque
 *   muchos proveedores repiten el código del modelo en cada color;
 * - con código sin color: la clave del código;
 * - sin código: DESC:descripción (+ color);
 * - sin nada: ''.
 */
export function claveFila(codigo: string | null, descripcion: string, color: string | null): string {
  if (codigo) {
    const c = color ? textoNormalizado(color) : ''
    return c ? `${claveComparacion(codigo)}|${c}` : claveComparacion(codigo)
  }
  return descripcion ? claveDescripcion(descripcion, color) : ''
}

/**
 * EAN (5.2): solo dígitos, UPC de 12 → 13 con cero adelante, validado con
 * esEan13Valido. Acá los ceros a la izquierda cuentan. Notación científica =
 * error de la fila; verificador inválido = aviso y no se usa para cruzar.
 */
export function normalizarEan(valor: unknown): { ean: string | null; error: string | null; aviso: string | null } {
  const { texto, perdido } = celdaATexto(valor)
  if (perdido) return { ean: null, error: `EAN en notación científica o con dígitos perdidos (${String(valor)}): corregí la celda en el Excel`, aviso: null }
  if (texto === null) return { ean: null, error: null, aviso: null }
  const limpio = texto.replace(INVISIBLES, '').replace(/\s+/g, '').trim()
  if (limpio === '') return { ean: null, error: null, aviso: null }
  if (CIENTIFICO.test(limpio)) {
    return { ean: null, error: `EAN en notación científica (${limpio.toUpperCase()}): se perdieron dígitos, corregí la celda en el Excel`, aviso: null }
  }
  let ean = limpio
  if (/^\d{12}$/.test(ean)) ean = '0' + ean
  if (!esEan13Valido(ean)) return { ean: null, error: null, aviso: `EAN inválido (${limpio}): no se usa para cruzar` }
  return { ean, error: null, aviso: null }
}

export type ErrorNumero = 'vacio' | 'texto' | 'ambiguo'

/**
 * Lee un número según el formato del perfil ('coma' = coma decimal,
 * 1.234.567,89; 'punto' = punto decimal, 1,234,567.89). Quita $, USD, U$S,
 * ARS y espacios. Con los dos separadores, el último es el decimal. Si queda
 * ambiguo (ej. "1.234" sin formato), devuelve error 'ambiguo'.
 */
export function leerNumero(valor: unknown, formato: FormatoNumero): { valor: number | null; error: ErrorNumero | null } {
  if (valor === null || valor === undefined) return { valor: null, error: 'vacio' }
  if (typeof valor === 'number') return Number.isFinite(valor) ? { valor, error: null } : { valor: null, error: 'texto' }
  let s = String(valor).replace(INVISIBLES, ' ').trim()
  if (s === '') return { valor: null, error: 'vacio' }
  s = s.replace(/u\$s|us\$|usd|ars|\$/gi, '').replace(/\s+/g, '')
  let negativo = false
  if (/^\(.*\)$/.test(s)) { negativo = true; s = s.slice(1, -1) }
  if (s.startsWith('-')) { negativo = true; s = s.slice(1) }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return { valor: null, error: 'texto' }

  const tienePunto = s.includes('.')
  const tieneComa = s.includes(',')
  let normal: string | null

  const comoMiles = (txt: string, sep: string) =>
    new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(txt) ? txt.split(sep).join('') : null

  if (tienePunto && tieneComa) {
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ','
    const mil = dec === '.' ? ',' : '.'
    const [entero, decimales, ...resto] = s.split(dec)
    if (resto.length) return { valor: null, error: 'texto' }
    const ent = comoMiles(entero, mil) ?? (entero.includes(mil) ? null : entero)
    normal = ent === null ? null : `${ent}.${decimales}`
  } else if (tienePunto || tieneComa) {
    const sep = tienePunto ? '.' : ','
    const sepEsDecimal = formato === null ? null : (formato === 'coma') === (sep === ',')
    const partes = s.split(sep)
    if (sepEsDecimal === true) {
      normal = partes.length === 2 ? `${partes[0]}.${partes[1]}` : null
    } else if (sepEsDecimal === false) {
      normal = comoMiles(s, sep)
    } else if (partes.length > 2) {
      normal = comoMiles(s, sep)
    } else if (/^\d{1,3}$/.test(partes[0]) && /^\d{3}$/.test(partes[1])) {
      return { valor: null, error: 'ambiguo' }
    } else {
      normal = `${partes[0]}.${partes[1]}`
    }
    if (normal === null) return { valor: null, error: 'ambiguo' }
  } else {
    normal = s
  }
  if (normal === null) return { valor: null, error: 'ambiguo' }
  const n = Number(normal)
  if (!Number.isFinite(n)) return { valor: null, error: 'texto' }
  return { valor: negativo ? -n : n, error: null }
}

/** Precio de la fila: número > 0 o el motivo del error en palabras. */
export function leerPrecio(valor: unknown, formato: FormatoNumero): { precio: number | null; error: string | null } {
  const r = leerNumero(valor, formato)
  if (r.error === 'vacio') return { precio: null, error: 'Precio vacío' }
  if (r.error === 'texto') return { precio: null, error: `Precio no es un número («${String(valor).trim().slice(0, 40)}»)` }
  if (r.error === 'ambiguo') {
    const limpio = String(valor).replace(/u\$s|us\$|usd|ars|\$/gi, '').trim()
    return { precio: null, error: `Precio ambiguo (${limpio}): definí en el perfil si la coma o el punto es decimal` }
  }
  const n = r.valor as number
  if (n < 0) return { precio: null, error: 'Precio negativo' }
  if (n === 0) return { precio: null, error: 'Precio en cero' }
  return { precio: n, error: null }
}

/** Alícuota de IVA de una celda, en porcentaje (21, 10.5). Acepta "10,5%" y 0.105. null si no se entiende. */
export function leerAlicuota(valor: unknown): number | null {
  const texto = typeof valor === 'string' ? valor.replace('%', '') : valor
  const r = leerNumero(texto, null)
  if (r.valor === null || r.valor < 0 || r.valor > 100) return null
  return r.valor > 0 && r.valor < 1 ? redondear2(r.valor * 100) : r.valor
}

/** Precio neto de IVA, redondeado a 2 decimales. alicuotaPct en porcentaje (21 = 21%). */
export function netoDeIva(precio: number, incluyeIva: boolean, alicuotaPct: number): number {
  return redondear2(incluyeIva ? precio / (1 + alicuotaPct / 100) : precio)
}

/** Costo en pesos para guardar; en dólares necesita cotización (sin ella, null). */
export function costoEnPesos(precioNeto: number, moneda: Moneda, cotizacion: number | null): number | null {
  if (moneda === 'ARS') return redondear2(precioNeto)
  if (cotizacion === null || !(cotizacion > 0)) return null
  return redondear2(precioNeto * cotizacion)
}

/** FNV-1a de 32 bits en hex (huella corta, isomorfa, sin crypto). */
function fnv1a(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).toUpperCase().padStart(8, '0')
}

/** Código interno provisorio para filas sin código (5.4): PROV-<proveedor>-<huella de la descripción>. */
export function codigoProvisorio(proveedorId: string, descripcion: string): string {
  const prov = proveedorId.replace(/-/g, '').slice(0, 8).toUpperCase()
  return `PROV-${prov}-${fnv1a(textoNormalizado(descripcion))}`
}

export type RolDuplicado = 'unica' | 'principal' | 'fusionada' | 'conflicto'

/**
 * Duplicados dentro de la lista (5.2): misma clave y mismo precio neto → se
 * toma la primera ('principal') y las demás quedan 'fusionada'; misma clave
 * con precios distintos → todas 'conflicto'. `otras` = las demás filas del grupo.
 */
export function agruparDuplicados(
  items: { fila: number; clave: string; precioNeto: number }[],
): Map<number, { rol: RolDuplicado; otras: number[] }> {
  const grupos = new Map<string, { fila: number; precioNeto: number }[]>()
  for (const it of items) {
    const g = grupos.get(it.clave) ?? []
    g.push(it)
    grupos.set(it.clave, g)
  }
  const res = new Map<number, { rol: RolDuplicado; otras: number[] }>()
  for (const g of grupos.values()) {
    const filas = g.map(x => x.fila)
    if (g.length === 1) {
      res.set(g[0].fila, { rol: 'unica', otras: [] })
      continue
    }
    const mismoPrecio = g.every(x => x.precioNeto === g[0].precioNeto)
    g.forEach((x, k) => {
      const otras = filas.filter(f => f !== x.fila)
      res.set(x.fila, { rol: !mismoPrecio ? 'conflicto' : k === 0 ? 'principal' : 'fusionada', otras })
    })
  }
  return res
}
