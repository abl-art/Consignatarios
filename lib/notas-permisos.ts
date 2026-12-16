// Control de permiso de las acciones que se usan desde /notas (notas, ToDo,
// mails y backlog). No lleva 'use server': lo importan las actions.

import { requierePermiso } from '@/lib/permisos-server'
import { SUBITEM_ROOT } from '@/lib/permisos-catalogo'

const SIN_PERMISO = 'Sin permiso para esta acción'

/** null si el usuario puede; si no, el mensaje para devolver como error. */
export async function errorPermisoNotas(nivel: 'ver' | 'operar'): Promise<string | null> {
  try {
    await requierePermiso('notas', SUBITEM_ROOT, nivel)
    return null
  } catch (e) {
    if (e instanceof Error && e.message === SIN_PERMISO) return SIN_PERMISO
    console.error('[notas] error verificando permiso', e)
    return 'No se pudo verificar tu permiso. Probá de nuevo.'
  }
}
