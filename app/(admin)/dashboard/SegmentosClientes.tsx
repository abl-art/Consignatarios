'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import CanalPills, { type Canal } from '../finanzas/CanalPills'
import { getMixSegmentosFiltrado } from '@/lib/actions/segmentos'
import { getFiltrosTerceros, type MerchantTercero } from '@/lib/actions/finanzas'
import type { MixSegmentos, CanalMix } from '@/lib/segmentos'

// Mix de segmentos A1–D4 (Estructura de Crédito GO) de los compradores de
// GOcelular como cuadro de doble entrada: letra (límite) × número (antigüedad),
// con píldoras Total / GOcelular / GOmarket / GOcelular3ros, filtro de fechas de
// compra y, con Terceros elegido, desplegables Merchant → Store para ver qué
// tipo de usuarios trae cada cliente y cada tienda. Headers y totales en
// magenta GOcuotas; las celdas van de verde (1, historial largo) a rojo
// (4, sin historial) con intensidad por volumen. Cada celda y cada total dicen
// además qué parte de esos segmentos viene de GOcuotas (GOscore) y qué parte
// es nuestro cálculo propio, siempre para la píldora elegida.

const LETRAS = [
  { letra: 'A', detalle: 'Límite > 4.8 tickets' },
  { letra: 'B', detalle: 'Límite 2 – 4.8 tickets' },
  { letra: 'C', detalle: 'Límite 1 – 2 tickets' },
  { letra: 'D', detalle: 'Límite < 1 ticket' },
]

const NUMEROS = [
  { numero: '1', detalle: '+12 meses activo' },
  { numero: '2', detalle: '4–12 meses' },
  { numero: '3', detalle: '< 4 meses' },
  { numero: '4', detalle: 'GOcelular fue su 1ª compra' },
]

// Verde (1) → rojo (4): rgb base por columna, la intensidad la da el volumen
const COLOR_NUMERO: Record<string, [number, number, number]> = {
  '1': [16, 185, 129], // emerald-500
  '2': [163, 196, 30], // lima
  '3': [249, 115, 22], // orange-500
  '4': [239, 68, 68], // red-500
}

const CANALES: Canal[] = ['total', 'propia', 'gomarket', 'terceros']
const pct1 = (n: number, base: number) => `${((n / base) * 100).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`

/** "GOcuotas 93,0% · nuestro 7,0%" de un grupo de clientes con segmento. */
function Fuente({ total, deGocuotas, className }: { total: number; deGocuotas: number; className: string }) {
  if (total === 0) return null
  return (
    <span className={`block text-[10px] whitespace-nowrap ${className}`} title={`${deGocuotas.toLocaleString('es-AR')} con el segmento de GOcuotas · ${(total - deGocuotas).toLocaleString('es-AR')} calculados por nosotros`}>
      GOcuotas {pct1(deGocuotas, total)} · nuestro {pct1(total - deGocuotas, total)}
    </span>
  )
}

