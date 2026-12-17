'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EstadoGuardado } from '@/lib/cola-guardado'
import type { Nodo } from '@/lib/notas-arbol'

const FORMATOS = [
  { cmd: 'bold', tecla: 'b', label: 'N', nombre: 'Negrita', atajo: 'Ctrl+B', clase: 'font-bold' },
  { cmd: 'italic', tecla: 'i', label: 'I', nombre: 'Cursiva', atajo: 'Ctrl+I', clase: 'italic' },
  { cmd: 'underline', tecla: 'u', label: 'S', nombre: 'Subrayado', atajo: 'Ctrl+U', clase: 'underline' },
  { cmd: 'insertUnorderedList', tecla: null, label: '• Lista', nombre: 'Viñetas', atajo: 'Tab: subnivel, Shift+Tab: volver', clase: '' },
] as const

/** Posición del cursor contada en caracteres, para reponerla si cambia el HTML. */
function leerCursor(el: HTMLElement): number | null {
  const sel = window.getSelection()
  if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return null
  const r = document.createRange()
  r.selectNodeContents(el)
  r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset)
  return r.toString().length
}

function ponerCursor(el: HTMLElement, posicion: number) {
  const r = document.createRange()
  r.selectNodeContents(el)
  r.collapse(false)
  const textos = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let resto = posicion; textos.nextNode();) {
    const largo = textos.currentNode.textContent?.length ?? 0
    if (resto <= largo) {
      r.setStart(textos.currentNode, resto)
      r.collapse(true)
      break
    }
    resto -= largo
  }
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(r)
}

const NIVELES_VINETA = 3 // la viñeta y dos subniveles

/** Nivel (1 = principal) de cada viñeta que toca la selección; vacío si no hay ninguna. */
function nivelesDeVineta(el: HTMLElement): number[] {
  const sel = window.getSelection()
  if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return []
  const r = sel.getRangeAt(0)
  const nivel = (nodo: Element | null) => {
    let n = 0
    for (let x = nodo; x && x !== el; x = x.parentElement) if (x.matches('ul, ol')) n++
    return n
  }
  if (r.collapsed) {
    const desde = r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement
    const li = desde?.closest('li')
    return li && el.contains(li) ? [nivel(li)] : []
  }
  // Solo las que tienen texto propio elegido: la que contiene a otra no cuenta por su hija
  return Array.from(el.querySelectorAll('li'))
    .filter(li => Array.from(li.childNodes).some(h => !(h instanceof Element && h.matches('ul, ol')) && r.intersectsNode(h)))
    .map(nivel)
}

interface Props {
  nodo: Nodo
  ruta: string
  revision: number
  estado: EstadoGuardado | undefined
  cargarTexto: (id: string) => string
  onEditar: (id: string, html: string) => void
  onReintentar: () => void
  onRenombrar: (titulo: string) => Promise<string | null>
  onRecordatorio: () => void
  onMail: () => void
  onVolver: () => void
}

