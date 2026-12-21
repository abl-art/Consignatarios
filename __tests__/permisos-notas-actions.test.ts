// @vitest-environment node
// Cada export de un módulo 'use server' es un endpoint: cualquiera con sesión lo
// puede llamar. Acá se recorren todos, así una action nueva no queda sin control.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  nivel: null as 'ver' | 'operar' | null,
  pedidos: [] as string[],
  /** Todo lo que sale hacia afuera: base, Google, mailer, IA. */
  afuera: vi.fn(() => { throw new Error('salió sin permiso') }),
}))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async (seccion: string, sub: string, nivel: string) => {
    h.pedidos.push(`${seccion}/${sub}/${nivel}`)
    if (h.nivel !== 'operar' && h.nivel !== nivel) throw new Error('Sin permiso para esta acción')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: h.afuera }))
vi.mock('@/lib/google', () => ({ getGoogleAccessToken: h.afuera }))
vi.mock('@/lib/mailer', () => ({ enviarMail: h.afuera }))
vi.mock('@anthropic-ai/sdk', () => ({ default: class { constructor() { h.afuera() } } }))

import * as notas from '@/app/(admin)/notas/actions'
import * as arbol from '@/app/(admin)/notas/arbol-actions'
import * as backlog from '@/lib/actions/backlog-operaciones'
import * as gmail from '@/lib/actions/gmail'
import * as objetivos from '@/lib/actions/objetivos'
import * as bocetos from '@/lib/actions/mail-borradores'

type Accion = (...args: unknown[]) => Promise<unknown>
const acciones = Object.entries({ notas, arbol, backlog, gmail, bocetos, objetivos }).flatMap(([modulo, exports]) =>
  Object.entries(exports).map(([nombre, fn]) => [`${modulo}.${nombre}`, fn as unknown as Accion] as const))

/** Alcanza con 'ver'. Todo lo que no esté acá tiene que exigir 'operar'. */
const LECTURAS = [
  'notas.fetchTodos', 'notas.fetchNotasEventos', 'arbol.fetchNodos', 'arbol.fetchCambios', 'backlog.getBacklog',
  'gmail.getConteosVistas', 'gmail.listarMails', 'gmail.leerMail', 'gmail.descargarAdjunto', 'gmail.getContactos',
  'bocetos.listarBorradores', 'bocetos.leerBorrador', 'objetivos.getObjetivos',
]

beforeEach(() => {
  h.nivel = null
  h.pedidos = []
  h.afuera.mockClear()
  vi.stubGlobal('fetch', h.afuera)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('permisos de las actions de /notas', () => {
  it.each(acciones)('%s sin permiso no llega a la base ni a Gmail', async (nombre, fn) => {
    const esLectura = LECTURAS.includes(nombre)
    h.nivel = esLectura ? null : 'ver'
    const r = await fn()
    expect(h.pedidos).toEqual([`notas/root/${esLectura ? 'ver' : 'operar'}`])
    expect(h.afuera).not.toHaveBeenCalled()
    if (r && typeof r === 'object' && 'error' in r) expect(r.error).toBe('Sin permiso para esta acción')
  })

  it('las lecturas declaradas existen, y con permiso sí salen', async () => {
    h.nivel = 'ver'
    for (const nombre of LECTURAS) {
      h.afuera.mockClear()
      const fn = acciones.find(([n]) => n === nombre)![1]
      await fn('10000000-0000-4000-8000-000000000001').catch(() => {})
      expect(h.afuera, nombre).toHaveBeenCalled()
    }
  })
})
