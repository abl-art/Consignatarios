'use client'

import { useState, useRef, useEffect } from 'react'
import { fetchTodos, aplicarTodos, guardarNotasEventos, fetchNotasEventos } from './actions'
import { ColaGuardado, esPasajero, SIN_CONEXION, sinExcepcion, type EstadoGuardado } from '@/lib/cola-guardado'
import { aplicarOps, hoyArgentina, recordatoriosVencidos, type Todo, type TodoOp } from '@/lib/todos'

type WeekData = Record<string, Todo[]>

// ─── Utilidades de fecha ────────────────────────────────────────────────────

function getSemana(offset: number) {
  const hoy = hoyArgentina()
  const lunes = new Date(`${hoy}T00:00:00Z`)
  lunes.setUTCDate(lunes.getUTCDate() - ((lunes.getUTCDay() + 6) % 7) + offset * 7)
  const dias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'].map((nombre, i) => {
    const d = new Date(lunes)
    d.setUTCDate(lunes.getUTCDate() + i)
    const fecha = d.toISOString().slice(0, 10)
    return { fecha, label: `${nombre} ${fechaCorta(fecha)}`, esHoy: fecha === hoy }
  })
  return { hoy, dias }
}

function fechaCorta(fecha: string): string {
  const [, mes, dia] = fecha.split('-').map(Number)
  return `${dia}/${mes}`
}

// ─── LocalStorage backup ───────────────────────────────────────────────────

const LS_KEYS = {
  todos: 'notas_backup_todos',
  notasEventos: 'notas_backup_notasEventos',
} as const

function lsSet(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: value }))
  } catch { /* quota exceeded — ignore */ }
}

// ─── Save with retry ───────────────────────────────────────────────────────

async function saveWithRetry(
  fn: () => Promise<{ ok: true } | { ok: false; error: string }>,
  maxRetries = 3
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await sinExcepcion(fn)
    if (result.ok) return result
    if (attempt < maxRetries && ('corte' in result || esPasajero(result.error ?? ''))) {
      await new Promise(r => setTimeout(r, 500 * Math.pow(2, attempt)))
    } else {
      return result
    }
  }
  return { ok: false, error: SIN_CONEXION }
}

// ─── ToDo Tab (vista semanal) ───────────────────────────────────────────────

interface CalEvent {
  id: string
  titulo: string
  horaInicio: string
  horaFin: string
  asistentes: string[]
}

/** Clave única: las notas de eventos se guardan todas juntas. */
const EVENTOS = 'eventos'

type EventosMeta = Record<string, { texto?: string; color?: string; done?: boolean }>

