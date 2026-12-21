'use client'

// Objetivos del equipo: uno por trimestre, con tareas que pesan un % del
// objetivo. Las tildadas suman al avance del trimestre y al acumulado del año.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getObjetivos, guardarEnunciado, agregarPersonaEquipo, crearTareaObjetivo, editarTareaObjetivo, tildarTareaObjetivo, borrarTareaObjetivo,
} from '@/lib/actions/objetivos'
import {
  TRIMESTRES, avanceAnio, avanceTrimestre, esPeso, etiquetaAnio, pct, periodoDe, pesoAsignado,
  MAX_ENUNCIADO, MAX_NOMBRE, MAX_TITULO, MESES_TRIMESTRE, type ObjetivosAnio, type TareaObjetivo, type Trimestre,
} from '@/lib/objetivos'
import { hoyArgentina } from '@/lib/todos'

const TARJETA = 'bg-white rounded-xl border border-gray-200 p-5 space-y-4 min-w-0'
const CAMPO = 'border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-magenta-300'
/** "12,5" o "12.5" → 12.5; null si no es un peso válido. */
function leerPeso(texto: string): number | null {
  const n = Number(texto.trim().replace(',', '.'))
  return texto.trim() && esPeso(n) ? n : null
}

function Barra({ valor, nombre, clase }: { valor: number; nombre: string; clase: string }) {
  return (
    <div role="progressbar" aria-label={nombre} aria-valuemin={0} aria-valuemax={100} aria-valuenow={valor} className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
      <div className={`h-full rounded-full transition-all ${clase}`} style={{ width: `${valor}%` }} />
    </div>
  )
}

function Responsable({ valor, equipo, nombre, onCambio }: { valor: string; equipo: string[]; nombre: string; onCambio: (v: string) => void }) {
  // Quien ya no figure en el equipo se sigue viendo en las tareas que tenía
  const opciones = valor && !equipo.includes(valor) ? [...equipo, valor] : equipo
  return (
    <select aria-label={nombre} value={valor} onChange={e => onCambio(e.target.value)} className={`max-w-[11rem] bg-white ${CAMPO}`}>
      <option value="">Sin asignar</option>
      {opciones.map(n => <option key={n} value={n}>{n}</option>)}
    </select>
  )
}

