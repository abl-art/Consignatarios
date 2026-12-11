// Módulo puro (sin DB): reglas por canal de las pestañas PD / DPD / Vintage.
import type { CanalId } from '@/lib/canal-clientes'

export const AVISO_GOMARKET_NO_SINCRONIZADO =
  'GOmarket todavía no está sincronizado en la réplica de GOcelular. Los indicadores van a aparecer solos cuando se active.'

/**
 * Qué filtros tienen sentido en cada canal. GOmarket no tiene bloqueo,
 * merchants ni devices (Trustonic / modelos son de celulares).
 */
export function filtrosDeCanal(canal: CanalId): { bloqueo: boolean; merchant: boolean; trustonic: boolean; modelos: boolean } {
  const esGomarket = canal === 'gomarket'
  return { bloqueo: !esGomarket, merchant: canal === 'terceros', trustonic: !esGomarket, modelos: !esGomarket }
}

/** Con GOmarket elegido y sin datos en la réplica, la tab muestra el aviso en vez de los gráficos. */
export function mostrarAvisoGomarket(canal: CanalId, sincronizado: boolean): boolean {
  return canal === 'gomarket' && !sincronizado
}
