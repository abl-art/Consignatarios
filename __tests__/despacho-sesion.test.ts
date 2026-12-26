import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }) }))

import { sesionDespacho } from '@/lib/despacho-sesion'

describe('sesión del portal de despacho', () => {
  it('el nombre sale de app_metadata: el operador no puede cambiarlo desde su cuenta', async () => {
    h.user = { id: 'u1', email: 'op@x.com', app_metadata: { rol: 'despacho', proveedor: 'genesio', nombre: 'Marcos' }, user_metadata: { nombre: 'Otro' } }
    expect((await sesionDespacho())?.nombre).toBe('Marcos')
  })
  it('sin nombre cargado usa el mail, nunca user_metadata', async () => {
    h.user = { id: 'u1', email: 'op@x.com', app_metadata: { rol: 'despacho', proveedor: 'genesio' }, user_metadata: { nombre: 'Otro' } }
    expect((await sesionDespacho())?.nombre).toBe('op')
  })
})