export default function ObjetivosPanel() {
  const hoy = useRef(periodoDe(hoyArgentina())).current
  const [anio, setAnio] = useState(hoy.anio)
  const [q, setQ] = useState<Trimestre>(hoy.trimestre)
  const [datos, setDatos] = useState<ObjetivosAnio | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enCurso, setEnCurso] = useState(0) // guardados en vuelo: pueden superponerse
  const ocupado = enCurso > 0
  const alta = useRef(false) // evita que un doble Enter cargue dos veces
  const [enunciado, setEnunciado] = useState('')
  const [titulo, setTitulo] = useState('')
  const [peso, setPeso] = useState('')
  const [quien, setQuien] = useState('')
  const [persona, setPersona] = useState<string | null>(null) // null = el alta de persona está cerrada
  const [edicion, setEdicion] = useState<{ id: string; titulo: string; peso: string; quien: string } | null>(null)
  const [porBorrar, setPorBorrar] = useState<string | null>(null)
  const pedido = useRef(0)

  const cargar = useCallback(async (a: number) => {
    const turno = ++pedido.current
    const r = await getObjetivos(a).catch(() => ({ ok: false as const, error: 'No se pudo conectar. Probá de nuevo.' }))
    if (turno !== pedido.current) return // llegó tarde: ya se pidió otra cosa
    if (r.ok) setDatos(r.objetivos)
    else setError(r.error)
  }, [])

  useEffect(() => { setDatos(null); void cargar(anio) }, [anio, cargar])

  const guardado = datos?.enunciados[q] ?? ''
  // El texto en pantalla sigue a lo guardado solo al cambiar de trimestre o al llegar datos
  useEffect(() => { setEnunciado(guardado) }, [guardado, q, anio])
  useEffect(() => { setEdicion(null); setPorBorrar(null); setError(null) }, [q, anio])

  async function hacer(accion: () => Promise<{ ok?: true; error?: string }>): Promise<boolean> {
    setError(null)
    setEnCurso(n => n + 1)
    const r = await accion().catch(() => ({ error: 'No se pudo conectar. Probá de nuevo.' } as { ok?: true; error?: string }))
    if (r.error) setError(r.error)
    await cargar(anio)
    setEnCurso(n => n - 1)
    return !r.error
  }

  const tareas = (datos?.tareas ?? []).filter(t => t.trimestre === q)
  const todas = datos?.tareas ?? []
  const asignado = pesoAsignado(todas, q)
  const avance = avanceTrimestre(todas, q)
  const pesoNuevo = leerPeso(peso)

  async function agregar() {
    if (!titulo.trim() || pesoNuevo === null || alta.current) return
    alta.current = true
    if (await hacer(() => crearTareaObjetivo(anio, q, titulo, pesoNuevo, quien || null))) { setTitulo(''); setPeso('') }
    alta.current = false
  }

  async function sumarPersona() {
    if (!persona?.trim() || alta.current) return
    alta.current = true
    let guardada = ''
    if (await hacer(async () => { const r = await agregarPersonaEquipo(persona); guardada = r.nombre ?? ''; return r })) {
      setPersona(null)
      if (guardada) setQuien(guardada)
    }
    alta.current = false
  }

  async function guardarEdicion() {
    const p = edicion && leerPeso(edicion.peso)
    if (!edicion || !edicion.titulo.trim() || !p) { setError('Revisá la tarea y el peso (de 0,01 a 100).'); return }
    if (await hacer(() => editarTareaObjetivo(edicion.id, edicion.titulo, p, edicion.quien || null))) setEdicion(null)
  }

  function tildar(t: TareaObjetivo) {
    // Se ve al instante; si falla, la recarga lo vuelve atrás
    setDatos(d => d && { ...d, tareas: d.tareas.map(x => (x.id === t.id ? { ...x, realizada: !t.realizada } : x)) })
    void hacer(() => tildarTareaObjetivo(t.id, !t.realizada))
  }

  return (
    <section aria-label="Objetivos del equipo" className="grid gap-5 items-start lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className={TARJETA}>
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-gray-900 flex-1">Objetivos del equipo</h2>
        <button type="button" aria-label="Año anterior" onClick={() => setAnio(a => Math.max(2020, a - 1))} className="w-7 h-7 rounded text-gray-500 hover:bg-gray-100">‹</button>
        <span className="text-sm font-semibold text-gray-900 tabular-nums" title={`Abril de ${anio} a marzo de ${anio + 1}`}>{etiquetaAnio(anio)}</span>
        <button type="button" aria-label="Año siguiente" onClick={() => setAnio(a => Math.min(2100, a + 1))} className="w-7 h-7 rounded text-gray-500 hover:bg-gray-100">›</button>
      </div>

      <div>
        <div className="flex items-baseline justify-between text-xs mb-1">
          <span className="font-medium text-gray-700">Acumulado del año</span>
          <span className="font-semibold text-gray-900 tabular-nums">{datos ? pct(avanceAnio(todas)) : '…'}</span>
        </div>
        <Barra valor={datos ? avanceAnio(todas) : 0} nombre={`Acumulado del año ${etiquetaAnio(anio)}`} clase="bg-gray-900" />
        <p className="text-[11px] text-gray-500 mt-1">El año va de abril a marzo. Cada trimestre vale un cuarto.</p>
      </div>

      <div role="tablist" aria-label="Trimestre" className="flex gap-1.5">
        {TRIMESTRES.map(n => (
          <button
            key={n}
            type="button"
            role="tab"
            aria-selected={q === n}
            title={MESES_TRIMESTRE[n]}
            onClick={() => setQ(n)}
            className={`flex-1 min-w-0 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400 ${
              q === n ? 'bg-magenta-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Q{n}
            <span className={`block text-[10px] font-normal tabular-nums ${q === n ? 'text-magenta-100' : 'text-gray-500'}`}>
              {datos ? pct(avanceTrimestre(todas, n)) : '…'}{n === hoy.trimestre && anio === hoy.anio ? ' · actual' : ''}
            </span>
          </button>
        ))}
      </div>

      {datos && (
        <>
          <div>
            <label htmlFor="objetivo-enunciado" className="block text-xs font-medium text-gray-700 mb-1">Objetivo del Q{q} <span className="font-normal text-gray-500">({MESES_TRIMESTRE[q]})</span></label>
            <textarea
              id="objetivo-enunciado"
              value={enunciado}
              maxLength={MAX_ENUNCIADO}
              rows={3}
              onChange={e => setEnunciado(e.target.value)}
              onBlur={() => { if (enunciado.trim() !== guardado) void hacer(() => guardarEnunciado(anio, q, enunciado)) }}
              placeholder="¿Qué queremos lograr este trimestre?"
              className={`w-full ${CAMPO}`}
            />
            <p className="text-[11px] text-gray-500">{enunciado.trim() !== guardado ? 'Sin guardar: se guarda al salir del cuadro.' : guardado ? 'Guardado.' : ''}</p>
          </div>

          <div>
            <div className="flex items-baseline justify-between text-xs mb-1">
              <span className="font-medium text-gray-700">Cumplimiento del Q{q}</span>
              <span className="font-semibold text-gray-900 tabular-nums">{pct(avance)}</span>
            </div>
            <Barra valor={avance} nombre={`Cumplimiento del Q${q}`} clase="bg-magenta-500" />
            <p className={`text-[11px] mt-1 ${asignado < 100 && tareas.length ? 'text-amber-700' : 'text-gray-500'}`}>
              {tareas.length === 0
                ? 'Todavía no hay tareas.'
                : asignado < 100
                  ? `Pesos asignados: ${pct(asignado)}. Falta repartir ${pct(100 - asignado)} para poder llegar a 100%.`
                  : 'Pesos asignados: 100%.'}
            </p>
          </div>

        </>
      )}
      </div>

      <div className={TARJETA}>
      <h3 className="text-sm font-semibold text-gray-900">Tareas del Q{q}</h3>
      {!datos ? (
        <p className="text-sm text-gray-400">{error ? '' : 'Cargando…'}</p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100">
            {tareas.map(t => edicion?.id === t.id ? (
              <li key={t.id} className="py-2 flex flex-wrap items-center gap-2">
                <input aria-label="Tarea" value={edicion.titulo} maxLength={MAX_TITULO} onChange={e => setEdicion({ ...edicion, titulo: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Enter') void guardarEdicion(); if (e.key === 'Escape') setEdicion(null) }} className={`flex-1 min-w-[140px] ${CAMPO}`} autoFocus />
                <input aria-label="Peso en %" value={edicion.peso} inputMode="decimal" onChange={e => setEdicion({ ...edicion, peso: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Enter') void guardarEdicion(); if (e.key === 'Escape') setEdicion(null) }} className={`w-20 text-right ${CAMPO}`} />
                <Responsable valor={edicion.quien} equipo={datos.equipo} nombre="Responsable" onCambio={v => setEdicion({ ...edicion, quien: v })} />
                <button type="button" onClick={() => void guardarEdicion()} disabled={ocupado} className="text-xs font-semibold text-white bg-gray-900 rounded-lg px-3 py-2 hover:bg-gray-700 disabled:opacity-50">Guardar</button>
                <button type="button" onClick={() => setEdicion(null)} className="text-xs text-gray-600 rounded-lg px-2 py-2 hover:bg-gray-100">Cancelar</button>
              </li>
            ) : (
              <li key={t.id} className="py-2 flex items-start gap-2">
                <input type="checkbox" id={`obj-${t.id}`} checked={t.realizada} onChange={() => tildar(t)} className="mt-0.5 h-4 w-4 accent-magenta-600" />
                <div className="flex-1 min-w-0">
                  <label htmlFor={`obj-${t.id}`} className={`text-sm break-words ${t.realizada ? 'line-through text-gray-400' : 'text-gray-900'}`}>{t.titulo}</label>
                  <p className={`text-[11px] ${t.responsable ? 'text-gray-600' : 'text-gray-400'}`}>{t.responsable ?? 'Sin asignar'}</p>
                </div>
                <span className="text-xs font-semibold text-gray-700 tabular-nums whitespace-nowrap">{pct(t.peso)}</span>
                <button type="button" aria-label={`Editar ${t.titulo}`} onClick={() => { setPorBorrar(null); setEdicion({ id: t.id, titulo: t.titulo, peso: String(t.peso).replace('.', ','), quien: t.responsable ?? '' }) }}
                  className="text-xs text-gray-500 rounded px-1.5 py-0.5 hover:bg-gray-100 hover:text-gray-900">Editar</button>
                <button type="button" aria-label={`Eliminar ${t.titulo}`} disabled={ocupado}
                  onClick={() => { if (porBorrar !== t.id) { setPorBorrar(t.id); return } setPorBorrar(null); void hacer(() => borrarTareaObjetivo(t.id)) }}
                  className={`text-xs rounded px-1.5 py-0.5 whitespace-nowrap ${porBorrar === t.id ? 'bg-red-600 text-white' : 'text-gray-400 hover:text-red-600 hover:bg-red-50'}`}>
                  {porBorrar === t.id ? '¿Eliminar?' : '✕'}
                </button>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-2">
            <input aria-label="Nueva tarea" value={titulo} maxLength={MAX_TITULO} onChange={e => setTitulo(e.target.value)} onKeyDown={e => e.key === 'Enter' && void agregar()}
              placeholder="Nueva tarea" className={`flex-1 min-w-[140px] ${CAMPO}`} />
            <div className="relative">
              <input aria-label="Peso de la nueva tarea en %" value={peso} inputMode="decimal" onChange={e => setPeso(e.target.value)} onKeyDown={e => e.key === 'Enter' && void agregar()}
                placeholder="Peso" className={`w-24 pr-6 text-right ${CAMPO}`} />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 pointer-events-none">%</span>
            </div>
            <Responsable valor={quien} equipo={datos.equipo} nombre="Responsable de la nueva tarea" onCambio={setQuien} />
            <button type="button" aria-label="Agregar una persona al equipo" title="Agregar una persona al equipo" aria-expanded={persona !== null}
              onClick={() => setPersona(p => (p === null ? '' : null))} className="w-9 h-9 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50">+</button>
            <button type="button" onClick={() => void agregar()} disabled={!titulo.trim() || pesoNuevo === null}
              className="bg-gray-900 text-white text-sm px-4 py-2 rounded-lg hover:bg-gray-700 disabled:opacity-50">Agregar</button>
          </div>
          {persona !== null && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2">
              <input aria-label="Nombre de la persona" value={persona} maxLength={MAX_NOMBRE} autoFocus onChange={e => setPersona(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void sumarPersona(); if (e.key === 'Escape') setPersona(null) }} placeholder="Nombre de la persona" className={`flex-1 min-w-[140px] bg-white ${CAMPO}`} />
              <button type="button" onClick={() => void sumarPersona()} disabled={!persona.trim()} className="text-xs font-semibold text-white bg-gray-900 rounded-lg px-3 py-2 hover:bg-gray-700 disabled:opacity-50">Sumar al equipo</button>
              <button type="button" onClick={() => setPersona(null)} className="text-xs text-gray-600 rounded-lg px-2 py-2 hover:bg-gray-100">Cancelar</button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      </div>
    </section>
  )
}
