// Conteo físico de inventario: lógica pura (testeada). Las consultas viven en
// lib/conteo-inventario-datos.ts y el guardado en lib/actions/conteo-inventario.ts.
//
// Por SKU se comparan tres números: lo que decimos nosotros (disponible en el
// depósito al sacar la foto), lo que dice Andreani (su disponible, sin lo
// pickeado) y lo contado. Los celulares se agrupan por modelo (alias): un cruce
// de color entre SKU del mismo modelo no es faltante.

import { normalizarScan, esImeiPlausible } from '@/lib/asn-control'

export type Planilla = 'andreani' | 'locales'
export type Deposito = 'andreani' | 'go' | 'genesio'
export type Negocio = 'gocelular' | 'gomarket'
export type TipoLinea = 'celular' | 'accesorio' | 'gomarket'
export type OrigenAndreani = 'lectura' | 'manual' | 'pegado'

export interface LineaConteo {
  id: string
  deposito: Deposito
  negocio: Negocio
  tipo: TipoLinea
  sku: string
  /** alias para celulares; nombre del producto en el resto */
  modelo: string
  nombre: string
  nosotros: number
  /** SKU informado en Go y en Genesio: el stock local es una sola bolsa */
  compartido: boolean
  andreani: number | null
  andreaniTotal: number | null
  andreaniOrigen: OrigenAndreani | null
  andreaniLeidoAt: string | null
  /** null = sin contar; 0 es un conteo válido */
  contado: number | null
  explicacion: string
  contadoPor: string | null
  contadoAt: string | null
  agregadaAMano: boolean
}

// ─── Muestra de seriales ──────────────────────────────────────────────────

export const MUESTRA_POR_MODELO = 60
export const MODELOS_TOP = 7
export const PESO_MINIMO = 0.04
export const MODELO_CHICO = 20

/**
 * Seriales a validar por modelo: todos en los modelos de 20 unidades o menos;
 * 60 en los 7 más vendidos del resto y en los que pesan 4% o más del depósito;
 * los demás solo se cuentan por cantidad. El top se arma sin los modelos chicos:
 * esos ya se escanean enteros y no tienen que sacarle el lugar a uno grande.
 */
export function objetivosMuestra(
  modelos: { modelo: string; unidades: number; ventas30: number }[],
): Record<string, number> {
  const conStock = modelos.filter(m => m.unidades > 0)
  const total = conStock.reduce((s, m) => s + m.unidades, 0)
  const top = new Set(
    conStock.filter(m => m.unidades > MODELO_CHICO && m.ventas30 > 0)
      .sort((a, b) => b.ventas30 - a.ventas30).slice(0, MODELOS_TOP).map(m => m.modelo),
  )
  const out: Record<string, number> = {}
  for (const m of modelos) {
    if (m.unidades <= 0) out[m.modelo] = 0
    else if (m.unidades <= MODELO_CHICO) out[m.modelo] = m.unidades
    else if (top.has(m.modelo) || m.unidades / total >= PESO_MINIMO) out[m.modelo] = Math.min(MUESTRA_POR_MODELO, m.unidades)
    else out[m.modelo] = 0
  }
  return out
}

// ─── Lecturas del lector ──────────────────────────────────────────────────

export interface ItemSerial { imei: string; sku: string; modelo: string; status: string; ubicacion: string }
export type ResultadoLectura = 'validado' | 'no_reconocido' | 'alerta' | 'descartado' | 'repetido'
export interface LecturaClasificada {
  codigo: string
  resultado: ResultadoLectura
  sku: string | null
  modelo: string | null
  motivo: string | null
}

const UBICACION_DE: Record<Planilla, string> = { andreani: 'andreani_wh', locales: 'local' }
const MOTIVO_ESTADO: Record<string, string> = {
  assigned: 'Figura asignado a un pedido',
  returned: 'Figura devuelto',
  defective: 'Figura fallado',
  lost: 'Figura perdido',
  removed: 'Figura dado de baja',
  sold_wholesale: 'Figura vendido mayorista',
}

