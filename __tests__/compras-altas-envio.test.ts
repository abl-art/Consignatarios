// Altas hacia los catálogos de Pedro (contratos del 17/12/2026): líneas,
// referencia del lote, conciliación y estados según la respuesta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const { falso, catalogo, permisos, mails } = vi.hoisted(() => ({
  mails: { enviados: [] as { para: string; asunto: string; texto: string }[], falla: false },
  falso: { actual: null as unknown as ReturnType<typeof crearSupabaseFalso> },
  catalogo: { gomarket: [] as string[], addons: [] as string[], falla: false },
  permisos: { ok: true },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/mailer', () => ({
  enviarMail: async (m: { para: string; asunto: string; texto: string }) => { if (mails.falla) return { ok: false, error: 'smtp' }; mails.enviados.push(m); return { ok: true } },
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.actual.cliente }))
vi.mock('@/lib/permisos-server', () => ({
  getUsuarioActual: async () => ({ email: 'prueba@ejemplo.com' }),
  requierePermiso: async () => { if (!permisos.ok) throw new Error('no') },
}))
vi.mock('@/lib/db-pool', () => ({
  getPool: () => ({
    query: async (sql: string) => {
      if (catalogo.falla) throw new Error('caída')
      if (sql.includes('commerce_fulfillment_profiles')) return { rows: [{ id: 'perfil-local', kind: 'local' }, { id: 'perfil-wh', kind: 'andreani_wh' }] }
      return { rows: (sql.includes('commerce_skus') ? catalogo.gomarket : catalogo.addons).map(sku => ({ sku })) }
    },
  }),
}))
falso.actual = crearSupabaseFalso(UNICAS_IMPORTAR)

import { cambiarCodigoAlta, getAltasPanel, procesarAltas } from '@/lib/actions/compras-altas'
import { colorDelNombre, prepararAltaGomarket, referenciaLote, traducirRespuesta } from '@/lib/compras-import/alta-envio'
import { nombreSkuGomarket } from '@/lib/gomarket-catalogo'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const K = '00000000-0000-4000-8000-00000000000c'
const alta = (id: string, sku: string, datos: Record<string, unknown> = {}, p: Record<string, unknown> = {}) => ({
  id, sku, plataforma: 'gomarket', color: null, ean: null, estado: 'pendiente', producto_id: null, lote: null, lote_n: null, payload_hash: null,
  datos: { tipo: 'gomarket', nombre: `HELADERA ${sku} BLANCA`, marca: 'DREAN', categoria_id: 'cat-1', ...datos }, ...p,
})
const ed = (id: string, p = {}) => ({ id, nombre: `Heladera ${id.slice(-1)}`, marca: 'Drean', variante: 'Blanca', ...p })
const db = () => falso.actual.db.compras_altas as ReturnType<typeof alta>[]
const de = (id: string) => db().find(a => a.id === id) as ReturnType<typeof alta> & { respuesta?: Record<string, unknown> }

let envios: { url: string; headers: Record<string, string>; body: Record<string, unknown> & { lines: Record<string, unknown>[] } }[] = []
let respuestas: (() => Response)[] = []
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })
const creadas = () => {
  const b = envios[envios.length - 1].body
  return new Response(JSON.stringify({ result: 'accepted', request_id: 'r1', lines: b.lines.map(l => ({ line_reference: l.line_reference, sku: l.sku, status: b.mode === 'apply' ? 'created' : 'would_create', fulfillment_profile_id: l.sku === 'HDR280' ? 'perfil-local' : l.sku === 'FLOR5536' ? 'perfil-wh' : null })) }), { status: 200 })
}

beforeEach(() => {
  falso.actual.reiniciar()
  Object.assign(catalogo, { gomarket: [], addons: [], falla: false })
  permisos.ok = true
  envios = []
  respuestas = []
  mails.enviados = []
  mails.falla = false
  falso.actual.db.compras_altas = [alta(A, 'HDR280'), alta(B, 'FLOR5536')]
  vi.stubEnv('GOMARKET_WEBHOOK_SECRET', 's-gm')
  vi.stubEnv('GOCELULAR_WEBHOOK_SECRET', 's-gc')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('setTimeout', (f: () => void) => { f(); return 0 })
  vi.stubGlobal('fetch', async (url: string, o: { headers: Record<string, string>; body: string }) => {
    envios.push({ url, headers: o.headers, body: JSON.parse(o.body) })
    return (respuestas.shift() ?? creadas)()
  })
})

