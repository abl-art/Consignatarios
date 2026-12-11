// Pedidos GOmarket dentro de Alertas, Demoras y Arrepentimientos: bloque de solo
// lectura debajo de la tabla de GOcelular. Sin lista no renderiza nada, así la
// pestaña queda idéntica a antes. Muestra datos del cliente (nombre, DNI): no loguear.

import { LABEL_ETAPA, type PedidoGomarket } from '@/lib/envios-gomarket'

export type ColumnaExtraGomarket = 'razon' | 'horas' | 'dias' | 'arrepentimiento'

const TITULO_EXTRA: Record<ColumnaExtraGomarket, string> = {
  razon: 'Razón',
  horas: 'Horas hábiles',
  dias: 'Días en viaje',
  arrepentimiento: 'Arrepentimiento',
}

function valorExtra(p: PedidoGomarket, col: ColumnaExtraGomarket): string {
  switch (col) {
    case 'razon': return p.razonAtencion ?? 'requiere atención'
    case 'horas': return `${Math.round(p.horasHabilesPreparacion)} h`
    case 'dias': return `${p.diasEnViaje} d`
    case 'arrepentimiento': return p.arrepentimiento === 'pendiente' ? 'Pendiente' : 'Resuelto'
  }
}

export default function GomarketEnTab({ pedidos, columnaExtra }: { pedidos: PedidoGomarket[]; columnaExtra: ColumnaExtraGomarket }) {
  if (pedidos.length === 0) return null

  return (
    <div className="mt-8">
      <h3 className="text-sm font-semibold text-gray-700 mb-2">GOmarket ({pedidos.length})</h3>
      <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="text-left px-4 py-2 font-medium text-gray-600">Pedido</th>
              <th className="text-left px-4 py-2 font-medium text-gray-600">Cliente</th>
              <th className="text-left px-4 py-2 font-medium text-gray-600">Productos</th>
              <th className="text-left px-4 py-2 font-medium text-gray-600">Etapa</th>
              <th className="text-left px-4 py-2 font-medium text-gray-600">Tracking</th>
              <th className="text-left px-4 py-2 font-medium text-gray-600">{TITULO_EXTRA[columnaExtra]}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {pedidos.map(p => (
              <tr key={p.groupId ?? p.orderNumber} className="hover:bg-gray-50">
                <td className="px-4 py-2 font-mono text-xs text-gray-900">{p.orderNumber}</td>
                <td className="px-4 py-2 text-gray-900">{p.cliente}</td>
                <td className="px-4 py-2 text-gray-600">{p.productos}</td>
                <td className="px-4 py-2 text-gray-600">{LABEL_ETAPA[p.etapa]}</td>
                <td className="px-4 py-2">
                  {p.tracking ? (
                    <a
                      href={`https://www.andreani.com/envio/${p.tracking}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs text-blue-600 hover:underline"
                    >
                      {p.tracking}
                    </a>
                  ) : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-4 py-2 text-gray-700">{valorExtra(p, columnaExtra)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
