'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { crearConteo, type ConteoResumen } from '@/lib/actions/conteo-inventario'
import type { Planilla } from '@/lib/conteo-inventario'

const LABEL: Record<Planilla, string> = { andreani: 'Andreani', locales: 'Depósitos locales (Go y Genesio)' }
const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function ListaConteos({ conteos }: { conteos: ConteoResumen[] }) {
  const router = useRouter()
  const [creando, setCreando] = useState<Planilla | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function crear(planilla: Planilla) {
    setCreando(planilla); setErr(null)
    const r = await crearConteo(planilla).catch(() => ({ error: 'No se pudo crear el conteo, reintentá' }))
    setCreando(null)
    if ('error' in r) { setErr(r.error); return }
    router.push(`/inventario/conteo?id=${r.id}`)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['andreani', 'locales'] as const).map(p => (
          <button key={p} onClick={() => crear(p)} disabled={creando !== null}
            className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg px-4 py-2.5 disabled:opacity-50">
            {creando === p ? 'Leyendo el stock…' : `Nuevo conteo · ${LABEL[p]}`}
          </button>
        ))}
      </div>
      {err && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</p>}

      {conteos.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">
          Todavía no hay conteos. Creá uno y pasale el link a quienes van a contar.
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2">Planilla</th>
                <th className="text-left px-4 py-2">Foto del stock</th>
                <th className="text-left px-4 py-2">Estado</th>
                <th className="text-right px-4 py-2">Avance</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {conteos.map(c => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium text-gray-900">{LABEL[c.planilla]}</td>
                  <td className="px-4 py-3 text-gray-600">{fecha(c.fotoAt)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${c.estado === 'abierto' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-700'}`}>
                      {c.estado === 'abierto' ? 'Abierto' : `Cerrado${c.cerradoAt ? ` · ${fecha(c.cerradoAt)}` : ''}`}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-gray-700">{c.filasContadas} de {c.filas} filas</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/inventario/conteo?id=${c.id}`} className="text-emerald-700 font-medium hover:underline">Abrir</Link>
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
