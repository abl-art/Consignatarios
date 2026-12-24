'use client'

// Pestaña Warehouses locales: pedidos de GoMarket que salen del «Depósito
// local», separados por depósito físico (Go o Genesio) y por estado. Los
// estados salen solos de GoMarket (sin tracking = a preparar). Solo lectura.
// Muestra el nombre del cliente: no loguear.

import { useMemo, useState } from 'react'
import {
  ESTADOS_VISIBLES, LABEL_DEPOSITO, LABEL_ESTADO, contarLocales, filtrarLocales, textoParaCopiar,
  type EstadoVisible, type FiltroDeposito, type PedidoLocal,
} from '@/lib/despachos-locales'

const AR = 'America/Argentina/Buenos_Aires'
const DEPOSITOS: { id: FiltroDeposito; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'go', label: 'Go' },
  { id: 'genesio', label: 'Genesio' },
]
const AYUDA: Record<EstadoVisible, string> = {
  a_preparar: 'Sin tracking y ya liberados: hay que generarles la etiqueta. Los de Genesio, mandársela a Genesio.',
  en_espera: 'Todavía dentro de las 15 hs de espera por arrepentimiento, con la espera vencida sin liberar (revisar stock), o con un arrepentimiento del cliente sin resolver.',
  preparado: 'Tienen tracking y Andreani todavía no los retiró: es lo que cada depósito tiene que despachar.',
  despachado: 'Retirados por Andreani en los últimos 30 días.',
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit' })
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const hace = (dias: number) => (dias === 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`)

function chip(activo: boolean): string {
  return `px-3 py-1 text-xs font-medium rounded-full transition-colors ${activo ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`
}

function detalleEstado(p: PedidoLocal): string {
  if (p.motivoEspera === 'arrepentimiento') return 'arrepentimiento pendiente: no preparar'
  if (p.estado === 'en_espera') return p.liberaAt ? `se libera ${fechaHora(p.liberaAt)}` : `espera vencida · ${hace(p.diasEnEstado)}`
  return hace(p.diasEnEstado)
}

export default function LocalesTable({ pedidos, error, ahoraISO }: { pedidos: PedidoLocal[]; error: string | null; ahoraISO: string }) {
  const [deposito, setDeposito] = useState<FiltroDeposito>('todos')
  const [estado, setEstado] = useState<EstadoVisible>('a_preparar')
  const [copiado, setCopiado] = useState(false)

  const conteo = useMemo(() => contarLocales(pedidos, ahoraISO), [pedidos, ahoraISO])
  const filas = useMemo(() => filtrarLocales(pedidos, { deposito, estado }, ahoraISO), [pedidos, deposito, estado, ahoraISO])

  async function copiar() {
    try {
      await navigator.clipboard.writeText(textoParaCopiar(filas))
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2000)
    } catch {
      setCopiado(false)
    }
  }

  if (error) {
    return <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 md:p-6">
      <p className="text-sm text-gray-600 mb-4">
        Ventas de GoMarket que salen del depósito local. Va a <b>Genesio</b> todo producto comprado a Genesio Hogar en una nota ya informada a GoMarket; el resto sale del depósito de <b>Go</b>.
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-xs text-gray-500 w-16">Depósito</span>
        {DEPOSITOS.map(d => (
          <button key={d.id} type="button" aria-pressed={deposito === d.id} onClick={() => setDeposito(d.id)} className={chip(deposito === d.id)}>
            {d.label} <span className="tabular-nums font-semibold">{conteo[d.id][estado]}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-xs text-gray-500 w-16">Estado</span>
        {ESTADOS_VISIBLES.map(e => (
          <button key={e} type="button" aria-pressed={estado === e} onClick={() => setEstado(e)} className={chip(estado === e)}>
            {LABEL_ESTADO[e]} <span className="tabular-nums font-semibold">{conteo[deposito][e]}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={copiar}
          disabled={filas.length === 0}
          className="ml-auto px-3 py-1 text-xs font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40"
        >
          {copiado ? 'Copiado' : 'Copiar lista'}
        </button>
      </div>
      <p className="text-xs text-gray-500 mb-4">{AYUDA[estado]}</p>

      {filas.length === 0 ? (
        <p className="text-sm text-gray-400 py-6 text-center">Sin pedidos en este estado</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                {['Pedido', 'Pagado', 'Depósito', 'Cliente', 'Productos', 'Entrega', 'Tracking', 'Estado'].map(h => (
                  <th key={h} className="px-2 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map(p => (
                <tr key={p.groupId} className="border-b border-gray-100 align-top">
                  <td className="px-2 py-2 font-medium text-gray-800 whitespace-nowrap">{p.orderNumber}</td>
                  <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{fecha(p.pagadoAt)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className={`px-1.5 py-0.5 rounded-full border ${
                      p.deposito === 'genesio' ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : p.deposito === 'mixto' ? 'bg-purple-50 text-purple-700 border-purple-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                    }`}>{LABEL_DEPOSITO[p.deposito]}</span>
                  </td>
                  <td className="px-2 py-2 text-gray-700">{p.cliente}</td>
                  <td className="px-2 py-2 text-gray-600 max-w-md">
                    {p.deposito === 'mixto'
                      ? p.items.map((i, n) => <div key={n}>{i.cantidad}× {i.titulo}{i.sku ? ` (${i.sku})` : ''} — <b>{LABEL_DEPOSITO[i.deposito]}</b></div>)
                      : p.productos || '—'}
                  </td>
                  <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{p.entrega}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    {p.tracking ? (
                      <a href={`https://www.andreani.com/envio/${p.tracking}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline font-mono">{p.tracking}</a>
                    ) : <span className="text-gray-400">—</span>}
                  </td>
                  <td className="px-2 py-2 text-gray-600 whitespace-nowrap">
                    {detalleEstado(p)}
                    {p.arrepPendiente && p.estado !== 'en_espera' && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">Arrepentimiento pendiente</span>}
                    {p.estado === 'a_preparar' && p.primerCorte && <span className="text-gray-400"> · en la lista desde {p.primerCorte.slice(8, 10)}/{p.primerCorte.slice(5, 7)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
