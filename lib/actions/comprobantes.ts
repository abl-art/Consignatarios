'use server'

// Egresos automáticos del flujo a partir de las facturas de proveedor de los
// pedidos. La lógica vive en lib/comprobantes/aplicar.ts (recibe el cliente por
// parámetro); acá solo los wrappers de server action.
// procesar/quitar y las lecturas se llaman desde server actions que ya
// autorizaron (subir/borrar factura del Gestor, pantallas de Compras/Finanzas).
// resolverComprobante es la única que pide permiso: la usa una persona.
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requierePermiso } from '@/lib/permisos-server'
import {
  comprobantesDePedidos,
  comprobantesParaRevisar,
  procesar,
  quitar,
  resolver,
  type Resolucion,
} from '@/lib/comprobantes/aplicar'
import type { ComprobanteVista, EstadoComprobante } from '@/lib/comprobantes/tipos'

function revalidar() {
  revalidatePath('/finanzas')
  revalidatePath('/compras')
}

/** Lee el comprobante subido y carga (o no) sus egresos. Nunca tira. */
export async function procesarComprobante(pedidoId: string, facturaPath: string): Promise<{ estado: EstadoComprobante }> {
  const r = await procesar(createAdminClient(), pedidoId, facturaPath)
  try {
    revalidar()
  } catch (e) {
    console.error('[comprobantes] revalidando', e instanceof Error ? e.message : e)
  }
  return r
}

/** Borra el comprobante de un archivo y sus egresos (salvo proforma reemplazada). Tira si falla la base. */
export async function quitarComprobante(facturaPath: string): Promise<void> {
  await quitar(createAdminClient(), facturaPath)
  revalidar()
}

export async function getComprobantesDePedidos(pedidoIds: string[]): Promise<ComprobanteVista[]> {
  return comprobantesDePedidos(createAdminClient(), pedidoIds)
}

/** Comprobantes que necesitan una persona: para revisar y con error de lectura. */
export async function getComprobantesParaRevisar(): Promise<ComprobanteVista[]> {
  return comprobantesParaRevisar(createAdminClient())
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
