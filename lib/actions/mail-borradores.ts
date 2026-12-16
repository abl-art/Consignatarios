'use server'

import Anthropic from '@anthropic-ai/sdk'
import { createAdminClient } from '@/lib/supabase/admin'
import { getGoogleAccessToken } from '@/lib/google'
import { armarMime, cuerpoAHtml, enviarMime, NO_CONECTADO, type AdjuntoNuevo } from '@/lib/gmail-api'
import { ESQUEMA_BOCETO, SISTEMA_BOCETO, textoAHtml, type MailBorrador } from '@/lib/mail-borradores'
import { accionNotas, esUuid, leerTodo, type R } from '@/lib/notas-accion'
import { rutaDe, type Nodo } from '@/lib/notas-arbol'
import { htmlATexto, sanearHtml } from '@/lib/notas-html'
import { textoDeClaude } from '@/lib/reclutamiento'

const COLUMNAS = 'id, nodo_id, para, asunto, cuerpo, estado, updated_at'
const NO_PENDIENTE = 'Ese boceto no está pendiente de envío.'
const NO_EDITABLE = 'Este boceto ya se envió, se está enviando o se eliminó.'
const MAX_NOTA = 100_000
const MAX_INDICACION = 2_000
// Con un reintento del SDK entra en el maxDuration de la página (120 s)
const TIMEOUT_CLAUDE = 50_000
const TIMEOUT_GMAIL = 30_000
// Pasado este tiempo ningún envío sigue en curso (maxDuration de la página)
const ESPERA_LIBERAR = 120_000

type Contenido = { para: string; asunto: string; cuerpo: string }

function mapear(f: Record<string, unknown>): MailBorrador {
  return {
    id: f.id as string,
    nodoId: (f.nodo_id as string) ?? null,
    para: f.para as string,
    asunto: f.asunto as string,
    cuerpo: sanearHtml(f.cuerpo as string),
    estado: f.estado as MailBorrador['estado'],
    updatedAt: f.updated_at as string,
  }
}

/** Campos a guardar, saneados. null si la entrada no tiene la forma esperada. */
function contenidoLimpio(c: Contenido): Contenido | null {
  if (!c || [c.para, c.asunto, c.cuerpo].some(v => typeof v !== 'string')) return null
  return { para: c.para.trim(), asunto: c.asunto, cuerpo: sanearHtml(c.cuerpo) }
}

const ahora = () => new Date().toISOString()

/** Cambia el boceto solo si está en el estado `desde`. Devuelve si lo encontró. */
async function cambiar(id: string, desde: MailBorrador['estado'], cambios: Record<string, unknown>): Promise<boolean> {
  if (!esUuid(id)) return false
  const { data, error } = await createAdminClient()
    .from('notas_mail_borradores')
    .update({ ...cambios, updated_at: ahora() })
    .eq('id', id)
    .eq('estado', desde)
    .select('id')
  if (error) throw error
  return !!data?.length
}

/** Pide a Claude asunto y cuerpo en texto plano. */
async function redactar(apiKey: string, datos: { ruta: string; nota: string; indicacion: string }): Promise<R<{ asunto: string; cuerpo: string }>> {
  try {
    const anthropic = new Anthropic({ apiKey, timeout: TIMEOUT_CLAUDE, maxRetries: 1 })
    const res = await anthropic.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: 16000, // incluye el razonamiento del modelo
      system: SISTEMA_BOCETO,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA_BOCETO } },
      messages: [{ role: 'user', content: JSON.stringify(datos) }],
    })
    if (res.stop_reason === 'refusal') return { ok: false, error: 'La IA no quiso redactar este mail. Probá con otra indicación.' }
    if (res.stop_reason === 'max_tokens') return { ok: false, error: 'El boceto quedó cortado. Probá con una nota más corta.' }
    const { asunto, cuerpo } = JSON.parse(textoDeClaude(res.content))
    if (typeof asunto !== 'string' || typeof cuerpo !== 'string' || !cuerpo.trim()) throw new Error('Respuesta sin asunto o cuerpo')
    return { ok: true, asunto, cuerpo }
  } catch (e) {
    console.error('[bocetos] error de Claude', e)
    if (e instanceof Anthropic.APIConnectionTimeoutError) return { ok: false, error: 'La IA tardó demasiado en responder. Probá de nuevo.' }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: 'La IA está saturada. Probá de nuevo en un minuto.' }
    return { ok: false, error: 'No se pudo redactar el boceto. Probá de nuevo.' }
  }
}

export async function generarBorrador(nodoId: string, indicacion?: string): Promise<R<{ borrador: MailBorrador }>> {
  return accionNotas('operar', async () => {
    const pedido = typeof indicacion === 'string' ? indicacion.trim() : ''
    if (pedido.length > MAX_INDICACION) return { ok: false, error: `La indicación puede tener hasta ${MAX_INDICACION} caracteres.` }

    const sb = createAdminClient()
    const filas = await leerTodo((desde, hasta) =>
      sb.from('notas_nodos').select('id, parent_id, titulo').is('eliminado_at', null).order('id').range(desde, hasta),
    )
    const nodos: Nodo[] = filas.map(f => ({
      id: f.id, parentId: f.parent_id, titulo: f.titulo, contenido: '', orden: 0, version: 1, updatedAt: '',
    }))
    const ruta = rutaDe(nodos, nodoId)
    if (!ruta) return { ok: false, error: 'Esa nota ya no existe. Actualizá la página.' }

    const { data: fila, error: errorNota } = await sb.from('notas_nodos').select('contenido').eq('id', nodoId).single()
    if (errorNota) throw errorNota
    const nota = htmlATexto(fila.contenido)
    if (!nota && !pedido) return { ok: false, error: 'La nota está vacía. Escribí algo o agregá una indicación.' }
    if (nota.length > MAX_NOTA) return { ok: false, error: 'La nota es demasiado larga para armar un mail.' }

    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) return { ok: false, error: 'Falta configurar la clave de la IA.' }
    const boceto = await redactar(apiKey, { ruta, nota, indicacion: pedido })
    if (!boceto.ok) return boceto

    const { data, error } = await sb
      .from('notas_mail_borradores')
      .insert({
        nodo_id: nodoId,
        para: '',
        asunto: boceto.asunto.replace(/\s+/g, ' ').trim(),
        cuerpo: textoAHtml(boceto.cuerpo),
        estado: 'borrador',
        updated_at: ahora(),
      })
      .select(COLUMNAS)
      .single()
    if (error) throw error
    return { ok: true, borrador: mapear(data) }
  })
}

