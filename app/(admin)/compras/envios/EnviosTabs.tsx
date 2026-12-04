'use client'

// Pestañas de /compras/envios con carga POR PESTAÑA (dic 2026): el server solo
// fetchea y renderiza la pestaña activa — cambiar de pestaña navega con ?tab=
// y trae la nueva del server. Antes las 14 venían renderizadas juntas (2,2 MB
// de HTML, 12-19 s de TTFB: en mobile no cargaba).

import { useEffect, useState, useTransition, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'

interface Tab {
  id: string
  label: string
}

export default function EnviosTabs({ tabs, active, children }: { tabs: Tab[]; active: string; children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  // Feedback inmediato: la pestaña clickeada se pinta ya y el contenido viejo
  // se atenúa mientras el server arma el nuevo
  const [pendiente, setPendiente] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  useEffect(() => {
    setPendiente(null)
  }, [active, children])

  const elegir = (id: string) => {
    if (id === active) return
    setPendiente(id)
    // La pestaña activa vive en la URL: un refresh (p. ej. tras cargar un
    // siniestro) no te devuelve a la primera pestaña
    startTransition(() => {
      router.replace(`${pathname}?tab=${id}`, { scroll: false })
    })
  }

  const marcada = pendiente ?? active

  return (
    <div>
      <div className="flex border-b border-gray-200 mb-6 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => elegir(tab.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              marcada === tab.id
                ? 'border-magenta-600 text-magenta-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
            {pendiente === tab.id && <span className="ml-1 inline-block animate-pulse">…</span>}
          </button>
        ))}
      </div>
      <div className={pendiente ? 'opacity-40 pointer-events-none transition-opacity' : ''}>
        {children}
      </div>
    </div>
  )
}
