'use server'

// Historial de despachos locales para la pestaña Warehouses locales. Exige
// permiso explícito (el middleware decide solo por la ruta). Trae nombres de
// clientes: no loguear.

import { requierePermiso } from '@/lib/permisos-server'
import { getHistorialLocales } from '@/lib/actions/despachos-locales'

export async function getHistorialDespachosLocales(q?: string) {
  await requierePermiso('compras', 'envios', 'ver')
  return getHistorialLocales(typeof q === 'string' ? q.slice(0, 40) : undefined)
}
