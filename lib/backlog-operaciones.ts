// Backlog Operaciones: TODOs de Emiliano para Yamila con tres prioridades.
// Lógica pura — el mail y la DB viven en lib/actions/backlog-operaciones.ts.

import { escaparHtml } from './escapar-html'

export type PrioridadBacklog = 'urgente' | 'durante_dia' | 'puede_esperar'

export interface TareaBacklog {
  id: string
  titulo: string
  /** Texto plano del detalle: lo usan el mail y la vista previa. */
  detalle: string | null
  /** El mismo detalle con formato (ya saneado), si se cargó desde la pantalla. */
  detalleHtml?: string | null
  prioridad: PrioridadBacklog
  creadoAt: string
  realizadoAt: string | null
  mailEnviadoAt: string | null
}

export const PRIORIDADES: { id: PrioridadBacklog; label: string; orden: number }[] = [
  { id: 'urgente', label: 'Urgente', orden: 0 },
  { id: 'durante_dia', label: 'Durante el día', orden: 1 },
  { id: 'puede_esperar', label: 'Puede esperar 1 día', orden: 2 },
]

export function labelPrioridad(p: PrioridadBacklog): string {
  return PRIORIDADES.find(x => x.id === p)?.label ?? p
}

/** Pendientes primero por prioridad (urgente arriba) y dentro por antigüedad (la más vieja primero). */
export function ordenarBacklog(tareas: TareaBacklog[]): TareaBacklog[] {
  const orden = new Map(PRIORIDADES.map(p => [p.id, p.orden]))
  return [...tareas].sort((a, b) => {
    const pa = orden.get(a.prioridad) ?? 9
    const pb = orden.get(b.prioridad) ?? 9
    if (pa !== pb) return pa - pb
    return a.creadoAt.localeCompare(b.creadoAt)
  })
}

const LINK = 'https://goabl.app/notas'

/** Asunto y cuerpo del mail que recibe Yamila al cargarse una tarea. Con detalle con formato suma la versión HTML. */
export function armarMailBacklog(t: { titulo: string; detalle: string | null; detalleHtml?: string | null; prioridad: PrioridadBacklog }): { asunto: string; cuerpo: string; html?: string } {
  const etiqueta = t.prioridad === 'urgente' ? '🔴 URGENTE' : t.prioridad === 'durante_dia' ? '🟡 Durante el día' : '⚪ Puede esperar 1 día'
  return {
    asunto: `[Backlog Operaciones] ${etiqueta}: ${t.titulo}`,
    cuerpo: [
      `Hola Yami,`,
      ``,
      `Tenés una tarea nueva en el Backlog de Operaciones:`,
      ``,
      `Prioridad: ${etiqueta}`,
      `Tarea: ${t.titulo}`,
      ...(t.detalle ? [``, t.detalle] : []),
      ``,
      `Cuando la termines, marcala como realizada acá:`,
      `${LINK} (pestaña Backlog Operaciones)`,
    ].join('\n'),
    ...(t.detalleHtml ? {
      html: [
        `<p>Hola Yami,</p>`,
        `<p>Tenés una tarea nueva en el Backlog de Operaciones:</p>`,
        `<p>Prioridad: ${escaparHtml(etiqueta)}<br>Tarea: <b>${escaparHtml(t.titulo)}</b></p>`,
        `<div>${t.detalleHtml}</div>`,
        `<p>Cuando la termines, marcala como realizada acá:<br><a href="${LINK}">${LINK}</a> (pestaña Backlog Operaciones)</p>`,
      ].join('\n'),
    } : {}),
  }
}

/** El ToDo que se le carga a Emiliano (app_todos) cuando Yami completa una tarea. */
export function todoDeCompletada(t: { id: string; titulo: string }): { id: string; text: string; done: boolean } {
  return { id: `backlog-${t.id}`, text: `✅ Yami completó: ${t.titulo}`, done: false }
}

/** Tarea para Yami cuando un alta desde Importar lista crea SKU en GoMarket: hay que publicarlos. */
export function tareaPublicaciones(
  items: { sku: string; nombre: string; marca: string; categoria?: string | null; proveedor?: string | null; stock?: string | null }[],
): { titulo: string; detalle: string; prioridad: PrioridadBacklog } {
  const orden = [...items].sort((a, b) => a.marca.localeCompare(b.marca) || a.sku.localeCompare(b.sku))
  // El detalle separa columnas con « | »: un dato no puede traerlo
  const dato = (v: string | null | undefined) => (v ?? '').replace(/\s*\|\s*/g, ' / ').trim() || 'Sin dato'
  return {
    titulo: 'Tenés una nueva publicación para crear en GoMarket',
    prioridad: 'durante_dia',
    detalle: [
      items.length === 1
        ? 'Dimos de alta este artículo en GoMarket. Hay que crear la publicación y corroborar que quede prendida en la Tienda.'
        : `Dimos de alta estos ${items.length} artículos en GoMarket. Hay que crear la publicación de cada uno y corroborar que quede prendida en la Tienda.`,
      '',
      'SKU | Descripción | Marca | Categoría | Proveedor | Stock en',
      ...orden.map((x, i) => `${i + 1}. ${[x.sku, x.nombre, x.marca, x.categoria, x.proveedor, x.stock].map(dato).join(' | ')}`),
    ].join('\n'),
  }
}

export type BloqueDetalle =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'tabla'; encabezado: string[]; filas: string[][] }

const celdas = (linea: string) => linea.split(' | ').map(c => c.trim())
const NUMERADA = /^(\d+)\.\s+/

/**
 * Parte el detalle (texto plano, el mismo que sale en el mail) en párrafos y
 * tablas para mostrarlo en pantalla. Es tabla una línea con " | " seguida de
 * una o más líneas con la misma cantidad de columnas; si las filas vienen
 * numeradas ("1. …") el número pasa a una columna "#".
 */
export function partirDetalle(detalle: string | null): BloqueDetalle[] {
  const lineas = (detalle ?? '').split('\n')
  const bloques: BloqueDetalle[] = []
  let texto: string[] = []
  const cerrarTexto = () => {
    const t = texto.join('\n').trim()
    if (t) bloques.push({ tipo: 'texto', texto: t })
    texto = []
  }
  for (let i = 0; i < lineas.length; i++) {
    const encabezado = celdas(lineas[i])
    const filas: string[][] = []
    let numeradas = true
    if (encabezado.length > 1) {
      for (let j = i + 1; j < lineas.length; j++) {
        const fila = celdas(lineas[j])
        if (fila.length !== encabezado.length) break
        if (!NUMERADA.test(fila[0])) numeradas = false
        filas.push(fila)
      }
    }
    if (filas.length === 0) { texto.push(lineas[i]); continue }
    cerrarTexto()
    bloques.push(numeradas
      ? { tipo: 'tabla', encabezado: ['#', ...encabezado], filas: filas.map(f => [f[0].match(NUMERADA)![1], f[0].replace(NUMERADA, ''), ...f.slice(1)]) }
      : { tipo: 'tabla', encabezado, filas })
    i += filas.length
  }
  cerrarTexto()
  return bloques
}
