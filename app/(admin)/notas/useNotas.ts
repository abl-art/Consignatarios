'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { crearNodo, eliminarNodo, fetchNodos, guardarContenido, moverNodo, renombrarNodo, restaurarNodo } from './arbol-actions'
import { borrarClave, borrarRespaldo, guardarRespaldo, tomarRecuperables, type Respaldo } from './respaldo-notas'
import { ColaGuardado, DEMASIADO_PESADO, pesaDemasiado, sinExcepcion, type EstadoGuardado, type ResultadoGuardado } from '@/lib/cola-guardado'
import { descendientes, rutaDe, type Nodo } from '@/lib/notas-arbol'

export interface Aviso {
  tipo: 'ok' | 'alerta' | 'error'
  texto: string
  accion?: { label: string; alTocar: () => void }
}

/** Texto local de una nota y la versión de la base sobre la que se escribió. */
interface Texto {
  html: string
  version: number
  /** Envío sin respuesta: pudo haber entrado, así que se repite igual antes de mandar algo nuevo. */
  enDuda?: string
}

/** Árbol de notas con autoguardado. Ningún texto se pisa: ante un conflicto, el local sigue en la copia. */
export function useNotas() {
  const [nodos, setNodos] = useState<Nodo[]>([])
  const [carga, setCarga] = useState<'cargando' | 'lista' | 'error'>('cargando')
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [seleccion, setSeleccion] = useState<string | null>(null)
  const [estados, setEstados] = useState<Record<string, EstadoGuardado>>({})
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [recuperables, setRecuperables] = useState<Respaldo[]>([])
  // Sube cuando el texto de la nota abierta cambió fuera del editor
  const [revision, setRevision] = useState(0)

  const nodosRef = useRef<Nodo[]>([])
  const seleccionRef = useRef<string | null>(null)
  const textos = useRef(new Map<string, Texto>())
  // Nota abierta que pasó a su copia: lo que el editor mande con el id viejo va a la copia
  const alias = useRef(new Map<string, string>())
  // Dónde quedó el texto de cada nota que entró en conflicto
  const copiaDe = useRef(new Map<string, string>())
  // Cambia con cada modificación del árbol, para no mostrar una lectura anterior a ella
  const cambios = useRef(0)
  const cargado = useRef(false)
  const colaRef = useRef<ColaGuardado<string> | null>(null)
  colaRef.current ??= new ColaGuardado<string>({
    guardar: (id, html) => guardar(id, html),
    // Escribir repite 'pendiente' en cada tecla: solo se redibuja si el estado cambió
    alCambiar: (id, estado) =>
      setEstados(prev => (estado.tipo !== 'error' && prev[id]?.tipo === estado.tipo ? prev : { ...prev, [id]: estado })),
  })
  const cola = colaRef.current

  function poner(nuevos: Nodo[]) {
    nodosRef.current = nuevos
    setNodos(nuevos)
  }

  function abrir(id: string | null) {
    seleccionRef.current = id
    setSeleccion(id)
  }

  function seleccionar(id: string | null) {
    const anterior = seleccionRef.current
    if (anterior && anterior !== id && cola.sucio(anterior)) void cola.enviar(anterior)
    abrir(id)
  }

  /** Texto para el editor, que desde ahora muestra esta nota. */
  function cargarTexto(id: string): string {
    alias.current.clear()
    return textos.current.get(id)?.html ?? ''
  }

  function editar(idEditor: string, html: string) {
    const id = alias.current.get(idEditor) ?? idEditor
    const t = textos.current.get(id)
    if (!t) return
    t.html = html
    guardarRespaldo(id, { titulo: nodosRef.current.find(n => n.id === id)?.titulo ?? '', html, version: t.version })
    cola.editar(id, html)
  }

  // Función con refs y setters solamente: la cola conserva la del primer render
  async function guardar(id: string, html: string): Promise<ResultadoGuardado> {
    const t = textos.current.get(id)
    if (!t) return { ok: true }
    const envios = t.enDuda !== undefined && t.enDuda !== html ? [t.enDuda, html] : [html]
    for (const envio of envios) {
      if (pesaDemasiado(envio)) return { ok: false, error: DEMASIADO_PESADO }
      t.enDuda = envio
      const r = await guardarContenido(id, envio, t.version)
      // Hubo respuesta: ya no hay duda. Solo un corte (excepción) la deja
      t.enDuda = undefined
      if (!r.ok) return r
      if (r.copia) {
        pasarACopia(id, envio, r.copia)
        return { ok: true }
      }
      t.version = r.version
    }
    if (t.html === html) borrarRespaldo(id)
    return { ok: true }
  }

  /** Otro dispositivo cambió la nota: acá se sigue en la copia y el original se vuelve a leer. */
  function pasarACopia(id: string, enviado: string, copia: Nodo) {
    cambios.current++
    const ultimo = textos.current.get(id)?.html ?? enviado
    void cola.descartar(id)
    borrarRespaldo(id)
    setEstados(prev => ({ ...prev, [id]: { tipo: 'guardado' } }))

    // Hasta que llegue la lectura nueva, el original queda con su versión vieja:
    // si se llegara a escribir ahí, saldría otra copia en vez de pisarlo
    const original = nodosRef.current.find(n => n.id === id)
    if (original) textos.current.set(id, { html: original.contenido, version: original.version })
    else textos.current.delete(id)

    poner([...nodosRef.current.filter(n => n.id !== copia.id), copia])
    textos.current.set(copia.id, { html: ultimo, version: copia.version })
    copiaDe.current.set(id, copia.id)
    if (seleccionRef.current === id) {
      alias.current.set(id, copia.id)
      abrir(copia.id)
    }
    if (ultimo !== enviado) editar(copia.id, ultimo)

    setAviso({
      tipo: 'alerta',
      texto: `«${original?.titulo ?? 'La nota'}» cambió en otro dispositivo. Lo que escribiste acá quedó en «${copia.titulo}».`,
    })
    void refrescar()
  }

  function fusionar(leidos: Nodo[]) {
    const ids = new Set(leidos.map(n => n.id))
    for (const n of leidos) {
      const t = textos.current.get(n.id)
      if (t && (cola.sucio(n.id) || n.version <= t.version)) continue
      textos.current.set(n.id, { html: n.contenido, version: n.version })
      if (t && n.id === seleccionRef.current) setRevision(r => r + 1)
    }
    // Eliminada en otro lado pero con texto sin guardar: se queda hasta que pase a una copia
    const pendientes = nodosRef.current.filter(n => !ids.has(n.id) && cola.sucio(n.id))
    const todos = [...leidos, ...pendientes]
    poner(todos)

    const abierta = seleccionRef.current
    if (abierta && !rutaDe(todos, abierta) && !cola.sucio(abierta)) {
      abrir(null)
      setAviso({ tipo: 'alerta', texto: 'La nota que tenías abierta se eliminó en otro dispositivo.' })
    }
  }

  async function refrescar(): Promise<void> {
    for (;;) {
      const antes = cambios.current
      const r = await sinExcepcion(fetchNodos)
      if (antes !== cambios.current) continue
      if (!r.ok) {
        setErrorCarga(r.error)
        if (!cargado.current) setCarga('error')
        return
      }
      fusionar(r.nodos)
      setErrorCarga(null)
      if (!cargado.current) {
        cargado.current = true
        setCarga('lista')
        setRecuperables(tomarRecuperables(id => nodosRef.current.find(n => n.id === id)?.contenido))
      }
      return
    }
  }

  /** Corre un cambio del árbol. Devuelve el error para mostrar, o null. */
  async function cambiar<T>(accion: () => Promise<({ ok: true } & T) | { ok: false; error: string }>, alSalirBien: (r: T) => void): Promise<string | null> {
    cambios.current++
    const r = await sinExcepcion(accion)
    cambios.current++
    if (r.ok) {
      alSalirBien(r)
      return null
    }
    if ('corte' in r) void refrescar() // pudo haber entrado igual
    return r.error
  }

  const crear = (parentId: string | null, titulo: string) =>
    cambiar(() => crearNodo(parentId, titulo), ({ nodo }) => {
      textos.current.set(nodo.id, { html: nodo.contenido, version: nodo.version })
      poner([...nodosRef.current.filter(n => n.id !== nodo.id), nodo])
      seleccionar(nodo.id)
    })

  const renombrar = (id: string, titulo: string) =>
    cambiar(() => renombrarNodo(id, titulo), () => {
      const limpio = titulo.trim().replace(/\s+/g, ' ')
      poner(nodosRef.current.map(n => (n.id === id ? { ...n, titulo: limpio } : n)))
    })

  const mover = (id: string, destino: string | null) =>
    cambiar(() => moverNodo(id, destino), () => {
      const orden = Math.max(0, ...nodosRef.current.filter(n => n.parentId === destino).map(n => n.orden)) + 1
      poner(nodosRef.current.map(n => (n.id === id ? { ...n, parentId: destino, orden } : n)))
    })

  async function eliminar(id: string): Promise<string | null> {
    // Guardar después de eliminar dejaría una copia en conflicto
    const rama = [id, ...descendientes(nodosRef.current, id)]
    for (const n of rama) {
      if (!(await cola.enviar(n))) return 'Hay texto sin guardar en esta pestaña, así que no se eliminó. Probá de nuevo.'
    }
    const titulo = nodosRef.current.find(n => n.id === id)?.titulo ?? ''
    return cambiar(() => eliminarNodo(id), () => {
      if (seleccionRef.current && rama.includes(seleccionRef.current)) abrir(null)
      poner(nodosRef.current.filter(n => n.id !== id))
      setAviso({
        tipo: 'ok',
        texto: `Se eliminó «${titulo}».`,
        accion: { label: 'Deshacer', alTocar: () => { void deshacer(id, titulo) } },
      })
    })
  }

  async function deshacer(id: string, titulo: string) {
    const error = await cambiar(() => restaurarNodo(id), () => { void refrescar() })
    setAviso(error ? { tipo: 'error', texto: error } : { tipo: 'ok', texto: `Volvió «${titulo}».` })
  }

  /** Guarda ya y devuelve el id donde quedó el texto (la copia, si hubo conflicto). null si no se pudo. */
  async function guardarAhora(id: string): Promise<string | null> {
    copiaDe.current.delete(id)
    if (!(await cola.enviar(id))) return null
    const destino = copiaDe.current.get(id) ?? id
    return (await cola.enviar(destino)) ? destino : null
  }

  async function recuperar(r: Respaldo) {
    if (pesaDemasiado(r.html)) {
      setAviso({ tipo: 'error', texto: DEMASIADO_PESADO })
      return
    }
    if (!(await cola.enviar(r.id))) {
      setAviso({ tipo: 'error', texto: 'Primero hay que guardar lo que estás escribiendo en esa nota. Probá de nuevo.' })
      return
    }
    const error = await cambiar(() => guardarContenido(r.id, r.html, r.version), ({ copia }) => {
      if (copia) {
        textos.current.set(copia.id, { html: copia.contenido, version: copia.version })
        poner([...nodosRef.current.filter(n => n.id !== copia.id), copia])
      }
      seleccionar(copia ? copia.id : r.id)
      olvidar(r)
      setAviso({ tipo: 'ok', texto: copia ? `La nota había cambiado: el texto recuperado quedó en «${copia.titulo}».` : 'Texto recuperado.' })
      void refrescar()
    })
    if (error) setAviso({ tipo: 'error', texto: error })
  }

  function olvidar(r: Respaldo) {
    borrarClave(r.clave)
    setRecuperables(prev => prev.filter(x => x.clave !== r.clave))
  }

  const refrescarRef = useRef(refrescar)
  refrescarRef.current = refrescar

  useEffect(() => {
    cola.activa = true
    void refrescarRef.current()
    const alCambiarVisibilidad = () => {
      cola.enviarTodo()
      if (document.visibilityState === 'visible') void refrescarRef.current()
    }
    const alVolverLaRed = () => cola.enviarTodo()
    document.addEventListener('visibilitychange', alCambiarVisibilidad)
    window.addEventListener('online', alVolverLaRed)
    return () => {
      document.removeEventListener('visibilitychange', alCambiarVisibilidad)
      window.removeEventListener('online', alVolverLaRed)
      cola.activa = false
      cola.enviarTodo()
    }
  }, [cola])

  const cerrarAviso = useCallback(() => setAviso(null), [])

  return {
    nodos, carga, errorCarga, seleccion, estados, aviso, recuperables, revision,
    seleccionar, cargarTexto, editar, refrescar, crear, renombrar, mover, eliminar,
    guardarAhora, recuperar, olvidar, setAviso, cerrarAviso,
  }
}
