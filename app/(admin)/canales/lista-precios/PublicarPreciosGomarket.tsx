'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  previewPreciosGomarket,
  aplicarPreciosGomarket,
  type PreviewGomarket,
} from '@/lib/actions/publicar-precios-gomarket'

// Publicar precios en GOmarket: prueba → tildes → publicar. Mismo flujo que
// PublicarPrecios (GOcelular). Los productos que usan el múltiplo general
// arrancan destildados: nadie les fijó un margen a propósito.

const peso = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

type Preview = Required<Pick<PreviewGomarket, 'batchReference' | 'diff' | 'excluidas' | 'probados'>> & Pick<PreviewGomarket, 'pruebaOk' | 'mensaje' | 'requestId'>

const SIN_RESPUESTA = 'Se cortó la conexión con 360.'

export default function PublicarPreciosGomarket() {
  const router = useRouter()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [hecho, setHecho] = useState<string | null>(null)
  const [reintento, setReintento] = useState(false)
  const [cargando, startTransition] = useTransition()

  const probar = (skus?: string[]) => {
    setError(null)
    setHecho(null)
    setReintento(false)
    startTransition(async () => {
      let r: PreviewGomarket
      try {
        r = await previewPreciosGomarket(skus)
      } catch {
        r = { error: `${SIN_RESPUESTA} Probá de nuevo.` }
      }
      if (r.error || !r.diff || !r.batchReference) {
        setError(r.error ?? 'La prueba no devolvió productos')
        if (!skus) setPreview(null)
        return
      }
      const probados = new Set(r.probados ?? [])
      setPreview({ batchReference: r.batchReference, diff: r.diff, excluidas: r.excluidas ?? [], probados: r.probados ?? [], pruebaOk: r.pruebaOk, mensaje: r.mensaje, requestId: r.requestId })
      // Tildadas: lo probado y no observado. En la primera prueba, además, solo
      // lo que tiene múltiplo propio.
      setSeleccion(new Set(
        r.diff
          .filter(d => probados.has(d.sku) && d.estado?.ok !== false && (skus ? true : d.multiploPropio))
          .map(d => d.sku),
      ))
    })
  }

  const publicar = () => {
    if (!preview) return
    setError(null)
    startTransition(async () => {
      const elegidos = preview.diff.filter(d => seleccion.has(d.sku)).map(d => ({ sku: d.sku, nuevo: d.linea.new_price }))
      let r: Awaited<ReturnType<typeof aplicarPreciosGomarket>>
      try {
        r = await aplicarPreciosGomarket(preview.batchReference, elegidos)
      } catch {
        r = { ok: false, dudoso: true, mensaje: `${SIN_RESPUESTA} No sabemos si los precios se publicaron. Tocá "Probar lo tildado": los que ya no aparezcan con cambio, se publicaron.`, requestId: null, porSku: {} }
      }
      if (!r.ok) {
        setError(r.mensaje)
        setReintento(!r.dudoso)
        // Dudoso: hay que volver a probar antes de mandar nada más
        setPreview({ ...preview, pruebaOk: r.dudoso ? false : preview.pruebaOk, diff: preview.diff.map(d => ({ ...d, estado: r.porSku[d.sku] ?? d.estado })) })
        return
      }
      setHecho(r.mensaje)
      setPreview(null)
      router.refresh()
    })
  }

  const cerrar = () => { if (!cargando) { setPreview(null); setError(null) } }
  const toggle = (sku: string) => {
    const s = new Set(seleccion)
    if (s.has(sku)) s.delete(sku); else s.add(sku)
    setSeleccion(s)
  }

  const cambian = preview?.diff.filter(d => d.cambia) ?? []
  const iguales = preview ? preview.diff.length - cambian.length : 0
  const rechazadaTildada = !!preview && preview.diff.some(d => seleccion.has(d.sku) && d.estado?.ok === false)
  // Solo se publica lo que pasó la prueba: si se tildó algo que no fue probado
  // (o la prueba no salió bien), primero "Probar lo tildado"
  const sinProbar = !!preview && [...seleccion].some(sku => !preview.probados.includes(sku))
  const bloqueo = !preview ? null
    : rechazadaTildada ? 'Destildá los productos que GOmarket no aceptó'
      : sinProbar ? 'Tildaste productos que no pasaron por la prueba: tocá "Probar lo tildado"'
        : preview.pruebaOk !== true ? 'La prueba no salió bien: tocá "Probar lo tildado"'
          : null

  return (
    <>
      <button
        onClick={() => probar()}
        disabled={cargando}
        className="px-4 py-1.5 rounded-full text-sm font-medium bg-gray-900 text-white border border-gray-900 hover:bg-gray-700 disabled:opacity-50"
      >
        {cargando && !preview ? 'Consultando GOmarket…' : 'Publicar precios en tienda'}
      </button>

      {error && !preview && <span className="text-xs text-red-600">{error}</span>}
      {hecho && <span className="text-xs text-green-700 font-medium">✓ {hecho}</span>}

      {preview && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={cerrar}>
          <div className="bg-white rounded-2xl shadow-xl max-w-4xl w-full max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-gray-200">
              <h2 className="text-lg font-bold text-gray-900">Publicar precios en GOmarket</h2>
              <p className="text-xs text-gray-500">
                Tildá lo que quieras publicar. Es todo o nada: si GOmarket rechaza un producto, no cambia ninguno.
                Los que usan el múltiplo general arrancan destildados.
              </p>
            </div>

            <div className="overflow-y-auto px-6 py-3 flex-1">
              {cambian.length === 0 ? (
                <p className="text-sm text-gray-600 py-6 text-center">
                  Los {iguales} productos publicados ya tienen el precio de la lista. No hay nada para cambiar.
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-gray-500 border-b border-gray-200">
                      <th className="py-2"></th>
                      <th className="text-left py-2">Producto</th>
                      <th className="text-right py-2">Tienda hoy</th>
                      <th className="text-right py-2">Nuevo</th>
                      <th className="text-right py-2">Cambio</th>
                      <th className="text-right py-2">Cuota (÷9)</th>
                      <th className="text-left py-2 pl-3">Avisos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {cambian.map(d => (
                      <tr key={d.sku} className={d.estado?.ok === false ? 'bg-red-50' : ''}>
                        <td className="py-1.5 pr-2">
                          <input
                            type="checkbox"
                            aria-label={`Publicar ${d.nombre}`}
                            checked={seleccion.has(d.sku)}
                            onChange={() => toggle(d.sku)}
                            disabled={cargando}
                          />
                        </td>
                        <td className="py-1.5">
                          <div className="text-gray-900">{d.nombre}</div>
                          <div className="text-[10px] text-gray-400">
                            <span className="font-mono">{d.sku}</span>
                            {!d.multiploPropio && (
                              <span className="ml-2 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">múltiplo general</span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-gray-600">{peso(d.actual)}</td>
                        <td className="py-1.5 text-right tabular-nums font-semibold text-gray-900">{peso(d.nuevo)}</td>
                        <td className={`py-1.5 text-right tabular-nums ${d.deltaPct < 0 ? 'text-red-600' : d.deltaPct > 0 ? 'text-green-700' : 'text-gray-500'}`}>
                          {d.deltaPct > 0 ? '+' : ''}{d.deltaPct.toLocaleString('es-AR')}%
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-gray-600">{peso(d.cuota)}</td>
                        <td className="py-1.5 pl-3 text-xs">
                          {d.estado?.ok === false && <span className="text-red-700 font-medium">{d.estado.texto}</span>}
                          {d.avisos.length > 0 && <span className="text-amber-700"> {d.avisos.join(', ')}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="text-xs text-gray-400 mt-3 space-y-1">
                {cambian.length > 0 && iguales > 0 && <p>{iguales} productos ya tienen el precio de la lista y no se tocan.</p>}
                {preview.excluidas.length > 0 && (
                  <details>
                    <summary className="cursor-pointer">
                      {preview.excluidas.length} productos de la lista no se pueden publicar (sin costo, sin publicación en GOmarket o con un cambio mayor a 50%)
                    </summary>
                    <p className="mt-1">{preview.excluidas.map(e => `${e.nombre} (${e.motivo})`).join(' · ')}</p>
                  </details>
                )}
                {cambian.length > 0 && (
                  <p>
                    Prueba {preview.batchReference}
                    {preview.requestId ? ` · GOmarket ${preview.requestId}` : ''}
                    {preview.pruebaOk ? ' · aceptada' : ' · no aceptada'}
                  </p>
                )}
              </div>
              {preview.pruebaOk === false && preview.mensaje && !error && <p className="text-sm text-red-600 mt-3">{preview.mensaje}</p>}
              {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
              {!error && bloqueo && seleccion.size > 0 && !(preview.pruebaOk === false && preview.mensaje) && <p className="text-sm text-amber-700 mt-3">{bloqueo}.</p>}
            </div>

            <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-end gap-3">
              <button onClick={cerrar} disabled={cargando} className="px-4 py-1.5 rounded-full text-sm text-gray-600 border border-gray-300 hover:border-gray-400 disabled:opacity-50">
                Cerrar
              </button>
              {cambian.length > 0 && (
                <button
                  onClick={() => probar([...seleccion])}
                  disabled={cargando || seleccion.size === 0}
                  className="px-4 py-1.5 rounded-full text-sm text-gray-700 border border-gray-300 hover:border-gray-400 disabled:opacity-50"
                  title="Vuelve a leer los precios de GOmarket y prueba solo lo tildado"
                >
                  Probar lo tildado
                </button>
              )}
              {cambian.length > 0 && (
                <button
                  onClick={publicar}
                  disabled={cargando || seleccion.size === 0 || bloqueo !== null}
                  className="px-4 py-1.5 rounded-full text-sm font-medium bg-violet-700 text-white hover:bg-violet-800 disabled:opacity-50"
                  title={bloqueo ?? undefined}
                >
                  {cargando ? 'Enviando…' : `${reintento ? 'Reintentar' : 'Publicar'} ${seleccion.size} ${seleccion.size === 1 ? 'precio' : 'precios'}`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
