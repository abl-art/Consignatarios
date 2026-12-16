// Única puerta de escritura de 'app_todos'. No lleva 'use server': la importan
// server actions, no es una action en sí misma.

import { createAdminClient } from '@/lib/supabase/admin'
import type { TodosPorFecha } from '@/lib/todos'

const KEY = 'app_todos'
const INTENTOS = 5

export type ResultadoTodos = { ok: true; todos: TodosPorFecha } | { ok: false; error: string }

/**
 * Lee, transforma y guarda los ToDo. Si la lectura falla no escribe (antes se
 * asumía lista vacía y se pisaba todo), y si otro guardó en el medio relee y
 * vuelve a aplicar `fn`. `fn` no debe mutar lo que recibe.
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
      if (error) return { ok: false, error: error.message }

      const leido = fila?.value ? JSON.parse(fila.value) : {}
      // Formato viejo: una lista suelta, que la pantalla ya trataba como vacía
      const todos: TodosPorFecha = Array.isArray(leido) ? {} : leido
      const antes = JSON.stringify(todos)
      const nuevos = fn(todos)
      const value = JSON.stringify(nuevos)
      if (value === antes) return { ok: true, todos: nuevos }

      const updated_at = new Date().toISOString()
      if (!fila) {
        const { error: errorAlta } = await sb.from('flujo_config').insert({ key: KEY, value, updated_at })
        if (!errorAlta) return { ok: true, todos: nuevos }
        if (errorAlta.code !== '23505') return { ok: false, error: errorAlta.message }
        continue // otro la creó recién: releer
      }

      const guardar = sb.from('flujo_config').update({ value, updated_at }).eq('key', KEY)
      const { data: guardadas, error: errorGuardar } = await (
        fila.updated_at === null ? guardar.is('updated_at', null) : guardar.eq('updated_at', fila.updated_at)
      ).select('key')
      if (errorGuardar) return { ok: false, error: errorGuardar.message }
      if (guardadas?.length) return { ok: true, todos: nuevos }
    }
    return { ok: false, error: 'Otro dispositivo está guardando al mismo tiempo. Probá de nuevo.' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Error desconocido' }
  }
}
