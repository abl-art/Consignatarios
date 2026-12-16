'use client'

import { useEffect, useRef, useState } from 'react'
import Dialogo, { BOTON_SECUNDARIO, CAJA_ERROR, useEnvio } from './Dialogo'
import type { EstadoGuardado } from '@/lib/cola-guardado'
import { ancestros, armarArbol, descendientes, MAX_NIVELES, puedeMover, rutaDe, type Nodo, type NodoArbol } from '@/lib/notas-arbol'

// Un color por nivel, para ubicarse de un vistazo (índice = nivel - 1)
const COLORES_NIVEL = [
  { texto: 'text-violet-700', punto: 'bg-violet-500', elegida: 'bg-violet-100', hover: 'hover:bg-violet-50' },
  { texto: 'text-blue-700', punto: 'bg-blue-500', elegida: 'bg-blue-100', hover: 'hover:bg-blue-50' },
  { texto: 'text-emerald-700', punto: 'bg-emerald-500', elegida: 'bg-emerald-100', hover: 'hover:bg-emerald-50' },
  { texto: 'text-amber-700', punto: 'bg-amber-500', elegida: 'bg-amber-100', hover: 'hover:bg-amber-50' },
  { texto: 'text-rose-700', punto: 'bg-rose-500', elegida: 'bg-rose-100', hover: 'hover:bg-rose-50' },
]
const ALTO_MENU = 130

type Resultado = Promise<string | null>

interface Props {
  nodos: Nodo[]
  seleccion: string | null
  estados: Record<string, EstadoGuardado>
  onSeleccionar: (id: string) => void
  onCrear: (parentId: string | null, titulo: string) => Resultado
  onRenombrar: (id: string, titulo: string) => Resultado
  onMover: (id: string, destino: string | null) => Resultado
  onEliminar: (id: string) => Resultado
}

/** Filas a la vista, en orden: las ramas cerradas no aportan hijos. */
function visibles(ramas: NodoArbol[], abiertos: Set<string>): NodoArbol[] {
  return ramas.flatMap(n => [n, ...(abiertos.has(n.id) ? visibles(n.hijos, abiertos) : [])])
}

