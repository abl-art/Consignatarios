export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { getConteoAdmin, listarConteos } from '@/lib/actions/conteo-inventario'
import ConteoAdminClient from './ConteoAdminClient'
import ListaConteos from './ListaConteos'

// Conteo físico de inventario: por SKU, lo que decimos nosotros, lo que dice
// Andreani y lo contado. Las tablets cargan por el link de cada conteo.
export default async function ConteoInventarioPage({ searchParams }: { searchParams: { id?: string } }) {
  if (searchParams.id) {
    const conteo = await getConteoAdmin(searchParams.id)
    return (
      <div className="p-4 md:p-8 max-w-7xl mx-auto">
        <div className="mb-1">
          <Link href="/inventario/conteo" className="text-gray-400 hover:text-gray-600 text-sm">← Conteos</Link>
        </div>
        {conteo
          ? <ConteoAdminClient conteo={conteo} />
          : <p className="text-gray-500 mt-6">Ese conteo no existe o no tenés permiso para verlo.</p>}
      </div>
    )
  }

  const conteos = await listarConteos()
  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">
      <div className="mb-1">
        <Link href="/inventario" className="text-gray-400 hover:text-gray-600 text-sm">← Inventario</Link>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Conteo de inventario</h1>
      <p className="text-sm text-gray-500 mb-6">
        Control físico por SKU: lo que decimos nosotros, lo que dice Andreani y lo contado en el depósito.
      </p>
      <ListaConteos conteos={conteos} />
    </div>
  )
}
