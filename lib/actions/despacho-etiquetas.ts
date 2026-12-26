'use server'

// Panel «Etiquetas de Genesio» de Warehouses locales (lo usa Yami).
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { leerCandidatos } from '@/lib/actions/despacho-genesio'
import type { CandidatoEtiqueta } from '@/lib/despacho-genesio'

export interface EstadoEtiquetas {
  candidatos: CandidatoEtiqueta[]
  /** Fecha desde la que el portal toma pedidos; null = todavía no se definió */
  desde: string | null
  superAdmin: boolean
  error: string | null
}

export async function estadoEtiquetas(): Promise<EstadoEtiquetas> {
  await requierePermiso('compras', 'envios', 'ver')
  const usuario = await getUsuarioActual()
  const r = await leerCandidatos()
  return { candidatos: r.candidatos, desde: r.desde, superAdmin: Boolean(usuario?.rol === 'admin' && usuario.superAdmin), error: r.error }
}

/** Fecha (YYYY-MM-DD, hora de Argentina) desde la que entran pedidos al portal. */
export async function guardarDesdeDespacho(fecha: string): Promise<{ ok: true } | { error: string }> {
  await requierePermiso('compras', 'envios', 'operar')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: 'Fecha inválida' }
  const valor = `${fecha}T03:00:00Z`   // 0 hs de Argentina
  if (Number.isNaN(new Date(valor).getTime())) return { error: 'Fecha inválida' }
  const { error } = await createAdminClient().from('flujo_config').upsert({ key: 'despacho_genesio_desde', value: valor }, { onConflict: 'key' })
  return error ? { error: error.message } : { ok: true }
}
