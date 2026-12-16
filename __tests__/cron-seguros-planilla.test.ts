import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const m = vi.hoisted(() => ({ getCierres: vi.fn(), congelarCierre: vi.fn(), enviarPlanillaMes: vi.fn() }))
vi.mock('@/lib/actions/seguros', () => ({ getCierres: m.getCierres, congelarCierre: m.congelarCierre }))
vi.mock('@/lib/seguros-envios', () => ({ enviarPlanillaMes: m.enviarPlanillaMes }))

import { GET } from '@/app/api/cron/seguros-planilla/route'

const correr = (fecha: string, auth = 'Bearer secreto') => {
  vi.setSystemTime(new Date(`${fecha}T13:00:00Z`))
  return GET(new Request('http://x/api/cron/seguros-planilla', { headers: { authorization: auth } }))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('CRON_SECRET', 'secreto')
  m.getCierres.mockReset().mockResolvedValue([{ mes: '2026-12', mailEnviadoAt: null }])
  m.congelarCierre.mockReset().mockResolvedValue({ ok: true })
  m.enviarPlanillaMes.mockReset().mockResolvedValue({ ok: true })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('cron seguros-planilla', () => {
  it('rechaza sin el secreto', async () => {
    expect((await correr('2027-01-04', 'Bearer otro')).status).toBe(401)
  })

  it.each(['2027-01-01', '2027-01-03', '2027-01-11'])('el %s no manda', async (fecha) => {
    expect((await correr(fecha)).status).toBe(200)
    expect(m.enviarPlanillaMes).not.toHaveBeenCalled()
  })

  it('el primer día hábil manda el mes anterior', async () => {
    expect((await correr('2027-01-04')).status).toBe(200)
    expect(m.enviarPlanillaMes).toHaveBeenCalledWith('2026-12')
    expect(m.congelarCierre).not.toHaveBeenCalled()
  })

  it('si ya se mandó no repite', async () => {
    m.getCierres.mockResolvedValue([{ mes: '2026-12', mailEnviadoAt: '2027-01-04T13:00:00Z' }])
    await correr('2027-01-05')
    expect(m.enviarPlanillaMes).not.toHaveBeenCalled()
  })

  it('si falta el cierre lo congela antes; si el envío falla responde 500', async () => {
    m.getCierres.mockResolvedValue([])
    m.enviarPlanillaMes.mockResolvedValue({ ok: false, error: 'SMTP' })
    expect((await correr('2027-01-05')).status).toBe(500)
    expect(m.congelarCierre).toHaveBeenCalledWith({ mes: '2026-12' })
  })
})
