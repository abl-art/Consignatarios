import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const arbol = vi.hoisted(() => ({
  fetchNodos: vi.fn(), fetchCambios: vi.fn(), crearNodo: vi.fn(), renombrarNodo: vi.fn(), moverNodo: vi.fn(),
  guardarContenido: vi.fn(), eliminarNodo: vi.fn(), restaurarNodo: vi.fn(), crearRecordatorio: vi.fn(),
}))
const todos = vi.hoisted(() => ({ fetchTodos: vi.fn(), aplicarTodos: vi.fn(), fetchNotasEventos: vi.fn(), guardarNotasEventos: vi.fn() }))
vi.mock('@/app/(admin)/notas/arbol-actions', () => arbol)
vi.mock('@/app/(admin)/notas/actions', () => todos)
vi.mock('@/lib/actions/mail-borradores', () => ({ generarBorrador: vi.fn() }))

import NotasTab from '@/app/(admin)/notas/NotasTab'
import TodoTab from '@/app/(admin)/notas/TodoTab'
import type { Nodo } from '@/lib/notas-arbol'
import { aplicarOps, hoyArgentina, type TodoOp, type TodosPorFecha } from '@/lib/todos'

const nodo = (id: string, parentId: string | null, extra: Partial<Nodo> = {}): Nodo =>
  ({ id, parentId, titulo: id, contenido: '', orden: 1, version: 1, ...extra })
const SIN_PERMISO = { ok: false, error: 'Sin permiso para esta acción' }

let base: Nodo[]
beforeEach(() => {
  localStorage.clear()
  vi.resetAllMocks()
  document.queryCommandState = () => false
  base = [nodo('N1', null), nodo('N2', 'N1'), nodo('N3', 'N2'), nodo('N4', 'N3'), nodo('N5', 'N4'), nodo('Otra', null, { orden: 2 })]
  arbol.fetchNodos.mockImplementation(async () => ({ ok: true, nodos: structuredClone(base) }))
  arbol.fetchCambios.mockImplementation(async (conocidas: Record<string, number>) => ({
    ok: true,
    nodos: structuredClone(base).map(({ contenido, ...n }) => (conocidas[n.id] === n.version ? n : { ...n, contenido })),
  }))
  todos.fetchTodos.mockImplementation(async () => ({ ok: true, todos: {} }))
  todos.fetchNotasEventos.mockResolvedValue({ ok: true, eventos: {} })
  todos.guardarNotasEventos.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 401 })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

async function abrirNotas() {
  render(<NotasTab pedido={null} onRecordatorio={() => {}} onBorrador={() => {}} />)
  await screen.findByRole('tree')
}
const item = (name: string) => screen.getByRole('treeitem', { name })
const editor = () => screen.getByRole('textbox', { name: 'Texto de la nota' })
function escribir(html: string) {
  editor().innerHTML = html
  fireEvent.input(editor())
}
const volverALaPestana = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')) })

describe('viñetas', () => {
  it('Tab baja hasta dos subniveles, después quita la viñeta, y fuera de una lista no interviene', async () => {
    await abrirNotas()
    fireEvent.click(item('Otra'))
    const comandos: string[] = []
    const poner = (html: string) => { editor().innerHTML = html; comandos.length = 0 }
    document.execCommand = (cmd: string) => {
      comandos.push(cmd)
      return true
    }
    const tab = (extra = {}) => {
      const r = document.createRange()
      r.selectNodeContents(editor().querySelector('li, p')!)
      r.collapse(true)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(r)
      return fireEvent.keyDown(editor(), { key: 'Tab', ...extra })
    }
    for (const html of ['<ul><li>a</li></ul>', '<ul><ul><li>a</li></ul></ul>']) {
      poner(html)
      expect(tab()).toBe(false) // el foco no sale del editor
      expect(comandos).toEqual(['indent'])
    }
    poner('<ul><ul><ul><li>a</li></ul></ul></ul>')
    tab()
    expect(comandos).toEqual(['outdent', 'outdent', 'outdent'])
    poner('<ul><ul><li>a</li></ul></ul>')
    tab({ shiftKey: true })
    expect(comandos).toEqual(['outdent'])
    poner('<p>a</p>')
    expect(tab()).toBe(true)
    expect(comandos).toEqual([])
  })
})

