// De dónde sale el PDF de la etiqueta de un despacho local.
// HOY: del bucket privado `etiquetas-despacho`, donde lo carga Yami.
// DESPUÉS: del endpoint de GOcelular (pedido a Pedro, novedad 61cefd0b). Cuando
// exista se cambia esta función; el resto del portal no se entera.

import { createAdminClient } from '@/lib/supabase/admin'

export const BUCKET_ETIQUETAS = 'etiquetas-despacho'

export type ResultadoEtiqueta = { ok: true; pdf: Buffer } | { ok: false; code: string }

export const rutaEtiqueta = (proveedor: string, groupId: string, tracking: string) => `${proveedor}/${groupId}/${tracking}.pdf`

export async function guardarEtiqueta(path: string, pdf: Buffer): Promise<{ ok: true } | { ok: false; code: string }> {
  const { error } = await createAdminClient().storage.from(BUCKET_ETIQUETAS).upload(path, pdf, { contentType: 'application/pdf', upsert: true })
  return error ? { ok: false, code: error.message } : { ok: true }
}

export async function obtenerEtiqueta(path: string | null): Promise<ResultadoEtiqueta> {
  if (!path) return { ok: false, code: 'sin_etiqueta' }
  const { data, error } = await createAdminClient().storage.from(BUCKET_ETIQUETAS).download(path)
  if (error || !data) return { ok: false, code: 'no_encontrada' }
  return { ok: true, pdf: Buffer.from(await data.arrayBuffer()) }
}
