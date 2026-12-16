// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  permiso: vi.fn<(nivel: string) => Promise<{ ok: false; error: string } | null>>(),
  eventos: vi.fn(async () => []),
  token: vi.fn(async () => 'tok'),
}))
vi.mock('@/lib/notas-permisos', () => ({ errorPermisoNotas: h.permiso }))
vi.mock('@/lib/calendar-google', () => ({ eventosDelDia: h.eventos, getAccessToken: h.token }))

import { GET, PATCH, POST } from '@/app/api/calendar/route'

const pedido = (method: string) =>
  new Request('http://localhost/api/calendar?fecha=2026-12-16', { method, body: method === 'GET' ? undefined : '{}' })

describe('/api/calendar', () => {
  const fetchMock = vi.fn()
  beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', fetchMock) })

  it('sin permiso responde 403 y no toca Google', async () => {
    h.permiso.mockResolvedValue({ ok: false, error: 'Sin permiso para esta acción' })
    for (const [metodo, fn] of [['GET', GET], ['POST', POST], ['PATCH', PATCH]] as const) {
      expect((await fn(pedido(metodo))).status).toBe(403)
    }
    expect(h.eventos).not.toHaveBeenCalled()
    expect(h.token).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.permiso.mock.calls.map(c => c[0])).toEqual(['ver', 'operar', 'operar'])
  })
  it('con permiso devuelve los eventos', async () => {
    h.permiso.mockResolvedValue(null)
    expect((await GET(pedido('GET'))).status).toBe(200)
  })
})
