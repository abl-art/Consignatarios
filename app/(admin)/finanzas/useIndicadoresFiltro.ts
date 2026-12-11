'use client'

import { useEffect, useRef, useState } from 'react'
import type { Canal } from './CanalPills'
import type { BloqueoFiltro } from './BloqueoPills'
import type { FiltroIndicadores } from '@/lib/actions/finanzas'
import { filtrosDeCanal, mostrarAvisoGomarket } from '@/lib/indicadores-canal'

// Estado compartido de los filtros de PD/DPD/Vintage. Las variantes por canal
// vienen precargadas del server (canales); cualquier combinación con bloqueo
// o merchant/store se fetchea on-demand vía server action y se cachea en
// memoria — volver a una combinación ya vista es instantáneo.
export function useIndicadoresFiltro<T>(
  canales: Record<Canal, T>,
  fetcher: (f: FiltroIndicadores) => Promise<T>,
  gomarketSincronizado: boolean,
) {
  const [canal, setCanalRaw] = useState<Canal>('total')
  const [bloqueo, setBloqueo] = useState<BloqueoFiltro>('todas')
  const [merchantId, setMerchantId] = useState('')
  const [storeId, setStoreId] = useState('')
  const [segmentoLetra, setSegmentoLetra] = useState('')
  const [segmentoNumero, setSegmentoNumero] = useState('')
  const [dataFiltrada, setDataFiltrada] = useState<T | null>(null)
  const [cargando, setCargando] = useState(false)
  const cache = useRef(new Map<string, T>())

  const esDefault = bloqueo === 'todas' && !merchantId && !storeId && !segmentoLetra && !segmentoNumero
  // GOmarket sin sincronizar: no se le pide nada al server, la tab muestra el aviso
  const sinDatos = mostrarAvisoGomarket(canal, gomarketSincronizado)
  const key = `${canal}|${bloqueo}|${merchantId}|${storeId}|${segmentoLetra}|${segmentoNumero}`

  useEffect(() => {
    if (esDefault || sinDatos) {
      setDataFiltrada(null)
      setCargando(false)
      return
    }
    const cached = cache.current.get(key)
    if (cached !== undefined) {
      setDataFiltrada(cached)
      setCargando(false)
      return
    }
    let vivo = true
    setCargando(true)
    fetcher({
      canal,
      bloqueo: bloqueo === 'todas' ? undefined : bloqueo,
      merchantId: merchantId || undefined,
      storeId: storeId || undefined,
      segmentoLetra: segmentoLetra || undefined,
      segmentoNumero: segmentoNumero || undefined,
    })
      .then(d => {
        if (!vivo) return
        cache.current.set(key, d)
        setDataFiltrada(d)
      })
      .catch(() => {
        if (vivo) setDataFiltrada(null)
      })
      .finally(() => {
        if (vivo) setCargando(false)
      })
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, esDefault, sinDatos])

  // Al cambiar de canal se limpian los filtros que ese canal no admite
  // (no solo se ocultan), así no viaja un filtro viejo al server.
  const setCanal = (c: Canal) => {
    setCanalRaw(c)
    const admite = filtrosDeCanal(c)
    if (!admite.merchant) {
      setMerchantId('')
      setStoreId('')
    }
    if (!admite.bloqueo) setBloqueo('todas')
  }

  const setMerchant = (m: string) => {
    setMerchantId(m)
    setStoreId('')
  }

  const data = esDefault || sinDatos ? canales[canal] : dataFiltrada ?? canales[canal]

  return {
    canal,
    setCanal,
    bloqueo,
    setBloqueo,
    merchantId,
    setMerchant,
    storeId,
    setStore: setStoreId,
    segmentoLetra,
    setSegmentoLetra,
    segmentoNumero,
    setSegmentoNumero,
    data,
    cargando,
    mostrarAviso: sinDatos,
  }
}
