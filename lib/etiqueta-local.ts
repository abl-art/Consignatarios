// De dónde sale el PDF de la etiqueta de un despacho local.
// Del bucket privado `etiquetas-despacho`. Ahí lo guarda el portal cuando el
// operador genera la etiqueta (endpoint local-labels de GOcelular) o cuando la
// sincronización importa una generada por fuera. La carga manual de Yami
// («Etiquetas de Genesio») queda como respaldo.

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
