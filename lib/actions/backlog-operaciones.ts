'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarMail } from '@/lib/mailer'
import { aplicarOps, hoyArgentina } from '@/lib/todos'
import { modificarTodos } from '@/lib/todos-server'
import { errorPermisoNotas } from '@/lib/notas-permisos'
import { crearTareaYAvisar, DESTINATARIA } from '@/lib/backlog-server'
import {
  armarMailBacklog,
  todoDeCompletada,
  type PrioridadBacklog,
  type TareaBacklog,
} from '@/lib/backlog-operaciones'

function mapear(r: Record<string, unknown>): TareaBacklog {
  return {
    id: r.id as string,
    titulo: r.titulo as string,
    detalle: (r.detalle as string) ?? null,
    prioridad: r.prioridad as PrioridadBacklog,
    creadoAt: r.creado_at as string,
    realizadoAt: (r.realizado_at as string) ?? null,
    mailEnviadoAt: (r.mail_enviado_at as string) ?? null,
  }
}

export async function getBacklog(): Promise<TareaBacklog[]> {
  if (await errorPermisoNotas('ver')) return []
  const admin = createAdminClient()
  const { data } = await admin.from('backlog_operaciones').select('*').order('creado_at', { ascending: true })
  return (data ?? []).map(mapear)
}

/** Crea la tarea desde /notas. Ver crearTareaYAvisar. */
export async function crearTareaBacklog(
  titulo: string,
  detalle: string,
  prioridad: PrioridadBacklog,
): Promise<{ ok?: true; mailError?: string; error?: string }> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { error: sinPermiso }
  return crearTareaYAvisar(titulo, detalle, prioridad)
}

/** Reintenta el aviso por mail de una tarea cuyo envío falló. */
export async function reenviarMailBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { error: sinPermiso }
  const admin = createAdminClient()
  const { data: fila } = await admin.from('backlog_operaciones').select('*').eq('id', id).single()
  if (!fila) return { error: 'Tarea no encontrada.' }
  const t = mapear(fila)
  const mail = armarMailBacklog(t)
  const envio = await enviarMail({ para: DESTINATARIA, asunto: mail.asunto, texto: mail.cuerpo })
  if (!envio.ok) return { error: envio.error }
  await admin.from('backlog_operaciones').update({ mail_enviado_at: new Date().toISOString() }).eq('id', id)
  revalidatePath('/notas')
  return { ok: true }
}

/**
 * Yami marca la tarea como realizada: se cierra y se le carga a Emiliano un
 * ToDo en la fecha de HOY (el id estable backlog-<id> evita duplicados si se re-marca).
 */
export async function marcarRealizadaBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { error: sinPermiso }
  const admin = createAdminClient()
  const { data: fila } = await admin.from('backlog_operaciones').select('*').eq('id', id).single()
  if (!fila) return { error: 'Tarea no encontrada.' }
  if (fila.realizado_at) return { error: 'Ya estaba marcada como realizada.' }

  const { error } = await admin
    .from('backlog_operaciones')
    .update({ realizado_at: new Date().toISOString() })
    .eq('id', id)
  if (error) return { error: error.message }

  // ToDo para Emiliano el día de la completación
  const item = todoDeCompletada({ id, titulo: fila.titulo as string })
  const res = await modificarTodos(todos => aplicarOps(todos, [{ t: 'add', fecha: hoyArgentina(), item }]))

  revalidatePath('/notas')
  if (!res.ok) return { error: `La tarea quedó realizada, pero no se pudo cargar el ToDo: ${res.error}` }
  return { ok: true }
}

/** Borra una tarea pendiente cargada por error (las realizadas quedan como historial). */
export async function borrarTareaBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  const sinPermiso = await errorPermisoNotas('operar')
  if (sinPermiso) return { error: sinPermiso }
  const admin = createAdminClient()
  const { data: fila } = await admin.from('backlog_operaciones').select('realizado_at').eq('id', id).single()
  if (!fila) return { error: 'Tarea no encontrada.' }
  if (fila.realizado_at) return { error: 'Las realizadas quedan como historial.' }
  const { error } = await admin.from('backlog_operaciones').delete().eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/notas')
  return { ok: true }
}
