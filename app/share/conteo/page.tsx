export const dynamic = 'force-dynamic'

import { getConteoPublico } from '@/lib/actions/conteo-inventario'
import ConteoClient from './ConteoClient'

// Link del conteo físico de inventario para las tablets del depósito. Se cuenta
// a ciegas: acá nunca llega lo que dice nuestro sistema ni el de Andreani.
export default async function ShareConteoPage({ searchParams }: { searchParams: { token?: string } }) {
  const token = searchParams.token ?? ''
  const conteo = token ? await getConteoPublico(token) : null

  if (!conteo) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-gray-400">Acceso no autorizado</p>
      </div>
    )
  }
  if (conteo.estado === 'cerrado') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
          <p className="text-lg font-semibold text-gray-900">Este conteo ya se cerró</p>
          <p className="text-sm text-gray-500 mt-1">No se pueden cargar más cantidades ni seriales. ¡Gracias!</p>
        </div>
      </div>
    )
  }
  return (
    <div className="min-h-screen bg-gray-50 py-4 px-3">
      <div className="max-w-4xl mx-auto">
        <ConteoClient token={token} inicial={conteo} />
      </div>
    </div>
  )
}
