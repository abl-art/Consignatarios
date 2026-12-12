// Compras > Importar lista: lógica pura de la pantalla (corre en el navegador).
// Solo importa tipos de vista-previa (que es de servidor) y lectura.ts (isomorfo).

import { detectarFilaEncabezado, elegirHoja, firmaEncabezados, type MapeoColumnas } from './lectura'
import type { EstadoFila, FilaVistaPrevia } from './vista-previa'
import {
  coincidePatron,
  normalizarCategoriaProveedor,
  resultadoDeRegla,
  type CategoriaGomarket,
  type ClasificacionFila,
  type DestinoCorreccion,
  type OpcionClasificacion,
} from './clasificacion'

/** Hasta 500 filas se muestran todas; por encima, de a páginas (5.10). */
export const FILAS_POR_PAGINA = 500

export type FiltroEstado = EstadoFila | null

function plano(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * Filtra por estado (contador elegido) y por texto: busca en descripción,
 * código, código provisorio, marca, color, categoría del proveedor y en el
 * nombre del producto cruzado o sugerido. Todas las palabras tienen que estar.
 */
export function filtrarFilas(
  filas: FilaVistaPrevia[],
  estado: FiltroEstado,
  busqueda: string,
  nombreProducto: (id: string) => string | null = () => null,
): FilaVistaPrevia[] {
  const palabras = plano(busqueda).split(/\s+/).filter(Boolean)
  return filas.filter(f => {
    if (estado && f.estado !== estado) return false
    if (palabras.length === 0) return true
    const id = f.cruce.productoId ?? f.cruce.sugeridoId
    const texto = plano(
      [f.descripcion, f.codigo, f.codigoProvisorio, f.marca, f.color, f.categoriaProveedor, f.ean, id ? nombreProducto(id) : null]
        .filter(Boolean)
        .join(' '),
    )
    return palabras.every(p => texto.includes(p))
  })
}

export function paginar<T>(items: T[], pagina: number, porPagina = FILAS_POR_PAGINA): { items: T[]; pagina: number; paginas: number } {
  const paginas = Math.max(1, Math.ceil(items.length / porPagina))
  const p = Math.min(Math.max(1, Math.floor(pagina) || 1), paginas)
  return { items: items.slice((p - 1) * porPagina, p * porPagina), pagina: p, paginas }
}

/** 1234567.5 → "1.234.567,50"; sin decimales si es entero */
export function numeroAr(n: number, decimales = 2): string {
  const fijo = Math.abs(n).toFixed(decimales)
  const [ent, dec] = fijo.split('.')
  const conMiles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const signo = n < 0 ? '-' : ''
  return dec && !/^0+$/.test(dec) ? `${signo}${conMiles},${dec}` : `${signo}${conMiles}`
}

export function precioAr(n: number | null, moneda: 'ARS' | 'USD'): string {
  if (n === null || n === undefined) return '—'
  return `${moneda === 'USD' ? 'USD ' : '$ '}${numeroAr(n)}`
}

/** +0,73% / -5% */
export function porcentajeAr(pct: number): string {
  return `${pct > 0 ? '+' : ''}${numeroAr(pct)}%`
}

/**
 * Formato de número mirando los precios de muestra que vinieron como texto:
 * "1.234,56" → coma; "1,234.56" → punto. Sin señal clara (solo números de
 * Excel, enteros, "1,250" que puede ser 1,25 o 1.250, o empate) → null: el
 * usuario tiene que elegir antes de ver la vista previa. Las celdas numéricas
 * de Excel no dependen del formato.
 */
export function detectarFormatoNumero(muestras: unknown[]): 'coma' | 'punto' | null {
  let coma = 0
  let punto = 0
  for (const m of muestras) {
    if (typeof m !== 'string') continue
    const s = m.replace(/[^\d.,]/g, '')
    if (/,\d{1,2}$/.test(s) || /\.\d{3},/.test(s)) coma++
    else if (/\.\d{1,2}$/.test(s) || /,\d{3}\./.test(s)) punto++
  }
  if (punto > coma) return 'punto'
  if (coma > punto) return 'coma'
  return null
}

/** Igual a experimental.serverActions.bodySizeLimit de next.config.mjs (5 MB). */
export const LIMITE_CUERPO_VISTA_PREVIA = 5 * 1024 * 1024
/** Margen para la codificación de la server action sobre el JSON */
const MARGEN_CUERPO = 0.9

/**
 * Las filas viajan en una sola llamada: si el cuerpo pasa el límite de la
 * server action, Next corta con un error genérico. Llamar antes de enviar.
 */
export function errorTamanoVistaPrevia(cuerpo: unknown): string | null {
  const bytes = new TextEncoder().encode(JSON.stringify(cuerpo)).length
  if (bytes <= LIMITE_CUERPO_VISTA_PREVIA * MARGEN_CUERPO) return null
  const mb = (n: number) => numeroAr(n / (1024 * 1024), 1)
  return `La lista es demasiado grande para la vista previa: pesa ${mb(bytes)} MB y el máximo es ${mb(LIMITE_CUERPO_VISTA_PREVIA * MARGEN_CUERPO)} MB. Dividila en partes.`
}

export interface PerfilGuardado {
  id: string
  firma_encabezados: string
  hoja: string | null
  fila_encabezado: number | null
  columnas: MapeoColumnas
}

export interface DeteccionHoja {
  hoja: string
  filaEncabezado: number
  firma: string
  /** Perfil del proveedor con la misma firma (se aplica solo) */
  perfil: PerfilGuardado | null
}

/**
 * Qué hoja y fila de encabezado usar. Primero, un perfil guardado cuya hoja y
 * fila de encabezado den la misma firma (la firma tiene que coincidir: nunca
 * se aplica un perfil viejo a ciegas). Si no, la hoja propuesta (la de más
 * filas con precio) y su encabezado detectado, y un perfil con esa firma si hay.
 */
export function detectarHojaYPerfil(
  hojas: { nombre: string; matriz: unknown[][] }[],
  perfiles: PerfilGuardado[],
): DeteccionHoja | null {
  if (hojas.length === 0) return null
  for (const p of perfiles) {
    if (p.fila_encabezado === null) continue
    const candidatas = p.hoja ? hojas.filter(h => h.nombre === p.hoja) : hojas
    for (const h of candidatas) {
      const enc = h.matriz[p.fila_encabezado]
      if (enc && firmaEncabezados(enc) === p.firma_encabezados) {
        return { hoja: h.nombre, filaEncabezado: p.fila_encabezado, firma: p.firma_encabezados, perfil: p }
      }
    }
  }
  const nombre = elegirHoja(hojas) ?? hojas[0].nombre
  const hoja = hojas.find(h => h.nombre === nombre) ?? hojas[0]
  const filaEncabezado = detectarFilaEncabezado(hoja.matriz) ?? 0
  const firma = firmaEncabezados(hoja.matriz[filaEncabezado] ?? [])
  return { hoja: hoja.nombre, filaEncabezado, firma, perfil: perfiles.find(p => p.firma_encabezados === firma) ?? null }
}

/** Asigna un campo a una columna; si el campo ya estaba en otra, se la saca (cada campo, una vez). */
export function asignarCampo(mapeo: MapeoColumnas, columna: number, campo: keyof MapeoColumnas | ''): MapeoColumnas {
  const nuevo: MapeoColumnas = {}
  for (const [k, v] of Object.entries(mapeo) as [keyof MapeoColumnas, number][]) {
    if (v === columna) continue
    if (campo && k === campo) continue
    nuevo[k] = v
  }
  if (campo) nuevo[campo] = columna
  return nuevo
}

// ---------------------------------------------------------------------------
// Clasificación (paso 2a)
// ---------------------------------------------------------------------------

/** Amarilla o roja: la que hay que mirar (filtro "Para revisar", 5.5) */
export function esParaRevisar(f: FilaVistaPrevia): boolean {
  return f.clasificacion !== null && f.clasificacion.semaforo !== 'verde'
}

export function filtrarParaRevisar(filas: FilaVistaPrevia[], soloRevisar: boolean): FilaVistaPrevia[] {
  return soloRevisar ? filas.filter(esParaRevisar) : filas
}

/** La clasificación que queda al guardar una corrección exacta (igual a la capa 1 de la próxima vista previa) */
export function clasificacionCorregida(d: DestinoCorreccion, categorias: CategoriaGomarket[]): ClasificacionFila {
  const categoria = d.categoriaId ? categorias.find(c => c.id === d.categoriaId)?.name ?? null : null
  return {
    plataforma: d.plataforma,
    grupo: d.plataforma === 'gocelular' ? d.grupo : null,
    categoria: d.plataforma === 'gomarket' ? categoria : null,
    categoriaId: d.plataforma === 'gomarket' ? d.categoriaId : null,
    confianza: 100,
    semaforo: 'verde',
    origen: 'correccion',
    capa: 1,
    opciones: [],
    motivo: 'Corregida por vos (guardada para la próxima lista de este proveedor)',
  }
}

/** Aplica sobre la vista las clasificaciones cambiadas en esta pantalla (fila → clasificación). No modifica las originales. */
export function aplicarClasificaciones(filas: FilaVistaPrevia[], cambios: Record<number, ClasificacionFila>): FilaVistaPrevia[] {
  return filas.map(f => (cambios[f.fila] ? { ...f, clasificacion: cambios[f.fila] } : f))
}

/**
 * Una regla recién creada (patrón o categoría del proveedor) aplicada en la
 * pantalla, con la misma lógica de la capa 3: no toca las filas que resolvió
 * una corrección o el catálogo (capas 1 y 2), un patrón no pisa una regla por
 * categoría del proveedor, y un accesorio no sale en verde fuera de
 * GoCelular / Addons. Devuelve solo las filas que cambian.
 */
export function filasPorRegla(
  filas: FilaVistaPrevia[],
  regla: { tipo: 'patron' | 'categoria_proveedor'; valor: string; destino: DestinoCorreccion },
  categorias: CategoriaGomarket[],
): Record<number, ClasificacionFila> {
  const d = regla.destino
  let opcion: OpcionClasificacion
  if (d.plataforma === 'gomarket') {
    const cat = categorias.find(c => c.id === d.categoriaId)
    if (!cat) return {}
    opcion = { plataforma: 'gomarket', grupo: null, categoriaId: cat.id, categoria: cat.name }
  } else {
    if (!d.grupo) return {}
    opcion = { plataforma: 'gocelular', grupo: d.grupo, categoriaId: null, categoria: null }
  }
  const out: Record<number, ClasificacionFila> = {}
  for (const f of filas) {
    const c = f.clasificacion
    if (!c || c.capa === 1 || c.capa === 2) continue
    if (regla.tipo === 'patron' && c.origen === 'regla_categoria_proveedor') continue
    const toca = regla.tipo === 'patron'
      ? coincidePatron(f.descripcion, regla.valor)
      : normalizarCategoriaProveedor(f.categoriaProveedor) === regla.valor
    if (!toca) continue
    const motivo = regla.tipo === 'patron' ? `Regla: todo lo que contiene «${regla.valor}»` : `Regla: lo que este proveedor llama «${f.categoriaProveedor?.trim()}»`
    out[f.fila] = resultadoDeRegla(f, regla.tipo, opcion, motivo)
  }
  return out
}
