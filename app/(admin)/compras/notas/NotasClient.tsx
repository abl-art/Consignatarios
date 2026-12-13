'use client'

import type { NotaVista } from '@/lib/actions/compras-notas'
import { agruparPorProveedor, pesos, textoOrigen, tituloNota } from '@/lib/compras-import/notas-pantalla'

const num = (x: number) => x.toLocaleString('es-AR')

/** Notas abiertas agrupadas por proveedor, en solo lectura (paso 5a). */
export default function NotasClient({ notas }: { notas: NotaVista[] }) {
  const grupos = agruparPorProveedor(notas)

  return (
    <div className="space-y-8">
      {grupos.map(g => (
        <section key={g.proveedorId} aria-labelledby={`prov-${g.proveedorId}`} className="space-y-4">
          <h2 id={`prov-${g.proveedorId}`} className="text-lg font-semibold text-gray-900">{g.proveedorNombre}</h2>

          {g.notas.map(n => (
            <article key={n.id} aria-labelledby={`nota-${n.id}`} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 id={`nota-${n.id}`} className="text-sm font-semibold text-gray-900">{tituloNota(n)}</h3>
                <p className="text-xs text-gray-600">
                  {num(n.unidades)} {n.unidades === 1 ? 'unidad' : 'unidades'} · Total sin IVA{' '}
                  <span className="font-semibold text-gray-900 tabular-nums">{pesos(n.total)}</span>
                </p>
              </div>

              {n.items.length === 0 ? (
                <p className="px-4 py-6 text-sm text-gray-500">Esta nota no tiene ítems con cantidad.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Ítems de la {tituloNota(n)}</caption>
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50 text-left">
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600">Código</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600">Producto</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600">Color</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600 text-right">Cantidad</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600 text-right whitespace-nowrap">Costo unitario sin IVA</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600 text-right">Subtotal</th>
                        <th scope="col" className="px-3 py-2 text-xs font-medium text-gray-600">Origen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {n.items.map(i => (
                        <tr key={i.id} className="border-b border-gray-100 last:border-0">
                          <td className="px-3 py-2 text-xs font-mono text-gray-700 whitespace-nowrap">{i.codigo ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-800 min-w-[12rem]">
                            {i.nombre ?? '—'}
                            {i.esperaAlta && (
                              <span
                                className="ml-2 inline-block px-2 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-800 whitespace-nowrap"
                                title="Todavía no está en el catálogo: falta darlo de alta"
                              >
                                espera alta
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-gray-600">{i.color ?? '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-800">{num(i.cantidad)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-700 whitespace-nowrap">{pesos(i.precio)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-900 whitespace-nowrap">{pesos(i.subtotal)}</td>
                          <td className="px-3 py-2 text-xs text-gray-500 break-words max-w-[16rem]">{textoOrigen(i.origen)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-gray-200 bg-gray-50">
                        <th scope="row" colSpan={3} className="px-3 py-2 text-left text-xs font-semibold text-gray-700">Total</th>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold text-gray-900">{num(n.unidades)}</td>
                        <td />
                        <td className="px-3 py-2 text-right tabular-nums font-semibold text-gray-900 whitespace-nowrap">{pesos(n.total)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </article>
          ))}
        </section>
      ))}
    </div>
  )
}
