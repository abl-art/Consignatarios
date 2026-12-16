'use server'

import { randomUUID } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { accionNotas, esUuid, leerTodo, NIVEL_MAXIMO, type R } from '@/lib/notas-accion'
import { MAX_NIVELES, puedeMover, rutaDe, type Nodo } from '@/lib/notas-arbol'
import { sanearHtml } from '@/lib/notas-html'
import { aplicarOps, diaHabil, hoyArgentina } from '@/lib/todos'
import { modificarTodos } from '@/lib/todos-server'

const NO_EXISTE = 'Esa pestaña ya no existe. Actualizá la página.'
const COLUMNAS = 'id, parent_id, titulo, contenido, orden, version, updated_at'
const MAX_TITULO = 200

type Sb = ReturnType<typeof createAdminClient>

interface Fila {
  id: string
  parent_id: string | null
  titulo: string
  contenido?: string
  orden: number
  version: number
  updated_at: string
}

function mapear(f: Fila): Nodo {
  return {
    id: f.id,
    parentId: f.parent_id,
    titulo: f.titulo,
    contenido: sanearHtml(f.contenido ?? ''),
    orden: f.orden,
    version: f.version,
    updatedAt: f.updated_at,
  }
}

async function leerNodos(sb: Sb, columnas: string): Promise<Nodo[]> {
  const filas = await leerTodo<unknown>((desde, hasta) =>
    sb.from('notas_nodos').select(columnas).is('eliminado_at', null).order('id').range(desde, hasta),
  )
  return (filas as Fila[]).map(mapear)
}

/** El árbol sin los textos, para validar posiciones y armar rutas. */
const leerEstructura = (sb: Sb) => leerNodos(sb, 'id, parent_id, titulo, orden, version, updated_at')

function ordenFinal(nodos: Nodo[], parentId: string | null): number {
  return Math.max(0, ...nodos.filter(n => n.parentId === parentId).map(n => n.orden)) + 1
}

function tituloLimpio(titulo: unknown): string | null {
  const limpio = typeof titulo === 'string' ? titulo.trim().replace(/\s+/g, ' ') : ''
  return limpio && limpio.length <= MAX_TITULO ? limpio : null
}

const TITULO_INVALIDO = `Escribí un título de hasta ${MAX_TITULO} caracteres.`

async function insertar(sb: Sb, nodo: { parentId: string | null; titulo: string; contenido: string; orden: number }): Promise<Nodo> {
  const { data, error } = await sb
    .from('notas_nodos')
    .insert({
      parent_id: nodo.parentId,
      titulo: nodo.titulo,
      contenido: nodo.contenido,
      orden: nodo.orden,
      version: 1,
      updated_at: new Date().toISOString(),
    })
    .select(COLUMNAS)
    .single()
  if (error) throw error
  return mapear(data)
}

export async function fetchNodos(): Promise<R<{ nodos: Nodo[] }>> {
  return accionNotas('ver', async () => ({ ok: true, nodos: await leerNodos(createAdminClient(), COLUMNAS) }))
}

export async function crearNodo(parentId: string | null, titulo: string): Promise<R<{ nodo: Nodo }>> {
  return accionNotas('operar', async () => {
    const limpio = tituloLimpio(titulo)
    if (!limpio) return { ok: false, error: TITULO_INVALIDO }
    if (parentId !== null && !esUuid(parentId)) return { ok: false, error: NO_EXISTE }

    const sb = createAdminClient()
    const nodos = await leerEstructura(sb)
    if (parentId !== null) {
      let nivel = 0
      if (!rutaDe(nodos, parentId)) return { ok: false, error: NO_EXISTE }
      for (let p: string | null = parentId; p !== null; p = nodos.find(n => n.id === p)!.parentId) nivel++
      if (nivel >= MAX_NIVELES) return { ok: false, error: NIVEL_MAXIMO }
    }
    return { ok: true, nodo: await insertar(sb, { parentId, titulo: limpio, contenido: '', orden: ordenFinal(nodos, parentId) }) }
  })
}

// No sube version: es la del contenido, y subirla haría chocar el texto abierto en el editor.
export async function renombrarNodo(id: string, titulo: string): Promise<R> {
  return accionNotas('operar', async () => {
    const limpio = tituloLimpio(titulo)
    if (!limpio) return { ok: false, error: TITULO_INVALIDO }
    return actualizar(id, { titulo: limpio, updated_at: new Date().toISOString() })
  })
}

async function actualizar(id: string, cambios: Record<string, unknown>): Promise<R> {
  if (!esUuid(id)) return { ok: false, error: NO_EXISTE }
  const { data, error } = await createAdminClient().from('notas_nodos').update(cambios).eq('id', id).select('id')
  if (error) throw error
  return data?.length ? { ok: true } : { ok: false, error: NO_EXISTE }
}

