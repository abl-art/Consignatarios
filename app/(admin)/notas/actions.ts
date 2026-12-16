'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { errorPermisoNotas } from '@/lib/notas-permisos'
import { aplicarOps, validarOps, type TodoOp } from '@/lib/todos'
import { modificarTodos, type ResultadoTodos } from '@/lib/todos-server'

type SaveResult = { ok: true } | { ok: false; error: string }

async function upsertConfig(key: string, value: string): Promise<SaveResult> {
  try {
    const sb = createAdminClient()
    const { error } = await sb.from('flujo_config').upsert({
      key,
      value,
      updated_at: new Date().toISOString(),
    })
    if (error) throw error
    return { ok: true }
  } catch (e) {
    return noGuardado(key, e)
  }
}

function noGuardado(key: string, e: unknown): SaveResult {
  console.error(`[notas] error guardando ${key}`, e)
  return { ok: false, error: 'No se pudo guardar. Probá de nuevo.' }
}

/** Valor ya parseado, o null si todavía no existe. Si la lectura falla, lanza: asumir vacío pisaría lo guardado. */
async function leerConfig(key: string) {
  const { data, error } = await createAdminClient().from('flujo_config').select('value').eq('key', key).maybeSingle()
  if (error) throw error
  return data?.value ? JSON.parse(data.value) : null
}

export async function fetchTodos(): Promise<Record<string, unknown>> {
  if (await errorPermisoNotas('ver')) return {}
  const sb = createAdminClient()
  const { data } = await sb.from('flujo_config').select('value').eq('key', 'app_todos').single()
  if (!data?.value) return {}
  const raw = JSON.parse(data.value)
  return Array.isArray(raw) ? {} : raw
}

/** Aplica cambios puntuales sobre los ToDo y devuelve la lista completa ya guardada. */
export async function aplicarTodos(ops: TodoOp[]): Promise<ResultadoTodos> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { ok: false, error: sinPermiso }
  const validas = validarOps(ops)
  if (!validas) return { ok: false, error: 'Cambio de ToDo inválido' }
  return modificarTodos(todos => aplicarOps(todos, validas))
}

export async function guardarNotas(texto: string): Promise<SaveResult> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { ok: false, error: sinPermiso }
  return upsertConfig('app_notas', texto)
}

export async function guardarNotasGuardadas(notas: { id: string; titulo: string; texto: string; updatedAt: string }[]): Promise<SaveResult> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { ok: false, error: sinPermiso }
  // Merge por id: preservar notas de otros dispositivos que este no tiene
  try {
    const existing: { id: string; titulo: string; texto: string; updatedAt: string }[] = (await leerConfig('app_notas_guardadas')) ?? []
    // Mapa por id, existentes primero, incoming pisa por id
    const byId = new Map<string, typeof existing[0]>()
    for (const n of existing) byId.set(n.id, n)
    for (const n of notas) byId.set(n.id, n)
    return upsertConfig('app_notas_guardadas', JSON.stringify(Array.from(byId.values())))
  } catch (e) {
    return noGuardado('app_notas_guardadas', e)
  }
}

export async function fetchNotasGuardadas(): Promise<{ id: string; titulo: string; texto: string; updatedAt: string }[]> {
  if (await errorPermisoNotas('ver')) return []
  const sb = createAdminClient()
  const { data } = await sb.from('flujo_config').select('value').eq('key', 'app_notas_guardadas').single()
  if (!data?.value) return []
  return JSON.parse(data.value)
}

// Notas y metadata de eventos (key = event_id, value = {texto, color, done})
export async function guardarNotasEventos(notas: Record<string, { texto?: string; color?: string; done?: boolean }>): Promise<SaveResult> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { ok: false, error: sinPermiso }
  // Merge por key: preservar eventos de otros dispositivos
  try {
    const merged = { ...(await leerConfig('app_notas_eventos')), ...notas }
    return upsertConfig('app_notas_eventos', JSON.stringify(merged))
  } catch (e) {
    return noGuardado('app_notas_eventos', e)
  }
}

export async function fetchNotasEventos(): Promise<Record<string, { texto?: string; color?: string; done?: boolean }>> {
  if (await errorPermisoNotas('ver')) return {}
  const sb = createAdminClient()
  const { data } = await sb.from('flujo_config').select('value').eq('key', 'app_notas_eventos').single()
  if (!data?.value) return {}
  const raw = JSON.parse(data.value)
  // Compatibilidad: strings viejos → objeto
  const result: Record<string, { texto?: string; color?: string; done?: boolean }> = {}
  for (const [k, v] of Object.entries(raw)) {
    result[k] = typeof v === 'string' ? { texto: v } : (v as { texto?: string; color?: string; done?: boolean })
  }
  return result
}
