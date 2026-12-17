import type { createAdminClient } from '@/lib/supabase/admin'

const TANDA = 100

/**
 * Conciliación de altas (spec 5.4): las pendientes o enviadas cuyo SKU ya
 * existe en el catálogo de Pedro pasan a confirmada, las haya creado el envío
 * desde 360 o un operador a mano. Un error se registra y se reintenta solo en
 * la próxima pasada (corre al abrir Importar, Modelos y el Gestor).
 */
export async function confirmarAltasExistentes(
  supabase: ReturnType<typeof createAdminClient>,
  plataforma: 'gomarket' | 'gocelular',
  skusExistentes: string[],
): Promise<void> {
  for (let i = 0; i < skusExistentes.length; i += TANDA) {
    const { error } = await supabase
      .from('compras_altas')
      .update({ estado: 'confirmada', updated_at: new Date().toISOString() })
      .eq('plataforma', plataforma)
      .in('estado', ['pendiente', 'enviada'])
      .in('sku', skusExistentes.slice(i, i + TANDA))
    if (error) {
      console.error('[altas] conciliar:', error.message)
      return
    }
  }
}
