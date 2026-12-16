// Lectura del árbol de notas (tabla notas_nodos). No lleva 'use server' ni
// controla permiso: lo importan actions que ya lo validaron.

import type { createAdminClient } from '@/lib/supabase/admin'
import { leerTodo } from '@/lib/notas-accion'
import type { Nodo } from '@/lib/notas-arbol'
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
