// ─── Usuario de GOcuotas de cada orden de GOmarket ──────────────────────────
// La réplica de GOcelular trae GOmarket en commerce_orders, que NO guarda el
// user_id de GOcuotas (ver lib/cuotas-fin.ts). Sin el usuario no hay segmento.
// Sale de la base directa de GOcuotas (orders.user_id), que es una copia
// nocturna: las órdenes del día aparecen recién al día siguiente y hasta
// entonces quedan sin segmento.
// Solo órdenes entregadas del client de GOmarket: nunca toda la plataforma.

import { unstable_cache } from 'next/cache'
import { getGocuotasPool } from '@/lib/db-pool'
import { CLIENT_ID_GOMARKET } from '@/lib/client-ids'
import { sqlDiaAr, sqlDesdeUtc } from '@/lib/fecha-ar'

export interface OrdenUsuario {
  order_id: string
  user_id: string
  /** Día argentino de la entrega (YYYY-MM-DD) */
  dia: string
}

async function leerUsuariosGomarket(): Promise<OrdenUsuario[]> {
  const pool = getGocuotasPool()
  if (!pool) throw new Error('Falta la conexión a la base de GOcuotas')
  const { rows } = await pool.query<OrdenUsuario>(
    `SELECT o.id::text AS order_id, o.user_id::text AS user_id,
            ${sqlDiaAr(sqlDesdeUtc('o.delivered_at'))}::text AS dia
     FROM orders o
     WHERE o.client_id = $1 AND o.delivered_at IS NOT NULL AND o.user_id IS NOT NULL`,
    [Number(CLIENT_ID_GOMARKET)],
  )
  return rows.filter(r => /^\d+$/.test(r.order_id) && /^\d+$/.test(r.user_id))
}

/**
 * Pares orden → usuario de GOmarket (cache 1 h). Si la base de GOcuotas no
 * responde, tira error: un filtro por segmento que devolviera GOmarket vacío
 * en silencio mostraría indicadores falsos.
 */
export const fetchUsuariosGomarket = unstable_cache(leerUsuariosGomarket, ['gomarket', 'usuarios-por-orden-v2'], {
  revalidate: 3600,
})

/** Órdenes de GOmarket cuyo comprador está en `userIds` (los de un segmento). */
export function ordenesDeUsuarios(pares: Pick<OrdenUsuario, 'order_id' | 'user_id'>[], userIds: string[]): string[] {
  const usuarios = new Set(userIds)
  return pares.filter(p => usuarios.has(p.user_id)).map(p => p.order_id)
}

/** Compradores de GOmarket que no están en `conocidos`, sin repetir. */
export function usuariosNuevos(pares: Pick<OrdenUsuario, 'user_id'>[], conocidos: string[]): string[] {
  const ya = new Set(conocidos)
  return [...new Set(pares.map(p => p.user_id))].filter(id => !ya.has(id))
}