export default function TodoTab({ initialData, initialNotasEventos, refresco, onAbrirNota }: {
  initialData: WeekData
  initialNotasEventos: EventosMeta
  /** Cambia cuando otra pestaña agregó un ToDo. */
  refresco: number
  onAbrirNota: (id: string) => void
}) {
  const [data, setData] = useState<WeekData>(initialData)
  const [weekOffset, setWeekOffset] = useState(0)
  const [eventos, setEventos] = useState<Record<string, CalEvent[]>>({})
  const [googleOk, setGoogleOk] = useState<boolean | null>(null)
  const [showCrear, setShowCrear] = useState<string | null>(null)
  const [eventoAbierto, setEventoAbierto] = useState<CalEvent | null>(null)
  const [notasEventos, setNotasEventos] = useState<EventosMeta>(initialNotasEventos)
  // Cada cola tiene su estado: que una termine no dice nada de la otra
  const [estadoTodos, setEstadoTodos] = useState<EstadoGuardado>({ tipo: 'guardado' })
  const [estadoEventos, setEstadoEventos] = useState<EstadoGuardado>({ tipo: 'guardado' })
  const colaEventosRef = useRef<ColaGuardado<EventosMeta> | null>(null)
  colaEventosRef.current ??= new ColaGuardado<EventosMeta>({
    guardar: (_, metas) => guardarNotasEventos(metas),
    alCambiar: (_, estado) => setEstadoEventos(estado),
    espera: 500,
  })
  const colaEventos = colaEventosRef.current
  const evDataRef = useRef(initialNotasEventos)
  // Última lista leída de la base, sin los cambios pendientes
  const baseRef = useRef<WeekData>(initialData)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  // Cambios que la base todavía no confirmó: se reaplican sobre lo que llega de ella
  const pendientes = useRef<TodoOp[]>([])
  const { hoy, dias } = getSemana(weekOffset)

  // Fetch fresh data from DB
  function syncFromDB() {
    enviarPendientes()
    // En la misma cola que los guardados, para no mostrar una lectura anterior a ellos
    saveQueue.current = saveQueue.current.then(async () => {
      // Sin cambios, aplicarTodos es una lectura que informa si falló. Exige operar:
      // quien solo puede ver usa fetchTodos, que ante una falla devuelve vacío.
      const r = await sinExcepcion(() => aplicarTodos([]))
      if (r.ok) {
        mostrar(r.todos)
        informar(null)
        return
      }
      const leidos = await fetchTodos().catch(() => ({})) as WeekData
      if (Object.keys(leidos).length > 0) mostrar(leidos)
      else if ('corte' in r || esPasajero(r.error)) informar('No se pudieron actualizar los ToDo.')
    })
    if (colaEventos.sucio(EVENTOS)) {
      void colaEventos.enviar(EVENTOS)
      return
    }
    const antes = evDataRef.current
    fetchNotasEventos().then(fresh => {
      // Vacío también puede ser una falla de lectura: queda lo que ya se ve.
      // Y si se editó mientras llegaba, esta lectura es vieja
      if (Object.keys(fresh).length === 0 || evDataRef.current !== antes) return
      setNotasEventos(fresh)
      evDataRef.current = fresh
    }).catch(() => {})
  }

  function informar(error: string | null) {
    if (error) setEstadoTodos({ tipo: 'error', error })
    // Pudo entrar otro cambio mientras se guardaba este
    else setEstadoTodos({ tipo: pendientes.current.length > 0 ? 'guardando' : 'guardado' })
  }

  // Al montar y cuando otra pestaña agrega un ToDo: cargar datos frescos
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { syncFromDB() }, [refresco])

  // Flush on hide + sync on visible (multi-device support)
  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        // Guardar al salir
        enviarPendientes()
        colaEventos.enviarTodo()
      } else {
        // Al volver: re-fetch para sincronizar con otros dispositivos
        syncFromDB()
      }
    }
    const onOnline = () => { enviarPendientes(); colaEventos.enviarTodo() }
    colaEventos.activa = true
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', onOnline)
      colaEventos.activa = false
      colaEventos.enviarTodo()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Cargar eventos de Google Calendar para la semana visible
  useEffect(() => {
    async function cargar() {
      const evMap: Record<string, CalEvent[]> = {}
      for (const dia of dias) {
        try {
          const res = await fetch(`/api/calendar?fecha=${dia.fecha}`)
          if (res.status === 401) { setGoogleOk(false); return }
          const json = await res.json()
          if (json.events) evMap[dia.fecha] = json.events
          setGoogleOk(true)
        } catch { /* skip */ }
      }
      setEventos(evMap)
    }
    cargar()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekOffset])

  function mostrar(base: WeekData) {
    baseRef.current = base
    const visible = aplicarOps(base, pendientes.current)
    lsSet(LS_KEYS.todos, visible)
    setData(visible)
  }

  // Envíos encadenados: cada uno lleva todo lo pendiente; si falla, queda para el próximo
  function enviarPendientes() {
    saveQueue.current = saveQueue.current.then(async () => {
      const lote = pendientes.current
      if (lote.length === 0) return
      setEstadoTodos({ tipo: 'guardando' })
      const result = await saveWithRetry(async () => {
        const r = await aplicarTodos(lote)
        if (r.ok) {
          pendientes.current = pendientes.current.slice(lote.length)
          mostrar(r.todos)
        }
        return r
      })
      if (!result.ok && result.error !== SIN_CONEXION && !esPasajero(result.error)) {
        // Rechazado (por ejemplo, sin permiso): repetirlo no sirve, así que se deshace en pantalla
        pendientes.current = pendientes.current.slice(lote.length)
        mostrar(baseRef.current)
      }
      informar(result.ok ? null : result.error)
    })
  }

  function cambiarTodos(op: TodoOp) {
    pendientes.current = [...pendientes.current, op]
    mostrar(baseRef.current)
    setEstadoTodos({ tipo: 'guardando' })
    enviarPendientes()
  }

  function getTodos(fecha: string): Todo[] { return data[fecha] || [] }

  function addTodo(fecha: string, text: string) {
    if (!text.trim()) return
    cambiarTodos({ t: 'add', fecha, item: { id: crypto.randomUUID(), text: text.trim(), done: false } })
  }
  function toggleTodo(fecha: string, id: string) {
    const actual = getTodos(fecha).find(t => t.id === id)
    if (actual) cambiarTodos({ t: 'set', fecha, id, cambios: { done: !actual.done } })
  }
  function deleteTodo(fecha: string, id: string) {
    cambiarTodos({ t: 'del', fecha, id })
  }
  function updateText(fecha: string, id: string, text: string) {
    cambiarTodos({ t: 'set', fecha, id, cambios: { text } })
  }

  function updateEventoMeta(eventId: string, partial: Partial<{ texto: string; color: string; done: boolean }>) {
    const updated = { ...evDataRef.current, [eventId]: { ...evDataRef.current[eventId], ...partial } }
    evDataRef.current = updated
    setNotasEventos(updated)
    lsSet(LS_KEYS.notasEventos, updated)
    colaEventos.editar(EVENTOS, updated)
  }

  function ciclarPrioridad(fecha: string, id: string) {
    const c = getTodos(fecha).find(t => t.id === id)?.prioridad || 'normal'
    const prioridad: Todo['prioridad'] = c === 'normal' ? 'negrita' : c === 'negrita' ? 'urgente' : 'normal'
    cambiarTodos({ t: 'set', fecha, id, cambios: { prioridad } })
  }

  const vencidos = recordatoriosVencidos(data, hoy)
  const error = [estadoTodos, estadoEventos].find(e => e.tipo === 'error')
  const guardado = estadoTodos.tipo === 'guardado' && estadoEventos.tipo === 'guardado'

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <button onClick={() => setWeekOffset(w => w - 1)} className="px-3 py-1.5 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200">&larr; Anterior</button>
        <div className="text-center">
          <p className="text-sm font-semibold text-gray-900">{`Semana ${fechaCorta(dias[0].fecha)} al ${fechaCorta(dias[4].fecha)}`}</p>
          <p role="status" className={`text-[10px] ${error ? 'text-red-600' : guardado ? 'text-green-600' : 'text-yellow-600'}`}>
            {error ? `● ${error.error}` : guardado ? '● Guardado' : '● Guardando...'}
          </p>
          {error && <button onClick={syncFromDB} className="text-xs text-magenta-600 hover:underline">Reintentar</button>}
          {weekOffset !== 0 && <button onClick={() => setWeekOffset(0)} className="text-xs text-magenta-600 hover:underline">Ir a esta semana</button>}
        </div>
        <div className="flex items-center gap-2">
          {googleOk === false && (
            <a href="/api/auth/google" className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700">
              Conectar Google Calendar
            </a>
          )}
          {googleOk && (
            <a
              href="/api/auth/google"
              title="Reconectar Google (renovar permisos de Calendar y Gmail)"
              className="text-[10px] text-green-600 hover:underline"
            >
              ● Google conectado — reconectar
            </a>
          )}
          <button onClick={() => setWeekOffset(w => w + 1)} className="px-3 py-1.5 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200">Siguiente &rarr;</button>
        </div>
      </div>
      {vencidos.length > 0 && (
        <section aria-label="Recordatorios vencidos" className="bg-white rounded-xl border border-amber-200 px-3 py-2 mb-3">
          <h2 className="text-xs font-semibold text-amber-800 mb-1">Vencidos ({vencidos.length})</h2>
          <ul className="space-y-1">
            {vencidos.map(({ fecha, todo }) => (
              <li key={todo.id} className="flex items-start gap-2 text-xs">
                <input type="checkbox" checked={false} onChange={() => toggleTodo(fecha, todo.id)} aria-label={`Marcar como hecho: ${todo.text}`} className="w-3.5 h-3.5 mt-0.5 accent-magenta-600 shrink-0" />
                <span className="shrink-0 text-amber-800 font-medium">{fechaCorta(fecha)}</span>
                {todo.notaId && <BotonNota texto={todo.text} onClick={() => onAbrirNota(todo.notaId!)} />}
                <span className="flex-1 min-w-0 break-words text-gray-800">{todo.text}</span>
                <button onClick={() => deleteTodo(fecha, todo.id)} aria-label={`Borrar: ${todo.text}`} className="shrink-0 px-1 text-gray-400 hover:text-red-600">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden flex flex-col" style={{ minHeight: 'calc(100vh - 220px)' }}>
        <div className="hidden md:grid md:grid-cols-5 border-b border-gray-200">
          {dias.map(dia => (
            <div key={dia.fecha} className={`px-3 py-2 text-xs font-semibold text-center border-r last:border-r-0 border-gray-200 ${dia.esHoy ? 'bg-magenta-50 text-magenta-700' : 'bg-gray-50 text-gray-600'}`}>{dia.label}</div>
          ))}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 flex-1">
          {dias.map(dia => (
            <DiaColumn key={dia.fecha} fecha={dia.fecha} label={dia.label} esHoy={dia.esHoy} todos={getTodos(dia.fecha)}
              eventos={eventos[dia.fecha] || []} googleOk={googleOk === true} notasEventos={notasEventos}
              onCrearEvento={() => setShowCrear(dia.fecha)} onClickEvento={ev => setEventoAbierto(ev)}
              onToggleEventoDone={id => updateEventoMeta(id, { done: !(notasEventos[id]?.done) })}
              onCiclarColorEvento={id => {
                const colores = ['blue', 'green', 'purple'] as const
                const current = notasEventos[id]?.color || 'blue'
                const idx = colores.indexOf(current as typeof colores[number])
                updateEventoMeta(id, { color: colores[(idx + 1) % colores.length] })
              }}
              onAbrirNota={onAbrirNota}
              onAdd={t => addTodo(dia.fecha, t)} onToggle={id => toggleTodo(dia.fecha, id)} onDelete={id => deleteTodo(dia.fecha, id)}
              onUpdateText={(id, t) => updateText(dia.fecha, id, t)} onCiclarPrioridad={id => ciclarPrioridad(dia.fecha, id)} />
          ))}
        </div>
      </div>

      {/* Modal crear evento */}
      {showCrear && <CrearEventoModal fecha={showCrear} onClose={() => setShowCrear(null)} />}

      {/* Panel notas del evento */}
      {eventoAbierto && (
        <EventoPanel
          evento={eventoAbierto}
          nota={(notasEventos[eventoAbierto.id]?.texto) || ''}
          onNotaChange={texto => updateEventoMeta(eventoAbierto.id, { texto })}
          onClose={() => setEventoAbierto(null)}
        />
      )}
    </div>
  )
}

function CrearEventoModal({ fecha, onClose }: { fecha: string; onClose: () => void }) {
  const [titulo, setTitulo] = useState('')
  const [horaInicio, setHoraInicio] = useState('09:00')
  const [horaFin, setHoraFin] = useState('10:00')
  const [email, setEmail] = useState('')
  const [notas, setNotas] = useState('')
  const [creando, setCreando] = useState(false)
  const [ok, setOk] = useState(false)

  async function crear() {
    if (!titulo.trim()) return
    setCreando(true)
    const res = await fetch('/api/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titulo, fecha, horaInicio, horaFin, email, notas }),
    })
    if (res.ok) { setOk(true); setTimeout(onClose, 1000) }
    setCreando(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl border border-gray-200 p-6 w-full max-w-md" onClick={e => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Nuevo evento — {new Date(fecha + 'T12:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        <div className="space-y-3">
          <input type="text" value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Título del evento" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500">Hora inicio</label>
              <input type="time" value={horaInicio} onChange={e => setHoraInicio(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500">Hora fin</label>
              <input type="time" value={horaFin} onChange={e => setHoraFin(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </div>
          </div>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email del invitado (opcional)" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <textarea value={notas} onChange={e => setNotas(e.target.value)} placeholder="Notas de preparación para la reunión..." rows={4} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm resize-none" />
        </div>
        <div className="flex gap-3 justify-end mt-4">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancelar</button>
          <button onClick={crear} disabled={creando || !titulo.trim()} className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50">
            {ok ? '✓ Creado' : creando ? 'Creando...' : 'Crear evento'}
          </button>
        </div>
      </div>
    </div>
  )
}

const COLOR_MAP: Record<string, { bg: string; text: string; hover: string; check: string }> = {
  blue: { bg: 'bg-blue-50', text: 'text-blue-700', hover: 'hover:bg-blue-100', check: 'accent-blue-600' },
  green: { bg: 'bg-emerald-50', text: 'text-emerald-700', hover: 'hover:bg-emerald-100', check: 'accent-emerald-600' },
  purple: { bg: 'bg-violet-50', text: 'text-violet-700', hover: 'hover:bg-violet-100', check: 'accent-violet-600' },
}

function DiaColumn({ label, esHoy, todos, eventos, googleOk, notasEventos, onAdd, onToggle, onDelete, onUpdateText, onCiclarPrioridad, onCrearEvento, onClickEvento, onToggleEventoDone, onCiclarColorEvento, onAbrirNota }: {
  fecha: string; label: string; esHoy: boolean; todos: Todo[]; eventos: CalEvent[]; googleOk: boolean
  notasEventos: EventosMeta
  onAdd: (t: string) => void; onToggle: (id: string) => void; onDelete: (id: string) => void
  onUpdateText: (id: string, t: string) => void; onCiclarPrioridad: (id: string) => void
  onCrearEvento: () => void; onClickEvento: (ev: CalEvent) => void
  onToggleEventoDone: (id: string) => void; onCiclarColorEvento: (id: string) => void
  onAbrirNota: (id: string) => void
}) {
  const [input, setInput] = useState('')

  const fmtHora = (iso: string) => {
    if (!iso || iso.length <= 10) return ''
    try { return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) } catch { return '' }
  }

  return (
    <div className={`border-r last:border-r-0 border-gray-200 p-2 ${esHoy ? 'bg-magenta-50/30' : ''}`}>
      {/* En celular los días van uno abajo del otro: cada uno lleva su título */}
      <p className={`md:hidden text-xs font-semibold mb-2 ${esHoy ? 'text-magenta-700' : 'text-gray-600'}`}>{label}</p>
      {/* Eventos de Google Calendar */}
      {eventos.length > 0 && (
        <div className="mb-2 space-y-1">
          {eventos.map(ev => {
            const meta = notasEventos[ev.id] || {}
            const tieneNotas = !!(meta.texto)
            const done = !!(meta.done)
            const color = COLOR_MAP[meta.color || 'blue'] || COLOR_MAP.blue
            return (
              <div key={ev.id} className={`flex items-start gap-1 px-1 py-0.5 ${color.bg} rounded text-[10px] ${done ? 'opacity-50' : ''}`}>
                <input type="checkbox" checked={done} onChange={() => onToggleEventoDone(ev.id)}
                  className={`w-3 h-3 mt-0.5 shrink-0 ${color.check}`} />
                <button onClick={() => onClickEvento(ev)}
                  className={`flex-1 flex items-start gap-1 ${color.text} ${color.hover} rounded text-left transition-colors min-w-0 ${done ? 'line-through' : ''}`}>
                  <span className="font-semibold shrink-0">{fmtHora(ev.horaInicio)}</span>
                  <span className="flex-1 truncate">{ev.titulo}</span>
                  {tieneNotas && <span className="shrink-0">📝</span>}
                </button>
                <button onClick={() => onCiclarColorEvento(ev.id)} title="Cambiar color"
                  className={`w-2.5 h-2.5 rounded-full shrink-0 mt-0.5 border ${
                    (meta.color || 'blue') === 'blue' ? 'bg-blue-500 border-blue-500' :
                    (meta.color) === 'green' ? 'bg-emerald-500 border-emerald-500' :
                    'bg-violet-500 border-violet-500'
                  }`} />
              </div>
            )
          })}
        </div>
      )}

      {/* ToDos */}
      <div className="space-y-1">
        {todos.map(t => {
          const p = t.prioridad || 'normal'
          const cls = t.done ? 'line-through text-gray-400' : p === 'urgente' ? 'text-red-600 font-bold' : p === 'negrita' ? 'text-gray-900 font-bold' : 'text-gray-800'
          return (
            <div key={t.id} className="flex items-start gap-1.5 group">
              <input type="checkbox" checked={t.done} onChange={() => onToggle(t.id)} className="w-3.5 h-3.5 mt-0.5 accent-magenta-600 shrink-0" />
              {t.recordatorio && t.notaId && <BotonNota texto={t.text} onClick={() => onAbrirNota(t.notaId!)} />}
              {/* El texto invisible le da el alto al campo, para que no se corte */}
              <div className="relative flex-1 min-w-0 text-xs">
                <div aria-hidden="true" className={`invisible whitespace-pre-wrap break-words ${cls}`}>{t.text + ' '}</div>
                <textarea value={t.text} onChange={e => onUpdateText(t.id, e.target.value)} rows={1} aria-label="Texto de la tarea"
                  className={`absolute inset-0 w-full h-full bg-transparent border-none outline-none p-0 resize-none overflow-hidden ${cls}`} />
              </div>
              <button onClick={() => onCiclarPrioridad(t.id)} title={p === 'normal' ? 'Importante' : p === 'negrita' ? 'Urgente' : 'Normal'}
                className={`shrink-0 mt-0.5 w-3 h-3 rounded-full border transition-colors ${p === 'urgente' ? 'bg-red-500 border-red-500' : p === 'negrita' ? 'bg-gray-700 border-gray-700' : 'bg-transparent border-gray-300 opacity-0 group-hover:opacity-100'}`} />
              <button onClick={() => onDelete(t.id)} className="text-gray-200 hover:text-red-500 opacity-0 group-hover:opacity-100 shrink-0 mt-0.5">
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          )
        })}
      </div>
      <div className="flex gap-1 mt-2">
        <input type="text" value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && input.trim()) { onAdd(input); setInput('') } }}
          placeholder="+ tarea..." className="flex-1 min-w-0 text-xs text-gray-400 bg-transparent border-none outline-none p-0 placeholder:text-gray-300" />
        {input.trim() && (
          <button onClick={() => { onAdd(input); setInput('') }} className="text-xs text-magenta-600 font-bold shrink-0">+</button>
        )}
      </div>
      {googleOk && (
        <button onClick={onCrearEvento} className="text-[10px] text-blue-500 hover:text-blue-700 mt-1">
          + evento
        </button>
      )}
    </div>
  )
}

function BotonNota({ texto, onClick }: { texto: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title="Abrir la nota" aria-label={`Abrir la nota: ${texto}`}
      className="shrink-0 mt-px text-magenta-600 hover:text-magenta-800">
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </button>
  )
}

// ─── Panel de evento (notas + edición horario/invitados) ────────────────────

function EventoPanel({ evento, nota, onNotaChange, onClose }: {
  evento: CalEvent; nota: string; onNotaChange: (t: string) => void; onClose: () => void
}) {
  const fh = (iso: string) => {
    if (!iso || iso.length <= 10) return ''
    try { return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }).slice(0, 5) } catch { return '' }
  }
  const getFecha = (iso: string) => {
    if (!iso || iso.length <= 10) return iso || ''
    try { return new Date(iso).toISOString().slice(0, 10) } catch { return '' }
  }

  const [horaInicio, setHoraInicio] = useState(fh(evento.horaInicio))
  const [horaFin, setHoraFin] = useState(fh(evento.horaFin))
  const [nuevoEmail, setNuevoEmail] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [msgOk, setMsgOk] = useState('')
  const fecha = getFecha(evento.horaInicio)

  async function guardarCambios() {
    setGuardando(true)
    setMsgOk('')
    const res = await fetch('/api/calendar', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: evento.id,
        horaInicio, horaFin, fecha,
        email: nuevoEmail || undefined,
      }),
    })
    if (res.ok) {
      setMsgOk('Actualizado')
      setNuevoEmail('')
      setTimeout(() => setMsgOk(''), 2000)
    }
    setGuardando(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl border border-gray-200 p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">{evento.titulo}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {/* Horario editable */}
        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="text-xs text-gray-500">Hora inicio</label>
            <input type="time" value={horaInicio} onChange={e => setHoraInicio(e.target.value)} className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="text-xs text-gray-500">Hora fin</label>
            <input type="time" value={horaFin} onChange={e => setHoraFin(e.target.value)} className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm" />
          </div>
        </div>

        {/* Invitados actuales */}
        {evento.asistentes.length > 0 && (
          <div className="mb-3">
            <p className="text-xs text-gray-500 mb-1">Invitados</p>
            <div className="flex flex-wrap gap-1">
              {evento.asistentes.map(a => (
                <span key={a} className="px-2 py-0.5 text-xs bg-gray-100 text-gray-600 rounded-full">{a}</span>
              ))}
            </div>
          </div>
        )}

        {/* Agregar invitado */}
        <div className="mb-3">
          <input type="email" value={nuevoEmail} onChange={e => setNuevoEmail(e.target.value)} placeholder="Agregar invitado (email)..."
            className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm" />
        </div>

        <button onClick={guardarCambios} disabled={guardando}
          className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 mb-4">
          {msgOk || (guardando ? 'Guardando...' : 'Guardar cambios en Calendar')}
        </button>

        {/* Notas privadas */}
        <div className="border-t border-gray-200 pt-3">
          <p className="text-xs font-medium text-gray-600 mb-2">Mis notas (privadas)</p>
          <textarea
            value={nota}
            onChange={e => onNotaChange(e.target.value)}
            placeholder="Preparación, agenda, puntos a tratar..."
            className="w-full min-h-[180px] p-3 border border-gray-200 rounded-lg text-sm resize-y focus:outline-none focus:ring-2 focus:ring-blue-500"
            spellCheck={false}
          />
          <p className="text-[10px] text-gray-400 mt-1">Se guardan automáticamente. No se comparten con los invitados.</p>
        </div>
      </div>
    </div>
  )
}