/** Bocetos sin enviar y los que quedaron a medio enviar, del más nuevo al más viejo. */
export async function listarBorradores(): Promise<R<{ borradores: MailBorrador[] }>> {
  return accionNotas('ver', async () => {
    const sb = createAdminClient()
    const filas = await leerTodo((desde, hasta) =>
      sb.from('notas_mail_borradores').select(COLUMNAS).in('estado', ['borrador', 'enviando']).order('id').range(desde, hasta),
    )
    return { ok: true, borradores: filas.map(mapear).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
  })
}

export async function guardarBorrador(id: string, contenido: Contenido): Promise<R> {
  return accionNotas('operar', async () => {
    const limpio = contenidoLimpio(contenido)
    if (!limpio) return { ok: false, error: 'No se pudo leer el boceto a guardar.' }
    return (await cambiar(id, 'borrador', { ...limpio })) ? { ok: true } : { ok: false, error: NO_EDITABLE }
  })
}

/** También sirve para uno en 'enviando', cuando se comprobó que sí había salido. */
export async function eliminarBorrador(id: string): Promise<R> {
  return accionNotas('operar', async () => {
    if (!esUuid(id)) return { ok: false, error: NO_EDITABLE }
    const { error } = await createAdminClient()
      .from('notas_mail_borradores')
      .delete()
      .eq('id', id)
      .in('estado', ['borrador', 'enviando'])
    if (error) throw error
    return { ok: true }
  })
}

/**
 * Envía el boceto. El paso de 'borrador' a 'enviando' es atómico: un doble clic
 * manda un solo mail. Si no se sabe si salió, queda en 'enviando' e `incierto`.
 */
export async function enviarBorrador(
  id: string,
  contenido: Contenido & { adjuntos: AdjuntoNuevo[] },
): Promise<R | { ok: false; error: string; incierto: true }> {
  return accionNotas<unknown, { ok: false; error: string; incierto: true }>('operar', async () => {
    const limpio = contenidoLimpio(contenido)
    if (!limpio) return { ok: false, error: 'No se pudo leer el boceto a enviar.' }
    if (!limpio.para.includes('@')) return { ok: false, error: 'Destinatario inválido' }

    // Todo lo que puede fallar sin haber enviado va antes de tomar el boceto
    const token = await getGoogleAccessToken()
    if (!token) return { ok: false, error: NO_CONECTADO }
    const mime = armarMime({ ...limpio, html: cuerpoAHtml(limpio.cuerpo), adjuntos: contenido.adjuntos ?? [] })

    if (!(await cambiar(id, 'borrador', { ...limpio, estado: 'enviando' }))) return { ok: false, error: NO_EDITABLE }

    let status = 0
    let detalle = ''
    try {
      const res = await enviarMime(token, mime, { signal: AbortSignal.timeout(TIMEOUT_GMAIL) })
      status = res.status
      if (!res.ok) detalle = (await res.text()).slice(0, 150)
    } catch (e) {
      console.error('[bocetos] error enviando por Gmail', e)
    }

    if (status >= 200 && status < 300) {
      // El mail ya salió: si no se puede marcar, no se informa como error para que nadie lo reenvíe
      await cambiar(id, 'enviando', { estado: 'enviado', enviado_at: ahora() })
        .catch(e => console.error('[bocetos] enviado pero sin marcar', id, e))
      return { ok: true }
    }
    if (status >= 400 && status < 500) {
      await cambiar(id, 'enviando', { estado: 'borrador' })
      return { ok: false, error: `Gmail respondió ${status}: ${detalle}` }
    }
    return { ok: false, incierto: true, error: 'No sabemos si el mail salió. Revisá Enviados antes de volver a mandarlo.' }
  })
}

/** Vuelve a dejar editable un boceto que quedó en 'enviando' y no había salido. */
export async function liberarBorrador(id: string): Promise<R> {
  return accionNotas('operar', async () => {
    if (!esUuid(id)) return { ok: false, error: NO_PENDIENTE }
    const { data, error } = await createAdminClient()
      .from('notas_mail_borradores')
      .select('updated_at')
      .eq('id', id)
      .eq('estado', 'enviando')
      .maybeSingle()
    if (error) throw error
    if (!data) return { ok: false, error: NO_PENDIENTE }
    if (Date.now() - new Date(data.updated_at).getTime() < ESPERA_LIBERAR) {
      return { ok: false, error: 'El envío puede seguir en curso. Esperá dos minutos y revisá Enviados.' }
    }
    return (await cambiar(id, 'enviando', { estado: 'borrador' })) ? { ok: true } : { ok: false, error: NO_PENDIENTE }
  })
}
