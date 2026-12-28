export const dynamic = 'force-dynamic'
export const maxDuration = 60

import { getProductos, getProveedores, getPrecios, getPedidos } from '@/lib/actions/compras'
import { getForecastEvents, getComprasDias } from '@/lib/actions/finanzas'
import { syncKitsGocelular } from '@/lib/actions/sync-kits'
import { syncProductosGomarket } from '@/lib/actions/sync-gomarket'
import { sincronizarIngresosGocelular } from '@/lib/actions/sync-ingresos'
import { getComprobantesDePedidos } from '@/lib/actions/comprobantes'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'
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
  // Estado del egreso de cada factura. Si la lectura falla (sin permiso o la
  // tabla todavía no existe) el Gestor sigue andando, solo sin ese estado.
  let comprobantes: ComprobanteVista[] = []
  try {
    comprobantes = await getComprobantesDePedidos(pedidos.map((p) => p.id))
  } catch {
    comprobantes = []
  }
  return (
    <GestorClient
      productos={productos}
      proveedores={proveedores}
      precios={precios}
      pedidosGuardados={pedidos}
      comprobantes={comprobantes}
      tabInicial={searchParams?.tab === 'notas' ? 'notas' : 'catalogo'}
      forecastApiUrl="https://gocelular-forecast-production.up.railway.app"
      forecastEvents={events}
      forecastDias={dias}
    />
  )
}
