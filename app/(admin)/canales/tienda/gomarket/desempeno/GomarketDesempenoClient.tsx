'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { fetchDesempenoGomarket } from '@/lib/actions/gomarket-desempeno'
import type { DesempenoGomarket } from '@/lib/gomarket-desempeno'
import { PRESETS } from '../../periodos'

// Desempeño de GOmarket. A diferencia del de GOcelular no arranca en las
// visitas (GOmarket no las registra): arranca en los pedidos iniciados.

const fmt = (n: number) => n.toLocaleString('es-AR')
const fmtPesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')
const fmtPct = (n: number) => n.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%'
const fmtDia = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

function Flecha({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 py-0.5">
      <svg className="w-3 h-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
      <span className="text-[11px] text-gray-500">{children}</span>
    </div>
  )
}

export default function GomarketDesempenoClient({ data: inicial, error: errorInicial, desde: initDesde, hasta: initHasta }: {
  data: DesempenoGomarket; error: string | null; desde: string; hasta: string
}) {
  const [data, setData] = useState(inicial)
  const [error, setError] = useState(errorInicial)
  const [desde, setDesde] = useState(initDesde)
  const [hasta, setHasta] = useState(initHasta)
  const [activePreset, setActivePreset] = useState<number | null>(0)
  const [isPending, startTransition] = useTransition()

  function reload(d: string, h: string, presetIdx: number | null) {
    setDesde(d); setHasta(h); setActivePreset(presetIdx)
    startTransition(async () => {
      try {
        const r = await fetchDesempenoGomarket(d, h)
        // Si falla se conservan los números anteriores, con el aviso arriba
        if (r.ok) { setData(r.data); setError(null) } else setError(r.error)
      } catch {
        setError('Se cortó la conexión. Probá de nuevo.')
      }
    })
  }

  const { totales: t, dias, productos } = data
  const maxUnidades = productos.length > 0 ? productos[0].unidades : 1
  const estados = [
    { label: 'En espera de despacho', n: t.enEspera, clase: 'text-amber-700', ayuda: 'Pagados, en las horas de espera antes de pasar a preparación' },
    { label: 'En preparación o en viaje', n: t.enCurso, clase: 'text-blue-700', ayuda: 'Ya tomados para despachar, todavía sin entregar' },
    { label: 'Entregados', n: t.entregados, clase: 'text-emerald-700', ayuda: 'Entrega completa' },
    { label: 'Requieren atención', n: t.atencion, clase: 'text-red-600', ayuda: 'Pedidos que GOmarket marcó para revisar (demoras de picking, de envío, arrepentimientos en curso)' },
    { label: 'Anulados después de pagar', n: t.anulados, clase: 'text-gray-500', ayuda: 'Arrepentimientos y anulaciones: no cuentan en la facturación' },
  ]

  return (
    <div className={`p-4 md:p-8 max-w-7xl mx-auto space-y-6 ${isPending ? 'opacity-50 pointer-events-none' : ''}`} aria-busy={isPending}>
      <div>
        <div className="flex items-center gap-3 mb-1">
          <Link href="/canales/tienda/gomarket" className="text-gray-400 hover:text-gray-600 text-sm">← Tienda GOmarket</Link>
          <span className="text-gray-300 text-sm">/</span>
          <Link href="/canales" className="text-gray-400 hover:text-gray-600 text-sm">← Canales</Link>
        </div>
        <h1 className="text-2xl font-bold text-gray-900">Desempeño · GOmarket</h1>
        <p className="text-sm text-gray-500 mt-1">Pedidos iniciados en el período. GOmarket no registra visitas ni el origen del cliente, por eso no hay apertura por canal.</p>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {PRESETS.map((p, i) => (
            <button key={i} onClick={() => reload(p.desde(), p.hasta(), i)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${activePreset === i ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {p.label}
            </button>
          ))}
          <span className="text-gray-300">|</span>
          <input type="date" aria-label="Desde" value={desde} onChange={e => { setDesde(e.target.value); setActivePreset(null) }}
            className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg" />
          <span className="text-xs text-gray-400">a</span>
          <input type="date" aria-label="Hasta" value={hasta} onChange={e => { setHasta(e.target.value); setActivePreset(null) }}
            className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg" />
          <button onClick={() => { if (desde && hasta) reload(desde, hasta, null) }}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${activePreset === null ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            Aplicar
          </button>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 px-5 py-5">
          <h2 className="text-sm font-semibold text-gray-700 mb-6">Embudo de pedidos</h2>
          <div className="flex flex-col items-center gap-1">
            <div className="w-full bg-blue-100 rounded-t-xl h-14 flex items-center justify-center">
              <span className="text-lg font-bold text-blue-800 font-mono">{fmt(t.iniciados)}</span>
              <span className="text-xs text-blue-600 ml-2">pedidos iniciados</span>
            </div>
            <Flecha>{t.clientes > 0 ? `${(t.iniciados / t.clientes).toLocaleString('es-AR', { maximumFractionDigits: 1 })} pedidos iniciados por cliente` : 'sin clientes'}</Flecha>
            <div className="w-[85%] bg-indigo-100 h-14 flex items-center justify-center">
              <span className="text-lg font-bold text-indigo-800 font-mono">{fmt(t.clientes)}</span>
              <span className="text-xs text-indigo-600 ml-2">clientes que iniciaron un pedido</span>
            </div>
            <Flecha>{fmtPct(t.convClientePago)} de los clientes paga</Flecha>
            <div className="w-[65%] bg-amber-100 h-14 flex items-center justify-center">
              <span className="text-lg font-bold text-amber-800 font-mono">{fmt(t.pagados)}</span>
              <span className="text-xs text-amber-600 ml-2">pedidos pagados</span>
            </div>
            <Flecha>
              {fmtPct(t.pctEntregados)} ya entregados
              {t.anulados > 0 && <span className="text-red-400"> · {fmt(t.anulados)} anulados</span>}
            </Flecha>
            <div className="w-[40%] bg-emerald-100 rounded-b-xl h-14 flex items-center justify-center">
              <span className="text-lg font-bold text-emerald-800 font-mono">{fmt(t.entregados)}</span>
              <span className="text-xs text-emerald-600 ml-2">entregados</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-gray-100 text-center">
            <span className="text-xs text-gray-500">Pedidos iniciados que se pagan: </span>
            <span className="text-sm font-bold text-gray-900">{fmtPct(t.convIniciadoPagado)}</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 px-5 py-5 flex flex-col">
          <h2 className="text-sm font-semibold text-gray-700 mb-5">Facturación</h2>
          <div className="space-y-4">
            <div>
              <p className="text-xs text-gray-500 mb-1">Pedidos pagados, sin los anulados</p>
              <p className="text-3xl font-bold text-emerald-600 font-mono">{fmtPesos(t.facturacion)}</p>
              <p className="text-xs text-gray-400 mt-1">{fmt(t.vigentes)} {t.vigentes === 1 ? 'venta' : 'ventas'}</p>
            </div>
            <hr className="border-gray-100" />
            <div>
              <p className="text-xs text-gray-500 mb-1">Ticket promedio</p>
              <p className="text-2xl font-bold text-gray-900 font-mono">{t.vigentes > 0 ? fmtPesos(t.ticket) : '—'}</p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-gray-100">
            <p className="text-xs font-semibold text-gray-600 mb-2">Cómo están los pagados</p>
            <ul className="space-y-1.5">
              {estados.map(e => (
                <li key={e.label} className="flex items-center justify-between text-xs" title={e.ayuda}>
                  <span className="text-gray-600">{e.label}</span>
                  <span className={`font-mono font-semibold ${e.n > 0 ? e.clase : 'text-gray-300'}`}>{fmt(e.n)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200">
        <div className="px-5 py-4 border-b border-gray-100">
          <h2 className="text-sm font-semibold text-gray-700">Por día</h2>
        </div>
        {dias.length === 0 ? (
          <p className="px-5 py-8 text-sm text-gray-500 text-center">No hay pedidos en este período.</p>
        ) : (
          <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-gray-100 text-left">
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500">Día</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Iniciados</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Pagados</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Se pagan</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Anulados</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Entregados</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-500 text-right">Facturación</th>
                </tr>
              </thead>
              <tbody>
                {dias.map(d => (
                  <tr key={d.fecha} className="border-b border-gray-50 hover:bg-gray-50">
                    <td className="px-4 py-2.5 text-sm text-gray-900 capitalize">{fmtDia(d.fecha)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmt(d.iniciados)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-emerald-600">{fmt(d.pagados)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-gray-600">{d.iniciados > 0 ? fmtPct((d.pagados / d.iniciados) * 100) : '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-red-500">{d.anulados > 0 ? fmt(d.anulados) : '-'}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{d.entregados > 0 ? fmt(d.entregados) : '-'}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmtPesos(d.facturacion)}</td>
                  </tr>
                ))}
              </tbody>
              {dias.length > 1 && (
                <tfoot className="sticky bottom-0">
                  <tr className="bg-gray-50 font-semibold">
                    <td className="px-4 py-2.5 text-sm text-gray-700">Total</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmt(t.iniciados)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-emerald-600">{fmt(t.pagados)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmtPct(t.convIniciadoPagado)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-red-500">{t.anulados > 0 ? fmt(t.anulados) : '-'}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmt(t.entregados)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{fmtPesos(t.facturacion)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      {productos.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 px-5 py-5">
          <h2 className="text-sm font-semibold text-gray-700 mb-1">Productos más vendidos</h2>
          <p className="text-xs text-gray-400 mb-4">Unidades de pedidos pagados, sin los anulados</p>
          <div className="space-y-2.5">
            {productos.map(p => (
              <div key={p.sku} className="flex items-center gap-3">
                <span className="text-xs text-gray-700 w-56 shrink-0 truncate" title={`${p.nombre} · ${p.sku}`}>{p.nombre}</span>
                <div className="flex-1 relative">
                  <div className="bg-violet-100 rounded h-7 flex items-center px-2" style={{ width: `${Math.max((p.unidades / maxUnidades) * 100, 8)}%` }}>
                    <span className="text-xs font-bold text-violet-800 font-mono whitespace-nowrap">{fmt(p.unidades)}</span>
                  </div>
                </div>
                <span className="text-xs text-gray-500 font-mono shrink-0 w-28 text-right">{fmtPesos(p.monto)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
