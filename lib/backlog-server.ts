// Alta de tareas del backlog sin control de permiso: la usan /notas (que lo
// valida antes) y el control de ASN, donde el operario entra con un link y sin
// usuario. Por eso no lleva 'use server': no se puede llamar desde el navegador.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarMail } from '@/lib/mailer'
import { armarMailBacklog, type PrioridadBacklog } from '@/lib/backlog-operaciones'

export const DESTINATARIA = process.env.BACKLOG_MAIL_PARA || 'yamila@gocuotas.com'

/** Crea la tarea y le avisa a Yami por mail. Si el mail falla, la tarea queda igual (se reintenta al reenviar). */
export async function crearTareaYAvisar(
  titulo: string,
  detalle: string,
  prioridad: PrioridadBacklog,
): Promise<{ ok?: true; mailError?: string; error?: string }> {
  const limpio = titulo.trim()
  if (!limpio) return { error: 'Escribí la tarea.' }
  if (!['urgente', 'durante_dia', 'puede_esperar'].includes(prioridad)) return { error: 'Prioridad inválida.' }

  const admin = createAdminClient()
  const { data, error } = await admin
    .from('backlog_operaciones')
    .insert({ titulo: limpio, detalle: detalle.trim() || null, prioridad })
    .select('id')
    .single()
  if (error) return { error: error.message }

  const mail = armarMailBacklog({ titulo: limpio, detalle: detalle.trim() || null, prioridad })
  const envio = await enviarMail({ para: DESTINATARIA, asunto: mail.asunto, texto: mail.cuerpo })
  if (envio.ok) {
    await admin.from('backlog_operaciones').update({ mail_enviado_at: new Date().toISOString() }).eq('id', data.id)
  }
  revalidatePath('/notas')
  return envio.ok ? { ok: true } : { ok: true, mailError: `La tarea se creó pero el mail falló: ${envio.error}` }
}
