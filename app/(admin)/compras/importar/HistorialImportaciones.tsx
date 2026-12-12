'use client'

import { useEffect, useId, useState } from 'react'
import { getAltasPendientes, getHistorialImportaciones, type ImportacionHistorial } from '@/lib/actions/compras-import'
import { filasPlanillaAltas, textoPendientesGomarket } from '@/lib/compras-import/confirmacion'

function fechaHora(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('es-AR', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
}

const ESTADO: Record<string, { texto: string; cls: string }> = {
  aplicada: { texto: 'Aplicada', cls: 'bg-emerald-100 text-emerald-800' },
  previsualizada: { texto: 'Sin terminar', cls: 'bg-amber-100 text-amber-800' },
  anulada: { texto: 'Anulada', cls: 'bg-gray-100 text-gray-600' },
}

const n = (x: unknown) => (typeof x === 'number' ? x.toLocaleString('es-AR') : '—')

/** Historial de importaciones del proveedor (5.9) y planilla "Descargar altas pendientes" (5.4, sin envío automático). */
export default function HistorialImportaciones({ proveedorId, proveedorNombre, recarga }: { proveedorId: string; proveedorNombre: string; recarga: number }) {
  const id = useId()
  const [importaciones, setImportaciones] = useState<ImportacionHistorial[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [descargando, setDescargando] = useState(false)
  const [avisoDescarga, setAvisoDescarga] = useState<string | null>(null)
  const [pendientesGomarket, setPendientesGomarket] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    setError(null)
    getHistorialImportaciones(proveedorId)
      .then(r => {
        if (!vigente) return
        if ('error' in r) setError(r.error)
        else setImportaciones(r.importaciones)
      })
      .catch(() => vigente && setError('No se pudo leer el historial de importaciones'))
    // Aviso, no freno: si no se puede leer, simplemente no se muestra
    getAltasPendientes()
      .then(r => { if (vigente) setPendientesGomarket('error' in r ? null : textoPendientesGomarket(r.altas)) })
      .catch(() => {})
    return () => { vigente = false }
  }, [proveedorId, recarga])

  async function descargar() {
    setDescargando(true)
    setAvisoDescarga(null)
    try {
      const r = await getAltasPendientes()
      if ('error' in r) { setAvisoDescarga(r.error); return }
      if (r.altas.length === 0) { setAvisoDescarga('No hay altas pendientes.'); return }
      const XLSX = await import('xlsx')
      const hoja = XLSX.utils.aoa_to_sheet(filasPlanillaAltas(r.altas))
      const libro = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(libro, hoja, 'Altas pendientes')
      XLSX.writeFile(libro, `altas-pendientes-${new Date().toISOString().slice(0, 10)}.xlsx`)
    } catch {
      setAvisoDescarga('No se pudo armar la planilla. Probá de nuevo.')
    } finally {
      setDescargando(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-titulo`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 id={`${id}-titulo`} className="text-lg font-semibold text-gray-900">Historial de importaciones</h2>
          <p className="text-xs text-gray-500">Listas de {proveedorNombre || 'este proveedor'} confirmadas, de la más reciente a la más vieja.</p>
        </div>
        <div className="text-right">
          <button
            type="button"
            onClick={descargar}
            disabled={descargando}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-800 text-white hover:bg-gray-900 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
          >
            {descargando ? 'Armando la planilla…' : 'Descargar altas pendientes'}
          </button>
          <p className="text-xs text-gray-400 mt-1 max-w-xs">Excel con los SKU a cargar en GoCelular y GoMarket (de todos los proveedores).</p>
          {pendientesGomarket && <p className="text-xs font-medium text-amber-800 mt-1">{pendientesGomarket}: ya están en 360 y se pueden pedir.</p>}
          {avisoDescarga && <p className="text-xs text-amber-800 mt-1" aria-live="polite">{avisoDescarga}</p>}
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      ) : importaciones === null ? (
        <p className="text-sm text-gray-400" aria-live="polite">Cargando…</p>
      ) : importaciones.length === 0 ? (
        <p className="text-sm text-gray-500">Todavía no se confirmó ninguna lista de este proveedor.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Importaciones del proveedor con fecha, usuario, archivo, estado y contadores</caption>
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left">
                <th scope="col" className="px-3 py-2 font-medium text-gray-600">Fecha</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600">Usuario</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600">Archivo</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600">Estado</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600 text-right">Filas</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600 text-right">Nuevos · cambiados · sin cambios · error</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600 text-right">Productos creados</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600 text-right">Altas pendientes</th>
                <th scope="col" className="px-3 py-2 font-medium text-gray-600 text-right">Unidades</th>
              </tr>
            </thead>
            <tbody>
              {importaciones.map(i => {
                const c = i.contadores
                const e = ESTADO[i.estado] ?? { texto: i.estado, cls: 'bg-gray-100 text-gray-600' }
                return (
                  <tr key={i.id} className="border-b border-gray-50">
                    <td className="px-3 py-2 whitespace-nowrap text-gray-700">{fechaHora(i.aplicada_at ?? i.created_at)}</td>
                    <td className="px-3 py-2 text-gray-600 break-all">{i.usuario ?? '—'}</td>
                    <td className="px-3 py-2 text-gray-600 break-words max-w-[16rem]">{i.archivo_nombre ?? '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${e.cls}`}>{e.texto}</span>
                      {i.estado === 'previsualizada' && (
                        <span className="block text-xs text-amber-800 mt-0.5">Volvé a confirmar la misma lista para completarla</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{n(c.filas)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{n(c.nuevo)} · {n(c.cambiado)} · {n(c.sin_cambios)} · {n(c.error)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{n(c.productos_nuevos)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{n(c.altas_pendientes)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{n(c.unidades)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
