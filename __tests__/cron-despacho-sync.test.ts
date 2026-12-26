import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ sync: vi.fn() }))
vi.mock('@/lib/actions/despacho-genesio', () => ({ sincronizarPreparacion: h.sync }))

import { GET } from '@/app/api/cron/despacho-sync/route'

const pedir = (token?: string) => GET(new Request('https://x/api/cron/despacho-sync', { headers: token ? { authorization: `Bearer ${token}` } : {} }))

beforeEach(() => { process.env.CRON_SECRET = 'secreto'; h.sync.mockReset().mockResolvedValue({ anulados: 1, noEntregar: 0, retirados: 2 }) })

describe('cron despacho-sync', () => {
  it('sin el token no corre', async () => {
    const r = await pedir()
    expect(r.status).toBe(401)
    expect(h.sync).not.toHaveBeenCalled()
  })
  it('con el token sincroniza y devuelve las cantidades', async () => {
    const r = await pedir('secreto')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, anulados: 1, noEntregar: 0, retirados: 2 })
  })
  it('si GoMarket no responde devuelve 500 sin detalles internos de más', async () => {
    h.sync.mockRejectedValue(new Error('réplica caída'))
    const r = await pedir('secreto')
    expect(r.status).toBe(500)
    expect((await r.json()).ok).toBe(false)
  })
})