/**
 * Qué hacer con una lectura. Solo conocemos el IMEI 1 de cada equipo: un IMEI
 * que no está en la base casi siempre es el IMEI 2 de la misma caja, así que es
 * «no reconocido» y no frena nada. La alerta es un serial NUESTRO que no
 * debería estar en este depósito.
 */
export function clasificarLectura(
  codigo: string,
  item: ItemSerial | undefined,
  planilla: Planilla,
  yaLeidos: Set<string>,
): LecturaClasificada {
  const c = normalizarScan(codigo)
  const base = { codigo: c, sku: item?.sku ?? null, modelo: item?.modelo ?? null, motivo: null as string | null }
  if (!item && !esImeiPlausible(c)) return { ...base, resultado: 'descartado' }
  if (yaLeidos.has(c)) return { ...base, resultado: 'repetido' }
  if (!item) return { ...base, resultado: 'no_reconocido' }
  if (item.ubicacion === 'in_transit_andreani') return { ...base, resultado: 'alerta', motivo: 'Figura en tránsito a Andreani' }
  if (item.ubicacion !== UBICACION_DE[planilla]) return { ...base, resultado: 'alerta', motivo: 'Figura en otro depósito' }
  if (item.status !== 'available') {
    return { ...base, resultado: 'alerta', motivo: MOTIVO_ESTADO[item.status] ?? `Figura en estado ${item.status}` }
  }
  return { ...base, resultado: 'validado' }
}

// ─── Planilla ─────────────────────────────────────────────────────────────

export interface GrupoModelo {
  modelo: string
  lineas: LineaConteo[]
  nosotros: number
  /** null si alguna línea no tiene dato de Andreani */
  andreani: number | null
  /** null si alguna línea está sin contar */
  contado: number | null
  difNosotros: number | null
  difAndreani: number | null
}

/** «Nosotros» sin contar dos veces el SKU que está en Go y en Genesio. */
function sumaNosotros(lineas: LineaConteo[]): number {
  const vistos = new Set<string>()
  let s = 0
  for (const l of lineas) {
    if (l.compartido) {
      if (vistos.has(l.sku)) continue
      vistos.add(l.sku)
    }
    s += l.nosotros
  }
  return s
}

const sumaONull = (valores: (number | null)[]): number | null =>
  valores.some(v => v === null) ? null : valores.reduce<number>((s, v) => s + (v as number), 0)

/** Agrupa por modelo con subtotales; primero los de mayor diferencia. */
export function agruparPorModelo(lineas: LineaConteo[]): GrupoModelo[] {
  const por = new Map<string, LineaConteo[]>()
  for (const l of lineas) {
    const arr = por.get(l.modelo) ?? []
    arr.push(l)
    por.set(l.modelo, arr)
  }
  const grupos = [...por.entries()].map(([modelo, ls]) => {
    const nosotros = sumaNosotros(ls)
    const andreani = sumaONull(ls.map(l => l.andreani))
    const contado = sumaONull(ls.map(l => l.contado))
    return {
      modelo, lineas: ls, nosotros, andreani, contado,
      difNosotros: contado === null ? null : contado - nosotros,
      difAndreani: contado === null || andreani === null ? null : contado - andreani,
    }
  })
  return grupos.sort((a, b) =>
    Math.abs(b.difNosotros ?? 0) - Math.abs(a.difNosotros ?? 0) || a.modelo.localeCompare(b.modelo))
}

/** Causas conocidas que pueden explicar la diferencia de cada línea. */
export function sugerirExplicaciones(
  grupo: GrupoModelo,
  ctx: { fantasmasPorSku: Map<string, number>; transitoPorSku: Map<string, number> },
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const l of grupo.lineas) {
    if (l.contado === null || l.compartido) continue
    const dif = l.contado - l.nosotros
    if (dif === 0) continue
    const s: string[] = []
    if (grupo.difNosotros === 0 && grupo.lineas.length > 1) s.push('Cruce de color: el modelo completo da cero')
    const fantasmas = ctx.fantasmasPorSku.get(l.sku) ?? 0
    if (dif < 0 && fantasmas > 0) s.push(`${fantasmas} despacho sin IMEI conocido${fantasmas === 1 ? '' : 's'} de este SKU`)
    const transito = ctx.transitoPorSku.get(l.sku) ?? 0
    if (dif > 0 && transito > 0) s.push(`Hay ${transito} en tránsito a Andreani de este SKU: pudo llegar sin ingresarse`)
    if (s.length > 0) out.set(l.id, s)
  }
  return out
}

