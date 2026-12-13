export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { getNotasAbiertas } from '@/lib/actions/compras-notas'
import NotasClient from './NotasClient'

export default async function NotasPedidoPage() {
  const res = await getNotasAbiertas()

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Link href="/compras" className="text-sm text-gray-400 hover:text-gray-600">
          Compras
        </Link>
        <span className="text-sm text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-gray-900">Notas de pedido</h1>
      </div>
      <p className="text-sm text-gray-500 mb-6">
        Lo que vas comprando a cada proveedor, una nota abierta por plataforma. Cada vez que confirmás una importación con
        cantidades, esos productos se suman acá. Los costos son sin IVA.
      </p>

      {'error' in res ? (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">{res.error}</div>
      ) : res.notas.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500">
          Todavía no hay notas abiertas. Se arman solas al confirmar una importación con cantidades.{' '}
          <Link href="/compras/importar" className="underline font-medium text-gray-700">Ir a Importar lista</Link>
        </div>
      ) : (
        <NotasClient notas={res.notas} />
      )}
    </div>
  )
}