describe('datos de la línea', () => {
  it('el color sale de la lista, si no del nombre, y si no es «Único»', () => {
    const v = (color: string | null, nombre: string) => prepararAltaGomarket({ sku: 'X', ean: null, color, datos: { nombre } }).variante
    expect(v('Rojo', 'Cocina negra')).toBe('Rojo')
    expect(v(null, 'COCINA FLORENCIA 5537 negra con encendido y luz')).toBe('Negra')
    expect(v(null, 'POCHOCLERA STITCH DISNEY')).toBe('Único')
    expect(colorDelNombre('Lavarropas 6.5KG- 800RPM-GRIS-TAMBOR INOX')).toBe('Gris')
    expect(colorDelNombre('LAVARROPA BGH 6,5KG DSILVER')).toBeNull()
  })
  it('«Único» no se suma al nombre del producto en 360', () => {
    expect(nombreSkuGomarket('Pochoclera', 'Único')).toBe('Pochoclera')
    expect(nombreSkuGomarket('Pochoclera', 'Roja')).toBe('Pochoclera Roja')
  })
})

describe('referenciaLote', () => {
  const a = (estado: string, payload_hash: string | null, lote_n: number | null) => ({ estado, payload_hash, lote_n })
  it('repite la referencia solo ante un resultado dudoso con el mismo contenido', () => {
    expect(referenciaLote('gomarket', 'h', [a('pendiente', null, null)]).lote).toBe('ALTA-GM-h-1')
    expect(referenciaLote('gomarket', 'h', [a('enviada', 'h', 1)]).n).toBe(1)
    expect(referenciaLote('gomarket', 'h', [a('pendiente', 'h', 1)]).n).toBe(2)
    expect(referenciaLote('gomarket', 'h2', [a('enviada', 'h', 1)]).n).toBe(2)
    expect(referenciaLote('gomarket', 'h', [a('enviada', 'h', 1), a('pendiente', null, null)]).n).toBe(2)
  })
})

describe('getAltasPanel', () => {
  it('confirma las que ya existen en el catálogo y avisa las parecidas', async () => {
    catalogo.gomarket = ['HDR280', 'LNV-FLOR5536']
    const r = await getAltasPanel()
    if ('error' in r) throw new Error(r.error)
    expect(de(A).estado).toBe('confirmada')
    expect(r.altas.map(a => a.sku)).toEqual(['FLOR5536'])
    expect(r.altas[0].envio.avisos.join()).toContain('LNV-FLOR5536')
  })
  it('un SKU con espacio o barra queda afuera del envío, con el motivo', async () => {
    falso.actual.db.compras_altas = [alta(A, 'VT20 MI PIE'), alta(B, 'TACA/BR'), alta(K, 'OK-1')]
    const r = await getAltasPanel()
    if ('error' in r) throw new Error(r.error)
    expect(r.altas.map(a => !!a.manual)).toEqual([true, true, false])
  })
  it('sin catálogo no confirma nada y lo avisa', async () => {
    catalogo.falla = true
    const r = await getAltasPanel()
    if ('error' in r) throw new Error(r.error)
    expect(r.altas).toHaveLength(2)
    expect(r.aviso).toMatch(/No se pudo leer/)
  })
})

