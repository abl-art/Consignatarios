'use client'

import { textoDePlazo, type CondicionPago } from '@/lib/comprobantes/plazos'

interface Props {
  value: CondicionPago
  /** Plazo del proveedor en días; vacío/undefined = todavía no cargado en su ficha */
  plazoDias?: number[] | null
  onChange: (c: CondicionPago) => void
  disabled?: boolean
  /** Nombre accesible cuando el selector se repite (uno por nota del carrito) */
  etiqueta?: string
}

/** Condición de pago de una nota: de contado o al plazo del proveedor (define cuándo sale el egreso). */
export default function CondicionPagoSelect({ value, plazoDias, onChange, disabled, etiqueta = 'Condición de pago' }: Props) {
  // textoDePlazo([]) da " días": con la lista vacía se muestra "sin cargar"
  const plazo = plazoDias && plazoDias.length > 0 ? textoDePlazo(plazoDias) : 'sin cargar'
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value as CondicionPago)}
      disabled={disabled}
      aria-label={etiqueta}
      className="px-1.5 py-0.5 border border-gray-200 rounded text-xs text-gray-700 bg-white hover:border-gray-400"
      title="Cuándo se le paga al proveedor: define la fecha del egreso en el flujo de fondos"
    >
      <option value="contado">Contado</option>
      <option value="plazo_proveedor">Plazo del proveedor ({plazo})</option>
    </select>
  )
}
