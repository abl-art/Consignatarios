// Control de permiso de las acciones que se usan desde /notas (notas, ToDo,
// mails y backlog). No lleva 'use server': lo importan las actions.

import { requierePermiso } from '@/lib/permisos-server'
import { SUBITEM_ROOT } from '@/lib/permisos-catalogo'
import type { Falla } from '@/lib/cola-guardado'

const SIN_PERMISO = 'Sin permiso para esta acción'

/** null si el usuario puede; si no, la falla para devolver. */
export async function errorPermisoNotas(nivel: 'ver' | 'operar'): Promise<Falla | null> {
  try {
    await requierePermiso('notas', SUBITEM_ROOT, nivel)
    return null
  } catch (e) {
    if (e instanceof Error && e.message === SIN_PERMISO) return { ok: false, error: SIN_PERMISO }
    console.error('[notas] error verificando permiso', e)
    return { ok: false, error: 'No se pudo verificar tu permiso. Probá de nuevo.', pasajero: true }
  }
}

/** Corre `fn` solo con permiso. Si no, devuelve lo que arme `siNo`, en la forma propia de cada action. */
export async function conPermisoNotas<T>(nivel: 'ver' | 'operar', fn: () => Promise<T>, siNo: (falla: Falla) => T): Promise<T> {
  const falla = await errorPermisoNotas(nivel)
  return falla ? siNo(falla) : fn()
}

/** Para las actions que informan el error como `{ error }`. */
export const soloError = ({ error }: Falla) => ({ error })
