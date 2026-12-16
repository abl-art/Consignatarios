'use client'

import { useEffect, useId, useRef, useState } from 'react'

/** Envío de un diálogo. `accion` devuelve el error para mostrar, o null si salió bien (y ahí cierra quien lo abrió). */
export function useEnvio() {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function enviar(accion: () => Promise<string | null>) {
    setOcupado(true)
    setError(null)
    setError(await accion())
    setOcupado(false)
  }

  return { ocupado, error, enviar }
}

/** Ventana modal de /notas. Cierra con Escape o tocando afuera, salvo que esté `ocupado`. */
export default function Dialogo({ titulo, ocupado = false, onCerrar, children }: {
  titulo: string
  ocupado?: boolean
  onCerrar: () => void
  children: React.ReactNode
}) {
  const idTitulo = useId()
  const cajaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null
    const caja = cajaRef.current
    ;(caja?.querySelector<HTMLElement>('[data-foco]') ?? caja)?.focus()
    return () => { if (anterior?.isConnected) anterior.focus() }
  }, [])

  function alTeclear(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && !ocupado) onCerrar()
    if (e.key !== 'Tab') return
    const enfocables = Array.from(cajaRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea') ?? [])
    if (enfocables.length === 0) return
    const ultimo = enfocables[enfocables.length - 1]
    if (e.shiftKey && (document.activeElement === enfocables[0] || document.activeElement === cajaRef.current)) {
      e.preventDefault()
      ultimo.focus()
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault()
      enfocables[0].focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !ocupado) onCerrar() }}
    >
      <div
        ref={cajaRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        tabIndex={-1}
        onKeyDown={alTeclear}
        className="bg-white rounded-xl shadow-xl border border-gray-200 p-6 w-full max-w-md max-h-[85vh] overflow-y-auto focus:outline-none"
      >
        <h3 id={idTitulo} className="text-lg font-semibold text-gray-900 mb-3 break-words">{titulo}</h3>
        {children}
      </div>
    </div>
  )
}

export const BOTON_PRIMARIO =
  'px-4 py-2 bg-magenta-600 text-white text-sm font-semibold rounded-lg hover:bg-magenta-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400 focus-visible:ring-offset-1'
export const BOTON_SECUNDARIO =
  'px-4 py-2 text-sm text-gray-600 rounded-lg hover:text-gray-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400'
export const CAJA_ERROR = 'text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2'