export default function EditorNota({ nodo, ruta, revision, estado, cargarTexto, onEditar, onReintentar, onRenombrar, onRecordatorio, onMail, onVolver }: Props) {
  const editorRef = useRef<HTMLDivElement>(null)
  const idCargado = useRef(nodo.id)
  const ultimoRango = useRef<Range | null>(null)
  const [activos, setActivos] = useState<Record<string, boolean>>({})
  const cargarRef = useRef(cargarTexto)
  cargarRef.current = cargarTexto

  // Antes de pintar: así nunca se escribe en una nota con el texto de otra a la vista
  useLayoutEffect(() => {
    const el = editorRef.current
    if (!el) return
    const otraNota = idCargado.current !== nodo.id
    idCargado.current = nodo.id
    const html = cargarRef.current(nodo.id)
    // Al pasar a la copia de un conflicto el texto ya es el mismo: no se toca ni el cursor
    if (el.innerHTML === html) return
    const cursor = document.activeElement === el && !otraNota ? leerCursor(el) : null
    el.innerHTML = html
    ultimoRango.current = null
    if (cursor !== null) ponerCursor(el, cursor)
  }, [nodo.id, revision])

  const leerFormato = useCallback(() => {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel?.rangeCount || !el.contains(sel.anchorNode)) {
      setActivos(prev => (Object.keys(prev).length ? {} : prev))
      return
    }
    ultimoRango.current = sel.getRangeAt(0).cloneRange()
    setActivos(Object.fromEntries(FORMATOS.map(f => [f.cmd, document.queryCommandState(f.cmd)])))
  }, [])

  useEffect(() => {
    document.addEventListener('selectionchange', leerFormato)
    return () => document.removeEventListener('selectionchange', leerFormato)
  }, [leerFormato])

  function aplicar(cmd: string) {
    const el = editorRef.current
    if (!el) return
    if (document.activeElement !== el) {
      const rango = ultimoRango.current
      el.focus()
      const sel = window.getSelection()
      if (rango && el.contains(rango.startContainer)) {
        sel?.removeAllRanges()
        sel?.addRange(rango)
      }
    }
    document.execCommand(cmd, false)
    leerFormato() // sin texto seleccionado no hay 'selectionchange'
  }

  /** Tab en una viñeta la baja de nivel, y en el último la quita. Shift+Tab la sube. */
  function tabular(e: React.KeyboardEvent) {
    const el = editorRef.current
    const niveles = el ? nivelesDeVineta(el) : []
    // Fuera de una viñeta, Tab sigue pasando al próximo control
    if (!el || !niveles.length) return
    e.preventDefault()
    if (e.shiftKey) document.execCommand('outdent')
    else if (Math.max(...niveles) < NIVELES_VINETA) document.execCommand('indent')
    else if (Math.min(...niveles) >= NIVELES_VINETA) {
      for (let i = Math.max(...niveles); i > 0 && nivelesDeVineta(el).length; i--) document.execCommand('outdent')
    }
    leerFormato()
  }

  function alTeclear(e: React.KeyboardEvent) {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) return tabular(e)
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
    const f = FORMATOS.find(x => x.tecla === e.key.toLowerCase())
    if (!f) return
    e.preventDefault()
    aplicar(f.cmd)
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-4 pt-3 pb-2 border-b border-gray-100 space-y-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onVolver}
            className="md:hidden shrink-0 -ml-1 px-2 py-1.5 text-sm font-medium text-magenta-600 rounded-lg hover:bg-magenta-50"
          >
            &larr; Volver
          </button>
          <p className="flex-1 min-w-0 text-xs text-gray-500 break-words">{ruta}</p>
          <Estado estado={estado} onReintentar={onReintentar} />
        </div>
        <CampoTituloNota key={nodo.id} titulo={nodo.titulo} onRenombrar={onRenombrar} />
        <div className="flex flex-wrap items-center gap-2">
          <div role="toolbar" aria-label="Formato" className="flex gap-0.5">
            {FORMATOS.map(f => (
              <button
                key={f.cmd}
                type="button"
                // Sin esto el clic le saca la selección al editor y el formato no se aplica
                onMouseDown={e => e.preventDefault()}
                onClick={() => aplicar(f.cmd)}
                aria-pressed={!!activos[f.cmd]}
                aria-label={f.nombre}
                title={`${f.nombre} (${f.atajo})`}
                className={`min-w-[32px] h-8 px-2 text-sm rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400 ${f.clase} ${
                  activos[f.cmd] ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <button type="button" onClick={onRecordatorio} className={BOTON_ACCION}>Agregar recordatorio</button>
            <button type="button" onClick={onMail} className={BOTON_ACCION}>Mandar mail</button>
          </div>
        </div>
      </div>
      {estado?.tipo === 'error' && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border-b border-red-200 px-4 py-2">{estado.error}</p>
      )}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Texto de la nota"
        spellCheck={false}
        data-placeholder="Escribí acá. Se guarda solo."
        onInput={() => onEditar(idCargado.current, editorRef.current?.innerHTML ?? '')}
        onKeyDown={alTeclear}
        className="texto-rico w-full min-h-[350px] p-4 text-sm leading-relaxed text-gray-800 break-words overflow-x-auto focus:outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-gray-400"
      />
    </div>
  )
}

const BOTON_ACCION =
  'px-3 py-1.5 text-xs font-semibold bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400'

export function Estado({ estado, onReintentar }: { estado: EstadoGuardado | undefined; onReintentar: () => void }) {
  const tipo = estado?.tipo ?? 'guardado'
  return (
    <div className="shrink-0 flex items-center gap-2 text-xs">
      <span role="status" className={tipo === 'guardado' ? 'text-green-700' : tipo === 'error' ? 'text-red-600' : 'text-yellow-700'}>
        {tipo === 'guardado' ? '● Guardado' : tipo === 'error' ? '● Sin guardar' : '● Guardando…'}
      </span>
      {tipo === 'error' && (
        <button type="button" onClick={onReintentar} className="font-semibold text-magenta-600 hover:underline">Reintentar</button>
      )}
    </div>
  )
}

function CampoTituloNota({ titulo, onRenombrar }: { titulo: string; onRenombrar: (titulo: string) => Promise<string | null> }) {
  const [valor, setValor] = useState(titulo)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setValor(titulo) }, [titulo])

  async function confirmar() {
    if (!valor.trim() || valor.trim() === titulo) {
      setValor(titulo)
      setError(null)
      return
    }
    setError(await onRenombrar(valor))
  }

  return (
    <div>
      <input
        value={valor}
        maxLength={200}
        aria-label="Título de la nota"
        onChange={e => setValor(e.target.value)}
        onBlur={() => void confirmar()}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') { setValor(titulo); setError(null) }
        }}
        className="w-full text-base font-semibold text-gray-900 bg-transparent rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-magenta-200"
      />
      {error && <p role="alert" className="text-xs text-red-700 mt-1">{error}</p>}
    </div>
  )
}
