// Alta de tareas del backlog sin control de permiso: la usan /notas (que lo
// valida antes) y el control de ASN, donde el operario entra con un link y sin
// usuario. Por eso no lleva 'use server': no se puede llamar desde el navegador.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarMail } from '@/lib/mailer'
import { armarMailBacklog, type PrioridadBacklog } from '@/lib/backlog-operaciones'
import { htmlATexto, sanearHtml } from '@/lib/notas-html'

const MAX_DETALLE_HTML = 50_000

export const DESTINATARIA = process.env.BACKLOG_MAIL_PARA || 'yamila@gocuotas.com'
/** Copia de todo lo que le llega a Yami, para que Emiliano lo vea */
export const EN_COPIA = process.env.BACKLOG_MAIL_CC || 'emiliano.canova@gocuotas.com'

/**
 * Crea la tarea y le avisa a Yami por mail. Si el mail falla, la tarea queda igual (se reintenta al reenviar).
 * Con `detalleHtml` (el detalle con formato de la pantalla) se guarda saneado, y su texto plano pasa a ser el detalle.
 */
export async function crearTareaYAvisar(
  titulo: string,
  detalle: string,
  prioridad: PrioridadBacklog,
  detalleHtml?: string,
): Promise<{ ok?: true; id?: string; mailError?: string; error?: string }> {
  const limpio = titulo.trim()
  if (!limpio) return { error: 'Escribí la tarea.' }
  if (!['urgente', 'durante_dia', 'puede_esperar'].includes(prioridad)) return { error: 'Prioridad inválida.' }

  if ((detalleHtml?.length ?? 0) > MAX_DETALLE_HTML) return { error: 'El detalle es demasiado largo.' }
  const html = detalleHtml ? sanearHtml(detalleHtml) : ''
  // Una lista vacía deja solo sus guiones: eso no es un detalle
  const plano = html ? htmlATexto(html) : ''
  const textoHtml = plano.replace(/^-\s*$/gm, '').trim() ? plano : ''
  const texto = (textoHtml || detalle.trim()) || null
  const conFormato = textoHtml ? html : null

  const admin = createAdminClient()
  const { data, error } = await admin
    .from('backlog_operaciones')
    .insert({ titulo: limpio, detalle: texto, prioridad, ...(conFormato ? { detalle_html: conFormato } : {}) })
    .select('id')
    .single()
  if (error) return { error: error.message }

  const mail = armarMailBacklog({ titulo: limpio, detalle: texto, detalleHtml: conFormato, prioridad })
  const envio = await enviarMail({ para: DESTINATARIA, cc: EN_COPIA, asunto: mail.asunto, texto: mail.cuerpo, html: mail.html })
  if (envio.ok) {
    await admin.from('backlog_operaciones').update({ mail_enviado_at: new Date().toISOString() }).eq('id', data.id)
  }
  revalidatePath('/notas')
  const id = data.id as string
  return envio.ok ? { ok: true, id } : { ok: true, id, mailError: `La tarea se creó pero el mail falló: ${envio.error}` }
}
