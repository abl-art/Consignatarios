'use client'

// Historial de la pestaña Warehouses locales: los cortes diarios (lo que se le
// mandó a Yami) y el recorrido de cada pedido. Se carga al abrirlo. El
// historial se actualiza una vez por día, en el corte de las 0 hs.

import { useState } from 'react'
import { getHistorialDespachosLocales } from '@/lib/actions/despachos-locales-historial'
import { LABEL_DEPOSITO, LABEL_ESTADO, type EstadoLocal } from '@/lib/despachos-locales'

type Historial = Awaited<ReturnType<typeof getHistorialDespachosLocales>>

const AR = 'America/Argentina/Buenos_Aires'
const dia = (ymd: string | null) => (ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '—')
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit' }) : '—')
const n = (c: Record<string, number>, k: string) => c[k] ?? 0

export default function HistorialLocales() {
  const [abierto, setAbierto] = useState(false)
  const [datos, setDatos] = useState<Historial | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')

  async function cargar(texto?: string) {
    setCargando(true)
    setError(null)
    try {
      setDatos(await getHistorialDespachosLocales(texto))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando el historial')
    } finally {
      setCargando(false)
    }
  }

  function alternar() {
    const abrir = !abierto
    setAbierto(abrir)
    if (abrir && !datos && !cargando) void cargar()
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl mt-6">
      <button type="button" aria-expanded={abierto} onClick={alternar} className="w-full flex items-center justify-between px-6 py-4 text-left">
        <span className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Historial de despachos locales</span>
        <span className="text-gray-400 text-xs">{abierto ? '▲' : '▼'}</span>
      </button>

      {abierto && (
        <div className="px-6 pb-6">
          {cargando && <p className="text-sm text-gray-400 py-6 text-center">Cargando historial...</p>}
          {error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">No se pudo cargar el historial: {error}</p>}
          {datos?.aviso && <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">{datos.aviso}. El historial empieza a guardarse con el primer corte diario.</p>}

          {datos && !datos.aviso && (
            <>
              <h4 className="text-xs font-semibold text-gray-600 mb-2">Cortes diarios (0 hs)</h4>
              {datos.cortes.length === 0 ? (
                <p className="text-sm text-gray-400 mb-6">Todavía no hubo ningún corte.</p>
              ) : (
                <div className="overflow-x-auto mb-6">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-gray-500 border-b border-gray-200">
                        {['Día', 'Go: anteriores', 'Go: del día', 'Genesio: anteriores', 'Genesio: del día', 'Preparados sin retirar', 'Tarea a Yami'].map(h => (
                          <th key={h} className="px-2 py-2 font-medium whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {datos.cortes.map(c => (
                        <tr key={c.fecha} className="border-b border-gray-100">
                          <td className="px-2 py-2 font-medium text-gray-800">{dia(c.fecha)}</td>
                          <td className="px-2 py-2 tabular-nums">{n(c.conteo, 'go_anteriores')}</td>
                          <td className="px-2 py-2 tabular-nums">{n(c.conteo, 'go_del_dia')}</td>
                          <td className="px-2 py-2 tabular-nums">{n(c.conteo, 'genesio_anteriores')}</td>
                          <td className="px-2 py-2 tabular-nums">{n(c.conteo, 'genesio_del_dia')}</td>
                          <td className="px-2 py-2 tabular-nums">Go {n(c.conteo, 'go_preparados')} · Genesio {n(c.conteo, 'genesio_preparados')}</td>
                          <td className="px-2 py-2 text-gray-600">
                            {c.tareaId ? (c.mailError ? 'Creada, falló el mail' : 'Enviada') : 'Sin tarea (nada a preparar)'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <form className="flex items-center gap-2 mb-2" onSubmit={e => { e.preventDefault(); void cargar(q) }}>
                <h4 className="text-xs font-semibold text-gray-600">Recorrido por pedido</h4>
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar pedido (GM-…)" aria-label="Buscar pedido" className="ml-auto border border-gray-300 rounded-lg px-2 py-1 text-xs" />
                <button type="submit" className="px-3 py-1 text-xs font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">Buscar</button>
              </form>
              {datos.pedidos.length === 0 ? (
                <p className="text-sm text-gray-400">Sin pedidos registrados.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-gray-500 border-b border-gray-200">
                        {['Pedido', 'Depósito', 'Productos', 'Pagado', 'En la lista desde', 'Tracking generado', 'Retirado', 'Entregado', 'Estado'].map(h => (
                          <th key={h} className="px-2 py-2 font-medium whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {datos.pedidos.map(p => (
                        <tr key={p.groupId} className="border-b border-gray-100 align-top">
                          <td className="px-2 py-2 font-medium text-gray-800 whitespace-nowrap">{p.orderNumber}</td>
                          <td className="px-2 py-2">{LABEL_DEPOSITO[p.deposito]}</td>
                          <td className="px-2 py-2 text-gray-600 max-w-md">{p.productos || '—'}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{fecha(p.pagadoAt)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{dia(p.primerCorte)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{fecha(p.trackingAt)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{fecha(p.despachadoAt)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{fecha(p.entregadoAt)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{LABEL_ESTADO[p.estado as EstadoLocal] ?? p.estado}</td>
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
