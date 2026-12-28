'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatearMoneda } from '@/lib/utils'
import { textoEstado } from '@/lib/comprobantes/vista'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'
import { getComprobantesDePedidos, resolverComprobante } from '@/lib/actions/comprobantes'
import { getFacturaPedidoUrl } from '@/lib/actions/compras'

const TIPOS = [
  { valor: 'factura', texto: 'Factura' },
  { valor: 'proforma', texto: 'Proforma' },
  { valor: 'nota_credito', texto: 'Nota de crédito' },
  { valor: 'otro', texto: 'Otro' },
]

function fmtFecha(iso: string | null) {
  if (!iso) return 'sin fecha'
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

function Fila({ c, proformas, onResuelto }: { c: ComprobanteVista; proformas: ComprobanteVista[]; onResuelto: () => void }) {
  const [tipo, setTipo] = useState(c.tipo ?? 'factura')
  const [fecha, setFecha] = useState(c.fecha_documento ?? '')
  const [total, setTotal] = useState(c.total != null ? String(c.total) : '')
  const [proformaId, setProformaId] = useState(proformas[0]?.id ?? '')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Solo se manda lo que la persona completó; el resto lo valida el servidor.
  function correccion() {
    const x: { tipo?: string; fecha_documento?: string; total?: number } = {}
    if (tipo) x.tipo = tipo
    if (fecha) x.fecha_documento = fecha
    if (total) x.total = Number(total)
    return x
  }

  async function resolver(accion: 'generar' | 'atar' | 'sin_egreso') {
    setOcupado(true)
    setError(null)
    try {
      const res = await resolverComprobante(c.id, {
        accion,
        ...(accion === 'atar' ? { proformaId } : {}),
        ...(accion !== 'sin_egreso' ? { correccion: correccion() as never } : {}),
      })
      if ('error' in res) setError(res.error)
      else onResuelto()
    } catch {
      setError('No se pudo resolver — reintentá')
    } finally {
      setOcupado(false)
    }
  }

  async function abrir() {
    setError(null)
    try {
      const res = await getFacturaPedidoUrl(c.pedido_id, c.factura_path)
      if ('url' in res && res.url) window.open(res.url, '_blank')
      else setError('error' in res && res.error ? res.error : 'No se pudo abrir el archivo')
    } catch {
      setError('No se pudo abrir el archivo')
    }
  }

  const id = `comp-${c.id}`
  const campo = 'px-2 py-1.5 border border-gray-300 rounded-lg text-sm w-full'
  return (
    <li className="p-4 space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="font-semibold text-gray-900">{c.pedido_id}</span>
        <span className="text-gray-600">{c.proveedorNombre}</span>
        <span className="text-gray-500">
          {TIPOS.find((t) => t.valor === c.tipo)?.texto ?? 'Comprobante'}{c.numero ? ` ${c.numero}` : ''} · {fmtFecha(c.fecha_documento)} · {c.total != null ? formatearMoneda(c.total) : 'sin importe'}
        </span>
        <button type="button" onClick={abrir} className="text-xs text-magenta-600 hover:underline">Abrir archivo</button>
      </div>
      <p className="text-sm text-amber-800">{textoEstado(c)}</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor={`${id}-tipo`} className="block text-xs font-medium text-gray-600 mb-1">Tipo</label>
          <select id={`${id}-tipo`} value={tipo} onChange={(e) => setTipo(e.target.value)} className={campo}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-fecha`} className="block text-xs font-medium text-gray-600 mb-1">Fecha</label>
          <input id={`${id}-fecha`} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={campo} />
        </div>
        <div>
          <label htmlFor={`${id}-total`} className="block text-xs font-medium text-gray-600 mb-1">Importe</label>
          <input id={`${id}-total`} type="number" min="0" step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} className={campo} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={ocupado} onClick={() => resolver('generar')} className="px-4 py-2 bg-magenta-600 text-white text-sm font-semibold rounded-lg hover:bg-magenta-700 disabled:opacity-50 transition-colors">
          Cargar egreso
        </button>
        {proformas.length > 0 && (
          <>
            {proformas.length > 1 && (
              <select aria-label="Proforma a la que atar" value={proformaId} onChange={(e) => setProformaId(e.target.value)} className="px-2 py-2 border border-gray-300 rounded-lg text-sm">
                {proformas.map((p) => (
                  <option key={p.id} value={p.id}>{p.numero ?? 'Proforma'} · {fmtFecha(p.fecha_documento)}{p.total != null ? ` · ${formatearMoneda(p.total)}` : ''}</option>
                ))}
              </select>
            )}
            <button type="button" disabled={ocupado || !proformaId} onClick={() => resolver('atar')} className="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors">
              Atar a proforma
            </button>
          </>
        )}
        <button type="button" disabled={ocupado} onClick={() => resolver('sin_egreso')} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 disabled:opacity-50 transition-colors">
          Sin egreso
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </li>
  )
}

export default function ComprobantesParaRevisar({ comprobantes }: { comprobantes: ComprobanteVista[] }) {
  const router = useRouter()
  const [abierto, setAbierto] = useState(false)
  const [proformas, setProformas] = useState<ComprobanteVista[] | null>(null)

  if (comprobantes.length === 0) return null

  // Las proformas con egreso no vienen en la lista: se piden al desplegar.
  async function alternar() {
    const abrir = !abierto
    setAbierto(abrir)
    if (abrir && proformas === null) {
      try {
        const ids = Array.from(new Set(comprobantes.map((c) => c.pedido_id)))
        const todos = await getComprobantesDePedidos(ids)
        setProformas(todos.filter((c) => c.tipo === 'proforma' && c.estado === 'con_egreso'))
      } catch {
        setProformas([])
      }
    }
  }

  const n = comprobantes.length
  return (
    <div className="mb-6 bg-amber-50 border border-amber-200 rounded-lg">
      <button type="button" onClick={alternar} aria-expanded={abierto} className="w-full flex items-center justify-between px-4 py-3 text-sm font-medium text-amber-900">
        <span>{n === 1 ? '1 comprobante para revisar' : `${n} comprobantes para revisar`}</span>
        <span aria-hidden>{abierto ? '▲' : '▼'}</span>
      </button>
      {abierto && (
        <ul className="bg-white border-t border-amber-200 divide-y divide-gray-100 rounded-b-lg">
          {comprobantes.map((c) => (
            <Fila key={c.id} c={c} proformas={(proformas ?? []).filter((p) => p.pedido_id === c.pedido_id)} onResuelto={() => router.refresh()} />
          ))}
        </ul>
      )}
    </div>
  )
}
