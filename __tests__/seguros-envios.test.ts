import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as XLSX from 'xlsx'

const { enviarMail, db } = vi.hoisted(() => ({
  enviarMail: vi.fn(),
  db: { fila: null as Record<string, unknown> | null, archivo: true },
}))
vi.mock('@/lib/mailer', () => ({ enviarMail }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      let cambios: Record<string, unknown> | null = null
      let soloSiNull: string | null = null
      const ejecutar = () => {
        if (!cambios) return { data: db.fila, error: null }
        if (!db.fila || (soloSiNull && db.fila[soloSiNull] !== null)) return { data: [], error: null }
        Object.assign(db.fila, cambios)
        return { data: [db.fila], error: null }
      }
      const q = {
        select: () => q,
        eq: () => q,
        is: (columna: string) => { soloSiNull = columna; return q },
        update: (c: Record<string, unknown>) => { cambios = c; return q },
        maybeSingle: async () => ejecutar(),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(ejecutar()).then(ok),
      }
      return q
    },
    storage: {
      from: () => ({
        download: async () => db.archivo
          ? { data: new Blob(['%PDF-denuncia']), error: null }
          : { data: null, error: { message: 'no existe' } },
      }),
    },
  }),
}))

import { enviarPlanillaMes, enviarSiniestroBroker } from '@/lib/seguros-envios'

const siniestro = () => ({
  estado: 'resuelto_positivo',
  archivo_path: 'cert/1-denuncia.PDF',
  baja_imei_gestion: 'GEST-778',
  mail_broker_at: null as string | null,
  seguros_certificados: { numero: 45, articulo: 'Moto G17', imei: '350000000000001', suma_asegurada: '266200.50' as string | null },
})

beforeEach(() => {
  enviarMail.mockReset().mockResolvedValue({ ok: true })
  db.archivo = true
})

describe('enviarPlanillaMes', () => {
  beforeEach(() => { db.fila = { filas_excel: [['fila congelada']], mail_enviado_at: null } })

  it('manda el Excel congelado a Shauni con copia a Emiliano y lo marca', async () => {
    expect(await enviarPlanillaMes('2026-12')).toEqual({ ok: true })
    const mail = enviarMail.mock.calls[0][0]
    expect(mail).toMatchObject({ para: 'shauni.gysin@blisterassist.com', cc: 'emiliano.canova@gocuotas.com' })
    expect(mail.asunto).toContain('diciembre 2026')
    expect(mail.adjuntos[0].filename).toBe('seguros-robo-cierre-2026-12.xlsx')
    const hoja = XLSX.read(mail.adjuntos[0].content).Sheets.Seguros
    expect(XLSX.utils.sheet_to_json(hoja, { header: 1 })[1]).toEqual(['fila congelada'])
    expect(db.fila!.mail_enviado_at).not.toBeNull()
  })

  it('no duplica, salvo reenvío explícito', async () => {
    await enviarPlanillaMes('2026-12')
    expect((await enviarPlanillaMes('2026-12')).ok).toBe(false)
    expect(enviarMail).toHaveBeenCalledTimes(1)
    expect((await enviarPlanillaMes('2026-12', true)).ok).toBe(true)
    expect(enviarMail).toHaveBeenCalledTimes(2)
  })

  it('si el SMTP falla libera la marca para reintentar', async () => {
    enviarMail.mockResolvedValue({ ok: false, error: 'SMTP' })
    expect(await enviarPlanillaMes('2026-12')).toEqual({ ok: false, error: 'SMTP' })
    expect(db.fila!.mail_enviado_at).toBeNull()
  })

  it('sin cierre congelado no manda', async () => {
    db.fila = null
    expect((await enviarPlanillaMes('2026-12')).ok).toBe(false)
    expect(enviarMail).not.toHaveBeenCalled()
  })
})

describe('enviarSiniestroBroker', () => {
  it('manda a Aldana valor asegurado, IMEI, baja y la denuncia adjunta', async () => {
    db.fila = siniestro()
    expect(await enviarSiniestroBroker('s1')).toEqual({ ok: true })
    const mail = enviarMail.mock.calls[0][0]
    expect(mail).toMatchObject({ para: 'aldana.torres@blisterassist.com', cc: 'emiliano.canova@gocuotas.com' })
    expect(mail.texto).toContain('350000000000001')
    expect(mail.texto).toContain('GEST-778')
    expect(mail.texto).toContain('266.200,50')
    expect(mail.adjuntos[0].filename).toBe('denuncia-policial-certificado-45.pdf')
    expect(mail.adjuntos[0].content.toString()).toBe('%PDF-denuncia')
    expect(db.fila!.mail_broker_at).not.toBeNull()
  })

  it.each(['nuevo', 'en_gestion', 'reclamado', 'resuelto_negativo'])('en estado %s no manda', async (estado) => {
    db.fila = { ...siniestro(), estado }
    expect((await enviarSiniestroBroker('s1')).ok).toBe(false)
    expect(enviarMail).not.toHaveBeenCalled()
  })

  it('incompleto o sin denuncia legible no manda ni queda marcado', async () => {
    db.fila = { ...siniestro(), baja_imei_gestion: null }
    expect(await enviarSiniestroBroker('s1')).toEqual({ ok: false, error: 'No se envió, falta: número de baja del IMEI.' })
    db.fila = siniestro()
    db.archivo = false
    expect((await enviarSiniestroBroker('s1')).ok).toBe(false)
    expect(enviarMail).not.toHaveBeenCalled()
    expect(db.fila!.mail_broker_at).toBeNull()
  })
})
