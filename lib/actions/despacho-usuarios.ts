'use server'

// Cuentas de los operadores de Genesio (rol `despacho`). Solo super admin.
// Una cuenta por persona: se invita por mail y se da de baja de a una.

import { createAdminClient } from '@/lib/supabase/admin'
import { requireSuperAdmin } from '@/lib/permisos-server'
import { ROL_DESPACHO } from '@/lib/despacho-acceso'
import { PROVEEDOR_GENESIO } from '@/lib/despacho-genesio'

export interface UsuarioDespacho { id: string; email: string; nombre: string; invitadoAt: string | null; ultimoIngresoAt: string | null }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function listar(admin: ReturnType<typeof createAdminClient>) {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
  if (error) throw new Error(error.message)
  return data.users
}

export async function listarUsuariosDespacho(): Promise<{ usuarios: UsuarioDespacho[]; error?: string }> {
  await requireSuperAdmin()
  try {
    const usuarios = (await listar(createAdminClient()))
      .filter(u => u.app_metadata?.rol === ROL_DESPACHO && u.app_metadata?.proveedor === PROVEEDOR_GENESIO)
      .map(u => ({
        id: u.id, email: u.email ?? '',
        nombre: typeof u.user_metadata?.nombre === 'string' ? u.user_metadata.nombre : '',
        invitadoAt: u.invited_at ?? u.created_at ?? null, ultimoIngresoAt: u.last_sign_in_at ?? null,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
    return { usuarios }
  } catch (e) {
    return { usuarios: [], error: e instanceof Error ? e.message : 'No se pudieron leer las cuentas' }
  }
}

export async function invitarUsuarioDespacho(email: string, nombre: string): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireSuperAdmin()
  const mail = email.trim().toLowerCase()
  const quien = nombre.trim().slice(0, 60)
  if (!EMAIL_RE.test(mail)) return { ok: false, error: 'Mail inválido' }
  if (!quien) return { ok: false, error: 'Poné el nombre de la persona: es el que queda registrado en cada pedido que marca.' }

  const admin = createAdminClient()
  if ((await listar(admin)).some(u => (u.email ?? '').toLowerCase() === mail)) return { ok: false, error: 'Ese mail ya tiene una cuenta' }

  // Mismo destino que las invitaciones internas (lib/actions/usuarios.ts)
  const { data, error } = await admin.auth.admin.inviteUserByEmail(mail, { redirectTo: 'https://goabl.app/establecer-password', data: { nombre: quien } })
  if (error || !data?.user) return { ok: false, error: error?.message ?? 'No se pudo invitar' }

  const { error: metaError } = await admin.auth.admin.updateUserById(data.user.id, {
    app_metadata: { rol: ROL_DESPACHO, proveedor: PROVEEDOR_GENESIO },
    user_metadata: { nombre: quien },
  })
  if (metaError) {
    // Sin rol la cuenta no sirve y bloquearía reinvitar: se borra
    await admin.auth.admin.deleteUser(data.user.id)
    return { ok: false, error: metaError.message }
  }
  return { ok: true }
}

export async function bajaUsuarioDespacho(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireSuperAdmin()
  const admin = createAdminClient()
  const { data, error } = await admin.auth.admin.getUserById(id)
  // Solo cuentas del portal: esta acción nunca borra un usuario interno
  if (error || data.user?.app_metadata?.rol !== ROL_DESPACHO) return { ok: false, error: 'Esa cuenta no es del portal de despacho' }
  const { error: errorBaja } = await admin.auth.admin.deleteUser(id)
  return errorBaja ? { ok: false, error: errorBaja.message } : { ok: true }
}
