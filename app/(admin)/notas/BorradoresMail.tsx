'use client'

import { useState } from 'react'
import { eliminarBorrador, liberarBorrador } from '@/lib/actions/mail-borradores'
import { sinExcepcion } from '@/lib/cola-guardado'
import type { BorradorResumen } from '@/lib/mail-borradores'

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Bocetos sin enviar y los que quedaron a medio enviar. */
export default function BorradoresMail({ borradores, cargando, onAbrir, onCambio, onVerEnviados }: {
  borradores: BorradorResumen[]
  cargando: boolean
  onAbrir: (id: string) => Promise<void>
  /** Cambió algo en la base: hay que volver a leer la lista. */
  onCambio: () => Promise<unknown>
  onVerEnviados: () => void
}) {
  const [armado, setArmado] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})

  async function ejecutar(id: string, accion: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>) {
    setOcupado(id)
    const r = await sinExcepcion(() => accion(id))
    setErrores(prev => ({ ...prev, [id]: r.ok ? '' : r.error }))
    setArmado(null)
    if (r.ok) await onCambio()
    setOcupado(null)
  }

  async function abrir(id: string) {
    setOcupado(id)
    await onAbrir(id)
    setOcupado(null)
  }

  // Dos toques para eliminar, como en Backlog
  function eliminar(id: string) {
    if (armado === id) void ejecutar(id, eliminarBorrador)
    else setArmado(id)
  }

  if (borradores.length === 0) {
    return (
      <p className="text-sm text-gray-500 py-10 text-center">
        {cargando ? 'Cargando borradores…' : 'No hay bocetos. Armá uno desde una nota con «Mandar mail».'}
      </p>
    )
  }

  return (
    <ul className="bg-white border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100">
      {borradores.map(b => (
        <li key={b.id} className={`px-4 py-3 ${b.estado === 'enviando' ? 'bg-amber-50' : ''}`}>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void abrir(b.id)}
              disabled={b.estado !== 'borrador' || ocupado !== null}
              className="flex-1 min-w-[180px] text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400"
            >
              <span className="block text-sm font-semibold text-gray-900 break-words">{b.asunto || '(sin asunto)'}</span>
              <span className="block text-xs text-gray-500 break-words">
                {b.para ? `Para: ${b.para}` : 'Falta el destinatario'}, {fechaHora(b.updatedAt)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => eliminar(b.id)}
              disabled={ocupado === b.id}
              className={`px-2 py-1 text-xs rounded disabled:opacity-50 ${
                armado === b.id ? 'bg-red-600 text-white' : 'bg-red-100 text-red-700 hover:bg-red-200'
              }`}
            >
              {armado === b.id ? '¿Eliminar?' : 'Eliminar'}
            </button>
          </div>
          {b.estado === 'enviando' && (
            <div className="mt-2 text-xs text-amber-900">
              <p className="mb-1.5">No sabemos si este mail salió. Revisá Enviados: si está ahí, eliminá el boceto; si no, volvelo a borrador.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={onVerEnviados} className="px-2 py-1 bg-white border border-amber-300 rounded hover:bg-amber-100">Ver Enviados</button>
                <button
                  type="button"
                  onClick={() => void ejecutar(b.id, liberarBorrador)}
                  disabled={ocupado === b.id}
                  className="px-2 py-1 bg-white border border-amber-300 rounded hover:bg-amber-100 disabled:opacity-50"
                >
                  No salió, volver a borrador
                </button>
              </div>
            </div>
          )}
          {errores[b.id] && <p role="alert" className="text-xs text-red-700 mt-2">{errores[b.id]}</p>}
        </li>
      ))}
    </ul>
  )
}