describe('cambiarCodigoAlta', () => {
  const P = '00000000-0000-4000-8000-0000000000aa'
  const nota = (id: string, extra: Record<string, unknown> = {}) => ({
    key: `pedido_${id}`, updated_at: '2026-12-23T00:00:00.000Z',
    value: JSON.stringify({ id, items: [{ productoId: P, productoCodigo: 'QV 5.5', cantidad: 5 }, { productoId: 'otro', productoCodigo: 'QV 5.5', cantidad: 1 }], ...extra }),
  })
  const items = (id: string) => (JSON.parse((falso.actual.db.flujo_config.find(f => f.key === `pedido_${id}`) as { value: string }).value) as { items: { productoCodigo: string }[] }).items.map(i => i.productoCodigo)
  beforeEach(() => {
    falso.actual.db.compras_altas = [alta(A, 'QV 5.5', {}, { producto_id: P }), alta(B, 'FLOR5536')]
    falso.actual.db.compras_productos = [{ id: P, codigo: 'QV 5.5', ean: null }, { id: 'p2', codigo: 'FLOR5536', ean: null }]
    falso.actual.db.flujo_config = [nota('NP-1-a'), nota('NP-2-b', { gocelular: { estado: 'informado' } })]
  })
  it('cambia el código en el alta, el producto y la nota sin informar; después se puede enviar', async () => {
    expect((await getAltasPanel() as { altas: { sku: string; codigoSugerido: string | null }[] }).altas[0]).toMatchObject({ sku: 'QV 5.5', codigoSugerido: 'QV5.5' })
    expect(await cambiarCodigoAlta(A, ' QV5.5 ')).toEqual({ ok: true, codigo: 'QV5.5', notas: 1 })
    expect(de(A).sku).toBe('QV5.5')
    expect(falso.actual.db.compras_productos[0].codigo).toBe('QV5.5')
    expect(items('NP-1-a')).toEqual(['QV5.5', 'QV 5.5'])
    expect(items('NP-2-b')).toEqual(['QV 5.5', 'QV 5.5'])
    expect((await procesarAltas('gomarket', 'probar', [ed(A)])).ok).toBe(true)
    expect(envios[0].body.lines[0].sku).toBe('QV5.5')
  })
  it('no cambia nada si el código es inválido, ya se usa o el alta no está pendiente', async () => {
    expect(await cambiarCodigoAlta(A, 'QV/5')).toHaveProperty('error')
    expect(await cambiarCodigoAlta(A, 'flor5536')).toHaveProperty('error')
    catalogo.gomarket = ['qv5.5']
    expect(await cambiarCodigoAlta(A, 'QV5.5')).toHaveProperty('error')
    catalogo.gomarket = []
    de(A).estado = 'confirmada'
    expect(await cambiarCodigoAlta(A, 'QV5.5')).toHaveProperty('error')
    permisos.ok = false
    expect(await cambiarCodigoAlta(A, 'QV5.5')).toHaveProperty('error')
    expect([de(A).sku, falso.actual.db.compras_productos[0].codigo, items('NP-1-a')[0]]).toEqual(['QV 5.5', 'QV 5.5', 'QV 5.5'])
  })
})

