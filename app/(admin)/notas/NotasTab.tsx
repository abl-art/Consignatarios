'use client'

import { useEffect, useRef, useState } from 'react'
import { crearRecordatorio } from './arbol-actions'
import ArbolNotas from './ArbolNotas'
import Dialogo, { BOTON_PRIMARIO, BOTON_SECUNDARIO, CAJA_ERROR } from './Dialogo'
import EditorNota from './EditorNota'
import { useNotas, type Aviso } from './useNotas'
import { generarBorrador } from '@/lib/actions/mail-borradores'
import { sinExcepcion } from '@/lib/cola-guardado'
import type { MailBorrador } from '@/lib/mail-borradores'
import { rutaDe } from '@/lib/notas-arbol'
import { diaHabil, hoyArgentina } from '@/lib/todos'

function fechaLarga(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`)
  return `${d.toLocaleDateString('es-AR', { weekday: 'long', timeZone: 'UTC' })} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`
}

const NO_GUARDO = 'No se pudo guardar la nota. Revisá el aviso de guardado y probá de nuevo.'

export default function NotasTab({ pedido, onRecordatorio, onBorrador }: {
  /** Nota que otra pestaña pidió abrir. Cada pedido es un objeto nuevo. */
  pedido: { id: string } | null
  onRecordatorio: () => void
  onBorrador: (b: MailBorrador) => void
}) {
  const notas = useNotas()
  const { nodos, seleccion, aviso, carga, setAviso, cerrarAviso } = notas
  const [dialogo, setDialogo] = useState<{ tipo: 'recordatorio' | 'mail'; id: string } | null>(null)
  // El recordatorio y el mail usan el título: esperan a que termine de cambiar
  const renombrando = useRef<Promise<unknown>>(Promise.resolve())

  const nodo = nodos.find(n => n.id === seleccion)
  const seleccionarRef = useRef(notas.seleccionar)
  seleccionarRef.current = notas.seleccionar

  const atendido = useRef<typeof pedido>(null)
  useEffect(() => {
    if (!pedido || pedido === atendido.current || carga !== 'lista') return
    atendido.current = pedido
    if (rutaDe(nodos, pedido.id)) seleccionarRef.current(pedido.id)
    else setAviso({ tipo: 'alerta', texto: 'La nota de ese recordatorio ya no existe.' })
  }, [pedido, carga, nodos, setAviso])

  useEffect(() => {
    if (aviso?.tipo !== 'ok') return
    const t = setTimeout(cerrarAviso, aviso.accion ? 20_000 : 6_000)
    return () => clearTimeout(t)
  }, [aviso, cerrarAviso])

  if (carga === 'cargando') return <p className="text-sm text-gray-500 py-10 text-center">Cargando notas…</p>
  if (carga === 'error') {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
        <p role="alert" className="text-sm text-red-700 mb-3">No se pudieron cargar las notas. {notas.errorCarga}</p>
        <button type="button" onClick={() => void notas.refrescar()} className={BOTON_PRIMARIO}>Reintentar</button>
      </div>
    )
  }

  return (
    <div>
      {aviso && <CajaAviso aviso={aviso} onCerrar={cerrarAviso} />}
      {notas.errorCarga && (
        <div role="alert" className="flex items-center gap-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
          <span className="flex-1">No se pudo actualizar el árbol: puede faltar algo de otro dispositivo.</span>
          <button type="button" onClick={() => void notas.refrescar()} className="font-semibold hover:underline">Actualizar</button>
        </div>
      )}
      {notas.recuperables.map(r => (
        <div key={r.clave} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
          <span className="flex-1 min-w-[200px]">
            Quedó texto sin guardar en «{r.titulo}» del {new Date(r.ts).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}.
          </span>
          <button type="button" onClick={() => void notas.recuperar(r)} className="font-semibold hover:underline">Recuperar</button>
          <button type="button" onClick={() => notas.olvidar(r)} className="hover:underline">Descartar</button>
        </div>
      ))}

      <div className="flex gap-4 items-start">
        <div className={`w-full md:w-72 shrink-0 ${nodo ? 'hidden md:block' : ''}`}>
          <ArbolNotas
            nodos={nodos}
            seleccion={seleccion}
            estados={notas.estados}
            onSeleccionar={notas.seleccionar}
            onCrear={notas.crear}
            onRenombrar={notas.renombrar}
            onMover={notas.mover}
            onEliminar={notas.eliminar}
          />
        </div>
        <div className={`flex-1 min-w-0 ${nodo ? '' : 'hidden md:block'}`}>
          {nodo ? (
            <EditorNota
              nodo={nodo}
              ruta={rutaDe(nodos, nodo.id) || nodo.titulo}
              revision={notas.revision}
              estado={notas.estados[nodo.id]}
              cargarTexto={notas.cargarTexto}
              onEditar={notas.editar}
              onReintentar={() => void notas.guardarAhora(nodo.id)}
              onRenombrar={titulo => {
                const p = notas.renombrar(nodo.id, titulo)
                renombrando.current = p
                return p
              }}
              onRecordatorio={() => setDialogo({ tipo: 'recordatorio', id: nodo.id })}
              onMail={() => setDialogo({ tipo: 'mail', id: nodo.id })}
              onVolver={() => notas.seleccionar(null)}
            />
          ) : (
            <p className="text-sm text-gray-500 py-16 text-center">Elegí una pestaña para ver su nota.</p>
          )}
        </div>
      </div>

      {dialogo?.tipo === 'recordatorio' && (
        <DialogoRecordatorio
          ruta={rutaDe(nodos, dialogo.id)}
          crear={async fecha => {
            await renombrando.current
            return sinExcepcion(() => crearRecordatorio(dialogo.id, fecha))
          }}
          onListo={fecha => {
            setDialogo(null)
            setAviso({ tipo: 'ok', texto: `Recordatorio agregado en ToDo para el ${fechaLarga(fecha)}.` })
            onRecordatorio()
          }}
          onCerrar={() => setDialogo(null)}
        />
      )}
      {dialogo?.tipo === 'mail' && (
        <DialogoMail
          generar={async indicacion => {
            await renombrando.current
            const id = await notas.guardarAhora(dialogo.id)
            if (!id) return { ok: false, error: NO_GUARDO }
            const r = await sinExcepcion(() => generarBorrador(id, indicacion))
            if (!r.ok && 'corte' in r) {
              return { ok: false, error: 'Se cortó la conexión. Antes de repetir, fijate en Mails > Borradores si el boceto llegó a crearse.' }
            }
            return r
          }}
          onListo={b => { setDialogo(null); onBorrador(b) }}
          onCerrar={() => setDialogo(null)}
        />
      )}
    </div>
  )
}

const COLOR_AVISO = {
  ok: 'text-green-800 bg-green-50 border-green-200',
  alerta: 'text-amber-800 bg-amber-50 border-amber-200',
  error: 'text-red-700 bg-red-50 border-red-200',
}

function CajaAviso({ aviso, onCerrar }: { aviso: Aviso; onCerrar: () => void }) {
  return (
    <div role={aviso.tipo === 'ok' ? 'status' : 'alert'} className={`flex items-center gap-3 text-sm border rounded-lg px-3 py-2 mb-3 ${COLOR_AVISO[aviso.tipo]}`}>
      <span className="flex-1 min-w-0 break-words">{aviso.texto}</span>
      {aviso.accion && (
        <button type="button" onClick={() => { onCerrar(); aviso.accion?.alTocar() }} className="font-semibold underline hover:no-underline">
          {aviso.accion.label}
        </button>
      )}
      <button type="button" onClick={onCerrar} aria-label="Cerrar aviso" className="text-lg leading-none px-1 opacity-60 hover:opacity-100">×</button>
    </div>
  )
}

function DialogoRecordatorio({ ruta, crear, onListo, onCerrar }: {
  ruta: string
  crear: (fecha: string) => Promise<{ ok: true; fecha: string } | { ok: false; error: string }>
  onListo: (fecha: string) => void
  onCerrar: () => void
}) {
  const hoy = hoyArgentina()
  const [fecha, setFecha] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valida = fecha >= hoy
  const dia = valida ? diaHabil(fecha) : ''

  async function agregar() {
    setOcupado(true)
    setError(null)
    const r = await crear(fecha)
    setOcupado(false)
    if (r.ok) onListo(r.fecha)
    else setError(r.error)
  }

  return (
    <Dialogo titulo="Agregar recordatorio" ocupado={ocupado} onCerrar={onCerrar}>
      <form onSubmit={e => { e.preventDefault(); if (valida && !ocupado) void agregar() }}>
        <p className="text-sm text-gray-600 mb-3 break-words">En ToDo va a decir «{ruta}».</p>
        <label className="block text-xs text-gray-600">
          Fecha
          <input
            type="date"
            data-foco
            min={hoy}
            value={fecha}
            onChange={e => setFecha(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-900 focus:outline-none focus:border-magenta-600"
          />
        </label>
        {dia && dia !== fecha && (
          <p role="status" className="text-xs text-amber-800 mt-2">Cae fin de semana: pasa al {fechaLarga(dia)}.</p>
        )}
        {fecha && !valida && <p role="alert" className="text-xs text-red-700 mt-2">Elegí desde hoy en adelante.</p>}
        {error && <p role="alert" className={`${CAJA_ERROR} mt-3`}>{error}</p>}
        <div className="flex gap-2 justify-end mt-4">
          <button type="button" onClick={onCerrar} disabled={ocupado} className={BOTON_SECUNDARIO}>Cancelar</button>
          <button type="submit" disabled={!valida || ocupado} className={BOTON_PRIMARIO}>{ocupado ? 'Agregando…' : 'Agregar'}</button>
        </div>
      </form>
    </Dialogo>
  )
}

function DialogoMail({ generar, onListo, onCerrar }: {
  generar: (indicacion: string) => Promise<{ ok: true; borrador: MailBorrador } | { ok: false; error: string }>
  onListo: (b: MailBorrador) => void
  onCerrar: () => void
}) {
  const [indicacion, setIndicacion] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function redactar() {
    setOcupado(true)
    setError(null)
    const r = await generar(indicacion)
    setOcupado(false)
    if (r.ok) onListo(r.borrador)
    else setError(r.error)
  }

  return (
    <Dialogo titulo="Mandar mail" ocupado={ocupado} onCerrar={onCerrar}>
      <p className="text-sm text-gray-600 mb-3">La IA redacta un boceto con esta nota. Queda en Mails para que lo revises y lo mandes vos.</p>
      <label className="block text-xs text-gray-600">
        ¿Qué querés pedir o decir? (opcional)
        <textarea
          data-foco
          rows={3}
          maxLength={2000}
          value={indicacion}
          disabled={ocupado}
          onChange={e => setIndicacion(e.target.value)}
          placeholder="Pedile precio para 200 unidades"
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-900 resize-none focus:outline-none focus:border-magenta-600"
        />
      </label>
      {ocupado && <p role="status" className="text-xs text-gray-600 mt-2">Redactando. Puede tardar hasta un minuto.</p>}
      {error && <p role="alert" className={`${CAJA_ERROR} mt-3`}>{error}</p>}
      <div className="flex gap-2 justify-end mt-4">
        <button type="button" onClick={onCerrar} disabled={ocupado} className={BOTON_SECUNDARIO}>Cancelar</button>
        <button type="button" onClick={() => void redactar()} disabled={ocupado} className={BOTON_PRIMARIO}>
          {ocupado ? 'Redactando…' : 'Redactar boceto'}
        </button>
      </div>
    </Dialogo>
  )
}
