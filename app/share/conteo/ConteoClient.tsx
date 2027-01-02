'use client'

// Pantalla de conteo para las tablets del depósito. Dos pestañas:
// - Cantidades: un número por SKU; cada fila se guarda sola al salir del campo.
// - Seriales: se escanea el piso de corrido con el lector. Solo conocemos el
//   IMEI 1 de cada equipo, así que un código «no reconocido» (casi siempre el
//   IMEI 2) no es un error ni frena nada: el modelo se valida al llegar a su
//   cantidad de seriales reconocidos.
// Las lecturas van a una cola que se guarda en el dispositivo: si se corta la
// conexión no se pierden, se reintentan solas.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  agregarFilaPublico, getConteoPublico, guardarContado, registrarLecturas,
  type ConteoPublico, type LineaPublica,
} from '@/lib/actions/conteo-inventario'
import type { Deposito, LecturaClasificada, Negocio } from '@/lib/conteo-inventario'

const LABEL_DEPOSITO: Record<Deposito, string> = { andreani: 'Andreani', go: 'Depósito Go', genesio: 'Depósito Genesio' }
const LABEL_TIPO = { celular: 'Celulares y tablets', accesorio: 'Accesorios', gomarket: 'GOmarket' } as const
const ORDEN_TIPO = ['celular', 'accesorio', 'gomarket'] as const
const CLAVE_NOMBRE = 'conteo-inventario-nombre'
const LOTE = 20

type EstadoFila = 'guardando' | 'ok' | 'error'
type FiltroNegocio = 'total' | Negocio

export default function ConteoClient({ token, inicial }: { token: string; inicial: ConteoPublico }) {
  const [conteo, setConteo] = useState(inicial)
  const [nombre, setNombre] = useState('')
  const [nombreBorrador, setNombreBorrador] = useState('')
  const [tab, setTab] = useState<'cantidades' | 'seriales'>('cantidades')
  const [cerrado, setCerrado] = useState(false)

  useEffect(() => { setNombre(localStorage.getItem(CLAVE_NOMBRE) ?? '') }, [])

  const refrescar = useCallback(async () => {
    const c = await getConteoPublico(token).catch(() => null)
    if (!c) return
    if (c.estado === 'cerrado') setCerrado(true)
    setConteo(c)
  }, [token])

  useEffect(() => {
    const t = setInterval(refrescar, 30000)
    return () => clearInterval(t)
  }, [refrescar])

  if (cerrado) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
        <p className="text-lg font-semibold text-gray-900">Este conteo ya se cerró</p>
        <p className="text-sm text-gray-500 mt-1">No se pueden cargar más cantidades ni seriales. ¡Gracias!</p>
      </div>
    )
  }

  if (!nombre) {
    return (
      <form
        className="bg-white border border-gray-200 rounded-xl p-6 max-w-md mx-auto mt-10 space-y-4"
        onSubmit={e => {
          e.preventDefault()
          const n = nombreBorrador.trim()
          if (!n) return
          localStorage.setItem(CLAVE_NOMBRE, n)
          setNombre(n)
        }}
      >
        <div>
          <h1 className="text-lg font-bold text-gray-900">Conteo de inventario</h1>
          <p className="text-sm text-gray-500 mt-0.5">Antes de empezar, ¿quién cuenta en este dispositivo?</p>
        </div>
        <input
          autoFocus value={nombreBorrador} onChange={e => setNombreBorrador(e.target.value)}
          placeholder="Tu nombre y apellido" aria-label="Tu nombre y apellido"
          className="w-full border border-gray-300 rounded-lg px-3 py-3 text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <button type="submit" disabled={!nombreBorrador.trim()} className="w-full bg-emerald-600 text-white rounded-lg py-3 font-semibold disabled:opacity-40">
          Empezar a contar
        </button>
      </form>
    )
  }

  const hayObjetivos = Object.keys(conteo.objetivos).length > 0
  return (
    <div className="space-y-3">
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-base font-bold text-gray-900">
            Conteo de inventario · {conteo.planilla === 'andreani' ? 'Andreani' : 'Depósitos locales'}
          </h1>
          <p className="text-xs text-gray-500">
            Cuenta: <span className="font-medium text-gray-700">{nombre}</span>{' '}
            <button className="underline" onClick={() => { localStorage.removeItem(CLAVE_NOMBRE); setNombre(''); setNombreBorrador('') }}>cambiar</button>
          </p>
        </div>
        <div className="flex rounded-lg border border-gray-300 overflow-hidden text-sm font-medium">
          <button onClick={() => setTab('cantidades')} className={`px-4 py-2.5 ${tab === 'cantidades' ? 'bg-emerald-600 text-white' : 'bg-white text-gray-700'}`}>Cantidades</button>
          {hayObjetivos && (
            <button onClick={() => setTab('seriales')} className={`px-4 py-2.5 border-l border-gray-300 ${tab === 'seriales' ? 'bg-emerald-600 text-white' : 'bg-white text-gray-700'}`}>Seriales</button>
          )}
        </div>
      </div>
      {tab === 'cantidades'
        ? <Cantidades token={token} nombre={nombre} conteo={conteo} refrescar={refrescar} />
        : <Seriales token={token} nombre={nombre} conteo={conteo} setConteo={setConteo} />}
    </div>
  )
}

