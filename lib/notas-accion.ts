// Base común de las server actions del árbol de notas y los bocetos de mail:
// permiso, errores como resultado y lectura completa. No lleva 'use server'.

import type { Falla } from '@/lib/cola-guardado'
import { leerTodo as leerPaginas, type ErrorDb } from '@/lib/compras-import/leer-todo'
import { errorPermisoNotas } from '@/lib/notas-permisos'

export type R<T = unknown> = ({ ok: true } & T) | Falla

export const NIVEL_MAXIMO = 'Se permiten hasta 5 niveles.'

/** Corre la acción con permiso. Lo que falle se loguea y vuelve como mensaje, nunca crudo. */
export async function accionNotas<T, E = never>(nivel: 'ver' | 'operar', fn: () => Promise<R<T> | E>): Promise<R<T> | E> {
  const sinPermiso = await errorPermisoNotas(nivel)
  if (sinPermiso) return sinPermiso
  try {
    return await fn()
  } catch (e) {
    const mensaje = (e as { message?: string } | null)?.message ?? ''
    if (mensaje.includes('NOTAS_NIVEL_MAXIMO')) return { ok: false, error: NIVEL_MAXIMO }
    if (mensaje.includes('NOTAS_CICLO')) return { ok: false, error: 'Una pestaña no puede ir dentro de sí misma.' }
    console.error('[notas]', e)
    return { ok: false, error: 'No se pudo completar la operación. Probá de nuevo.', pasajero: true }
  }
}

/** Lee todas las páginas, o lanza. La consulta tiene que ordenar por id. */
export async function leerTodo<T>(
  pagina: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: ErrorDb }>,
): Promise<T[]> {
  const { data, error } = await leerPaginas<T>(pagina)
  if (error) throw error
  return data
}

export function esUuid(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
}
