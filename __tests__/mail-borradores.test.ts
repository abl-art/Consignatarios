// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso } from './helpers/supabase-falso'

const falso = crearSupabaseFalso()
const h = vi.hoisted(() => ({
  nivel: 'operar' as string | null,
  token: 'tok' as string | null,
  crear: vi.fn(),
  opciones: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.cliente }))
vi.mock('@/lib/google', () => ({ getGoogleAccessToken: async () => h.token }))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async (_s: string, _i: string, nivel: string) => {
    if (!h.nivel || (nivel === 'operar' && h.nivel !== 'operar')) throw new Error('Sin permiso para esta acción')
  },
}))
vi.mock('@anthropic-ai/sdk', async importar => {
  const real = await importar<typeof import('@anthropic-ai/sdk')>()
  class Falso {
    messages = { create: h.crear }
    constructor(o: unknown) { h.opciones(o) }
    static APIError = real.default.APIError
    static APIConnectionTimeoutError = real.default.APIConnectionTimeoutError
    static RateLimitError = real.default.RateLimitError
  }
  return { default: Falso }
})

import Anthropic from '@anthropic-ai/sdk'
import { textoAHtml } from '@/lib/mail-borradores'
import { armarMime } from '@/lib/gmail-api'
import { enviarMailNuevo, responderMail } from '@/lib/actions/gmail'
import * as acc from '@/lib/actions/mail-borradores'

const ID = '20000000-0000-4000-8000-000000000001'
const NODO = '10000000-0000-4000-8000-000000000001'
const contenido = { para: 'a@b.com', asunto: 'Hola', cuerpo: '<p>x</p>' }
const envio = { ...contenido, adjuntos: [] }
const borrador = () => falso.db.notas_mail_borradores[0]
const leido = () => borrador().updated_at as string
const fetchMock = vi.fn()
const respuesta = (json: unknown, extra = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }], ...extra })

