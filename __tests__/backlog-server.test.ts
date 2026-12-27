// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ filas: [] as Record<string, unknown>[], mails: [] as Record<string, unknown>[] }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/mailer', () => ({ enviarMail: async (m: Record<string, unknown>) => { h.mails.push(m); return { ok: true } } }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: (fila: Record<string, unknown>) => { h.filas.push(fila); return { select: () => ({ single: async () => ({ data: { id: 'x' }, error: null }) }) } },
      update: () => ({ eq: async () => ({}) }),
    }),
  }),
}))

import { crearTareaYAvisar } from '@/lib/backlog-server'

beforeEach(() => { h.filas = []; h.mails = [] })

describe('crearTareaYAvisar', () => {
  it('con formato guarda el HTML saneado y su texto plano, y manda las dos versiones', async () => {
    const html = '<div><b>Ojo</b><script>alert(1)</script></div><ol><li>uno</li><li onclick="x()">dos</li></ol>'
    expect(await crearTareaYAvisar(' Revisar ', '', 'urgente', html)).toEqual({ ok: true, id: 'x' })
    expect(h.filas[0]).toEqual({ titulo: 'Revisar', detalle: 'Ojo\n- uno\n- dos', prioridad: 'urgente', detalle_html: '<div><b>Ojo</b></div><ol><li>uno</li><li>dos</li></ol>' })
    expect(h.mails[0].texto).toContain('Ojo\n- uno\n- dos')
    expect(h.mails[0].html).toContain('<ol><li>uno</li><li>dos</li></ol>')
    expect(String(h.mails[0].html)).not.toContain('script')
  })
  it('el mail va a Yami con copia a Emiliano', async () => {
    await crearTareaYAvisar('T', 'detalle', 'urgente')
    expect(h.mails[0]).toMatchObject({ para: 'yamila@gocuotas.com', cc: 'emiliano.canova@gocuotas.com' })
  })
  it('un cuadro con formato pero sin texto no guarda detalle', async () => {
    await crearTareaYAvisar('T', '', 'urgente', '<div><br></div><ul><li></li></ul>')
    expect(h.filas[0]).toEqual({ titulo: 'T', detalle: null, prioridad: 'urgente' })
    expect(h.mails[0].html).toBeUndefined()
  })
  it('el texto plano de las tareas automáticas sigue igual', async () => {
    await crearTareaYAvisar('T', ' a | b \n', 'durante_dia')
    expect(h.filas[0]).toEqual({ titulo: 'T', detalle: 'a | b', prioridad: 'durante_dia' })
    expect(h.mails[0].html).toBeUndefined()
  })
  it('rechaza un detalle enorme sin llegar a la base', async () => {
    expect(await crearTareaYAvisar('T', '', 'urgente', 'x'.repeat(50_001))).toEqual({ error: 'El detalle es demasiado largo.' })
    expect(h.filas).toEqual([])
  })
})
