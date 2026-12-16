// Única puerta de escritura de 'app_todos'. No lleva 'use server': la importan
// server actions, no es una action en sí misma.

import { createAdminClient } from '@/lib/supabase/admin'
import type { Falla } from '@/lib/cola-guardado'
import type { TodosPorFecha } from '@/lib/todos'

const KEY = 'app_todos'
const INTENTOS = 5

export type ResultadoTodos = { ok: true; todos: TodosPorFecha } | Falla

/**
 * Todos los ToDo, sin control de permiso: para procesos sin usuario (crons) y
 * para las actions que ya lo validaron. Vacío es vacío; una falla es error.
 */
export async function leerTodos(): Promise<ResultadoTodos> {
  try {
    const { data, error } = await createAdminClient().from('flujo_config').select('value').eq('key', KEY).maybeSingle()
    if (error) throw error
    return { ok: true, todos: parsear(data?.value) }
  } catch (e) {
    console.error('[todos] error leyendo', e)
    return { ok: false, error: 'No se pudieron leer los ToDo. Probá de nuevo.', pasajero: true }
  }
}

/** Formato viejo: una lista suelta, que la pantalla ya trataba como vacía. */
function parsear(value: string | null | undefined): TodosPorFecha {
  const leido = value ? JSON.parse(value) : {}
  return Array.isArray(leido) ? {} : leido
}

/**
 * Lee, transforma y guarda los ToDo. Si la lectura falla no escribe (antes se
 * asumía lista vacía y se pisaba todo), y si otro guardó en el medio relee y
 * vuelve a aplicar `fn`, que puede correr más de una vez.
 */
export async function modificarTodos(fn: (todos: TodosPorFecha) => TodosPorFecha): Promise<ResultadoTodos> {
  try {
    const sb = createAdminClient()
    for (let i = 0; i < INTENTOS; i++) {
      const { data: fila, error } = await sb
        .from('flujo_config')
        .select('value, updated_at')
        .eq('key', KEY)
        .maybeSingle()
      if (error) throw error

      const todos = parsear(fila?.value)
      const antes = JSON.stringify(todos)
      const nuevos = fn(todos)
      const value = JSON.stringify(nuevos)
      if (value === antes) return { ok: true, todos: nuevos }

      const updated_at = new Date().toISOString()
      if (!fila) {
        const { error: errorAlta } = await sb.from('flujo_config').insert({ key: KEY, value, updated_at })
        if (!errorAlta) return { ok: true, todos: nuevos }
        if (errorAlta.code !== '23505') throw errorAlta
        continue // otro la creó recién: releer
      }

      const guardar = sb.from('flujo_config').update({ value, updated_at }).eq('key', KEY)
      const { data: guardadas, error: errorGuardar } = await (
        fila.updated_at === null ? guardar.is('updated_at', null) : guardar.eq('updated_at', fila.updated_at)
      ).select('key')
      if (errorGuardar) throw errorGuardar
      if (guardadas?.length) return { ok: true, todos: nuevos }
    }
    return { ok: false, error: 'Otro dispositivo está guardando al mismo tiempo. Probá de nuevo.', pasajero: true }
  } catch (e) {
    console.error('[todos] error guardando', e)
    return { ok: false, error: 'No se pudieron guardar los ToDo. Probá de nuevo.', pasajero: true }
  }
}
