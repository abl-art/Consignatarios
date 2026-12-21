'use client'

// Formato de texto compartido por los editores de /notas: la barra de botones,
// los atajos y el Tab de las listas. Lo usan el texto de las notas y el detalle
// de las tareas del backlog.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

const AYUDA_LISTA = 'Tab: subnivel, Shift+Tab: volver'
export const FORMATOS = [
  { cmd: 'bold', tecla: 'b', label: 'N', nombre: 'Negrita', atajo: 'Ctrl+B', clase: 'font-bold' },
  { cmd: 'italic', tecla: 'i', label: 'I', nombre: 'Cursiva', atajo: 'Ctrl+I', clase: 'italic' },
  { cmd: 'underline', tecla: 'u', label: 'S', nombre: 'Subrayado', atajo: 'Ctrl+U', clase: 'underline' },
  { cmd: 'insertUnorderedList', tecla: null, label: '• Lista', nombre: 'Viñetas', atajo: AYUDA_LISTA, clase: '' },
  { cmd: 'insertOrderedList', tecla: null, label: '1. Lista', nombre: 'Numeración', atajo: AYUDA_LISTA, clase: '' },
] as const

const NIVELES_LISTA = 3 // el ítem y dos subniveles

/** Nivel (1 = principal) de cada ítem de lista que toca la selección; vacío si no hay ninguno. */
function nivelesDeLista(el: HTMLElement): number[] {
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
  // Solo los que tienen texto propio elegido: el que contiene a otro no cuenta por su hijo
  return Array.from(el.querySelectorAll('li'))
    .filter(li => Array.from(li.childNodes).some(h => !(h instanceof Element && h.matches('ul, ol')) && r.intersectsNode(h)))
    .map(nivel)
}

/** Estado de la barra y manejo de teclas para un cuadro editable. */
export function useFormato(editorRef: RefObject<HTMLDivElement>) {
  const ultimoRango = useRef<Range | null>(null)
  const [activos, setActivos] = useState<Record<string, boolean>>({})

  const leerFormato = useCallback(() => {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel?.rangeCount || !el.contains(sel.anchorNode)) {
      setActivos(prev => (Object.keys(prev).length ? {} : prev))
      return
    }
    ultimoRango.current = sel.getRangeAt(0).cloneRange()
    setActivos(Object.fromEntries(FORMATOS.map(f => [f.cmd, document.queryCommandState(f.cmd)])))
  }, [editorRef])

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

  /** Tab en un ítem de lista lo baja de nivel, y en el último le quita la lista. Shift+Tab lo sube. */
  function tabular(e: React.KeyboardEvent) {
    const el = editorRef.current
    const niveles = el ? nivelesDeLista(el) : []
    // Fuera de una lista, Tab sigue pasando al próximo control
    if (!el || !niveles.length) return
    e.preventDefault()
    if (e.shiftKey) document.execCommand('outdent')
    else if (Math.max(...niveles) < NIVELES_LISTA) document.execCommand('indent')
    else if (Math.min(...niveles) >= NIVELES_LISTA) {
      for (let i = Math.max(...niveles); i > 0 && nivelesDeLista(el).length; i--) document.execCommand('outdent')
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

  /** Al cambiar el contenido desde afuera, la selección guardada ya no sirve. */
  const olvidarSeleccion = useCallback(() => { ultimoRango.current = null }, [])

  return { activos, aplicar, alTeclear, olvidarSeleccion }
}

export function BarraFormato({ activos, aplicar }: { activos: Record<string, boolean>; aplicar: (cmd: string) => void }) {
  return (
    <div role="toolbar" aria-label="Formato" className="flex flex-wrap gap-0.5">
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
          className={`min-w-[32px] h-8 px-2 text-sm whitespace-nowrap rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400 ${f.clase} ${
            activos[f.cmd] ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-100'
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
  )
}

/** Cuadro de texto con formato para un formulario. Para vaciarlo, cambiarle la `key`. */
export function CampoRico({ nombre, placeholder, onCambio }: { nombre: string; placeholder: string; onCambio: (html: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const { activos, aplicar, alTeclear } = useFormato(ref)
  const [vacio, setVacio] = useState(true)

  function alEscribir() {
    const el = ref.current
    if (!el) return
    const sinTexto = !el.textContent?.trim()
    setVacio(sinTexto && !el.querySelector('li'))
    onCambio(sinTexto ? '' : el.innerHTML)
  }

  return (
    <div className="border border-gray-300 rounded-lg overflow-hidden bg-white focus-within:ring-2 focus-within:ring-magenta-200">
      <div className="px-1 py-1 border-b border-gray-100 bg-gray-50">
        <BarraFormato activos={activos} aplicar={aplicar} />
      </div>
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={nombre}
        data-placeholder={placeholder}
        onInput={alEscribir}
        onKeyDown={alTeclear}
        className={`texto-rico min-h-[88px] max-h-80 overflow-y-auto px-3 py-2 text-sm leading-relaxed text-gray-800 break-words focus:outline-none ${
          vacio ? 'before:content-[attr(data-placeholder)] before:text-gray-400 before:pointer-events-none' : ''
        }`}
      />
    </div>
  )
}
