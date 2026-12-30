import { redirect } from 'next/navigation'
import { sesionDespacho } from '@/lib/despacho-sesion'
import { leerPortal, leerTablero } from '@/lib/actions/despacho-genesio'
import PortalClient from './PortalClient'

export const dynamic = 'force-dynamic'
// Las acciones del portal corren en esta función: generar una etiqueta espera a GOcelular y a Andreani
export const maxDuration = 60

export default async function DespachoPage() {
  const sesion = await sesionDespacho()
  if (!sesion) redirect('/login')

  const ahora = new Date()
  const portal = await leerPortal({ id: sesion.id, nombre: sesion.nombre }, ahora)
  const tablero = await leerTablero(ahora)

  return (
    <PortalClient
      datos={portal.datos}
      tablero={tablero.datos}
      error={portal.error}
      soloLectura={sesion.soloLectura}
      ahoraISO={ahora.toISOString()}
    />
  )
}
