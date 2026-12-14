'use server'

// Registro en 360 de la gestión de arrepentimientos GOmarket (pestaña
// Arrepentimientos de /compras/envios). No toca GOmarket ni GOcuotas: solo
// anota qué se hizo, cuándo y quién en gomarket_arrepentimientos_gestion.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { fetchPedidosGomarket } from '@/lib/gocelular'
import { validarGestionArrepGomarket, type GestionArrepGomarket } from '@/lib/arrepentimientos-gomarket'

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