beforeEach(() => {
  falso.reiniciar()
  h.nivel = 'operar'
  h.token = 'tok'
  h.crear.mockReset()
  h.opciones.mockReset()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('ANTHROPIC_API_KEY', 'clave')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  falso.db.notas_nodos = [
    { id: NODO, parent_id: null, titulo: 'Samsung', contenido: '<ul><li>precio 100</li></ul>', eliminado_at: null, orden: 1, version: 1, updated_at: 't' },
  ]
  falso.db.notas_mail_borradores = [{ id: ID, nodo_id: NODO, para: '', asunto: 'v', cuerpo: 'v', estado: 'borrador', updated_at: 't' }]
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('textoAHtml', () => {
  it('arma párrafos, saltos y listas', () => {
    expect(textoAHtml('Hola:\n\nTe paso:\n- uno\n- dos\n\n1. a\n2. b\nSaludos,\nyo')).toBe(
      '<p>Hola:</p><p>Te paso:</p><ul><li>uno</li><li>dos</li></ul><ol><li>a</li><li>b</li></ol><p>Saludos,<br>yo</p>',
    )
  })
  it('la numeración sigue aunque haya líneas en blanco o texto en el medio', () => {
    expect(textoAHtml('1. a\n\n2. b\n\n3. c')).toBe('<ol><li>a</li><li>b</li><li>c</li></ol>')
    expect(textoAHtml('1. a\n\ndetalle\n\n2. b')).toBe('<ol><li>a</li></ol><p>detalle</p><ol start="2"><li>b</li></ol>')
    expect(textoAHtml('1. a\n\n1. otra lista')).toBe('<ol><li>a</li></ol><ol><li>otra lista</li></ol>')
  })
  it('escapa el HTML', () => {
    expect(textoAHtml('<script>alert("1")</script> & más')).toBe('<p>&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; más</p>')
  })
})

describe('generarBorrador', () => {
  it('manda ruta, texto e indicación y guarda el boceto escapado', async () => {
    h.crear.mockResolvedValue(respuesta({ asunto: 'Pedido\r\nBcc: x@x.com', cuerpo: 'Hola\n\n<script>x</script>' }))
    const r = await acc.generarBorrador(NODO, 'pedile 200 unidades')
    expect(r).toMatchObject({ ok: true, borrador: { nodoId: NODO, para: '', asunto: 'Pedido Bcc: x@x.com', estado: 'borrador' } })
    expect(r.ok && r.borrador.cuerpo).toBe('<p>Hola</p><p>&lt;script&gt;x&lt;/script&gt;</p>')
    const pedido = h.crear.mock.calls[0][0]
    expect(pedido.model).toBe('claude-sonnet-5-5')
    expect(pedido.output_config.format.type).toBe('json_schema')
    const mensaje = JSON.stringify(pedido.messages)
    for (const parte of ['Samsung', '- precio 100', 'pedile 200 unidades']) expect(mensaje).toContain(parte)
    expect(falso.db.notas_mail_borradores).toHaveLength(2)
  })
  it('si Claude falla, se niega o corta, avisa y no guarda nada', async () => {
    const casos = [
      () => h.crear.mockRejectedValue(new Anthropic.APIConnectionTimeoutError()),
      () => h.crear.mockRejectedValue(new Error('secreto interno')),
      () => h.crear.mockResolvedValue(respuesta({}, { stop_reason: 'refusal', content: [] })),
      () => h.crear.mockResolvedValue(respuesta({ asunto: 'a', cuerpo: 'b' }, { stop_reason: 'max_tokens' })),
      () => h.crear.mockResolvedValue(respuesta({ asunto: 'a' })),
    ]
    for (const preparar of casos) {
      preparar()
      const r = await acc.generarBorrador(NODO)
      expect(r.ok).toBe(false)
      expect(!r.ok && r.error).not.toContain('secreto')
    }
    expect(falso.db.notas_mail_borradores).toHaveLength(1)
  })
  it('sin clave, con la nota vacía o inexistente no llama a Claude', async () => {
    falso.db.notas_nodos[0].contenido = '<div><br></div>'
    expect((await acc.generarBorrador(NODO)).ok).toBe(false)
    expect((await acc.generarBorrador(ID)).ok).toBe(false)
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    expect((await acc.generarBorrador(NODO, 'algo')).ok).toBe(false)
    expect(h.crear).not.toHaveBeenCalled()
  })
})

describe('enviarBorrador', () => {
  it('doble envío llama a Gmail una sola vez', async () => {
    const rs = await Promise.all([acc.enviarBorrador(ID, envio, leido()), acc.enviarBorrador(ID, envio, leido())])
    expect(rs.filter(r => r.ok)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(borrador()).toMatchObject({ estado: 'enviado', ...contenido })
    expect(borrador().enviado_at).toBeTruthy()
  })
  it('400 vuelve a borrador y conserva el contenido final', async () => {
    fetchMock.mockResolvedValue(new Response('Invalid To header', { status: 400 }))
    const r = await acc.enviarBorrador(ID, envio, leido())
    expect(r.ok).toBe(false)
    expect(r).not.toHaveProperty('incierto')
    expect(borrador()).toMatchObject({ estado: 'borrador', ...contenido })
  })
  it('503 y corte quedan en enviando, inciertos', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 503 }))
    expect(await acc.enviarBorrador(ID, envio, leido())).toMatchObject({ ok: false, incierto: true })
    expect(borrador().estado).toBe('enviando')
    // Recién enviado puede seguir en curso: no se libera hasta los dos minutos
    expect((await acc.liberarBorrador(ID)).ok).toBe(false)
    expect(borrador().estado).toBe('enviando')
    borrador().updated_at = new Date(Date.now() - 121_000).toISOString()
    expect(await acc.liberarBorrador(ID)).toEqual({ ok: true })
    expect(borrador().estado).toBe('borrador')
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    expect(await acc.enviarBorrador(ID, envio, leido())).toMatchObject({ ok: false, incierto: true })
    expect(borrador().estado).toBe('enviando')
  })
  it('si Gmail lo aceptó pero no se pudo marcar, igual informa enviado', async () => {
    falso.fallarUnaVez('notas_mail_borradores', 'update', undefined, p => (p as { estado: string }).estado === 'enviado')
    expect(await acc.enviarBorrador(ID, envio, leido())).toEqual({ ok: true })
    expect(borrador().estado).toBe('enviando')
  })
  it('sin Gmail conectado, sin destinatario o sin permiso no sale ni cambia el estado', async () => {
    h.token = null
    expect((await acc.enviarBorrador(ID, envio, leido())).ok).toBe(false)
    h.token = 'tok'
    expect((await acc.enviarBorrador(ID, { ...envio, para: 'nadie' }, leido())).ok).toBe(false)
    h.nivel = 'ver'
    expect((await acc.enviarBorrador(ID, envio, leido())).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(borrador().estado).toBe('borrador')
  })
})