describe('procesarAltas', () => {
  it('probar manda validate con el contrato exacto y no cambia el estado', async () => {
    const r = await procesarAltas('gomarket', 'probar', [ed(A)])
    expect(r.ok).toBe(true)
    const { url, headers, body } = envios[0]
    expect(url).toContain('/api/webhooks/commerce/v1/products')
    expect(Object.keys(body).sort()).toEqual(['batch_reference', 'lines', 'mode', 'storefront'])
    expect(body.mode).toBe('validate')
    expect(headers['Idempotency-Key']).toBe(body.batch_reference)
    expect(headers['X-Commerce-Signature']).toBeTruthy()
    expect(body.lines[0]).toEqual({
      line_reference: A, sku: 'HDR280', ean_is_provisional: true, serializado: false, variant_name: 'Blanca',
      product: { product_ref: expect.any(String), brand: 'Drean', name: 'Heladera a', category_id: 'cat-1' },
    })
    expect(de(A)).toMatchObject({ estado: 'pendiente', lote: null })
  })
  it('la prueba y el alta usan la misma referencia; creadas quedan confirmadas', async () => {
    await procesarAltas('gomarket', 'probar', [ed(A), ed(B)])
    const r = await procesarAltas('gomarket', 'aplicar', [ed(B), ed(A)])
    expect(r.ok).toBe(true)
    expect(envios[1].body.mode).toBe('apply')
    expect(envios[1].body.batch_reference).toBe(envios[0].body.batch_reference)
    expect([de(A).estado, de(B).estado]).toEqual(['confirmada', 'confirmada'])
  })
  it('al dar de alta en GoMarket le carga a Yami la tarea de publicación para el día, con nombre completo, categoría, proveedor y depósito', async () => {
    de(A).datos.nombre = 'Heladera a ' + 'x'.repeat(70)
    Object.assign(de(A).datos, { categoria: 'Línea blanca', proveedor_nombre: 'Genesio | Hogar' })
    await procesarAltas('gomarket', 'probar', [ed(A), ed(B)])
    expect(falso.actual.db.backlog_operaciones ?? []).toHaveLength(0)
    const r = await procesarAltas('gomarket', 'aplicar', [ed(A, { nombre: ('Heladera a ' + 'x'.repeat(70)).slice(0, 53) }), ed(B, { marca: 'Atma' })])
    expect(r.mensaje).toMatch(/Yami ya tiene la tarea/)
    const [t] = falso.actual.db.backlog_operaciones as { titulo: string; detalle: string; prioridad: string }[]
    expect(falso.actual.db.backlog_operaciones).toHaveLength(1)
    expect(t).toMatchObject({ titulo: 'Tenés una nueva publicación para crear en GoMarket', prioridad: 'durante_dia' })
    expect(t.detalle).toContain('SKU | Descripción | Marca | Categoría | Proveedor | Stock en')
    expect(t.detalle).toContain('1. FLOR5536 | Heladera b | Atma | Sin dato | Sin dato | Andreani')
    expect(t.detalle).toContain(`2. HDR280 | Heladera a ${'x'.repeat(70)} | Drean | Línea blanca | Genesio / Hogar | Local`)
    expect(mails.enviados[0].asunto).toContain('Durante el día')
  })
  it('sin alta no hay tarea; si la tarea falla, el alta vale igual', async () => {
    respuestas = [json(400, { code: 'categoria_sin_perfil', errors: [] })]
    await procesarAltas('gomarket', 'aplicar', [ed(A)])
    expect(falso.actual.db.backlog_operaciones ?? []).toHaveLength(0)
    mails.falla = true
    const r = await procesarAltas('gomarket', 'aplicar', [ed(A)])
    expect(r.ok).toBe(true)
    expect(r.mensaje).toMatch(/falló el mail/)
    expect(de(A).estado).toBe('confirmada')
  })
  it('un alta de GoCelular no carga tarea de publicación', async () => {
    falso.actual.db.compras_altas = [alta(K, 'KS-1', { tipo: 'kit', categoria_id: null }, { plataforma: 'gocelular' })]
    expect((await procesarAltas('gocelular', 'aplicar', [ed(K)])).ok).toBe(true)
    expect(falso.actual.db.backlog_operaciones ?? []).toHaveLength(0)
  })
  it('corta un nombre largo para que variante + nombre entren en 60', async () => {
    expect((await procesarAltas('gomarket', 'probar', [ed(A, { nombre: 'x'.repeat(80) })])).ok).toBe(true)
    expect((envios[0].body.lines[0].product as { name: string }).name).toHaveLength(53)
  })
  it('misma marca y nombre comparten producto; distinto nombre no', async () => {
    await procesarAltas('gomarket', 'probar', [ed(A, { nombre: 'Cocina' }), ed(B, { nombre: 'COCINA', variante: 'Negra' })])
    const ref = (i: number, j: number) => (envios[i].body.lines[j].product as { product_ref: string }).product_ref
    expect(ref(0, 0)).toBe(ref(0, 1))
    await procesarAltas('gomarket', 'probar', [ed(A), ed(B)])
    expect(ref(1, 0)).not.toBe(ref(1, 1))
  })
  it('un rechazo vuelve a pendiente con el motivo en su fila, y el reintento va con otra referencia', async () => {
    respuestas = [json(400, { code: 'categoria_sin_perfil', errors: [{ path: 'lines[1].product.category_id', code: 'categoria_sin_perfil' }] })]
    const r = await procesarAltas('gomarket', 'aplicar', [ed(A), ed(B)])
    expect(r.lineas).toEqual([{ id: B, ok: false, texto: expect.stringContaining('perfil logístico') }])
    expect(de(B).estado).toBe('pendiente')
    await procesarAltas('gomarket', 'aplicar', [ed(A), ed(B)])
    expect(envios[1].body.batch_reference).not.toBe(envios[0].body.batch_reference)
  })
  it('sin respuesta queda enviada y el reintento repite la referencia', async () => {
    const corte = () => { throw new TypeError('fetch failed') }
    respuestas = [corte, corte, corte]
    const r = await procesarAltas('gomarket', 'aplicar', [ed(A)])
    expect(r.ok).toBe(false)
    expect(r.mensaje).toMatch(/no se duplica/)
    expect(de(A).estado).toBe('enviada')
    await procesarAltas('gomarket', 'aplicar', [ed(A)])
    expect(new Set(envios.map(e => e.body.batch_reference)).size).toBe(1)
    expect(de(A).estado).toBe('confirmada')
  })
  it('con Andreani caído avisa claro, sin el detalle técnico, y el reintento repite la referencia', async () => {
    const caido = json(503, { code: 'andreani_unavailable', retryable: true, errors: [{ code: 'andreani_unavailable', message: 'Andreani WH POST /v2/almacenes/consultadestock failed: 503' }] })
    respuestas = [caido, caido, caido, caido, caido, caido]
    const msg = 'Andreani no está respondiendo, probá de nuevo en unos minutos. No se creó nada.'
    expect((await procesarAltas('gomarket', 'probar', [ed(A)])).mensaje).toBe(msg)
    const n = envios.length
    expect((await procesarAltas('gomarket', 'aplicar', [ed(A)])).mensaje).toBe(msg)
    const ref = envios[n].body.batch_reference
    respuestas = []
    expect((await procesarAltas('gomarket', 'aplicar', [ed(A)])).ok).toBe(true)
    expect(envios[envios.length - 1].body.batch_reference).toBe(ref)
  })
  it('con el alta apagada no reintenta y sigue pendiente', async () => {
    falso.actual.db.compras_altas = [alta(K, 'KS-1', { tipo: 'kit' }, { plataforma: 'gocelular' })]
    respuestas = [json(503, { code: 'integration_disabled' })]
    const r = await procesarAltas('gocelular', 'aplicar', [ed(K)])
    expect(envios).toHaveLength(1)
    expect(r.mensaje).toMatch(/todavía no habilitó/)
    expect(de(K).estado).toBe('pendiente')
  })
  it('un addon de GoCelular va con su contrato y su firma', async () => {
    falso.actual.db.compras_altas = [alta(K, 'KS-1', { tipo: 'kit', categoria_id: null }, { plataforma: 'gocelular' })]
    const r = await procesarAltas('gocelular', 'probar', [ed(K)])
    expect(r.ok).toBe(true)
    expect(envios[0].url).toContain('/gocelular/catalog/skus')
    expect(envios[0].headers['X-Gocelular-Signature']).toBeTruthy()
    expect(Object.keys(envios[0].body).sort()).toEqual(['batch_reference', 'lines', 'mode'])
    expect(envios[0].body.mode).toBe('preview')
    expect(envios[0].body.lines[0]).toEqual({ line_reference: K, item_type: 'addon', sku: 'KS-1', ean_is_provisional: true, name: 'Heladera c', brand: 'Drean', serializado: false })
  })
  it('no manda nada si falta un dato, si es un celular nuevo, si no está pendiente o sin permiso', async () => {
    de(A).datos.categoria_id = undefined as never
    expect((await procesarAltas('gomarket', 'aplicar', [ed(A)])).ok).toBe(false)
    de(A).datos.categoria_id = 'cat-1'
    de(B).estado = 'confirmada'
    expect((await procesarAltas('gomarket', 'aplicar', [ed(B)])).ok).toBe(false)
    db().push(alta(K, 'PB1', { grupo: 'Celulares' }, { plataforma: 'gocelular' }))
    expect((await procesarAltas('gocelular', 'aplicar', [ed(K)])).ok).toBe(false)
    permisos.ok = false
    expect((await procesarAltas('gomarket', 'aplicar', [ed(A)])).ok).toBe(false)
    expect(envios).toHaveLength(0)
  })
  it('si no se puede registrar el envío, no manda nada', async () => {
    falso.actual.fallarUnaVez('compras_altas', 'update', { message: 'x' }, p => (p as { estado?: string }).estado === 'enviada')
    expect((await procesarAltas('gomarket', 'aplicar', [ed(A)])).mensaje).toMatch(/No se mandó nada/)
    expect(envios).toHaveLength(0)
  })
})

it('traducirRespuesta: un código desconocido muestra el mensaje original', () => {
  const t = traducirRespuesta([A], false, 400, { code: 'raro', errors: [{ path: 'lines[0].sku', code: 'raro', message: 'algo pasó' }] })
  expect(t.lineas[0].texto).toBe('algo pasó')
})
