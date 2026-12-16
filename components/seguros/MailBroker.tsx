'use client'

// Estado del mail al broker (cierre o siniestro) con envío manual en 2 pasos:
// sale a una casilla externa, no se dispara con un solo click.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { ResultadoEnvio } from '@/lib/seguros-envios'

interface Props {
  enviadoAt: string | null
  operar: boolean
  enviar: (reenviar: boolean) => Promise<ResultadoEnvio>
}

export default function MailBroker({ enviadoAt, operar, enviar }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [confirmando, setConfirmando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mandar = () => {
    setError(null)
    if (!confirmando) {
      setConfirmando(true)
      return
    }
    setConfirmando(false)
    startTransition(async () => {
      try {
        const resultado = await enviar(enviadoAt !== null)
        if (!resultado.ok) setError(resultado.error)
        router.refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Error inesperado')
      }
    })
  }

  return (
    <div className="text-xs whitespace-nowrap">
      <div className={enviadoAt ? 'text-green-700' : 'text-amber-700'}>
        {enviadoAt
          ? `Enviado ${new Date(enviadoAt).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}`
          : 'Sin enviar'}
      </div>
      {operar && (
        <button type="button" disabled={pending} onClick={mandar} className="text-gray-600 underline hover:text-gray-900 disabled:opacity-50">
          {pending ? 'Enviando…' : confirmando ? '¿Confirmar envío?' : enviadoAt ? 'Reenviar' : 'Enviar'}
        </button>
      )}
      {confirmando && !pending && (
        <button type="button" onClick={() => setConfirmando(false)} className="ml-2 text-gray-400 hover:text-gray-600">
          Cancelar
        </button>
      )}
      {error && <div className="text-[10px] text-red-600 max-w-[180px] whitespace-normal">{error}</div>}
    </div>
  )
}
