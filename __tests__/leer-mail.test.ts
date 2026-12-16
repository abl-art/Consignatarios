// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ operar: true }))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async (_seccion: string, _sub: string, nivel: string) => {
    if (nivel === 'operar' && !h.operar) throw new Error('Sin permiso para esta acción')
  },
}))
vi.mock('@/lib/google', () => ({ getGoogleAccessToken: async () => 'token' }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('no usa la base') } }))

import { leerMail } from '@/lib/actions/gmail'

const fetchMock = vi.fn(async (url: string) => {
  void url
  return new Response(JSON.stringify({ threadId: 't', payload: { headers: [{ name: 'Subject', value: 'Hola' }] } }))
})
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })

describe('leerMail', () => {
  it.each([[true, 2], [false, 1]])('marca leído solo si puede operar (%s)', async (operar, pedidos) => {
    h.operar = operar
    expect((await leerMail('m1')).mail).toMatchObject({ asunto: 'Hola', threadId: 't' })
    expect(fetchMock).toHaveBeenCalledTimes(pedidos)
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/modify'))).toBe(operar)
  })
  it('si Gmail falla no marca nada', async () => {
    h.operar = true
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }))
    expect(await leerMail('m1')).toEqual({ error: 'Gmail respondió 500' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