describe('árbol', () => {
  it('se recorre con el teclado, abre de a un nivel y no deja crear un sexto', async () => {
    await abrirNotas()
    expect(screen.getAllByRole('treeitem')).toHaveLength(2)
    for (const n of ['N1', 'N2', 'N3', 'N4']) {
      fireEvent.keyDown(item(n), { key: 'ArrowRight' })
      fireEvent.keyDown(item(n), { key: 'ArrowRight' })
    }
    expect(document.activeElement).toBe(item('N5'))
    expect(item('N5').getAttribute('aria-level')).toBe('5')
    expect(screen.queryByRole('button', { name: 'Agregar subpestaña en N5' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Agregar subpestaña en N4' })).toBeInTheDocument()
    // Cerrar y volver a abrir muestra solo el nivel siguiente
    fireEvent.click(screen.getByRole('button', { name: 'Contraer N1' }))
    expect(screen.getAllByRole('treeitem')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Expandir N1' }))
    expect(screen.getAllByRole('treeitem').map(i => i.getAttribute('aria-label'))).toEqual(['N1', 'N2', 'Otra'])
  })

  it('mover ofrece solo destinos válidos', async () => {
    base = [nodo('A', null), nodo('B', 'A'), nodo('C', null)]
    await abrirNotas()
    fireEvent.click(screen.getByRole('button', { name: 'Opciones de A' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mover a…' }))
    expect(screen.getAllByRole('listitem').map(l => l.textContent)).toEqual(['C'])
  })

  it('eliminar avisa cuántas subpestañas incluye y se puede deshacer', async () => {
    arbol.eliminarNodo.mockResolvedValue({ ok: true })
    arbol.restaurarNodo.mockResolvedValue({ ok: true })
    await abrirNotas()
    fireEvent.click(screen.getByRole('button', { name: 'Opciones de N1' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('sus 4 subpestañas')
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Deshacer' }))
    expect(await screen.findByRole('treeitem', { name: 'N1' })).toBeInTheDocument()
    expect(arbol.restaurarNodo).toHaveBeenCalledWith('N1')
  })

  it('sin permiso para crear muestra el error', async () => {
    arbol.crearNodo.mockResolvedValue(SIN_PERMISO)
    await abrirNotas()
    fireEvent.click(screen.getByRole('button', { name: '+ Nueva pestaña' }))
    fireEvent.change(screen.getByLabelText('Título de la pestaña'), { target: { value: 'X' } })
    fireEvent.keyDown(screen.getByLabelText('Título de la pestaña'), { key: 'Enter' })
    expect(await screen.findByText(SIN_PERMISO.error)).toBeInTheDocument()
  })
})

describe('guardado de notas', () => {
  it('en un conflicto sigue en la copia y no pisa el original', async () => {
    const copia = nodo('copia', null, { titulo: 'Otra (copia en conflicto)', contenido: 'local' })
    let responder: (r: unknown) => void = () => {}
    arbol.guardarContenido.mockImplementationOnce(() => new Promise(r => { responder = r })).mockResolvedValue({ ok: true, version: 2 })
    await abrirNotas()
    fireEvent.click(item('Otra'))
    escribir('local')
    fireEvent.click(item('N1')) // cambiar de nota guarda en el momento
    await waitFor(() => expect(arbol.guardarContenido).toHaveBeenCalledWith('Otra', 'local', 1))
    fireEvent.click(item('Otra'))
    escribir('local y más')

    base = [...base.filter(n => n.id !== 'Otra'), nodo('Otra', null, { contenido: 'remoto', version: 7 }), copia]
    await act(async () => { responder({ ok: true, version: 7, copia }) })
    escribir('local y más todavía')

    expect(editor().innerHTML).toBe('local y más todavía')
    expect(item('Otra (copia en conflicto)').getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(arbol.guardarContenido).toHaveBeenLastCalledWith('copia', 'local y más todavía', 1), { timeout: 2000 })
    expect(arbol.guardarContenido.mock.calls.filter(c => c[0] === 'Otra')).toHaveLength(1)

    fireEvent.click(item('Otra'))
    expect(editor().innerHTML).toBe('remoto')
    escribir('remoto editado')
    fireEvent.click(item('N1'))
    await waitFor(() => expect(arbol.guardarContenido).toHaveBeenLastCalledWith('Otra', 'remoto editado', 7))
  })

  it('al volver a la pestaña no pisa lo que falta guardar y sí actualiza lo limpio', async () => {
    arbol.guardarContenido.mockResolvedValue(SIN_PERMISO)
    await abrirNotas()
    fireEvent.click(item('Otra'))
    escribir('sin guardar')
    base = base.map(n => ({ ...n, titulo: n.titulo + '*', contenido: 'remoto', version: 2 }))
    await volverALaPestana()
    await screen.findByRole('treeitem', { name: 'Otra*' })
    expect(editor().innerHTML).toBe('sin guardar')
    expect(screen.getByText(SIN_PERMISO.error)).toBeInTheDocument()
    fireEvent.click(item('N1*'))
    expect(editor().innerHTML).toBe('remoto')
  })

  it('al volver a la pestaña pide solo lo que cambió y conserva el resto', async () => {
    base = [nodo('A', null, { contenido: 'a' }), nodo('B', null, { contenido: 'b', version: 5 })]
    arbol.guardarContenido.mockImplementation(async (id: string, html: string, version: number) => {
      base = base.map(n => (n.id === id ? { ...n, contenido: html, version: version + 1 } : n))
      return { ok: true, version: version + 1 }
    })
    await abrirNotas()
    fireEvent.click(item('A'))
    escribir('a editada')
    fireEvent.click(item('B'))
    await waitFor(() => expect(base[0].version).toBe(2))

    base = base.map(n => (n.id === 'B' ? { ...n, contenido: 'b restaurada', version: 3 } : n)) // menor: se volvió atrás en la base
    await volverALaPestana()
    expect(arbol.fetchCambios).toHaveBeenCalledWith({ A: 2, B: 5 })
    expect(arbol.fetchNodos).toHaveBeenCalledTimes(1)
    expect(editor().innerHTML).toBe('b restaurada')
    fireEvent.click(item('A'))
    expect(editor().innerHTML).toBe('a editada')
  })

  it('una lectura pedida antes de un guardado no vuelve atrás el texto', async () => {
    arbol.guardarContenido.mockResolvedValue({ ok: true, version: 3 })
    base = base.map(n => ({ ...n, version: 2 }))
    await abrirNotas()
    fireEvent.click(item('Otra'))
    let responder: (r: unknown) => void = () => {}
    arbol.fetchCambios.mockImplementationOnce(() => new Promise(r => { responder = r }))
    await volverALaPestana()
    escribir('nuevo')
    await waitFor(() => expect(screen.getByText(/Guardado/)).toBeInTheDocument(), { timeout: 2000 })
    await act(async () => { responder({ ok: true, nodos: base.map(n => ({ ...n, contenido: 'viejo' })) }) })
    expect(editor().innerHTML).toBe('nuevo')
  })

  it('lo que no llegó a guardarse se ofrece recuperar y sobrevive a seguir escribiendo', async () => {
    arbol.guardarContenido.mockRejectedValue(new TypeError('Failed to fetch'))
    await abrirNotas()
    fireEvent.click(item('Otra'))
    escribir('texto perdido')
    cleanup()

    await abrirNotas()
    expect(await screen.findByText(/Quedó texto sin guardar en «Otra»/)).toBeInTheDocument()
    expect(Object.keys(localStorage).filter(k => k.startsWith('notas_recuperar:Otra'))).toHaveLength(1)
    arbol.guardarContenido.mockReset().mockImplementation(async (id: string, html: string, version: number) => {
      base = base.map(n => (n.id === id ? { ...n, contenido: html, version: version + 1 } : n))
      return { ok: true, version: version + 1 }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Recuperar' }))
    await waitFor(() => expect(editor().innerHTML).toBe('texto perdido'))
    expect(arbol.guardarContenido).toHaveBeenCalledWith('Otra', 'texto perdido', 1)
    expect(Object.keys(localStorage).some(k => k.startsWith('notas_re'))).toBe(false)
  })

  it('un texto demasiado pesado no se manda ni traba lo que sigue', async () => {
    arbol.guardarContenido.mockResolvedValue({ ok: true, version: 2 })
    await abrirNotas()
    fireEvent.click(item('Otra'))
    escribir('ñ'.repeat(2.2 * 1024 * 1024)) // 2,2 M de caracteres, 4,4 MB en UTF-8
    fireEvent.click(screen.getByRole('button', { name: 'Mandar mail' }))
    fireEvent.click(screen.getByRole('button', { name: 'Redactar boceto' }))
    expect(await screen.findByText(/demasiado pesado/)).toBeInTheDocument()
    expect(arbol.guardarContenido).not.toHaveBeenCalled()
    escribir('más liviano')
    await waitFor(() => expect(arbol.guardarContenido.mock.calls).toEqual([['Otra', 'más liviano', 1]]), { timeout: 2000 })
  })

  it('si falla la carga no muestra un árbol vacío', async () => {
    arbol.fetchNodos.mockResolvedValueOnce({ ok: false, error: 'No se pudo completar la operación. Probá de nuevo.' })
    render(<NotasTab pedido={null} onRecordatorio={() => {}} onBorrador={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('tree')).toBeInTheDocument()
  })
})

describe('ToDo', () => {
  // Un día hábil fijo, para que la semana visible no dependa de cuándo corre
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T15:00:00Z') }) })
  const HOY = '2026-12-16'
  const t = (id: string, extra = {}) => ({ id, text: id, done: false, ...extra })
  const montar = (datos: TodosPorFecha, onAbrirNota = vi.fn()) => {
    render(<TodoTab initialData={datos} initialNotasEventos={{}} refresco={0} onAbrirNota={onAbrirNota} />)
    return onAbrirNota
  }
  const textos = () => screen.queryAllByLabelText('Texto de la tarea').map(e => (e as HTMLTextAreaElement).value)
  const agregar = (texto: string) => {
    const campo = screen.getAllByPlaceholderText('+ tarea...')[2]
    fireEvent.change(campo, { target: { value: texto } })
    fireEvent.keyDown(campo, { key: 'Enter' })
  }

  it('muestra el cambio al instante y lo reaplica sobre lo que llega de la base', async () => {
    expect(hoyArgentina()).toBe(HOY)
    let servidor: TodosPorFecha = { [HOY]: [t('a')] }
    todos.fetchTodos.mockImplementation(async () => ({ ok: true, todos: servidor }))
    todos.aplicarTodos.mockImplementation(async (ops: TodoOp[]) => ({ ok: true, todos: (servidor = aplicarOps(servidor, ops)) }))
    montar({ [HOY]: [t('a')] })
    await waitFor(() => expect(todos.fetchTodos).toHaveBeenCalled())
    servidor = { [HOY]: [t('a'), t('de otro')] }
    agregar('nueva')
    expect(textos()).toEqual(['a', 'nueva'])
    await waitFor(() => expect(textos()).toEqual(['a', 'de otro', 'nueva']))
  })

  it('pide los ToDo primero, sin esperar a otro turno', () => {
    montar({})
    expect(todos.fetchTodos).toHaveBeenCalledTimes(1)
    expect(todos.fetchTodos.mock.invocationCallOrder[0]).toBeLessThan(todos.fetchNotasEventos.mock.invocationCallOrder[0])
  })

  it('una falla de lectura no vacía la pantalla', async () => {
    todos.fetchTodos.mockResolvedValue({ ok: false, error: 'No se pudieron leer los ToDo. Probá de nuevo.', pasajero: true })
    montar({ [HOY]: [t('a')] })
    expect(await screen.findByText(/No se pudieron actualizar los ToDo/)).toBeInTheDocument()
    expect(textos()).toEqual(['a'])
  })

  it('quien solo puede ver lee igual, y al escribir ve el error sin reintentos', async () => {
    todos.aplicarTodos.mockResolvedValue(SIN_PERMISO)
    todos.fetchTodos.mockResolvedValue({ ok: true, todos: { [HOY]: [t('fresco')] } })
    montar({})
    await waitFor(() => expect(textos()).toEqual(['fresco']))
    agregar('x')
    expect(await screen.findByText(/Sin permiso/)).toBeInTheDocument()
    expect(textos()).toEqual(['fresco'])
    expect(todos.aplicarTodos).toHaveBeenCalledTimes(1)
  })

  it('no dice Guardado mientras quede algo pendiente en alguna de las dos colas', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ events: [{ id: 'ev', titulo: 'Reunión', horaInicio: '', horaFin: '', asistentes: [] }] }) })))
    todos.aplicarTodos.mockResolvedValue({ ok: true, todos: {} })
    montar({})
    const evento = (await screen.findAllByRole('button', { name: 'Reunión' }))[0]
    await waitFor(() => expect(screen.getByText('● Guardado')).toBeInTheDocument())

    let soltar: (r: unknown) => void = () => {}
    todos.guardarNotasEventos.mockImplementationOnce(() => new Promise(r => { soltar = r }))
    fireEvent.click(evento.parentElement!.querySelector('input')!)
    agregar('x') // esta cola termina enseguida
    await waitFor(() => expect(todos.aplicarTodos.mock.calls).toHaveLength(1))
    await waitFor(() => expect(todos.guardarNotasEventos).toHaveBeenCalled())
    expect(screen.getByText('● Guardando...')).toBeInTheDocument()
    await act(async () => { soltar(SIN_PERMISO) })
    expect(screen.getByText(/Sin permiso/)).toBeInTheDocument()
    agregar('y')
    await waitFor(() => expect(todos.aplicarTodos.mock.calls).toHaveLength(2))
    expect(screen.getByText(/Sin permiso/)).toBeInTheDocument()
    expect(screen.queryByText('● Guardado')).toBeNull()
  })

  it('un recordatorio vencido se ve arriba y abre su nota', async () => {
    const datos = { '2026-12-10': [t('Compras > Samsung', { recordatorio: true, notaId: 'n9' }), t('vieja')] }
    todos.fetchTodos.mockResolvedValue({ ok: true, todos: datos })
    const abrir = montar(datos)
    expect(screen.getByText('Vencidos (1)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir la nota: Compras > Samsung' }))
    expect(abrir).toHaveBeenCalledWith('n9')
    await waitFor(() => expect(todos.fetchTodos).toHaveBeenCalled())
  })
})