// ─── Cantidades ───────────────────────────────────────────────────────────

function Cantidades({ token, nombre, conteo, refrescar }: { token: string; nombre: string; conteo: ConteoPublico; refrescar: () => Promise<void> }) {
  const [filtro, setFiltro] = useState<FiltroNegocio>('total')
  const [busqueda, setBusqueda] = useState('')
  const [soloPendientes, setSoloPendientes] = useState(false)
  // Lo que el operario está escribiendo (gana sobre lo que llega del servidor)
  const [borrador, setBorrador] = useState<Record<string, string>>({})
  const [estado, setEstado] = useState<Record<string, EstadoFila>>({})
  const [errFila, setErrFila] = useState<Record<string, string>>({})
  const [agregando, setAgregando] = useState(false)

  const valorDe = (l: LineaPublica) => borrador[l.id] ?? (l.contado === null ? '' : String(l.contado))

  async function guardar(l: LineaPublica) {
    const texto = (borrador[l.id] ?? '').trim()
    if (borrador[l.id] === undefined) return
    const contado = texto === '' ? null : Number(texto)
    if (contado !== null && (!Number.isInteger(contado) || contado < 0)) {
      setEstado(e => ({ ...e, [l.id]: 'error' }))
      setErrFila(e => ({ ...e, [l.id]: 'Tiene que ser un número entero' }))
      return
    }
    if (contado === l.contado) {
      setBorrador(b => { const n = { ...b }; delete n[l.id]; return n })
      return
    }
    setEstado(e => ({ ...e, [l.id]: 'guardando' }))
    const r = await guardarContado(token, l.id, contado, nombre).catch(() => ({ error: 'Sin conexión' }))
    if ('error' in r) {
      setEstado(e => ({ ...e, [l.id]: 'error' }))
      setErrFila(e => ({ ...e, [l.id]: r.error }))
      return
    }
    setEstado(e => ({ ...e, [l.id]: 'ok' }))
    await refrescar()
    setBorrador(b => { const n = { ...b }; delete n[l.id]; return n })
  }

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return conteo.lineas.filter(l =>
      (filtro === 'total' || l.negocio === filtro)
      && (!soloPendientes || l.contado === null)
      && (!q || l.sku.toLowerCase().includes(q) || l.nombre.toLowerCase().includes(q) || l.modelo.toLowerCase().includes(q)))
  }, [conteo.lineas, filtro, busqueda, soloPendientes])

  const contadas = conteo.lineas.filter(l => l.contado !== null).length
  const depositos = (conteo.planilla === 'andreani' ? ['andreani'] : ['go', 'genesio']) as Deposito[]

  return (
    <div className="space-y-3">
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['total', 'gocelular', 'gomarket'] as const).map(f => (
            <button key={f} onClick={() => setFiltro(f)}
              className={`px-3 py-2 rounded-full text-sm font-medium border ${filtro === f ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300'}`}>
              {f === 'total' ? 'Total' : f === 'gocelular' ? 'GOcelular' : 'GOmarket'}
            </button>
          ))}
          <label className="flex items-center gap-2 text-sm text-gray-700 ml-auto py-2">
            <input type="checkbox" className="w-5 h-5" checked={soloPendientes} onChange={e => setSoloPendientes(e.target.checked)} />
            Solo sin contar
          </label>
        </div>
        <input
          value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar por código o nombre" aria-label="Buscar por código o nombre"
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <div>
          <div className="flex justify-between text-xs text-gray-500 mb-1">
            <span>{contadas} de {conteo.lineas.length} filas contadas</span>
            <span>{conteo.lineas.length === 0 ? 0 : Math.round((contadas / conteo.lineas.length) * 100)}%</span>
          </div>
          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-500" style={{ width: `${conteo.lineas.length === 0 ? 0 : (contadas / conteo.lineas.length) * 100}%` }} />
          </div>
        </div>
      </div>

      {depositos.map(dep => {
        const delDeposito = visibles.filter(l => l.deposito === dep)
        return (
          <section key={dep} className="space-y-2">
            {depositos.length > 1 && <h2 className="text-sm font-bold text-gray-900 uppercase tracking-wide px-1 pt-2">{LABEL_DEPOSITO[dep]}</h2>}
            {ORDEN_TIPO.map(tipo => {
              const filas = delDeposito.filter(l => l.tipo === tipo)
              if (filas.length === 0) return null
              const porModelo = new Map<string, LineaPublica[]>()
              for (const l of filas) porModelo.set(l.modelo, [...(porModelo.get(l.modelo) ?? []), l])
              const modelos = [...porModelo.entries()].sort((a, b) => a[0].localeCompare(b[0]))
              return (
                <div key={tipo} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase tracking-wide">
                    {LABEL_TIPO[tipo]} · {filas.length} {filas.length === 1 ? 'fila' : 'filas'}
                  </div>
                  <ul className="divide-y divide-gray-100">
                    {modelos.map(([modelo, ls]) => (
                      <li key={modelo} className="px-4 py-2">
                        {(tipo === 'celular' || ls.length > 1) && <p className="text-sm font-semibold text-gray-900 pt-1">{modelo}</p>}
                        {ls.map(l => (
                          <div key={l.id} className="flex items-center gap-3 py-1.5">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm text-gray-800 truncate">{tipo === 'celular' && l.nombre === modelo ? l.sku : l.nombre}</p>
                              <p className="text-xs text-gray-500 font-mono truncate">{l.sku}</p>
                              {estado[l.id] === 'error' && <p className="text-xs text-red-600">{errFila[l.id]} · tocá el campo y salí para reintentar</p>}
                            </div>
                            <span className="w-5 text-center text-sm" aria-hidden>
                              {estado[l.id] === 'guardando' ? '…' : estado[l.id] === 'error' ? '⚠' : l.contado !== null && borrador[l.id] === undefined ? '✓' : ''}
                            </span>
                            <input
                              type="number" inputMode="numeric" min={0} step={1}
                              aria-label={`Cantidad contada de ${l.nombre} (${l.sku})`}
                              value={valorDe(l)}
                              onChange={e => setBorrador(b => ({ ...b, [l.id]: e.target.value }))}
                              onBlur={() => guardar(l)}
                              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                              className={`w-24 h-11 text-right text-base font-semibold border rounded-lg px-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                                estado[l.id] === 'error' ? 'border-red-400 bg-red-50' : l.contado !== null ? 'border-emerald-300 bg-emerald-50' : 'border-gray-300 bg-white'}`}
                            />
                          </div>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
            {delDeposito.length === 0 && <p className="text-sm text-gray-500 px-1">No hay filas con ese filtro en {LABEL_DEPOSITO[dep]}.</p>}
          </section>
        )
      })}

      {agregando
        ? <AgregarFila token={token} nombre={nombre} depositos={depositos} onListo={async () => { await refrescar(); setAgregando(false) }} onCancelar={() => setAgregando(false)} />
        : (
          <button onClick={() => setAgregando(true)} className="w-full border border-dashed border-gray-400 rounded-xl py-3 text-sm font-medium text-gray-700 bg-white">
            + Agregar algo que no está en la lista
          </button>
        )}
    </div>
  )
}

function AgregarFila({ token, nombre, depositos, onListo, onCancelar }: {
  token: string; nombre: string; depositos: Deposito[]; onListo: () => Promise<void>; onCancelar: () => void
}) {
  const [deposito, setDeposito] = useState<Deposito>(depositos[0])
  const [sku, setSku] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const campo = 'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-500'

  return (
    <form
      className="bg-white border border-gray-200 rounded-xl p-4 space-y-3"
      onSubmit={async e => {
        e.preventDefault()
        const n = Number(cantidad)
        if (!sku.trim() || cantidad.trim() === '' || !Number.isInteger(n) || n < 0) { setErr('Completá el código y una cantidad entera'); return }
        setEnviando(true)
        const r = await agregarFilaPublico(token, { deposito, sku, nombre: descripcion, contado: n }, nombre).catch(() => ({ error: 'Sin conexión, reintentá' }))
        setEnviando(false)
        if ('error' in r) { setErr(r.error); return }
        await onListo()
      }}
    >
      <p className="text-sm font-semibold text-gray-900">Agregar algo que no está en la lista</p>
      {depositos.length > 1 && (
        <select value={deposito} onChange={e => setDeposito(e.target.value as Deposito)} className={campo} aria-label="Depósito">
          {depositos.map(d => <option key={d} value={d}>{LABEL_DEPOSITO[d]}</option>)}
        </select>
      )}
      <input value={sku} onChange={e => setSku(e.target.value)} placeholder="Código o SKU de la caja" aria-label="Código o SKU" className={campo} />
      <input value={descripcion} onChange={e => setDescripcion(e.target.value)} placeholder="Qué es (marca y modelo)" aria-label="Descripción" className={campo} />
      <input type="number" inputMode="numeric" min={0} value={cantidad} onChange={e => setCantidad(e.target.value)} placeholder="Cantidad" aria-label="Cantidad" className={campo} />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={enviando} className="flex-1 bg-emerald-600 text-white rounded-lg py-3 font-semibold disabled:opacity-40">{enviando ? 'Guardando…' : 'Agregar'}</button>
        <button type="button" onClick={onCancelar} className="px-4 py-3 rounded-lg border border-gray-300 text-gray-700">Cancelar</button>
      </div>
    </form>
  )
}

// ─── Seriales ─────────────────────────────────────────────────────────────

const ESTILO_RESULTADO: Record<LecturaClasificada['resultado'], { caja: string; titulo: string }> = {
  validado: { caja: 'bg-emerald-50 border-emerald-300 text-emerald-900', titulo: 'Validado' },
  no_reconocido: { caja: 'bg-gray-100 border-gray-300 text-gray-700', titulo: 'No reconocido: probá el otro código de la caja' },
  alerta: { caja: 'bg-red-50 border-red-300 text-red-900', titulo: 'Alerta: separá este equipo' },
  repetido: { caja: 'bg-amber-50 border-amber-300 text-amber-900', titulo: 'Ya estaba leído' },
  descartado: { caja: 'bg-gray-100 border-gray-300 text-gray-600', titulo: 'No es un IMEI, se ignora' },
}

function Seriales({ token, nombre, conteo, setConteo }: {
  token: string; nombre: string; conteo: ConteoPublico; setConteo: (f: (c: ConteoPublico) => ConteoPublico) => void
}) {
  const claveCola = `conteo-inventario-cola-${token}`
  const [valor, setValor] = useState('')
  const [enCola, setEnCola] = useState(0)
  const [sinConexion, setSinConexion] = useState<string | null>(null)
  const [historial, setHistorial] = useState<LecturaClasificada[]>([])
  const cola = useRef<string[]>([])
  const enviando = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const persistir = useCallback(() => {
    localStorage.setItem(claveCola, JSON.stringify(cola.current))
    setEnCola(cola.current.length)
  }, [claveCola])

  const procesar = useCallback(async () => {
    if (enviando.current) return
    enviando.current = true
    try {
      while (cola.current.length > 0) {
        const lote = cola.current.slice(0, LOTE)
        const r = await registrarLecturas(token, lote, nombre).catch(() => ({ error: 'Sin conexión' }))
        if ('error' in r) { setSinConexion(r.error); return }
        setSinConexion(null)
        cola.current = cola.current.slice(lote.length)
        persistir()
        setHistorial(h => [...[...r.resultados].reverse(), ...h].slice(0, 30))
        setConteo(c => ({ ...c, progreso: r.progreso }))
      }
    } finally {
      enviando.current = false
    }
  }, [token, nombre, persistir, setConteo])

  // Retoma lo que quedó sin mandar y reintenta solo mientras haya cola
  useEffect(() => {
    try { cola.current = JSON.parse(localStorage.getItem(claveCola) ?? '[]') as string[] } catch { cola.current = [] }
    setEnCola(cola.current.length)
    procesar()
    const t = setInterval(() => { if (cola.current.length > 0) procesar() }, 4000)
    return () => clearInterval(t)
  }, [claveCola, procesar])

  function leer(e: React.FormEvent) {
    e.preventDefault()
    const v = valor.trim()
    setValor('')
    inputRef.current?.focus()
    if (!v) return
    cola.current.push(v)
    persistir()
    procesar()
  }

  const modelos = Object.entries(conteo.objetivos).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const totalObjetivo = modelos.reduce((s, [, n]) => s + n, 0)
  const totalValidado = modelos.reduce((s, [m, n]) => s + Math.min(conteo.progreso[m] ?? 0, n), 0)
  const ultimo = historial[0]

  return (
    <div className="space-y-3">
      <form onSubmit={leer} className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
        <label htmlFor="lectura" className="block text-sm font-semibold text-gray-900">Escaneá el código de la caja</label>
        <input
          id="lectura" ref={inputRef} autoFocus autoComplete="off" value={valor}
          onChange={e => setValor(e.target.value)}
          onBlur={() => setTimeout(() => inputRef.current?.focus(), 150)}
          placeholder="El lector escribe acá"
          className="w-full border-2 border-emerald-500 rounded-lg px-3 py-3 text-lg font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <p className="text-xs text-gray-500">
          Tomá los equipos de al menos 3 pallets o posiciones distintas por modelo. Si sale «no reconocido», escaneá el otro código de la misma caja.
        </p>
        {sinConexion && (
          <p role="alert" className="text-sm text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
            {sinConexion}. Seguí escaneando: hay {enCola} {enCola === 1 ? 'lectura guardada' : 'lecturas guardadas'} en este dispositivo y se mandan solas.
          </p>
        )}
        {!sinConexion && enCola > 0 && <p className="text-xs text-gray-500">Mandando {enCola}…</p>}
        {ultimo && (
          <div role="status" className={`border rounded-lg px-3 py-3 ${ESTILO_RESULTADO[ultimo.resultado].caja}`}>
            <p className="text-base font-bold">{ESTILO_RESULTADO[ultimo.resultado].titulo}</p>
            <p className="text-sm font-mono">{ultimo.codigo}</p>
            {ultimo.modelo && <p className="text-sm">{ultimo.modelo}</p>}
            {ultimo.motivo && <p className="text-sm font-semibold">{ultimo.motivo}</p>}
          </div>
        )}
      </form>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex justify-between text-xs font-semibold text-gray-600 uppercase tracking-wide">
          <span>Avance por modelo</span>
          <span>{totalValidado} de {totalObjetivo}</span>
        </div>
        <ul className="divide-y divide-gray-100">
          {modelos.map(([modelo, objetivo]) => {
            const n = conteo.progreso[modelo] ?? 0
            const listo = n >= objetivo
            return (
              <li key={modelo} className="px-4 py-2.5">
                <div className="flex justify-between items-baseline gap-3">
                  <span className={`text-sm ${listo ? 'text-emerald-700 font-semibold' : 'text-gray-900'}`}>{listo ? '✓ ' : ''}{modelo}</span>
                  <span className={`text-sm font-mono whitespace-nowrap ${listo ? 'text-emerald-700 font-semibold' : 'text-gray-700'}`}>{n}/{objetivo}</span>
                </div>
                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mt-1">
                  <div className={`h-full ${listo ? 'bg-emerald-500' : 'bg-emerald-300'}`} style={{ width: `${Math.min(100, (n / objetivo) * 100)}%` }} />
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      {historial.length > 1 && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase tracking-wide">Últimas lecturas de este dispositivo</div>
          <ul className="divide-y divide-gray-100 text-sm">
            {historial.slice(1).map((h, i) => (
              <li key={`${h.codigo}-${i}`} className="px-4 py-2 flex justify-between gap-3">
                <span className="font-mono text-gray-700 truncate">{h.codigo}</span>
                <span className={h.resultado === 'validado' ? 'text-emerald-700' : h.resultado === 'alerta' ? 'text-red-700 font-semibold' : 'text-gray-500'}>
                  {h.resultado === 'validado' ? h.modelo : h.resultado === 'alerta' ? h.motivo : h.resultado === 'repetido' ? 'ya leído' : h.resultado === 'no_reconocido' ? 'no reconocido' : 'ignorado'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
