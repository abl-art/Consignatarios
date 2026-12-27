'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarMail } from '@/lib/mailer'
import { aplicarOps, hoyArgentina } from '@/lib/todos'
import { modificarTodos } from '@/lib/todos-server'
import { conPermisoNotas, soloError } from '@/lib/notas-permisos'
import { crearTareaYAvisar, DESTINATARIA, EN_COPIA } from '@/lib/backlog-server'
import { sanearHtml } from '@/lib/notas-html'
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
    detalleHtml: typeof r.detalle_html === 'string' && r.detalle_html ? sanearHtml(r.detalle_html) : null,
    prioridad: r.prioridad as PrioridadBacklog,
    creadoAt: r.creado_at as string,
    realizadoAt: (r.realizado_at as string) ?? null,
    mailEnviadoAt: (r.mail_enviado_at as string) ?? null,
  }
}

export async function getBacklog(): Promise<TareaBacklog[]> {
  return conPermisoNotas('ver', async () => {
    const admin = createAdminClient()
    const { data } = await admin.from('backlog_operaciones').select('*').order('creado_at', { ascending: true })
    return (data ?? []).map(mapear)
  }, () => [])
}

/** Crea la tarea desde /notas; `detalle` es el HTML del cuadro con formato. Ver crearTareaYAvisar. */
export async function crearTareaBacklog(
  titulo: string,
  detalle: string,
  prioridad: PrioridadBacklog,
): Promise<{ ok?: true; mailError?: string; error?: string }> {
  return conPermisoNotas('operar', async () => {
    if (typeof titulo !== 'string' || typeof detalle !== 'string') return { error: 'Datos inválidos.' }
    return crearTareaYAvisar(titulo, '', prioridad, detalle)
  }, soloError)
}

/** Reintenta el aviso por mail de una tarea cuyo envío falló. */
export async function reenviarMailBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  return conPermisoNotas('operar', async () => {
    const admin = createAdminClient()
    const { data: fila } = await admin.from('backlog_operaciones').select('*').eq('id', id).single()
    if (!fila) return { error: 'Tarea no encontrada.' }
    const t = mapear(fila)
    const mail = armarMailBacklog(t)
    const envio = await enviarMail({ para: DESTINATARIA, cc: EN_COPIA, asunto: mail.asunto, texto: mail.cuerpo, html: mail.html })
    if (!envio.ok) return { error: envio.error }
    await admin.from('backlog_operaciones').update({ mail_enviado_at: new Date().toISOString() }).eq('id', id)
    revalidatePath('/notas')
    return { ok: true }
  }, soloError)
}

/**
 * Yami marca la tarea como realizada: se le carga a Emiliano un ToDo en la
 * fecha de HOY y después se cierra. En ese orden, si algo falla la tarea sigue
 * pendiente y se puede volver a marcar; el id estable backlog-<id> evita que el
 * reintento duplique el ToDo, aunque sea otro día.
 */
export async function marcarRealizadaBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  return conPermisoNotas('operar', async () => {
    const admin = createAdminClient()
    const { data: fila } = await admin.from('backlog_operaciones').select('*').eq('id', id).single()
    if (!fila) return { error: 'Tarea no encontrada.' }
    if (fila.realizado_at) return { error: 'Ya estaba marcada como realizada.' }

    const item = todoDeCompletada({ id, titulo: fila.titulo as string })
    const res = await modificarTodos(todos => {
      const yaEsta = Object.values(todos).some(dia => Array.isArray(dia) && dia.some(t => t.id === item.id))
      return yaEsta ? todos : aplicarOps(todos, [{ t: 'add', fecha: hoyArgentina(), item }])
    })
    if (!res.ok) return { error: `La tarea sigue pendiente porque no se pudo cargar el ToDo. ${res.error}` }

    const { error } = await admin
      .from('backlog_operaciones')
      .update({ realizado_at: new Date().toISOString() })
      .eq('id', id)
    revalidatePath('/notas')
    if (error) return { error: `No se pudo marcar como realizada: ${error.message}` }
    return { ok: true }
  }, soloError)
}

/** Borra una tarea pendiente cargada por error (las realizadas quedan como historial). */
export async function borrarTareaBacklog(id: string): Promise<{ ok?: true; error?: string }> {
  return conPermisoNotas('operar', async () => {
    const admin = createAdminClient()
    const { data: fila } = await admin.from('backlog_operaciones').select('realizado_at').eq('id', id).single()
    if (!fila) return { error: 'Tarea no encontrada.' }
    if (fila.realizado_at) return { error: 'Las realizadas quedan como historial.' }
    const { error } = await admin.from('backlog_operaciones').delete().eq('id', id)
    if (error) return { error: error.message }
    revalidatePath('/notas')
    return { ok: true }
  }, soloError)
}
