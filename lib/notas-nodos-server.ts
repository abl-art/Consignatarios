// Lectura del árbol de notas (tabla notas_nodos). No lleva 'use server' ni
// controla permiso: lo importan actions que ya lo validaron.

import type { createAdminClient } from '@/lib/supabase/admin'
import { leerTodo } from '@/lib/notas-accion'
import type { Nodo, NodoLeido } from '@/lib/notas-arbol'
import { sanearHtml } from '@/lib/notas-html'

type Sb = ReturnType<typeof createAdminClient>

const ESTRUCTURA = 'id, parent_id, titulo, orden, version'
export const COLUMNAS_NODO = `${ESTRUCTURA}, contenido`

interface Fila {
  id: string
  parent_id: string | null
  titulo: string
  contenido?: string
  orden: number
  version: number
}

export function mapearNodo(f: Fila): Nodo {
  return {
    id: f.id,
    parentId: f.parent_id,
    titulo: f.titulo,
    contenido: sanearHtml(f.contenido ?? ''),
    orden: f.orden,
    version: f.version,
  }
}

async function leer(sb: Sb, columnas: string): Promise<Nodo[]> {
  const filas = await leerTodo<unknown>((desde, hasta) =>
    sb.from('notas_nodos').select(columnas).is('eliminado_at', null).order('id').range(desde, hasta),
  )
  return (filas as Fila[]).map(mapearNodo)
}

export const leerNodos = (sb: Sb) => leer(sb, COLUMNAS_NODO)

/** El árbol sin los textos, para validar posiciones y armar rutas. */
export const leerEstructura = (sb: Sb) => leer(sb, ESTRUCTURA)

// Los ids viajan en la URL de la consulta
const LOTE = 100

/** El árbol completo, con el texto solo de las notas cuya versión no es la de `conocidas`. */
export async function leerCambios(sb: Sb, conocidas: Record<string, number>): Promise<NodoLeido[]> {
  const estructura = await leerEstructura(sb)
  const distintas = estructura.filter(n => conocidas[n.id] !== n.version).map(n => n.id)
  const textos = new Map<string, Nodo>()
  for (let i = 0; i < distintas.length; i += LOTE) {
    const { data, error } = await sb
      .from('notas_nodos')
      .select(COLUMNAS_NODO)
      .in('id', distintas.slice(i, i + LOTE))
      .is('eliminado_at', null)
    if (error) throw error
    for (const f of data ?? []) textos.set(f.id, mapearNodo(f))
  }
  return estructura.flatMap((n): NodoLeido[] => {
    if (conocidas[n.id] === n.version) return [{ ...n, contenido: undefined }]
    // Entero de la segunda lectura: versión y texto tienen que ser del mismo momento.
    // Si no está, se eliminó entre las dos
    const completo = textos.get(n.id)
    return completo ? [completo] : []
  })
}
