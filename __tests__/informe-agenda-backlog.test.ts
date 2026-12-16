// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const falso = crearSupabaseFalso(UNICAS_IMPORTAR)
const sesion = vi.hoisted(() => ({ hay: false }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.cliente }))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async () => { if (!sesion.hay) throw new Error('Sin permiso para esta acción') },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/mailer', () => ({ enviarMail: vi.fn() }))
vi.mock('@/lib/calendar-google', () => ({ eventosDelDia: async () => [] }))
// El resto de los bloques no interesa acá: fallan y salen en null
const sinDatos = vi.hoisted(() => () => new Proxy({}, {
  has: () => true,
  get: (_, k) => (k === 'then' ? undefined : async () => { throw new Error('no disponible') }),
}))
vi.mock('@/lib/db-pool', () => ({ getPool: () => { throw new Error('no disponible') } }))
vi.mock('@/lib/actions/deuda', sinDatos)
vi.mock('@/lib/actions/inventario-resumen', sinDatos)
vi.mock('@/lib/actions/proyecciones', sinDatos)
vi.mock('@/lib/actions/seguros', sinDatos)
vi.mock('@/lib/actions/finanzas', sinDatos)
vi.mock('@/lib/actions/warehouse-andreani', sinDatos)
vi.mock('@/lib/gocelular', sinDatos)
vi.mock('@/lib/actions/arrepentimientos', sinDatos)
vi.mock('@/lib/actions/envios-regreso', sinDatos)

import { recolectarDatosInforme } from '@/lib/actions/informe-diario'
import { marcarRealizadaBacklog } from '@/lib/actions/backlog-operaciones'
import { fetchTodos } from '@/app/(admin)/notas/actions'

const HOY = '2026-12-16'
const guardados = () => JSON.parse(falso.db.flujo_config[0].value as string)

beforeEach(() => {
  falso.reiniciar()
  sesion.hay = false
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${HOY}T12:00:00Z`) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  falso.db.flujo_config = [{ key: 'app_todos', value: JSON.stringify({ [HOY]: [{ id: 'a', text: 'Llamar', done: false }] }), updated_at: 't0' }]
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('informe diario sin usuario', () => {
  it('incluye los ToDo del día, y fetchTodos sigue exigiendo permiso', async () => {
    expect((await recolectarDatosInforme()).agenda?.todos?.map(t => t.texto)).toEqual(['Llamar'])
    expect(await fetchTodos()).toEqual({ ok: false, error: 'Sin permiso para esta acción' })
  })
  it('si falla la lectura lo registra y no lo informa como lista vacía', async () => {
    falso.fallarUnaVez('flujo_config', 'select')
    expect((await recolectarDatosInforme()).agenda).toEqual({ todos: null, eventos: [] })
    expect(console.error).toHaveBeenCalledWith('informe-diario: no se pudieron leer los ToDo:', expect.any(String))
  })
})

describe('marcarRealizadaBacklog', () => {
  const tarea = () => falso.db.backlog_operaciones[0]
  beforeEach(() => {
    sesion.hay = true
    falso.db.backlog_operaciones = [{ id: 'b1', titulo: 'Rescates', realizado_at: null }]
  })
  it('si falla el ToDo la tarea sigue pendiente y se puede reintentar', async () => {
    falso.fallarUnaVez('flujo_config', 'update')
    expect((await marcarRealizadaBacklog('b1')).error).toContain('sigue pendiente')
    expect(tarea().realizado_at).toBeNull()
    expect(await marcarRealizadaBacklog('b1')).toEqual({ ok: true })
    expect(tarea().realizado_at).toBeTruthy()
    expect(guardados()[HOY]).toHaveLength(2)
  })
  it('si falla el cierre, el reintento al día siguiente no duplica el ToDo', async () => {
    falso.fallarUnaVez('backlog_operaciones', 'update')
    expect((await marcarRealizadaBacklog('b1')).error).toBeTruthy()
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'))
    expect(await marcarRealizadaBacklog('b1')).toEqual({ ok: true })
    expect(guardados()['2026-12-17']).toBeUndefined()
    expect(guardados()[HOY].map((t: { id: string }) => t.id)).toEqual(['a', 'backlog-b1'])
  })
})
