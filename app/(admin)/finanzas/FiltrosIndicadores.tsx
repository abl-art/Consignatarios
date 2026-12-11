'use client'

import Link from 'next/link'
import CanalPills, { CANALES_DEFAULT, type Canal, type CanalTres } from './CanalPills'
import BloqueoPills, { type BloqueoFiltro } from './BloqueoPills'
import type { MerchantTercero } from '@/lib/actions/finanzas'
import { filtrosDeCanal } from '@/lib/indicadores-canal'

// Canales de Flujo/Indicadores/PD/DPD/Vintage/Cosechas: los cuatro (total, GOcelular, GOmarket, GOcelular3ros).
export const CANALES_INDICADORES: Canal[] = ['total', 'propia', 'gomarket', 'terceros']

interface Props<C extends Canal> {
  canal: C
  setCanal: (c: C) => void
  opciones?: C[]
  bloqueo: BloqueoFiltro
  setBloqueo: (b: BloqueoFiltro) => void
  merchantId: string
  setMerchant: (m: string) => void
  storeId: string
  setStore: (s: string) => void
  segmentoLetra: string
  setSegmentoLetra: (s: string) => void
  segmentoNumero: string
  setSegmentoNumero: (s: string) => void
  merchants: MerchantTercero[]
  cargando: boolean
}

// Barra de filtros compartida por PD/DPD/Vintage: canal + solución de bloqueo
// + segmento de cliente (letra = límite, número = antigüedad; combinables o
// por separado) y, con GOcelular3ros elegido, desplegables de Merchant y
// Store para mirar incobrabilidad por tienda.
export default function FiltrosIndicadores<C extends Canal = CanalTres>({ canal, opciones = CANALES_DEFAULT as C[], setCanal, bloqueo, setBloqueo, merchantId, setMerchant, storeId, setStore, segmentoLetra, setSegmentoLetra, segmentoNumero, setSegmentoNumero, merchants, cargando }: Props<C>) {
  const merchant = merchants.find(m => m.clientId === merchantId)
  const admite = filtrosDeCanal(canal)

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <CanalPills canal={canal} onChange={setCanal} opciones={opciones} />
      {admite.bloqueo && <BloqueoPills bloqueo={bloqueo} onChange={setBloqueo} />}
      <div className="flex items-center gap-1.5">
        <select
          value={segmentoLetra}
          onChange={e => setSegmentoLetra(e.target.value)}
          className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700"
        >
          <option value="">Todas las letras</option>
          {['A', 'B', 'C', 'D'].map(l => (
            <option key={l} value={l}>Letra {l}</option>
          ))}
        </select>
        <select
          value={segmentoNumero}
          onChange={e => setSegmentoNumero(e.target.value)}
          className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700"
        >
          <option value="">Todos los números</option>
          {['1', '2', '3', '4'].map(n => (
            <option key={n} value={n}>Número {n}</option>
          ))}
        </select>
        <Link href="/segmentos" className="text-xs text-gray-400 underline hover:text-gray-600 whitespace-nowrap">
          ¿Qué es cada segmento?
        </Link>
      </div>
      {admite.merchant && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={merchantId}
            onChange={e => setMerchant(e.target.value)}
            className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700"
          >
            <option value="">Todos los merchants</option>
            {merchants.map(m => (
              <option key={m.clientId} value={m.clientId}>{m.nombre}</option>
            ))}
          </select>
          <select
            value={storeId}
            onChange={e => setStore(e.target.value)}
            disabled={!merchant}
            className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700 disabled:bg-gray-50 disabled:text-gray-400 max-w-[280px]"
          >
            <option value="">{merchant ? 'Todas las stores' : 'Elegí un merchant'}</option>
            {merchant?.stores.map(s => (
              <option key={s.id} value={s.id}>{s.nombre}</option>
            ))}
          </select>
        </div>
      )}
      {cargando && <span className="text-xs text-gray-400 animate-pulse">Actualizando…</span>}
    </div>
  )
}
