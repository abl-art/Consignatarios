// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const falso = crearSupabaseFalso(UNICAS_IMPORTAR)
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.cliente }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso: async () => {} }))

import { modificarTodos } from '@/lib/todos-server'
import { aplicarOps } from '@/lib/todos'
import { aplicarTodos } from '@/app/(admin)/notas/actions'
import { pasarAPendiente } from '@/lib/actions/gmail'

const F = '2026-12-16'
const todo = (id: string) => ({ id, text: id, done: false })
const guardado = () => JSON.parse(falso.db.flujo_config[0].value as string)
const escrituras = () => falso.llamadas.filter(l => l.op !== 'select')

beforeEach(() => {
  falso.reiniciar()
  falso.db.flujo_config = [{ key: 'app_todos', value: JSON.stringify({ [F]: [todo('a'), todo('b')] }), updated_at: 't0' }]
})
afterEach(() => { vi.useRealTimers() })

describe('modificarTodos', () => {
  it('si falla la lectura no escribe', async () => {
    falso.fallarUnaVez('flujo_config', 'select')
    const r = await modificarTodos(t => aplicarOps(t, [{ t: 'add', fecha: F, item: todo('c') }]))
    expect(r.ok).toBe(false)
    expect(escrituras()).toHaveLength(0)
  })

  it('si otro guarda en el medio conserva los dos cambios', async () => {
    let veces = 0
    const r = await modificarTodos(t => {
      if (++veces === 1) {
        falso.db.flujo_config[0] = { key: 'app_todos', value: JSON.stringify({ [F]: [todo('a'), todo('b'), todo('otro')] }), updated_at: 't1' }
      }
      return aplicarOps(t, [{ t: 'add', fecha: F, item: todo('mio') }])
    })
    expect(r.ok).toBe(true)
    expect(veces).toBe(2)
    expect(guardado()[F].map((t: { id: string }) => t.id)).toEqual(['a', 'b', 'otro', 'mio'])
  })

  it('sin cambios no escribe', async () => {
    expect((await modificarTodos(t => t)).ok).toBe(true)
    expect(escrituras()).toHaveLength(0)
  })
})

describe('aplicarTodos', () => {
  it('lo borrado no reaparece', async () => {
    const r = await aplicarTodos([{ t: 'del', fecha: F, id: 'a' }])
    expect(r).toEqual({ ok: true, todos: { [F]: [todo('b')] } })
    expect(guardado()[F]).toEqual([todo('b')])
  })

  it('rechaza operaciones inválidas sin escribir', async () => {
    const malas = [
      null,
      [{ t: 'del', fecha: '__proto__', id: 'a' }],
      [{ t: 'otra', fecha: F, id: 'a' }],
      [{ t: 'add', fecha: F, item: { id: 'x' } }],
      [{ t: 'set', fecha: F, id: 'a', cambios: { done: 'si' } }],
    ]
    for (const ops of malas) expect((await aplicarTodos(ops as never)).ok).toBe(false)
    expect(escrituras()).toHaveLength(0)
  })
})

describe('pasarAPendiente', () => {
  it('después de las 21 de un viernes cae en el viernes, y el sábado en el lunes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-19T01:00:00Z')) // viernes 18, 22 h
    expect(await pasarAPendiente(' llamar ')).toEqual({ ok: true })
    expect(guardado()['2026-12-18'][0].text).toBe('llamar')
    vi.setSystemTime(new Date('2026-12-19T15:00:00Z'))
    await pasarAPendiente('mañana')
    expect(guardado()['2026-12-21'][0].text).toBe('mañana')
  })
})
