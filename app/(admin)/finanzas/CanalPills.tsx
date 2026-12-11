'use client'

import type { CanalId } from '@/lib/canal-clientes'

export type Canal = CanalId

// Nombres visibles de cada canal (los ids internos no cambian).
export const LABEL_CANAL: Record<Canal, string> = {
  total: 'Total',
  propia: 'GOcelular',
  gomarket: 'GOmarket',
  terceros: 'GOcelular3ros',
}

// Canales sin GOmarket: lo usan las pestañas que no lo ofrecen (Proyección, Segmentos, Samsung).
export type CanalTres = Exclude<Canal, 'gomarket'>

// GOmarket se ofrece solo donde se pasa explícitamente en `opciones` (Flujo, PD/DPD/Vintage, Cosechas).
export const CANALES_DEFAULT: CanalTres[] = ['total', 'propia', 'terceros']

export default function CanalPills<C extends Canal = CanalTres>({ canal, onChange, opciones = CANALES_DEFAULT as C[] }: { canal: C; onChange: (c: C) => void; opciones?: C[] }) {
  return (
    <div className="flex gap-1">
      {opciones.map(id => (
        <button
          key={id}
          onClick={() => onChange(id)}
          className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
            canal === id ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          {LABEL_CANAL[id]}
        </button>
      ))}
    </div>
  )
}
