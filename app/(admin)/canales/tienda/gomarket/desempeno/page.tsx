export const dynamic = 'force-dynamic'
export const maxDuration = 30

import { fetchDesempenoGomarket } from '@/lib/actions/gomarket-desempeno'
import { hoyArgentina, haceDiasArgentina } from '@/lib/fecha-ar'
import GomarketDesempenoClient from './GomarketDesempenoClient'

export default async function GomarketDesempenoPage() {
  const hasta = hoyArgentina()
  const desde = haceDiasArgentina(7)
  const r = await fetchDesempenoGomarket(desde, hasta)
  return <GomarketDesempenoClient data={r.data} error={r.ok ? null : r.error} desde={desde} hasta={hasta} />
}
