'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import type { ResultadoGuardado } from '@/lib/cola-guardado'
import { accionNotas, type R } from '@/lib/notas-accion'
import { conPermisoNotas } from '@/lib/notas-permisos'
import { aplicarOps, validarOps, type TodoOp } from '@/lib/todos'
import { leerTodos, modificarTodos, type ResultadoTodos } from '@/lib/todos-server'

// Notas y metadata de eventos (key = event_id)
type NotasEventos = Record<string, { texto?: string; color?: string; done?: boolean }>
const EVENTOS = 'app_notas_eventos'

/** Lo guardado, tal cual. Si la lectura falla, lanza: asumir vacío pisaría lo que hay. */
async function leerEventos(): Promise<Record<string, unknown>> {
  const { data, error } = await createAdminClient().from('flujo_config').select('value').eq('key', EVENTOS).maybeSingle()
  if (error) throw error
  return data?.value ? JSON.parse(data.value) : {}
}

export async function fetchTodos(): Promise<ResultadoTodos> {
  return conPermisoNotas('ver', leerTodos, falla => falla)
}

/** Aplica cambios puntuales sobre los ToDo y devuelve la lista completa ya guardada. */
export async function aplicarTodos(ops: TodoOp[]): Promise<ResultadoTodos> {
  return conPermisoNotas<ResultadoTodos>('operar', async () => {
    const validas = validarOps(ops)
    if (!validas) return { ok: false, error: 'Cambio de ToDo inválido' }
    return modificarTodos(todos => aplicarOps(todos, validas))
  }, falla => falla)
}

export async function guardarNotasEventos(notas: NotasEventos): Promise<ResultadoGuardado> {
  return conPermisoNotas<ResultadoGuardado>('operar', async () => {
    try {
      // Merge por key: preservar eventos de otros dispositivos
      const value = JSON.stringify({ ...(await leerEventos()), ...notas })
      const { error } = await createAdminClient().from('flujo_config').upsert({ key: EVENTOS, value, updated_at: new Date().toISOString() })
      if (error) throw error
      return { ok: true }
    } catch (e) {
      console.error('[notas] error guardando notas de eventos', e)
      return { ok: false, error: 'No se pudo guardar. Probá de nuevo.', pasajero: true }
    }
  }, falla => falla)
}

export async function fetchNotasEventos(): Promise<R<{ eventos: NotasEventos }>> {
  return accionNotas('ver', async () => {
    const eventos: NotasEventos = {}
    // Compatibilidad: strings viejos → objeto
    for (const [k, v] of Object.entries(await leerEventos())) eventos[k] = typeof v === 'string' ? { texto: v } : (v as NotasEventos[string])
    return { ok: true, eventos }
  })
}
