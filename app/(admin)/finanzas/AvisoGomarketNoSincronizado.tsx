import { AVISO_GOMARKET_NO_SINCRONIZADO } from '@/lib/indicadores-canal'

// Aviso compartido por PD / DPD / Vintage mientras GOmarket no esté en la réplica.
export default function AvisoGomarketNoSincronizado() {
  return (
    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
      {AVISO_GOMARKET_NO_SINCRONIZADO}
    </div>
  )
}
