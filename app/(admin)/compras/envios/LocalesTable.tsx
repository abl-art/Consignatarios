'use client'

// Pestaña Warehouses locales: pedidos de GoMarket que salen del «Depósito
// local», separados por depósito físico (Go o Genesio). Dos estados, que
// salen solos de GoMarket: a preparar (liberado, sin etiqueta) y preparado
// (con etiqueta). Lo que todavía no se liberó no se muestra. Solo lectura.
// Muestra el nombre del cliente: no loguear.

import EtiquetasGenesio from './EtiquetasGenesio'
import { useMemo, useState } from 'react'
import { LABEL_ORIGEN,
  ESTADOS_VISIBLES, LABEL_DEPOSITO, LABEL_ESTADO, contarLocales, filtrarLocales, resumenLocales, textoParaCopiar,
  type EstadoVisible, type FiltroDeposito, type PedidoLocal,
} from '@/lib/despachos-locales'

const AR = 'America/Argentina/Buenos_Aires'
const DEPOSITOS: { id: FiltroDeposito; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'go', label: 'Go' },
  { id: 'genesio', label: 'Genesio' },
]
const AYUDA: Record<EstadoVisible, string> = {
  a_preparar: 'Pedidos liberados y sin etiqueta: hay que generarla. Los de Genesio, mandársela a Genesio. El depósito de Go incluye las órdenes de GOcelular que se despachan desde ahí (columna Origen).',
  preparado: 'Pedidos con la etiqueta generada que todavía están en el depósito. Cuando Andreani los retira salen de esta lista y quedan en el historial.',
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { timeZone: AR, day: '2-digit', month: '2-digit' })
const hace = (dias: number) => (dias === 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`)

function chip(activo: boolean): string {
  return `px-3 py-1 text-xs font-medium rounded-full transition-colors ${activo ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`
}

function detalleEstado(p: PedidoLocal): string {
  return p.estado === 'preparado' ? `Pedido preparado · etiqueta del ${fecha(p.estadoDesde)}` : `A preparar · ${hace(p.diasEnEstado)}`
}

export default function LocalesTable({ pedidos, error, ahoraISO }: { pedidos: PedidoLocal[]; error: string | null; ahoraISO: string }) {
  const [deposito, setDeposito] = useState<FiltroDeposito>('todos')
  const [estado, setEstado] = useState<EstadoVisible>('a_preparar')
  const [copiado, setCopiado] = useState(false)

  const conteo = useMemo(() => contarLocales(pedidos), [pedidos])
  const resumen = useMemo(() => resumenLocales(pedidos, deposito, ahoraISO), [pedidos, deposito, ahoraISO])
  const filas = useMemo(() => filtrarLocales(pedidos, { deposito, estado }), [pedidos, deposito, estado])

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
        Pedidos de GoMarket y órdenes de GOcelular que salen del depósito local. Va a <b>Genesio</b> todo producto comprado a Genesio Hogar en una nota ya informada a GoMarket; el resto sale del depósito de <b>Go</b>.
      </p>

      <EtiquetasGenesio />

      <div role="group" aria-label="Resumen" className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        {([
          ['A preparar', resumen.a_preparar, 'sin etiqueta', 'text-amber-700'],
          ['Preparados', resumen.preparado, 'esperan a Andreani', 'text-blue-700'],
          ['Preparados por Genesio', resumen.preparado_genesio, 'ya tildados en su portal', 'text-teal-700'],
          ['En viaje', resumen.en_viaje, 'retirados, sin entregar', 'text-purple-700'],
          ['Entregados', resumen.entregado, 'últimos 30 días', 'text-green-700'],
        ] as const).map(([titulo, n, nota, color]) => (
          <div key={titulo} className="border border-gray-200 rounded-xl px-4 py-3">
            <p className="text-xs text-gray-500">{titulo}</p>
            <p className={`text-2xl font-semibold tabular-nums ${color}`}>{n}</p>
            <p className="text-[11px] text-gray-400">{nota}</p>
          </div>
        ))}
      </div>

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
        <p className="text-sm text-gray-400 py-6 text-center">{estado === 'a_preparar' ? 'No hay pedidos para preparar' : 'Sin pedidos preparados'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                {['Pedido', 'Origen', 'Pagado', 'Depósito', 'Cliente', 'Productos', 'Entrega', 'Tracking', 'Estado'].map(h => (
                  <th key={h} className="px-2 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map(p => (
                <tr key={p.groupId} className="border-b border-gray-100 align-top">
                  <td className="px-2 py-2 font-medium text-gray-800 whitespace-nowrap">{p.orderNumber}</td>
                  <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{LABEL_ORIGEN[p.origen]}</td>
                  <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{fecha(p.pagadoAt)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className={`px-1.5 py-0.5 rounded-full border ${
                      p.deposito === 'genesio' ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : p.deposito === 'mixto' ? 'bg-purple-50 text-purple-700 border-purple-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                    }`}>{LABEL_DEPOSITO[p.deposito]}</span>
                    {p.conflictoDeposito && (
                      <span title="Un SKU de este pedido está informado en notas de los dos depósitos. No se le muestra a Genesio hasta corregir el depósito en la nota de pedido." className="ml-1 px-1.5 py-0.5 rounded-full border bg-red-50 text-red-700 border-red-200">Depósito en duda</span>
                    )}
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
                    {p.estado === 'preparado' && p.preparadoGenesioAt && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded-full border bg-teal-50 text-teal-700 border-teal-200">Preparado por Genesio · {p.preparadoGenesioPor ?? 'operador'} · {fecha(p.preparadoGenesioAt)}</span>
                    )}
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
