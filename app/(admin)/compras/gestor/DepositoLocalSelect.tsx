'use client'

import { depositoLocalDe } from '@/lib/despachos-locales'

type Deposito = 'go' | 'genesio'
const LABEL: Record<Deposito, string> = { go: 'Go', genesio: 'Genesio' }

interface Props {
  plataforma?: string
  destino?: string
  depositoLocal?: Deposito
  proveedorNombre?: string
  /** SKU de la nota que ya están informados a GoMarket para el otro depósito */
  enOtroDeposito: string[]
  onChange: (d: Deposito) => void
}

/** Depósito local de una nota de GoMarket: quién prepara los pedidos de esa mercadería. */
export default function DepositoLocalSelect({ plataforma, destino, depositoLocal, proveedorNombre, enOtroDeposito, onChange }: Props) {
  if (plataforma !== 'gomarket' || destino !== 'local') return null
  const valor = depositoLocalDe({ depositoLocal, proveedorNombre })
  const otro = LABEL[valor === 'go' ? 'genesio' : 'go']
  return (
    <>
      <label className="flex items-center gap-1">
        | Depósito:
        <select
          value={valor}
          onChange={e => onChange(e.target.value as Deposito)}
          className="px-1.5 py-0.5 border border-gray-200 rounded text-xs text-gray-700 bg-white hover:border-gray-400"
          title="Quién prepara los pedidos de esta mercadería"
        >
          <option value="genesio">Genesio</option>
          <option value="go">Go</option>
        </select>
      </label>
      {enOtroDeposito.length > 0 && (
        <span role="alert" className="basis-full text-[11px] px-2 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200">
          {enOtroDeposito.join(', ')} ya {enOtroDeposito.length === 1 ? 'está informado' : 'están informados'} para el depósito {otro}.
          Con el mismo SKU en los dos depósitos no se sabe de cuál sale cada venta: esos pedidos no se le muestran a Genesio hasta que las notas coincidan.
        </span>
      )}
    </>
  )
}
