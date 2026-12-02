'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import type { DescarteTransito } from '@/lib/transito-descartes'

// Tabla transito_descartes (scripts/transito-descartes.sql): unidades en
// tránsito que no van a llegar. Se descuentan con aplicarDescartesTransito.
export async function getDescartesTransito(): Promise<DescarteTransito[]> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('transito_descartes').select('sku, cantidad')
  return (data ?? []).map(r => ({ sku: r.sku as string, cantidad: Number(r.cantidad) }))
}