export default function ArbolNotas({ nodos, seleccion, estados, onSeleccionar, onCrear, onRenombrar, onMover, onEliminar }: Props) {
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())
  const [creandoEn, setCreandoEn] = useState<{ parentId: string | null } | null>(null)
  const [renombrando, setRenombrando] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; top: number; left: number } | null>(null)
  const [moviendo, setMoviendo] = useState<string | null>(null)
  const [eliminando, setEliminando] = useState<string | null>(null)
  const [foco, setFoco] = useState<string | null>(null)
  const listaRef = useRef<HTMLDivElement>(null)

  const filas = visibles(armarArbol(nodos), abiertos)
  // Una sola fila entra en el orden de tabulación; las flechas mueven el resto
  const activa = filas.find(n => n.id === foco)?.id ?? filas.find(n => n.id === seleccion)?.id ?? filas[0]?.id

  function expandir(ids: string[]) {
    setAbiertos(prev => (ids.every(id => prev.has(id)) ? prev : new Set([...Array.from(prev), ...ids])))
  }

  // La nota abierta siempre se puede ubicar: al elegirla o moverla se despliega su rama
  const camino = (seleccion !== null && ancestros(nodos, seleccion)) || []
  const clavePadres = camino.slice(1).map(n => n.id).join(',')
  useEffect(() => {
    if (clavePadres) expandir(clavePadres.split(','))
  }, [seleccion, clavePadres])

  /** Abre de a un nivel: las subpestañas de adentro quedan cerradas. */
  function alternar(id: string) {
    const rama = descendientes(nodos, id)
    setAbiertos(prev => {
      const s = new Set(prev)
      if (!s.delete(id)) s.add(id)
      rama.forEach(hijo => s.delete(hijo))
      return s
    })
  }

  function enfocar(id: string | undefined) {
    if (!id) return
    setFoco(id)
    listaRef.current?.querySelector<HTMLElement>(`[data-nodo="${id}"]`)?.focus()
  }

  function alTeclear(e: React.KeyboardEvent, n: NodoArbol) {
    if (e.target !== e.currentTarget) return // teclas de los botones de la fila
    const i = filas.findIndex(f => f.id === n.id)
    const abierto = abiertos.has(n.id)
    switch (e.key) {
      case 'ArrowDown': enfocar(filas[i + 1]?.id); break
      case 'ArrowUp': enfocar(filas[i - 1]?.id); break
      case 'Home': enfocar(filas[0]?.id); break
      case 'End': enfocar(filas[filas.length - 1]?.id); break
      case 'ArrowRight':
        if (n.hijos.length > 0) {
          if (abierto) enfocar(n.hijos[0].id)
          else alternar(n.id)
        }
        break
      case 'ArrowLeft':
        if (abierto && n.hijos.length > 0) alternar(n.id)
        else enfocar(n.parentId ?? undefined)
        break
      case 'Enter':
      case ' ': onSeleccionar(n.id); break
      default: return
    }
    e.preventDefault()
  }

  function empezarACrear(parentId: string | null) {
    if (parentId) expandir([parentId])
    setCreandoEn({ parentId })
  }

  function abrirMenu(e: React.MouseEvent<HTMLButtonElement>, id: string) {
    const r = e.currentTarget.getBoundingClientRect()
    const top = r.bottom + ALTO_MENU > window.innerHeight ? r.top - ALTO_MENU : r.bottom + 4
    setMenu({ id, top, left: Math.max(8, Math.min(r.right - 160, window.innerWidth - 168)) })
  }

  const campoNuevo = creandoEn && (
    <CampoTitulo
      etiqueta={creandoEn.parentId ? 'Título de la subpestaña' : 'Título de la pestaña'}
      onGuardar={titulo => onCrear(creandoEn.parentId, titulo)}
      onCerrar={() => setCreandoEn(null)}
    />
  )
  const nivelNuevo = creandoEn?.parentId ? (filas.find(n => n.id === creandoEn.parentId)?.nivel ?? 0) + 1 : 1

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-2 md:max-h-[calc(100vh-200px)] md:overflow-y-auto">
      <button
        type="button"
        onClick={() => empezarACrear(null)}
        className="w-full mb-2 px-3 py-2 text-sm font-semibold bg-magenta-600 text-white rounded-lg hover:bg-magenta-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-magenta-400 focus-visible:ring-offset-1"
      >
        + Nueva pestaña
      </button>

      {filas.length === 0 && !creandoEn && (
        <p className="text-sm text-gray-500 px-2 py-6 text-center">Todavía no hay notas. Creá la primera pestaña.</p>
      )}

      <div ref={listaRef} role="tree" aria-label="Notas">
        {filas.map(n => {
          const elegida = n.id === seleccion
          const abierto = abiertos.has(n.id)
          const tab = n.id === activa ? 0 : -1
          const color = COLORES_NIVEL[n.nivel - 1]
          return (
            <div key={n.id} role="none">
              {renombrando === n.id ? (
                <div style={{ paddingLeft: (n.nivel - 1) * 16 }}>
                  <CampoTitulo
                    etiqueta="Nuevo título"
                    inicial={n.titulo}
                    onGuardar={titulo => onRenombrar(n.id, titulo)}
                    onCerrar={() => setRenombrando(null)}
                  />
                </div>
              ) : (
                <div
                  role="treeitem"
                  data-nodo={n.id}
                  aria-label={n.titulo}
                  aria-level={n.nivel}
                  aria-selected={elegida}
                  aria-expanded={n.hijos.length > 0 ? abierto : undefined}
                  tabIndex={tab}
                  onFocus={() => setFoco(n.id)}
                  onKeyDown={e => alTeclear(e, n)}
                  onClick={() => onSeleccionar(n.id)}
                  style={{ paddingLeft: (n.nivel - 1) * 16 }}
                  className={`group flex items-center rounded-lg cursor-pointer text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-magenta-400 ${
                    elegida ? `${color.elegida} font-semibold` : color.hover
                  } ${color.texto}`}
                >
                  {n.hijos.length > 0 ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`${abierto ? 'Contraer' : 'Expandir'} ${n.titulo}`}
                      onClick={e => { e.stopPropagation(); alternar(n.id) }}
                      className="shrink-0 w-7 h-9 md:h-8 flex items-center justify-center text-gray-400 hover:text-gray-700"
                    >
                      <svg className={`w-3 h-3 transition-transform motion-reduce:transition-none ${abierto ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  ) : (
                    <span className="shrink-0 w-7" />
                  )}
                  <span className={`shrink-0 w-2 h-2 mr-2 rounded-full ${color.punto}`} aria-hidden="true" />
                  <span className="flex-1 min-w-0 truncate py-1.5" title={n.titulo}>{n.titulo}</span>
                  {estados[n.id]?.tipo === 'error' && (
                    <span className="shrink-0 text-red-600 text-xs px-1" title="Tiene texto sin guardar">●</span>
                  )}
                  {n.nivel < MAX_NIVELES && (
                    <button
                      type="button"
                      tabIndex={tab}
                      title="Agregar subpestaña"
                      aria-label={`Agregar subpestaña en ${n.titulo}`}
                      onClick={e => { e.stopPropagation(); empezarACrear(n.id) }}
                      className={BOTON_FILA}
                    >
                      +
                    </button>
                  )}
                  <button
                    type="button"
                    tabIndex={tab}
                    title="Más opciones"
                    aria-label={`Opciones de ${n.titulo}`}
                    aria-haspopup="menu"
                    aria-expanded={menu?.id === n.id}
                    onClick={e => { e.stopPropagation(); abrirMenu(e, n.id) }}
                    className={BOTON_FILA}
                  >
                    ⋯
                  </button>
                </div>
              )}
              {creandoEn?.parentId === n.id && <div style={{ paddingLeft: (nivelNuevo - 1) * 16 }}>{campoNuevo}</div>}
            </div>
          )
        })}
      </div>
      {creandoEn?.parentId === null && campoNuevo}

      {menu && (
        <Menu
          posicion={menu}
          onCerrar={() => setMenu(null)}
          opciones={[
            { label: 'Renombrar', alTocar: () => setRenombrando(menu.id) },
            { label: 'Mover a…', alTocar: () => setMoviendo(menu.id) },
            { label: 'Eliminar', peligro: true, alTocar: () => setEliminando(menu.id) },
          ]}
        />
      )}
      {moviendo && nodos.some(n => n.id === moviendo) && (
        <DialogoMover
          nodos={nodos}
          id={moviendo}
          onMover={async destino => {
            const error = await onMover(moviendo, destino)
            if (error) return error
            if (destino) expandir([destino])
            setMoviendo(null)
            return null
          }}
          onCerrar={() => setMoviendo(null)}
        />
      )}
      {eliminando && nodos.some(n => n.id === eliminando) && (
        <DialogoEliminar
          nodos={nodos}
          id={eliminando}
          onEliminar={async () => {
            const error = await onEliminar(eliminando)
            if (!error) setEliminando(null)
            return error
          }}
          onCerrar={() => setEliminando(null)}
        />
      )}
    </div>
  )
}

const BOTON_FILA =
  'shrink-0 w-9 h-9 md:w-7 md:h-8 flex items-center justify-center rounded text-base leading-none text-gray-400 hover:text-magenta-600 hover:bg-magenta-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-magenta-400'

function CampoTitulo({ etiqueta, inicial = '', onGuardar, onCerrar }: {
  etiqueta: string
  inicial?: string
  onGuardar: (titulo: string) => Resultado
  onCerrar: () => void
}) {
  const [titulo, setTitulo] = useState(inicial)
  const [error, setError] = useState<string | null>(null)
  const ocupado = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.select() }, [])

  async function guardar() {
    if (ocupado.current) return
    if (!titulo.trim() || titulo.trim() === inicial) { onCerrar(); return }
    ocupado.current = true
    const e = await onGuardar(titulo)
    ocupado.current = false
    if (e) setError(e)
    else onCerrar()
  }

  return (
    <div className="py-1 pl-1 pr-1">
      <div className="flex gap-1">
        <input
          ref={inputRef}
          autoFocus
          value={titulo}
          maxLength={200}
          aria-label={etiqueta}
          placeholder={etiqueta}
          onChange={e => setTitulo(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); void guardar() }
            if (e.key === 'Escape') onCerrar()
          }}
          className="flex-1 min-w-0 px-2 py-1.5 border border-magenta-300 rounded-lg text-sm focus:outline-none focus:border-magenta-600"
        />
        <button type="button" onClick={() => void guardar()} aria-label="Confirmar título" className="px-2 text-sm font-semibold text-magenta-600 hover:text-magenta-700">✓</button>
        <button type="button" onClick={onCerrar} aria-label="Cancelar" className="px-1.5 text-sm text-gray-500 hover:text-gray-700">×</button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 mt-1">{error}</p>}
    </div>
  )
}

function Menu({ posicion, opciones, onCerrar }: {
  posicion: { top: number; left: number }
  opciones: { label: string; peligro?: boolean; alTocar: () => void }[]
  onCerrar: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const cerrarRef = useRef(onCerrar)
  cerrarRef.current = onCerrar

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null
    ref.current?.querySelector('button')?.focus({ preventScroll: true })
    const cerrar = () => cerrarRef.current()
    const alTocarAfuera = (e: Event) => { if (!ref.current?.contains(e.target as Node)) cerrar() }
    document.addEventListener('pointerdown', alTocarAfuera)
    window.addEventListener('scroll', cerrar, true)
    window.addEventListener('resize', cerrar)
    return () => {
      document.removeEventListener('pointerdown', alTocarAfuera)
      window.removeEventListener('scroll', cerrar, true)
      window.removeEventListener('resize', cerrar)
      if (document.activeElement === document.body && anterior?.isConnected) anterior.focus({ preventScroll: true })
    }
  }, [])

  function alTeclear(e: React.KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onCerrar(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const botones = Array.from(ref.current?.querySelectorAll('button') ?? [])
    const i = botones.indexOf(document.activeElement as HTMLButtonElement)
    botones[(i + (e.key === 'ArrowDown' ? 1 : -1) + botones.length) % botones.length]?.focus()
  }

  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={alTeclear}
      style={{ top: posicion.top, left: posicion.left }}
      className="fixed z-40 w-40 bg-white border border-gray-200 rounded-lg shadow-lg py-1"
    >
      {opciones.map(o => (
        <button
          key={o.label}
          type="button"
          role="menuitem"
          onClick={() => { onCerrar(); o.alTocar() }}
          className={`w-full text-left px-3 py-2 text-sm focus:outline-none ${
            o.peligro ? 'text-red-700 hover:bg-red-50 focus:bg-red-50' : 'text-gray-700 hover:bg-gray-50 focus:bg-gray-50'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function DialogoMover({ nodos, id, onMover, onCerrar }: {
  nodos: Nodo[]
  id: string
  onMover: (destino: string | null) => Resultado
  onCerrar: () => void
}) {
  const { ocupado, error, enviar } = useEnvio()
  const nodo = nodos.find(n => n.id === id)!
  const destinos: { id: string | null; label: string }[] = [
    ...(nodo.parentId === null ? [] : [{ id: null, label: 'Nivel principal' }]),
    ...nodos
      .filter(n => n.id !== nodo.parentId && puedeMover(nodos, id, n.id))
      .map(n => ({ id: n.id, label: rutaDe(nodos, n.id) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es')),
  ]

  return (
    <Dialogo titulo={`Mover «${nodo.titulo}»`} ocupado={ocupado} onCerrar={onCerrar}>
      {destinos.length === 0 ? (
        <p className="text-sm text-gray-500">No hay otra pestaña donde entre: el máximo son {MAX_NIVELES} niveles.</p>
      ) : (
        <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-72 overflow-y-auto">
          {destinos.map(d => (
            <li key={d.id ?? 'raiz'}>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void enviar(() => onMover(d.id))}
                className="w-full text-left px-3 py-2.5 text-sm text-gray-700 hover:bg-magenta-50 focus-visible:outline-none focus-visible:bg-magenta-50 disabled:opacity-50 break-words"
              >
                {d.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className={`${CAJA_ERROR} mt-3`}>{error}</p>}
      <div className="flex justify-end mt-4">
        <button type="button" onClick={onCerrar} disabled={ocupado} className={BOTON_SECUNDARIO}>Cancelar</button>
      </div>
    </Dialogo>
  )
}

function DialogoEliminar({ nodos, id, onEliminar, onCerrar }: {
  nodos: Nodo[]
  id: string
  onEliminar: () => Resultado
  onCerrar: () => void
}) {
  const { ocupado, error, enviar } = useEnvio()
  const subpestanas = descendientes(nodos, id).length

  return (
    <Dialogo titulo={`¿Eliminar «${nodos.find(n => n.id === id)?.titulo}»?`} ocupado={ocupado} onCerrar={onCerrar}>
      <p className="text-sm text-gray-600">
        {subpestanas === 0
          ? 'Se elimina la nota.'
          : `Se elimina la nota junto con ${subpestanas === 1 ? 'su subpestaña' : `sus ${subpestanas} subpestañas`}.`}{' '}
        Después vas a poder deshacerlo.
      </p>
      {error && <p role="alert" className={`${CAJA_ERROR} mt-3`}>{error}</p>}
      <div className="flex gap-2 justify-end mt-4">
        <button type="button" onClick={onCerrar} disabled={ocupado} className={BOTON_SECUNDARIO}>Cancelar</button>
        <button
          type="button"
          data-foco
          onClick={() => void enviar(onEliminar)}
          disabled={ocupado}
          className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1"
        >
          {ocupado ? 'Eliminando…' : 'Eliminar'}
        </button>
      </div>
    </Dialogo>
  )
}
