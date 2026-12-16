import { describe, it, expect } from 'vitest'
import { aplicarOps, diaHabil, hoyArgentina, recordatoriosVencidos, type TodosPorFecha } from '@/lib/todos'

const base: TodosPorFecha = { '2026-12-16': [{ id: 'a', text: 'A', done: false }, { id: 'b', text: 'B', done: false }] }

describe('aplicarOps', () => {
  it('borra un item y conserva el resto', () => {
    expect(aplicarOps(base, [{ t: 'del', fecha: '2026-12-16', id: 'a' }])['2026-12-16'].map(t => t.id)).toEqual(['b'])
  })
  it('no duplica al agregar dos veces el mismo id', () => {
    const op = { t: 'add', fecha: '2026-12-16', item: { id: 'a', text: 'otra', done: false } } as const
    expect(aplicarOps(base, [op])).toEqual(base)
  })
  it('cambiar un item borrado no lo revive', () => {
    const r = aplicarOps(base, [
      { t: 'del', fecha: '2026-12-16', id: 'a' },
      { t: 'set', fecha: '2026-12-16', id: 'a', cambios: { done: true } },
    ])
    expect(r['2026-12-16']).toHaveLength(1)
  })
  it('no muta la entrada', () => {
    const copia = JSON.parse(JSON.stringify(base))
    aplicarOps(base, [{ t: 'set', fecha: '2026-12-16', id: 'a', cambios: { done: true } }])
    expect(base).toEqual(copia)
  })
})

describe('fechas', () => {
  it('pasa el fin de semana al lunes', () => {
    expect(diaHabil('2026-12-18')).toBe('2026-12-18')
    expect(diaHabil('2026-12-19')).toBe('2026-12-21')
    expect(diaHabil('2026-12-20')).toBe('2026-12-21')
  })
  it('después de las 21 sigue siendo hoy en Argentina', () => {
    expect(hoyArgentina(new Date('2026-12-17T01:00:00Z'))).toBe('2026-12-16')
  })
})

describe('recordatoriosVencidos', () => {
  it('trae solo recordatorios anteriores sin tildar', () => {
    const todos: TodosPorFecha = {
      '2026-12-15': [
        { id: '1', text: 'x', done: false, recordatorio: true },
        { id: '2', text: 'x', done: true, recordatorio: true },
        { id: '3', text: 'x', done: false },
      ],
      '2026-12-16': [{ id: '4', text: 'x', done: false, recordatorio: true }],
    }
    expect(recordatoriosVencidos(todos, '2026-12-16').map(v => v.todo.id)).toEqual(['1'])
  })
})