export default function SegmentosClientes({ mix: mixHistorico }: { mix: MixSegmentos }) {
  const [canal, setCanalRaw] = useState<Canal>('total')
  // Filtro de fechas: sin filtros aplicados se muestra el histórico precalculado
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [rango, setRango] = useState<{ desde: string; hasta: string } | null>(null)
  // Merchant/store de terceros: la lista se carga recién al elegir el canal
  const [merchantId, setMerchantId] = useState('')
  const [storeId, setStoreId] = useState('')
  const [merchants, setMerchants] = useState<MerchantTercero[] | null>(null)
  const [mixFiltrado, setMixFiltrado] = useState<MixSegmentos | null>(null)
  const [cargando, setCargando] = useState(false)
  const cache = useRef(new Map<string, MixSegmentos>())

  const filtroActivo = rango !== null || merchantId !== ''
  const key = `${rango?.desde ?? ''}|${rango?.hasta ?? ''}|${merchantId}|${storeId}`

  useEffect(() => {
    if (canal !== 'terceros' || merchants !== null) return
    getFiltrosTerceros()
      .then(setMerchants)
      .catch(() => setMerchants([]))
  }, [canal, merchants])

  useEffect(() => {
    if (!filtroActivo) {
      setMixFiltrado(null)
      setCargando(false)
      return
    }
    const cached = cache.current.get(key)
    if (cached !== undefined) {
      setMixFiltrado(cached)
      setCargando(false)
      return
    }
    let vivo = true
    setCargando(true)
    getMixSegmentosFiltrado({
      desde: rango?.desde,
      hasta: rango?.hasta,
      clientId: merchantId || undefined,
      storeId: storeId || undefined,
    })
      .then(m => {
        if (!vivo) return
        cache.current.set(key, m)
        setMixFiltrado(m)
      })
      .catch(() => {
        if (vivo) setMixFiltrado(null)
      })
      .finally(() => {
        if (vivo) setCargando(false)
      })
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, filtroActivo])

  if (mixHistorico.filas.length === 0) return null

  const mix = filtroActivo && mixFiltrado ? mixFiltrado : mixHistorico
  const rangoValido = desde !== '' && hasta !== '' && desde <= hasta
  const merchant = merchants?.find(m => m.clientId === merchantId)
  const store = merchant?.stores.find(s => s.id === storeId)

  const setCanal = (c: Canal) => {
    setCanalRaw(c)
    if (c !== 'terceros') {
      setMerchantId('')
      setStoreId('')
    }
  }

  const setMerchant = (m: string) => {
    setMerchantId(m)
    setStoreId('')
  }

  const aplicarRango = () => {
    if (!rangoValido || cargando) return
    setRango({ desde, hasta })
  }

  const limpiarRango = () => {
    setRango(null)
    setDesde('')
    setHasta('')
  }

  const canalMix: CanalMix = canal
  const porSegmento = new Map(mix.filas.map(f => [f.segmento, f[canalMix]]))
  const gqPorSegmento = new Map(mix.filas.map(f => [f.segmento, f.deGocuotas[canalMix]]))
  const totalCanal = { propia: mix.totalPropia, terceros: mix.totalTerceros, gomarket: mix.totalGomarket, total: mix.totalClientes }[canalMix]
  const sinDatos = porSegmento.get('S/D') ?? 0
  const celda = (l: string, n: string) => porSegmento.get(`${l}${n}`) ?? 0
  const totalLetra = (l: string) => NUMEROS.reduce((s, n) => s + celda(l, n.numero), 0)
  const totalNumero = (n: string) => LETRAS.reduce((s, l) => s + celda(l.letra, n), 0)
  const totalMatriz = LETRAS.reduce((s, l) => s + totalLetra(l.letra), 0)
  // Mismas sumas, contando solo los segmentos tomados de GOcuotas
  const gq = (l: string, n: string) => gqPorSegmento.get(`${l}${n}`) ?? 0
  const gqLetra = (l: string) => NUMEROS.reduce((s, n) => s + gq(l, n.numero), 0)
  const gqNumero = (n: string) => LETRAS.reduce((s, l) => s + gq(l.letra, n), 0)
  const gqMatriz = LETRAS.reduce((s, l) => s + gqLetra(l.letra), 0)
  const maxCelda = Math.max(1, ...LETRAS.flatMap(l => NUMEROS.map(n => celda(l.letra, n.numero))))

  const pct = (n: number) => (totalCanal === 0 ? '—' : `${((n / totalCanal) * 100).toFixed(1)}%`)
  const fecha = mix.actualizadoAt ? new Date(mix.actualizadoAt).toLocaleDateString('es-AR') : null
  const fmtDia = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('es-AR')

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-base font-semibold text-gray-900">Segmentos de clientes</h2>
        <span className="text-xs text-gray-400">
          {totalCanal.toLocaleString('es-AR')} compradores
          {merchant ? ` · ${store ? `${merchant.nombre} — ${store.nombre}` : merchant.nombre}` : ''}
          {rango ? ` · compras del ${fmtDia(rango.desde)} al ${fmtDia(rango.hasta)}` : !filtroActivo && fecha ? ` · actualizado ${fecha}` : ''}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="text-xs text-gray-500">
          Filas = límite asignado · Columnas = antigüedad desde la activación ·{' '}
          <Link href="/segmentos" className="text-gray-400 underline hover:text-gray-600">¿Qué es cada segmento?</Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {canal === 'terceros' && (
            <>
              <select
                value={merchantId}
                onChange={e => setMerchant(e.target.value)}
                className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700"
              >
                <option value="">{merchants === null ? 'Cargando merchants…' : 'Todos los merchants'}</option>
                {merchants?.map(m => (
                  <option key={m.clientId} value={m.clientId}>{m.nombre}</option>
                ))}
              </select>
              <select
                value={storeId}
                onChange={e => setStoreId(e.target.value)}
                disabled={!merchant}
                className="px-2 py-1 border border-gray-300 rounded-lg text-xs text-gray-700 disabled:bg-gray-50 disabled:text-gray-400 max-w-[280px]"
              >
                <option value="">{merchant ? 'Todas las stores' : 'Elegí un merchant'}</option>
                {merchant?.stores.map(s => (
                  <option key={s.id} value={s.id}>{s.nombre}</option>
                ))}
              </select>
            </>
          )}
          <CanalPills canal={canal} onChange={setCanal} opciones={CANALES} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-xs text-gray-500">Compras entre</span>
        <input
          type="date"
          value={desde}
          max={hasta || undefined}
          onChange={e => setDesde(e.target.value)}
          className="text-xs text-gray-700 border border-gray-200 rounded-lg px-2 py-1"
        />
        <span className="text-xs text-gray-500">y</span>
        <input
          type="date"
          value={hasta}
          min={desde || undefined}
          onChange={e => setHasta(e.target.value)}
          className="text-xs text-gray-700 border border-gray-200 rounded-lg px-2 py-1"
        />
        <button
          onClick={aplicarRango}
          disabled={!rangoValido || cargando}
          className="px-3 py-1 text-xs font-medium rounded-lg bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {cargando ? 'Calculando…' : 'Aplicar'}
        </button>
        {rango && (
          <button
            onClick={limpiarRango}
            className="px-3 py-1 text-xs font-medium rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"
          >
            ✕ Quitar fechas
          </button>
        )}
      </div>

      {totalMatriz > 0 && (
        <div className={`mb-4 rounded-lg border border-gray-200 px-3 py-2.5 ${cargando ? 'opacity-50' : ''}`}>
          <p className="text-xs text-gray-500 mb-1.5">¿De dónde sale el segmento de estos {totalMatriz.toLocaleString('es-AR')} clientes?</p>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-sm text-gray-700">
              <span className="text-lg font-bold text-gray-900">{pct1(gqMatriz, totalMatriz)}</span> de la tabla de GOcuotas
              <span className="text-xs text-gray-400"> · {gqMatriz.toLocaleString('es-AR')} clientes</span>
            </p>
            <p className="text-sm text-gray-700">
              <span className="text-lg font-bold text-gray-900">{pct1(totalMatriz - gqMatriz, totalMatriz)}</span> calculado por nosotros
              <span className="text-xs text-gray-400"> · {(totalMatriz - gqMatriz).toLocaleString('es-AR')} clientes</span>
            </p>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-gray-200 overflow-hidden" aria-hidden>
            <div className="h-full bg-magenta-600" style={{ width: `${(gqMatriz / totalMatriz) * 100}%` }} />
          </div>
        </div>
      )}

      {canal === 'gomarket' && !mix.gomarketDisponible && (
        <p className="text-xs text-amber-600 mb-3">No se pudo leer la base de GOcuotas para identificar a los compradores de GOmarket. Probá de nuevo en un rato.</p>
      )}

      {filtroActivo && !cargando && mix.totalClientes === 0 && (
        <p className="text-xs text-amber-600 mb-3">Sin compradores con órdenes entregadas para los filtros elegidos.</p>
      )}

      <div className={`overflow-x-auto ${cargando ? 'opacity-50' : ''}`}>
        <table className="w-full text-xs border-separate" style={{ borderSpacing: '3px' }}>
          <thead>
            <tr>
              <th className="px-2 py-1"></th>
              {NUMEROS.map(n => (
                <th key={n.numero} className="rounded-lg bg-magenta-600 px-2 py-1.5 text-center">
                  <span className="block text-sm font-bold text-white">{n.numero}</span>
                  <span className="block text-[10px] font-normal text-magenta-100">{n.detalle}</span>
                </th>
              ))}
              <th className="rounded-lg bg-magenta-600 px-2 py-1.5 text-center">
                <span className="block text-sm font-bold text-white">Total</span>
                <span className="block text-[10px] font-normal text-magenta-100">por límite</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {LETRAS.map(l => (
              <tr key={l.letra}>
                <td className="rounded-lg bg-magenta-600 px-2 py-1 whitespace-nowrap">
                  <span className="text-sm font-bold text-white">{l.letra}</span>
                  <span className="block text-[10px] text-magenta-100">{l.detalle}</span>
                </td>
                {NUMEROS.map(n => {
                  const v = celda(l.letra, n.numero)
                  const [r, g, b] = COLOR_NUMERO[n.numero]
                  const alpha = v === 0 ? 0.05 : 0.12 + (v / maxCelda) * 0.38
                  return (
                    <td
                      key={n.numero}
                      className="rounded-lg px-2 py-2.5 text-center align-middle"
                      style={{ backgroundColor: `rgba(${r}, ${g}, ${b}, ${alpha})` }}
                    >
                      <span className="block text-[10px] font-semibold text-gray-500">{l.letra}{n.numero}</span>
                      <span className="block text-sm font-bold text-gray-900">{v.toLocaleString('es-AR')}</span>
                      <span className="block text-[10px] text-gray-600">{pct(v)}</span>
                      <Fuente total={v} deGocuotas={gq(l.letra, n.numero)} className="mt-0.5 text-gray-500" />
                    </td>
                  )
                })}
                <td className="rounded-lg bg-magenta-50 px-2 py-2.5 text-center align-middle">
                  <span className="block text-sm font-bold text-magenta-700">{totalLetra(l.letra).toLocaleString('es-AR')}</span>
                  <span className="block text-[10px] text-magenta-400">{pct(totalLetra(l.letra))}</span>
                  <Fuente total={totalLetra(l.letra)} deGocuotas={gqLetra(l.letra)} className="mt-0.5 text-magenta-400" />
                </td>
              </tr>
            ))}
            <tr>
              <td className="rounded-lg bg-magenta-600 px-2 py-1.5">
                <span className="text-sm font-bold text-white">Total</span>
                <span className="block text-[10px] text-magenta-100">por antigüedad</span>
              </td>
              {NUMEROS.map(n => (
                <td key={n.numero} className="rounded-lg bg-magenta-50 px-2 py-2.5 text-center align-middle">
                  <span className="block text-sm font-bold text-magenta-700">{totalNumero(n.numero).toLocaleString('es-AR')}</span>
                  <span className="block text-[10px] text-magenta-400">{pct(totalNumero(n.numero))}</span>
                  <Fuente total={totalNumero(n.numero)} deGocuotas={gqNumero(n.numero)} className="mt-0.5 text-magenta-400" />
                </td>
              ))}
              <td className="rounded-lg bg-magenta-600 px-2 py-2.5 text-center align-middle">
                <span className="block text-sm font-bold text-white">{totalMatriz.toLocaleString('es-AR')}</span>
                <span className="block text-[10px] text-magenta-100">{pct(totalMatriz)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="text-[10px] text-gray-400 mt-3">
        % sobre los compradores del canal elegido. Un cliente que compró en más de un canal cuenta en cada uno; en Total, una sola vez.
        {sinDatos > 0 && ` · ${sinDatos} clientes sin segmento (sin límite conocido en GOcuotas).`}
        {' · GOcuotas / nuestro: de los clientes de cada casilla, cuántos tienen el segmento que publica GOcuotas y cuántos el que calculamos nosotros porque GOcuotas todavía no les asignó uno.'}
        {(canal === 'gomarket' || canal === 'total') && ' · GOmarket no incluye las compras de hoy (sus compradores se identifican con la copia nocturna de GOcuotas).'}
        {filtroActivo && ' · Con filtros: compradores con al menos una orden entregada que los cumpla; el segmento mostrado es el actual (se recalcula a diario), no el del momento de la compra.'}
      </p>
    </div>
  )
}
