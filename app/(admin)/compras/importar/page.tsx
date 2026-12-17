export const dynamic = 'force-dynamic'
export const maxDuration = 120

import Link from 'next/link'
import { getProveedoresImport } from '@/lib/actions/compras-import'
import ImportarClient from './ImportarClient'

export default async function ImportarListaPage() {
  const res = await getProveedoresImport()

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Link href="/compras" className="text-sm text-gray-400 hover:text-gray-600">
          Compras
        </Link>
        <span className="text-sm text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-gray-900">Importar lista</h1>
      </div>
      <p className="text-sm text-gray-500 mb-6">
        Subí la lista de precios de un proveedor y mirá qué productos son nuevos, cuáles cambiaron de precio y cuáles tienen
        errores. Hasta que confirmás no se guarda nada en el catálogo; Confirmar registra la lista y da de alta lo que comprás,
        sin tocar los costos.
      </p>

      {'error' in res ? (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">{res.error}</div>
      ) : res.proveedores.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500">
          Todavía no hay proveedores cargados. Agregalos en{' '}
          <Link href="/compras/proveedores" className="underline font-medium text-gray-700">Proveedores</Link> para poder
          importar sus listas.
        </div>
      ) : (
        <ImportarClient proveedores={res.proveedores} />
      )}
    </div>
  )
}
