// Módulo puro (sin DB ni 'use server'): importable desde server y client.
import {
  CLIENT_IDS_PROPIOS,
  CLIENT_IDS_GOMARKET,
  CLIENTES_TERCEROS,
  CLIENTES_TODOS,
  type FiltroClientes,
} from '@/lib/client-ids'

export type CanalId = 'total' | 'propia' | 'gomarket' | 'terceros'

/** Canal de indicadores → filtro de client_ids que le corresponde. */
export function clientesDeCanal(canal: CanalId): FiltroClientes {
  switch (canal) {
    case 'propia': return CLIENT_IDS_PROPIOS
    case 'gomarket': return CLIENT_IDS_GOMARKET
    case 'terceros': return CLIENTES_TERCEROS
    case 'total': return CLIENTES_TODOS
    default: throw new Error('Canal inválido')
  }
}