describe('guardar, listar y eliminar', () => {
  it('guarda solo en estado borrador, saneado', async () => {
    expect(await acc.guardarBorrador(ID, { ...contenido, cuerpo: '<b>a</b><script>x</script>' }, 't')).toEqual({ ok: true, updatedAt: leido() })
    expect(borrador().cuerpo).toBe('<b>a</b>')
    borrador().estado = 'enviando'
    expect((await acc.guardarBorrador(ID, contenido, leido())).ok).toBe(false)
    expect(borrador().cuerpo).toBe('<b>a</b>')
  })
  it('no pisa lo que se editó en otro dispositivo, ni al guardar ni al enviar', async () => {
    Object.assign(borrador(), { cuerpo: 'de otro', updated_at: 't2' })
    expect(await acc.guardarBorrador(ID, contenido, 't')).toMatchObject({ ok: false, conflicto: true })
    expect(await acc.enviarBorrador(ID, envio, 't')).toMatchObject({ ok: false, conflicto: true })
    expect(borrador()).toMatchObject({ cuerpo: 'de otro', estado: 'borrador', updated_at: 't2' })
    expect(fetchMock).not.toHaveBeenCalled()
    const copia = await acc.duplicarBorrador(NODO, contenido)
    expect(copia).toMatchObject({ ok: true, borrador: { nodoId: NODO, ...contenido } })
    expect(falso.db.notas_mail_borradores).toHaveLength(2)
  })
  it('repetir un guardado que había entrado no es conflicto, y se puede enviar', async () => {
    const r = await acc.guardarBorrador(ID, contenido, 't')
    expect(await acc.guardarBorrador(ID, contenido, 't')).toEqual(r)
    expect(await acc.enviarBorrador(ID, envio, 't')).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('saca la coma final del destinatario al guardar, leer y enviar', async () => {
    borrador().para = 'viejo@b.com, , '
    const r = await acc.leerBorrador(ID)
    expect(r.ok && r.borrador.para).toBe('viejo@b.com')
    await acc.guardarBorrador(ID, { ...contenido, para: ' a@b.com, c@d.com, ' }, leido())
    expect(borrador().para).toBe('a@b.com, c@d.com')
    await acc.enviarBorrador(ID, { ...envio, para: 'a@b.com, ' }, leido())
    expect(borrador()).toMatchObject({ para: 'a@b.com', estado: 'enviado' })
    expect((await acc.leerBorrador(ID)).ok).toBe(false)
  })
  it('lista borradores y enviando, no enviados', async () => {
    falso.db.notas_mail_borradores.push({ ...borrador(), id: 'e', estado: 'enviando' }, { ...borrador(), id: 'f', estado: 'enviado' })
    const r = await acc.listarBorradores()
    expect(r.ok && r.borradores.map(b => b.estado).sort()).toEqual(['borrador', 'enviando'])
  })
  it('elimina', async () => {
    expect(await acc.eliminarBorrador(ID)).toEqual({ ok: true })
    expect(falso.db.notas_mail_borradores).toHaveLength(0)
  })
})

describe('gmail-api', () => {
  it('armarMime no deja inyectar encabezados', () => {
    const mime = armarMime({
      para: 'a@b.com\r\nBcc: x@x.com', cc: 'c@d.com\nX: 1', asunto: 's', html: 'h',
      adjuntos: [{ filename: 'a"\r\nX-Mal: 1.pdf', mimeType: 'application/pdf\r\nX-Otro: 1', base64: 'AA' }],
    })
    expect(mime).not.toMatch(/^(Bcc|X|X-Mal|X-Otro):/m)
    expect(mime).toContain('To: a@b.com Bcc: x@x.com\r\n')
  })
  it('enviarMailNuevo y responderMail siguen igual', async () => {
    expect(await enviarMailNuevo({ para: 'a@b.com', asunto: 'é', cuerpo: 'uno\ndos' })).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(init.headers.Authorization).toBe('Bearer tok')
    const mime = Buffer.from(JSON.parse(init.body).raw, 'base64url').toString()
    expect(mime).toBe(`To: a@b.com\r\nSubject: =?UTF-8?B?w6k=?=\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('uno<br>dos').toString('base64')}`)

    await responderMail({ threadId: 'T', messageIdHeader: '<m@x>', para: 'a@b.com', cc: 'c@d.com', asunto: 'Re', cuerpo: '<p>x</p>' })
    const body = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(body.threadId).toBe('T')
    expect(Buffer.from(body.raw, 'base64url').toString()).toContain('Cc: c@d.com\r\nSubject: =?UTF-8?B?UmU=?=\r\nIn-Reply-To: <m@x>\r\nReferences: <m@x>\r\n')
    fetchMock.mockResolvedValue(new Response('malo', { status: 400 }))
    expect(await enviarMailNuevo({ para: 'a@b.com', asunto: '', cuerpo: '' })).toEqual({ error: 'Gmail respondió 400: malo' })
  })
})
