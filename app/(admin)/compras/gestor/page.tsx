export const dynamic = 'force-dynamic'
export const maxDuration = 60

import { getProductos, getProveedores, getPrecios, getPedidos } from '@/lib/actions/compras'
import { getForecastEvents, getComprasDias } from '@/lib/actions/finanzas'
import { syncKitsGocelular } from '@/lib/actions/sync-kits'
import { syncProductosGomarket } from '@/lib/actions/sync-gomarket'
import { sincronizarIngresosGocelular } from '@/lib/actions/sync-ingresos'
import GestorClient from './GestorClient'

export default async function GestorPage({ searchParams }: { searchParams?: { tab?: string } }) {
  await Promise.all([syncKitsGocelular(), syncProductosGomarket(), sincronizarIngresosGocelular()])
  const [productos, proveedores, precios, pedidos, events, dias] = await Promise.all([
    getProductos(),
    getProveedores(),
    getPrecios(),
    getPedidos(),
    getForecastEvents(),
    getComprasDias(),
  ])
  return (
    <GestorClient
      productos={productos}
      proveedores={proveedores}
      precios={precios}
      pedidosGuardados={pedidos}
      tabInicial={searchParams?.tab === 'notas' ? 'notas' : 'catalogo'}
      forecastApiUrl="https://gocelular-forecast-production.up.railway.app"
      forecastEvents={events}
      forecastDias={dias}
    />
  )
}