export async function moverNodo(id: string, destino: string | null): Promise<R> {
  return accionNotas('operar', async () => {
    const nodos = await leerEstructura(createAdminClient())
    if (!rutaDe(nodos, id) || (destino !== null && !rutaDe(nodos, destino))) return { ok: false, error: NO_EXISTE }
    if (!puedeMover(nodos, id, destino)) {
      return { ok: false, error: 'No se puede mover ahí: supera los 5 niveles o está dentro de la misma pestaña.' }
    }
    return actualizar(id, { parent_id: destino, orden: ordenFinal(nodos, destino) })
  })
}

/**
 * Guarda el texto si nadie lo cambió desde `version`. Si cambió (u otro
 * dispositivo eliminó la pestaña), el texto local queda en una copia al lado.
 */
export async function guardarContenido(
  id: string,
  contenido: string,
  version: number,
): Promise<R<{ version: number; copia?: Nodo }>> {
  return accionNotas('operar', async () => {
    if (!esUuid(id)) return { ok: false, error: NO_EXISTE }
    if (typeof contenido !== 'string' || !Number.isInteger(version)) return { ok: false, error: 'No se pudo leer el texto a guardar.' }

    const sb = createAdminClient()
    const limpio = sanearHtml(contenido)
    const { data: guardadas, error } = await sb
      .from('notas_nodos')
      .update({ contenido: limpio, version: version + 1, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('version', version)
      .is('eliminado_at', null)
      .select('id')
    if (error) throw error
    if (guardadas?.length) return { ok: true, version: version + 1 }

    const { data: vigente, error: errorVigente } = await sb
      .from('notas_nodos')
      .select(`${COLUMNAS}, eliminado_at`)
      .eq('id', id)
      .maybeSingle()
    if (errorVigente) throw errorVigente
    if (!vigente) return { ok: false, error: NO_EXISTE }
    // Reintento de un guardado que sí había entrado: se cortó la red al responder
    if (!vigente.eliminado_at && sanearHtml(vigente.contenido) === limpio) return { ok: true, version: vigente.version }

    const titulo = `${vigente.titulo} (copia en conflicto)`
    const nodos = await leerEstructura(sb)
    // Si el padre ya no se ve, la copia va a la raíz para que se pueda encontrar
    const parentId = vigente.parent_id && rutaDe(nodos, vigente.parent_id) ? vigente.parent_id : null

    // El mismo reintento no debe dejar dos copias iguales
    const { data: copias, error: errorCopias } = await sb
      .from('notas_nodos')
      .select(COLUMNAS)
      .eq('titulo', titulo)
      .is('eliminado_at', null)
      .limit(100)
    if (errorCopias) throw errorCopias
    const previa = (copias ?? []).map(mapear).find(c => c.parentId === parentId && c.contenido === limpio)

    const copia = previa ?? await insertar(sb, { parentId, titulo, contenido: limpio, orden: ordenFinal(nodos, parentId) })
    return { ok: true, version: vigente.version, copia }
  })
}

/** Marca solo el nodo: sus subpestañas dejan de verse y vuelven al restaurarlo. */
export async function eliminarNodo(id: string): Promise<R> {
  return accionNotas('operar', () => actualizar(id, { eliminado_at: new Date().toISOString() }))
}

export async function restaurarNodo(id: string): Promise<R> {
  return accionNotas('operar', async () => {
    if (!esUuid(id)) return { ok: false, error: NO_EXISTE }
    const sb = createAdminClient()
    const { data, error } = await sb.from('notas_nodos').select('parent_id').eq('id', id).maybeSingle()
    if (error) throw error
    if (!data) return { ok: false, error: NO_EXISTE }
    const padreVisible = data.parent_id === null || rutaDe(await leerEstructura(sb), data.parent_id) !== ''
    return actualizar(id, { eliminado_at: null, ...(padreVisible ? {} : { parent_id: null }) })
  })
}

/** Agrega la nota a los ToDo de ese día. Devuelve la fecha final: el fin de semana pasa al lunes. */
export async function crearRecordatorio(id: string, fecha: string): Promise<R<{ fecha: string }>> {
  return accionNotas('operar', async () => {
    const d = new Date(`${fecha}T00:00:00Z`)
    if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== fecha) return { ok: false, error: 'Elegí una fecha válida.' }
    if (fecha < hoyArgentina()) return { ok: false, error: 'La fecha ya pasó. Elegí desde hoy en adelante.' }

    const ruta = rutaDe(await leerEstructura(createAdminClient()), id)
    if (!ruta) return { ok: false, error: NO_EXISTE }

    const dia = diaHabil(fecha)
    const item = { id: `recordatorio-${randomUUID()}`, text: ruta, done: false, recordatorio: true, notaId: id }
    const r = await modificarTodos(todos => aplicarOps(todos, [{ t: 'add', fecha: dia, item }]))
    if (!r.ok) throw new Error(r.error)
    return { ok: true, fecha: dia }
  })
}
