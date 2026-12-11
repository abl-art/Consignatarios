// Módulo puro (sin DB): reglas por canal de las pestañas PD / DPD / Vintage.
import type { CanalId } from '@/lib/canal-clientes'

export const AVISO_GOMARKET_NO_SINCRONIZADO =
  'GOmarket todavía no está sincronizado en la réplica de GOcelular. Los indicadores van a aparecer solos cuando se active.'

/** Qué filtros tienen sentido en cada canal. GOmarket no tiene bloqueo ni merchants. */
export function filtrosDeCanal(canal: CanalId): { bloqueo: boolean; merchant: boolean } {
  return { bloqueo: canal !== 'gomarket', merchant: canal === 'terceros' }
}

/** Con GOmarket elegido y sin datos en la réplica, la tab muestra el aviso en vez de los gráficos. */
export function mostrarAvisoGomarket(canal: CanalId, sincronizado: boolean): boolean {
  return canal === 'gomarket' && !sincronizado
}
