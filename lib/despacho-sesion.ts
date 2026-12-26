// Sesión del portal de despacho: quién es y qué puede hacer. Server only.
// Toda página, acción y route handler del portal empieza por acá.

import { createClient } from '@/lib/supabase/server'
import { ROL_DESPACHO } from '@/lib/despacho-acceso'
import { PROVEEDOR_GENESIO } from '@/lib/despacho-genesio'

export interface SesionDespacho {
  id: string
  nombre: string
  proveedor: string
  /** Un admin nuestro mirando el portal: ve todo, no puede tocar nada */
  soloLectura: boolean
}

const nombreDe = (u: { email?: string | null; user_metadata?: Record<string, unknown> | null }) => {
  const n = typeof u.user_metadata?.nombre === 'string' ? u.user_metadata.nombre.trim() : ''
  return n || (u.email ?? '').split('@')[0] || 'Operador'
}

/** null si no hay sesión o el usuario no puede ver el portal. */
export async function sesionDespacho(): Promise<SesionDespacho | null> {
  const { data: { user } } = await createClient().auth.getUser()
  if (!user) return null
  const rol = user.app_metadata?.rol
  if (rol === ROL_DESPACHO && user.app_metadata?.proveedor === PROVEEDOR_GENESIO) {
    return { id: user.id, nombre: nombreDe(user), proveedor: PROVEEDOR_GENESIO, soloLectura: false }
  }
  if (rol === 'admin') return { id: user.id, nombre: nombreDe(user), proveedor: PROVEEDOR_GENESIO, soloLectura: true }
  return null
}

/** Para las acciones que escriben: solo un operador del proveedor. */
export async function operadorDespacho(): Promise<SesionDespacho | null> {
  const s = await sesionDespacho()
  return s && !s.soloLectura ? s : null
}
