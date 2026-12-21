import { describe, it, expect } from 'vitest'
import { ordenarBacklog, armarMailBacklog, todoDeCompletada, labelPrioridad, partirDetalle, type TareaBacklog } from '@/lib/backlog-operaciones'

const tarea = (id: string, prioridad: TareaBacklog['prioridad'], creadoAt: string): TareaBacklog => ({
  id, titulo: `t-${id}`, detalle: null, prioridad, creadoAt, realizadoAt: null, mailEnviadoAt: null,
})

describe('ordenarBacklog', () => {
  it('urgente arriba, después durante el día, después puede esperar', () => {
    const r = ordenarBacklog([
      tarea('a', 'puede_esperar', '2026-10-27T10:00:00Z'),
      tarea('b', 'urgente', '2026-10-27T12:00:00Z'),
      tarea('c', 'durante_dia', '2026-10-27T09:00:00Z'),
    ])
    expect(r.map(t => t.id)).toEqual(['b', 'c', 'a'])
  })

  it('misma prioridad: la más vieja primero', () => {
    const r = ordenarBacklog([
      tarea('nueva', 'urgente', '2026-10-27T15:00:00Z'),
      tarea('vieja', 'urgente', '2026-10-26T08:00:00Z'),
    ])
    expect(r.map(t => t.id)).toEqual(['vieja', 'nueva'])
  })
})

describe('armarMailBacklog', () => {
  it('asunto con etiqueta de prioridad y título', () => {
    const m = armarMailBacklog({ titulo: 'Revisar rescates', detalle: null, prioridad: 'urgente' })
    expect(m.asunto).toBe('[Backlog Operaciones] 🔴 URGENTE: Revisar rescates')
    expect(m.cuerpo).toContain('Revisar rescates')
    expect(m.cuerpo).toContain('goabl.app/notas')
  })

  it('el detalle entra al cuerpo solo si existe', () => {
    const con = armarMailBacklog({ titulo: 'x', detalle: 'los 3 de ayer', prioridad: 'durante_dia' })
    expect(con.cuerpo).toContain('los 3 de ayer')
    expect(con.asunto).toContain('🟡 Durante el día')
    const sin = armarMailBacklog({ titulo: 'x', detalle: null, prioridad: 'puede_esperar' })
    expect(sin.asunto).toContain('⚪ Puede esperar 1 día')
  })
})

describe('todoDeCompletada', () => {
  it('arma el ToDo para Emiliano con id estable (no se duplica al re-marcar)', () => {
    const t = todoDeCompletada({ id: 'abc-123', titulo: 'Revisar rescates' })
    expect(t).toEqual({ id: 'backlog-abc-123', text: '✅ Yami completó: Revisar rescates', done: false })
  })
})

describe('labelPrioridad', () => {
  it('etiquetas en español', () => {
    expect(labelPrioridad('urgente')).toBe('Urgente')
    expect(labelPrioridad('durante_dia')).toBe('Durante el día')
    expect(labelPrioridad('puede_esperar')).toBe('Puede esperar 1 día')
  })
})

describe('partirDetalle', () => {
  it('sin detalle no hay bloques', () => {
    expect(partirDetalle(null)).toEqual([])
    expect(partirDetalle('  \n ')).toEqual([])
  })

  it('texto sin barras queda como un párrafo con sus saltos de línea', () => {
    expect(partirDetalle('Hola\nrenglón dos')).toEqual([{ tipo: 'texto', texto: 'Hola\nrenglón dos' }])
  })

  it('encabezado + filas numeradas: el número pasa a la columna #', () => {
    const r = partirDetalle('Intro\n\nSKU | Descripción | Marca\n1. A1 | Pava | Philco\n2. B2 | Plancha | Liliana\n\nCierre')
    expect(r).toEqual([
      { tipo: 'texto', texto: 'Intro' },
      { tipo: 'tabla', encabezado: ['#', 'SKU', 'Descripción', 'Marca'], filas: [['1', 'A1', 'Pava', 'Philco'], ['2', 'B2', 'Plancha', 'Liliana']] },
      { tipo: 'texto', texto: 'Cierre' },
    ])
  })

  it('filas sin numerar: la tabla queda con las columnas tal cual', () => {
    expect(partirDetalle('Pedido | Cant\nGM-1 | 2')).toEqual([
      { tipo: 'tabla', encabezado: ['Pedido', 'Cant'], filas: [['GM-1', '2']] },
    ])
  })

  it('una línea suelta con barras no es tabla', () => {
    expect(partirDetalle('A | B\notra cosa')).toEqual([{ tipo: 'texto', texto: 'A | B\notra cosa' }])
  })

  it('dos tablas seguidas con distinta cantidad de columnas se separan', () => {
    const r = partirDetalle('A | B\n1. x | y\nC | D | E\n1. p | q | r')
    expect(r.map(b => b.tipo === 'tabla' ? b.encabezado.length : 0)).toEqual([3, 4])
  })
})

describe('detalle con formato', () => {
  it('el mail suma la versión HTML, con el título escapado y el detalle tal cual', () => {
    const m = armarMailBacklog({ titulo: 'A <b> & B', detalle: '- uno', detalleHtml: '<ol><li>uno</li></ol>', prioridad: 'urgente' })
    expect(m.cuerpo).toContain('- uno')
    expect(m.html).toContain('Tarea: <b>A &lt;b&gt; &amp; B</b>')
    expect(m.html).toContain('<div><ol><li>uno</li></ol></div>')
    expect(m.html).toContain('href="https://goabl.app/notas"')
  })
  it('sin formato el mail sale solo en texto, como antes', () => {
    expect(armarMailBacklog({ titulo: 'x', detalle: 'd', prioridad: 'urgente' }).html).toBeUndefined()
  })
})
