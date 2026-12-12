'use client'

// Columna Categoría de la vista previa (paso 2a, diseño 4.2 y 5.5): semáforo
// de confianza y corrección en línea (plataforma → grupo o categoría de
// GoMarket). La corrección se guarda como regla para la próxima lista.

import { useId, useState } from 'react'
import { guardarCorreccionClasificacion } from '@/lib/actions/compras-import'
import {
  etiquetaDestino,
  palabraDistintiva,
  validarPatron,
  type CategoriaGomarket,
  type DestinoCorreccion,
  type Grupo,
} from '@/lib/compras-import/clasificacion'
import type { FilaVistaPrevia } from '@/lib/compras-import/vista-previa'
import type { Plataforma } from '@/lib/compras-import/tipos'

const SEMAFORO = {
  verde: { texto: 'Segura', punto: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  amarillo: { texto: 'Revisar', punto: 'bg-amber-400', pill: 'bg-amber-50 text-amber-900 border-amber-300' },
  rojo: { texto: 'Sin categoría', punto: 'bg-red-500', pill: 'bg-red-50 text-red-800 border-red-200' },
} as const

const selectCls = 'w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500'

export interface CorreccionGuardada {
  fila: number
  categoriaProveedor: string | null
  destino: DestinoCorreccion
  /** Patrón normalizado si además se creó una regla "todo lo que contenga…" (cambia otras filas) */
  patron: string | null
}

export default function CeldaCategoria({
  f,
  proveedorId,
  categorias,
  onGuardada,
}: {
  f: FilaVistaPrevia
  proveedorId: string
  categorias: CategoriaGomarket[]
  onGuardada: (c: CorreccionGuardada) => void
}) {
  const id = useId()
  const c = f.clasificacion
  const [editando, setEditando] = useState(false)
  const [plataforma, setPlataforma] = useState<Plataforma | ''>(c?.plataforma ?? '')
  const [grupo, setGrupo] = useState<Grupo | ''>(c?.grupo ?? '')
  const [categoriaId, setCategoriaId] = useState(c?.categoriaId ?? '')
  const [conPatron, setConPatron] = useState(false)
  // La regla por patrón solo se ofrece si hay una palabra sugerida que sirva (ej. no "tv")
  const [sugerida] = useState(() => palabraDistintiva(f.descripcion))
  const [palabra, setPalabra] = useState(sugerida ?? '')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!c) return <span className="text-xs text-gray-300">—</span>
  const s = SEMAFORO[c.semaforo]

  async function guardar(destino: DestinoCorreccion, patronTexto: string | null) {
    const vp = patronTexto === null ? null : validarPatron(patronTexto)
    if (vp && !vp.ok) { setError(vp.error); return }
    const patron = vp && vp.ok ? vp.valor : null
    setGuardando(true)
    setError(null)
    try {
      const r = await guardarCorreccionClasificacion({
        proveedorId,
        clave: f.clave,
        categoriaProveedor: f.categoriaProveedor,
        productoId: f.cruce.nivel === 'seguro' ? f.cruce.productoId : null,
        destino,
        anterior: c ? { plataforma: c.plataforma, grupo: c.grupo, categoriaId: c.categoriaId, confianza: c.confianza } : null,
        patron,
      })
      if ('error' in r) { setError(r.error); return }
      setEditando(false)
      onGuardada({ fila: f.fila, categoriaProveedor: f.categoriaProveedor, destino, patron })
    } catch {
      setError('No se pudo guardar la corrección. Probá de nuevo.')
    } finally {
      setGuardando(false)
    }
  }

  const destinoElegido: DestinoCorreccion | null =
    plataforma === 'gocelular' && grupo
      ? { plataforma, grupo, categoriaId: null }
      : plataforma === 'gomarket' && categoriaId
        ? { plataforma, grupo: null, categoriaId }
        : null
  const errorPalabra = conPatron ? (() => { const v = validarPatron(palabra); return v.ok ? null : v.error })() : null

  return (
    <div className="min-w-[180px] max-w-[260px] text-xs">
      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-medium ${s.pill}`}>
        <span aria-hidden="true" className={`w-2 h-2 rounded-full ${s.punto}`} />
        {s.texto}
        <span className="sr-only">, confianza {c.confianza}</span>
      </span>
      <p className="mt-1 text-gray-900 font-medium break-words">{etiquetaDestino(c)}</p>
      <p className="text-gray-500 break-words" title={`Confianza ${c.confianza}`}>{c.motivo}</p>

      {!editando && c.semaforo !== 'verde' && c.opciones.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={`Elegir categoría de la fila ${f.fila}`}>
          {c.opciones.map(o => (
            <button
              key={`${o.plataforma}-${o.grupo ?? ''}-${o.categoriaId ?? ''}`}
              type="button"
              disabled={guardando}
              onClick={() => guardar({ plataforma: o.plataforma, grupo: o.grupo, categoriaId: o.categoriaId }, null)}
              className="px-2 py-0.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {etiquetaDestino(o)}
            </button>
          ))}
        </div>
      )}

      {!editando ? (
        <button
          type="button"
          onClick={() => setEditando(true)}
          aria-label={`Corregir la categoría de la fila ${f.fila}`}
          className="mt-1 text-emerald-700 hover:text-emerald-900 underline focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
        >
          Corregir
        </button>
      ) : (
        <fieldset className="mt-2 space-y-1.5 border border-gray-200 rounded-lg p-2 bg-gray-50">
          <legend className="sr-only">Corregir la categoría de la fila {f.fila}</legend>
          <label htmlFor={`${id}-plat`} className="block text-gray-600">Plataforma</label>
          <select
            id={`${id}-plat`}
            value={plataforma}
            onChange={e => { setPlataforma(e.target.value as Plataforma | ''); setError(null) }}
            className={selectCls}
          >
            <option value="">Elegí…</option>
            <option value="gocelular">GoCelular</option>
            <option value="gomarket" disabled={categorias.length === 0}>GoMarket{categorias.length === 0 ? ' (categorías no disponibles)' : ''}</option>
          </select>
          {plataforma === 'gocelular' && (
            <>
              <label htmlFor={`${id}-grupo`} className="block text-gray-600">Grupo</label>
              <select id={`${id}-grupo`} value={grupo} onChange={e => setGrupo(e.target.value as Grupo | '')} className={selectCls}>
                <option value="">Elegí…</option>
                <option value="Celulares">Celulares</option>
                <option value="Addons">Addons</option>
              </select>
            </>
          )}
          {plataforma === 'gomarket' && (
            <>
              <label htmlFor={`${id}-cat`} className="block text-gray-600">Categoría de GoMarket</label>
              <select id={`${id}-cat`} value={categoriaId} onChange={e => setCategoriaId(e.target.value)} className={selectCls}>
                <option value="">Elegí…</option>
                {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
              </select>
            </>
          )}
          {sugerida && (
            <label className="flex items-start gap-1.5 text-gray-700 cursor-pointer">
              <input type="checkbox" checked={conPatron} onChange={e => setConPatron(e.target.checked)} className="mt-0.5 w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500" />
              <span>Aplicar a todo lo que contenga (todos los proveedores):</span>
            </label>
          )}
          {sugerida && conPatron && (
            <>
              <label htmlFor={`${id}-pal`} className="sr-only">Palabra para la regla</label>
              <input
                id={`${id}-pal`}
                value={palabra}
                onChange={e => setPalabra(e.target.value)}
                maxLength={40}
                aria-invalid={errorPalabra !== null}
                aria-describedby={errorPalabra ? `${id}-pal-err` : undefined}
                className={selectCls}
              />
              {errorPalabra && (
                <p id={`${id}-pal-err`} className="text-amber-800">{errorPalabra}. Destildá la opción para guardar solo esta fila.</p>
              )}
            </>
          )}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={!destinoElegido || guardando || errorPalabra !== null}
              onClick={() => destinoElegido && guardar(destinoElegido, conPatron && sugerida ? palabra : null)}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
            >
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              onClick={() => { setEditando(false); setError(null) }}
              className="px-2.5 py-1 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Cancelar
            </button>
          </div>
        </fieldset>
      )}
      {!editando && error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
    </div>
  )
}
