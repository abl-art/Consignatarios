'use client'

// Pedidos GOmarket por etapa de despacho: sección plegable bajo "Ahora mismo"
// de la pestaña Warehouse Andreani. Solo lectura (sin botones de acción).
// Se carga al abrirla. Muestra datos del cliente (nombre, DNI): no loguear.

import { useMemo, useState } from 'react'
import { getPedidosGomarket } from '@/lib/actions/warehouse-andreani'
import {
  ETAPAS_EMBUDO, LABEL_ETAPA, contarPorEtapa, filtrarPedidosGomarket,
  type EtapaGomarket, type PedidoGomarket,
} from '@/lib/envios-gomarket'

function fechaCorta(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

const ENTREGA: Record<PedidoGomarket['entrega'], string> = {
  Domicilio: 'A domicilio',
  Sucursal: 'A sucursal',
  '—': '—',
}

export default function PedidosGomarketTable() {
  const [abierto, setAbierto] = useState(false)
  const [pedidos, setPedidos] = useState<PedidoGomarket[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [etapa, setEtapa] = useState<EtapaGomarket | null>(null)
  const [verHistoricos, setVerHistoricos] = useState(false)

  async function alternar() {
    const abrir = !abierto
    setAbierto(abrir)
    if (!abrir || pedidos || cargando) return
    setCargando(true)
    setError(null)
    try {
      setPedidos(await getPedidosGomarket())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando los pedidos')
    } finally {
      setCargando(false)
    }
  }

  // Referencia de "ahora" fija mientras haya datos cargados (cambia al recargar)
  const ahoraISO = useMemo(() => new Date().toISOString(), [pedidos]) // eslint-disable-line react-hooks/exhaustive-deps
  // Los chips cuentan lo visible (sin etapa), así coinciden con las filas al filtrar
  const visibles = useMemo(
    () => (pedidos ? filtrarPedidosGomarket(pedidos, { etapa: null, verHistoricos }, ahoraISO) : []),
    [pedidos, verHistoricos, ahoraISO],
  )
  const conteo = useMemo(() => contarPorEtapa(visibles), [visibles])
  const filas = useMemo(
    () => (etapa ? visibles.filter(p => p.etapa === etapa) : visibles),
    [visibles, etapa],
  )

  return (
    <div className="bg-white border border-gray-200 rounded-xl mb-6">
      <button
        type="button"
        aria-expanded={abierto}
        onClick={alternar}
        className="w-full flex items-center justify-between px-6 py-4 text-left"
      >
        <span className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Pedidos GOmarket por etapa</span>
        <span className="text-gray-400 text-xs">{abierto ? '▲' : '▼'}</span>
      </button>

      {abierto && (
        <div className="px-6 pb-6">
          {cargando && <p className="text-sm text-gray-400 py-6 text-center">Cargando pedidos GOmarket...</p>}
          {error && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
              No se pudieron cargar los pedidos: {error}
            </p>
          )}
          {pedidos && (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-4">
                {ETAPAS_EMBUDO.map(e => (
                  <button
                    key={e}
                    type="button"
                    aria-pressed={etapa === e}
                    onClick={() => setEtapa(etapa === e ? null : e)}
                    className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                      etapa === e ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {LABEL_ETAPA[e]} <span className="tabular-nums font-semibold">{conteo[e]}</span>
                  </button>
                ))}
                <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verHistoricos}
                    onChange={ev => setVerHistoricos(ev.target.checked)}
                  />
                  Ver históricos
                </label>
              </div>

              {filas.length === 0 ? (
                <p className="text-sm text-gray-400 py-6 text-center">Sin pedidos en esta etapa</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-gray-500 border-b border-gray-200">
                        {['Pedido', 'Cliente', 'DNI', 'Productos', 'Etapa', 'Desde', 'Depósito', 'Entrega', 'Tracking', ''].map(h => (
                          <th key={h} className="px-2 py-2 font-medium whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filas.map(p => (
                        <tr key={p.groupId ?? p.orderNumber} className="border-b border-gray-100 align-top">
                          <td className="px-2 py-2 font-medium text-gray-800 whitespace-nowrap">{p.orderNumber}</td>
                          <td className="px-2 py-2 text-gray-700">{p.cliente}</td>
                          <td className="px-2 py-2 text-gray-600 tabular-nums">{p.dni ?? '—'}</td>
                          <td className="px-2 py-2 text-gray-600 max-w-xs">{p.productos || '—'}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{LABEL_ETAPA[p.etapa]}</td>
                          <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{fechaCorta(p.etapaDesde)}</td>
                          <td className="px-2 py-2 text-gray-600">{p.deposito}</td>
                          <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{ENTREGA[p.entrega]}</td>
                          <td className="px-2 py-2 text-gray-600">{p.tracking ?? '—'}</td>
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap gap-1">
                              {p.requiereAtencion && (
                                <span title={p.razonAtencion ?? undefined} className="px-1.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">Atención</span>
                              )}
                              {(p.demoraPreparacion || p.demoraEntrega) && (
                                <span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Demora</span>
                              )}
                              {p.arrepentimiento === 'pendiente' && (
                                <span className="px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">Arrepentimiento</span>
                              )}
                              {p.reenvios > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700 border border-gray-200">Reenvíos {p.reenvios}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
