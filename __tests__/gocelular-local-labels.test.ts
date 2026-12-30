// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getEtiquetaLocal, postEtiquetaLocal, signWebhook } from '@/lib/gocelular-webhook'

const G = '11111111-2222-3333-4444-555555555555'
const llamadas: { url: string; init: RequestInit }[] = []
let respuesta: () => Promise<Response>

beforeEach(() => {
  llamadas.length = 0
  process.env.GOCELULAR_WEBHOOK_SECRET = 'secreto'
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { llamadas.push({ url, init }); return respuesta() })
})
afterEach(() => { vi.unstubAllGlobals() })

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const cabeceras = () => llamadas[0].init.headers as Record<string, string>

describe('generar la etiqueta de un despacho local (POST)', () => {
  it('manda solo el group_id, firmado sobre el cuerpo exacto, y devuelve los seguimientos', async () => {
    respuesta = json(200, { result: 'ok', group_id: G, trackings: ['360000000000001', '360000000000002'] })
    expect(await postEtiquetaLocal(G)).toEqual({ ok: true, trackings: ['360000000000001', '360000000000002'] })
    const { url, init } = llamadas[0]
    expect(url).toBe('https://gocelular.gocuotas.com/api/webhooks/commerce/local-labels')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ group_id: G }))
    expect(cabeceras()['X-Gocelular-Signature']).toBe(signWebhook('secreto', cabeceras()['X-Gocelular-Timestamp'], init.body as string))
    expect(cabeceras()['Idempotency-Key']).toBeUndefined()
  })
  it('un rechazo trae el código y el motivo que hay que mostrar', async () => {
    respuesta = json(409, { code: 'requiere_atencion', errors: [{ message: 'Al producto le falta el peso' }] })
    expect(await postEtiquetaLocal(G)).toEqual({ ok: false, status: 409, code: 'requiere_atencion', mensaje: 'Al producto le falta el peso' })
  })
  it('si no responde lo dice, sin lanzar', async () => {
    respuesta = async () => { throw new Error('timeout') }
    expect(await postEtiquetaLocal(G)).toEqual({ ok: false, status: 0, code: 'sin_respuesta', mensaje: '' })
  })
  it('un 200 sin seguimientos no se toma como éxito', async () => {
    respuesta = json(200, { result: 'ok' })
    expect(await postEtiquetaLocal(G)).toMatchObject({ ok: false, code: 'respuesta_invalida' })
  })
  it('sin secreto configurado no llama', async () => {
    delete process.env.GOCELULAR_WEBHOOK_SECRET
    expect(await postEtiquetaLocal(G)).toMatchObject({ ok: false, status: 0, code: 'secret_no_configurado' })
    expect(llamadas).toHaveLength(0)
  })
})

describe('bajar el PDF de un despacho local (GET)', () => {
  it('firma el valor del parámetro y devuelve el PDF', async () => {
    respuesta = async () => new Response(new Uint8Array(Buffer.from('%PDF-1.4 x')), { status: 200, headers: { 'Content-Type': 'application/pdf' } })
    const r = await getEtiquetaLocal(G)
    expect(r.ok && r.pdf.toString()).toBe('%PDF-1.4 x')
    expect(llamadas[0].url).toBe(`https://gocelular.gocuotas.com/api/webhooks/commerce/local-labels?group_id=${G}`)
    expect(cabeceras()['X-Gocelular-Signature']).toBe(signWebhook('secreto', cabeceras()['X-Gocelular-Timestamp'], G))
  })
  it('sin etiqueta devuelve el estado que informa GOcelular', async () => {
    respuesta = json(404, { code: 'sin_etiqueta', errors: [{ message: 'grupo queued, orden paid_on_hold' }] })
    expect(await getEtiquetaLocal(G)).toEqual({ ok: false, status: 404, code: 'sin_etiqueta', mensaje: 'grupo queued, orden paid_on_hold' })
  })
  it('un 200 que no es un PDF no se guarda como etiqueta', async () => {
    respuesta = async () => new Response('<html>', { status: 200 })
    expect(await getEtiquetaLocal(G)).toMatchObject({ ok: false, code: 'respuesta_invalida' })
  })
})
