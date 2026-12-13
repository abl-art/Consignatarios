export const dynamic = 'force-dynamic'

import { getProveedores, getLineasDisponibles } from '@/lib/actions/compras'
import { getCategoriasGomarket } from '@/lib/actions/sync-gomarket'
import ProveedoresClient from './ProveedoresClient'

export default async function ProveedoresPage() {
  const [proveedores, gomarketCategorias, lineas] = await Promise.all([getProveedores(), getCategoriasGomarket(), getLineasDisponibles()])
  // Mismo cálculo que las tarjetas de líneas de Compras: límite menos cheques pendientes de pago
  const disponibles = Object.fromEntries(lineas.map(l => [l.id, l.disponible]))
  const tomados = Object.fromEntries(lineas.map(l => [l.id, l.totalPendiente]))
  return <ProveedoresClient proveedores={proveedores} gomarketCategorias={gomarketCategorias} disponibles={disponibles} tomados={tomados} />
}
