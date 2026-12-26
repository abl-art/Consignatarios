'use client'

// Filtro por producto del portal de despacho: un desplegable con buscador,
// para que sirva igual con 5 productos que con 100.

import { useEffect, useRef, useState } from 'react'
import type { ProductoPortal } from '@/lib/despacho-genesio'

const cuantos = (x: { pedidos: number; unidades: number }) =>
  `${x.pedidos} ${x.pedidos === 1 ? 'pedido' : 'pedidos'}${x.unidades !== x.pedidos ? ` · ${x.unidades} unidades` : ''}`

export default function FiltroProducto({ productos, total, elegido, onElegir }: {
  productos: ProductoPortal[]; total: number; elegido: ProductoPortal | null; onElegir: (clave: string | null) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const caja = useRef<HTMLDivElement>(null)

  // Se cierra al tocar afuera
  useEffect(() => {
    if (!abierto) return
    const afuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false) }
    document.addEventListener('mousedown', afuera)
    return () => document.removeEventListener('mousedown', afuera)
  }, [abierto])

  const q = texto.trim().toLowerCase()
  const hallados = productos.filter(x => !q || (x.sku ?? '').toLowerCase().includes(q) || x.titulo.toLowerCase().includes(q))
  const elegir = (clave: string | null) => { onElegir(clave); setAbierto(false); setTexto('') }
  const opcion = (activa: boolean) => `w-full text-left px-3 py-2 text-sm rounded-lg ${activa ? 'bg-gray-900 text-white' : 'text-gray-800 hover:bg-gray-100'}`

  return (
    <div ref={caja} className="relative mb-3 flex items-center gap-2">
      <button type="button" aria-haspopup="listbox" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}
        className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 text-sm bg-white border border-gray-300 rounded-xl hover:bg-gray-50 text-left">
        <span className="text-gray-500 shrink-0">Producto:</span>
        <span className="truncate font-medium text-gray-900">
          {elegido ? <>{elegido.sku && <span className="font-mono">{elegido.sku} · </span>}{elegido.titulo}</> : 'Todos'}
        </span>
        <span className="shrink-0 text-xs text-gray-500">{elegido ? cuantos(elegido) : `${total} pedidos`}</span>
        <span aria-hidden="true" className="ml-auto shrink-0 text-gray-400">▾</span>
      </button>
      {elegido && (
        <button type="button" aria-label="Quitar el filtro de producto" onClick={() => elegir(null)}
          className="shrink-0 px-3 py-2.5 text-sm bg-white border border-gray-300 rounded-xl text-gray-600 hover:bg-gray-50">Ver todos</button>
      )}
      {abierto && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg p-2">
          <input type="search" autoFocus aria-label="Buscar producto" value={texto} onChange={e => setTexto(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setAbierto(false); setTexto('') } }}
            placeholder="Buscar por SKU o descripción"
            className="w-full mb-2 px-3 py-2 text-sm border border-gray-300 rounded-lg" />
          <ul role="listbox" aria-label="Productos" className="max-h-72 overflow-y-auto space-y-0.5">
            {!q && (
              <li><button type="button" role="option" aria-selected={!elegido} onClick={() => elegir(null)} className={opcion(!elegido)}>
                <span className="font-semibold">Todos</span> <span className="text-xs opacity-75">· {total} pedidos</span>
              </button></li>
            )}
            {hallados.map(x => (
              <li key={x.clave}><button type="button" role="option" aria-selected={elegido?.clave === x.clave} onClick={() => elegir(x.clave)} className={opcion(elegido?.clave === x.clave)}>
                {x.sku && <span className="font-mono font-semibold">{x.sku}</span>}{x.sku && ' · '}{x.titulo}
                <span className="block text-xs opacity-75">{cuantos(x)}</span>
              </button></li>
            ))}
          </ul>
          {hallados.length === 0 && <p className="px-3 py-3 text-sm text-gray-500">Ningún producto coincide con «{texto.trim()}».</p>}
        </div>
      )}
    </div>
  )
}