// ─── Pegado del export de Andreani ────────────────────────────────────────

const ES_ENCABEZADO = /^(sku|c[oó]digo|art[ií]culo|producto)/i

function aCantidad(s: string): number | null {
  const t = s.trim()
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ''))
  if (/^\d+([.,]0+)?$/.test(t)) return Number(t.split(/[.,]/)[0])
  return null
}

/** Dos columnas (SKU, cantidad) pegadas desde Excel: tabulación o punto y coma. */
export function parsearPegadoAndreani(texto: string): {
  filas: { sku: string; cantidad: number }[]
  ignoradas: string[]
} {
  const filas = new Map<string, number>()
  const ignoradas: string[] = []
  for (const cruda of texto.split(/\r?\n/)) {
    const fila = cruda.trim()
    if (!fila) continue
    const celdas = fila.split(/\t|;/).map(c => c.trim()).filter(Boolean)
    if (celdas.length >= 2 && ES_ENCABEZADO.test(celdas[0]) && aCantidad(celdas[celdas.length - 1]) === null) continue
    const cantidad = celdas.length >= 2 ? aCantidad(celdas[celdas.length - 1]) : null
    if (cantidad === null) { ignoradas.push(fila); continue }
    filas.set(celdas[0], cantidad)
  }
  return { filas: [...filas.entries()].map(([sku, cantidad]) => ({ sku, cantidad })), ignoradas }
}

// ─── Resumen ──────────────────────────────────────────────────────────────

export interface ResumenConteo {
  negocio: Negocio | 'total'
  nosotros: number
  andreani: number
  contado: number
  filas: number
  filasConDiferencia: number
  filasSinContar: number
}

function resumir(negocio: Negocio | 'total', lineas: LineaConteo[]): ResumenConteo {
  // Un SKU compartido Go/Genesio se compara sobre la suma de los dos depósitos
  const porSku = new Map<string, LineaConteo[]>()
  for (const l of lineas) {
    const k = l.compartido ? `c:${l.sku}` : l.id
    porSku.set(k, [...(porSku.get(k) ?? []), l])
  }
  let conDif = 0
  for (const ls of porSku.values()) {
    const contado = sumaONull(ls.map(l => l.contado))
    if (contado !== null && contado !== sumaNosotros(ls)) conDif += ls.length
  }
  return {
    negocio,
    nosotros: sumaNosotros(lineas),
    andreani: lineas.reduce((s, l) => s + (l.andreani ?? 0), 0),
    contado: lineas.reduce((s, l) => s + (l.contado ?? 0), 0),
    filas: lineas.length,
    filasConDiferencia: conDif,
    filasSinContar: lineas.filter(l => l.contado === null).length,
  }
}

/** Totales del conteo: total, GOcelular y GOmarket, en ese orden. */
export function resumirConteo(lineas: LineaConteo[]): ResumenConteo[] {
  return [
    resumir('total', lineas),
    resumir('gocelular', lineas.filter(l => l.negocio === 'gocelular')),
    resumir('gomarket', lineas.filter(l => l.negocio === 'gomarket')),
  ]
}

// ─── Lectura de Andreani ──────────────────────────────────────────────────

export const DIAS_LECTURA_VIGENTE = 5

/**
 * La lectura de Andreani se toma por SKU y algunos SKU pasan semanas sin
 * medirse. Una de más de 5 días antes de la foto no sirve para comparar: esa
 * fila se carga a mano mirando el sistema de Andreani.
 */
export function lecturaVieja(leidoAt: string, fotoAt: string): boolean {
  return new Date(fotoAt).getTime() - new Date(leidoAt).getTime() > DIAS_LECTURA_VIGENTE * 24 * 60 * 60 * 1000
}
