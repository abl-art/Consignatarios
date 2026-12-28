'use server'

// Egresos automáticos del flujo a partir de las facturas de proveedor de los
// pedidos. La lógica vive en lib/comprobantes/aplicar.ts (recibe el cliente por
// parámetro); acá solo los wrappers de server action.
// procesar/quitar NO son server actions (se podrían llamar desde cualquier
// sesión y borrar egresos): lib/actions/compras.ts los importa directo de
// lib/comprobantes/aplicar.ts. Acá solo lo que usan las pantallas, con permiso.
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requierePermiso } from '@/lib/permisos-server'
import {
  comprobantesDePedidos,
  comprobantesParaRevisar,
  resolver,
  type Resolucion,
} from '@/lib/comprobantes/aplicar'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'

function revalidar() {
  revalidatePath('/finanzas')
  revalidatePath('/compras')
}

/** Estado de los comprobantes de los pedidos, para el Gestor. */
export async function getComprobantesDePedidos(pedidoIds: string[]): Promise<ComprobanteVista[]> {
  await requierePermiso('compras', 'gestor', 'ver')
  return comprobantesDePedidos(createAdminClient(), pedidoIds)
}

/** Comprobantes que necesitan una persona: para revisar y con error de lectura. */
export async function getComprobantesParaRevisar(): Promise<ComprobanteVista[]> {
  await requierePermiso('finanzas', 'egresos', 'ver')
  return comprobantesParaRevisar(createAdminClient())
}

/**
 * Proformas con egreso de esos pedidos: candidatas para "Atar a proforma".
 * Permiso de Egresos (no de Gestor): quien resuelve comprobantes en Finanzas
 * puede no ver Compras, y sin esto no vería la opción de atar.
 */
export async function getProformasConEgreso(pedidoIds: string[]): Promise<ComprobanteVista[]> {
  await requierePermiso('finanzas', 'egresos', 'ver')
  const vistas = await comprobantesDePedidos(createAdminClient(), pedidoIds)
  return vistas.filter(c => c.tipo === 'proforma' && c.estado === 'con_egreso')
}

export async function resolverComprobante(id: string, x: Resolucion): Promise<{ ok: true } | { error: string }> {
  try {
    await requierePermiso('finanzas', 'egresos', 'operar')
  } catch {
    return { error: 'No tenés permiso para resolver comprobantes' }
  }
  if (typeof id !== 'string' || id === '') return { error: 'Comprobante no válido' }
  const r = await resolver(createAdminClient(), id, x)
  if ('ok' in r) revalidar()
  return r
}
