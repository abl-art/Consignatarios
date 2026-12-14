'use server'

// Registro en 360 de la gestión de arrepentimientos GOmarket (pestaña
// Arrepentimientos de /compras/envios). No toca GOmarket ni GOcuotas: solo
// anota qué se hizo, cuándo y quién en gomarket_arrepentimientos_gestion.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { fetchPedidosGomarket } from '@/lib/gocelular'
import { ACCION_ANULADA_POR_API, puedeAnularOrdenGomarket, validarGestionArrepGomarket, type GestionArrepGomarket } from '@/lib/arrepentimientos-gomarket'
import { credencialesGocuotasConfiguradas, getOrdenGocuotas, reembolsarOrdenGocuotas } from '@/lib/gocuotas-api'

const TABLA = 'gomarket_arrepentimientos_gestion'

export async function getGestionesArrepGomarket(): Promise<Record<string, GestionArrepGomarket>> {
  await requierePermiso('compras', 'envios', 'ver')
  const admin = createAdminClient()
  const { data, error } = await admin.from(TABLA).select('order_number, accion, nota, gestionado_at, gestionado_por')
  if (error) throw new Error(error.message)
  const out: Record<string, GestionArrepGomarket> = {}
  for (const r of data ?? []) {
    out[r.order_number] = {
      orderNumber: r.order_number,
      accion: r.accion,
      nota: r.nota,
      gestionadoAt: r.gestionado_at,
      gestionadoPor: r.gestionado_por,
    }
  }
  return out
}

async function usuarioQueOpera(): Promise<{ email: string } | { error: string }> {
  try {
    await requierePermiso('compras', 'envios', 'operar')
  } catch {
    return { error: 'Sin permiso para gestionar arrepentimientos.' }
  }
  const usuario = await getUsuarioActual()
  if (!usuario?.email) return { error: 'No se pudo identificar al usuario.' }
  return { email: usuario.email }
}

export async function marcarGestionadoArrepGomarket(
  orderNumber: string,
  accion: string,
  nota: string,
): Promise<{ ok?: true; error?: string }> {
  const quien = await usuarioQueOpera()
  if ('error' in quien) return { error: quien.error }

  const invalido = validarGestionArrepGomarket(orderNumber, accion, nota)
  if (invalido) return { error: invalido }

  // El pedido tiene que existir en GOmarket con el arrepentimiento todavía abierto
  const pedidos = await fetchPedidosGomarket().catch(() => null)
  if (!pedidos) return { error: 'No se pudo leer GOmarket. Probá de nuevo en unos minutos.' }
  const pedido = pedidos.find(p => p.orderNumber === orderNumber)
  if (!pedido || pedido.arrepentimiento === null) return { error: `El pedido ${orderNumber} no tiene un arrepentimiento en GOmarket.` }
  if (pedido.arrepentimiento === 'resuelto') return { error: `El arrepentimiento de ${orderNumber} ya está resuelto en GOmarket.` }

  const admin = createAdminClient()
  const { error } = await admin.from(TABLA).upsert(
    {
      order_number: orderNumber,
      accion,
      nota: nota.trim() || null,
      gestionado_at: new Date().toISOString(),
      gestionado_por: quien.email,
    },
    { onConflict: 'order_number' },
  )
  if (error) return { error: error.message }
  revalidatePath('/compras/envios')
  return { ok: true }
}

/** Deshace el «gestionado»: el pedido vuelve a la lista de sin gestionar. */
export async function reabrirArrepGomarket(orderNumber: string): Promise<{ ok?: true; error?: string }> {
  const quien = await usuarioQueOpera()
  if ('error' in quien) return { error: quien.error }
  if (!/^GM-[A-Z0-9]{3,20}$/.test(orderNumber)) return { error: 'Número de pedido inválido.' }

  const admin = createAdminClient()
  const { error } = await admin.from(TABLA).delete().eq('order_number', orderNumber)
  if (error) return { error: error.message }
  revalidatePath('/compras/envios')
  return { ok: true }
}

/**
 * «Anular orden» de un arrepentimiento GOmarket: reembolso TOTAL por la API de
 * GOcuotas con las credenciales del comercio GOmarket. Mismas protecciones que
 * anularOrdenCaso: estado fresco de la orden, candado en refunds_api (la fila
 * se inserta antes del refund y se borra si falla) y verificación posterior.
 * Si sale bien deja el pedido como gestionado; GOmarket detecta la anulación
 * en GOcuotas y cancela la orden de su lado.
 */
export async function anularOrdenArrepGomarket(orderNumber: string): Promise<{ ok?: true; error?: string }> {
  const quien = await usuarioQueOpera()
  if ('error' in quien) return { error: quien.error }
  if (!credencialesGocuotasConfiguradas('gomarket')) {
    return { error: 'Faltan las credenciales de la API de GOcuotas para GOmarket.' }
  }

  const pedidos = await fetchPedidosGomarket().catch(() => null)
  if (!pedidos) return { error: 'No se pudo leer GOmarket. Probá de nuevo en unos minutos.' }
  // Una orden puede tener varios despachos: alcanza con que uno ya haya salido para bloquear
  const delPedido = pedidos.filter(p => p.orderNumber === orderNumber)
  if (delPedido.length === 0) return { error: `No se encontró el pedido ${orderNumber} en GOmarket.` }
  for (const p of delPedido) {
    const guard = puedeAnularOrdenGomarket(p)
    if (!guard.ok) return { error: guard.error }
  }
  const gocuotasOrderId = delPedido[0].gocuotasOrderId!

  const ordenActual = await getOrdenGocuotas(gocuotasOrderId, 'gomarket')
  if (!ordenActual) return { error: 'No se pudo consultar la orden en GOcuotas. Probá de nuevo en un rato.' }
  if (ordenActual.discarded_at) return { error: 'La orden ya está anulada en GOcuotas.' }

  const admin = createAdminClient()
  const { error: lockError } = await admin.from('refunds_api').insert({
    gocuotas_order_id: gocuotasOrderId,
    order_number: orderNumber,
    usuario: quien.email,
    contexto: 'arrepentimiento-gomarket',
    detalle: 'pendiente',
  })
  if (lockError) {
    return { error: lockError.code === '23505' ? 'Ya hay un reembolso disparado para esta orden.' : lockError.message }
  }

  const refund = await reembolsarOrdenGocuotas(gocuotasOrderId, 'gomarket')
  if (!refund.ok) {
    await admin.from('refunds_api').delete().eq('gocuotas_order_id', gocuotasOrderId)
    return { error: refund.error }
  }
  await admin.from('refunds_api').update({ detalle: refund.detalle }).eq('gocuotas_order_id', gocuotasOrderId)

  const { error } = await admin.from(TABLA).upsert(
    {
      order_number: orderNumber,
      accion: ACCION_ANULADA_POR_API,
      nota: null,
      gestionado_at: new Date().toISOString(),
      gestionado_por: quien.email,
    },
    { onConflict: 'order_number' },
  )
  revalidatePath('/compras/envios')
  if (error) return { error: `La orden se reembolsó, pero no se pudo anotar la gestión: ${error.message}` }
  return { ok: true }
}
