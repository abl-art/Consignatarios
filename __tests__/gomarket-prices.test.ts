import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { armarDiffGomarket, traducirRespuestaPrecios, enviarPreciosGomarket, resultadoDudoso, type LineaPrecioGm } from '@/lib/gomarket-prices'
import { signWebhook } from '@/lib/gocelular-webhook'
import type { FilaGomarket } from '@/lib/lista-precios-gomarket'

const fila = (over: Partial<FilaGomarket> = {}): FilaGomarket => ({
  productoId: 'p1',
  nombre: 'TV 32" Hisense',
  categoria: 'TV',
  codigo: '32A42K',
  costo: { proveedor: 'Newsan', precio: 100000 },
  multiplo: 1.4,
  multiploPropio: true,
  pvp: 140400,
  cuota: 15600,
  precioTienda: null,
  difPct: null,
  ...over,
})

describe('armarDiffGomarket', () => {
  it('arma la línea con montos de 2 decimales y las dos claves de tachado', () => {
    const { diff, excluidas } = armarDiffGomarket([fila()], { '32A42K': { price: '150000', compareAt: null } })
    expect(excluidas).toEqual([])
    expect(diff).toHaveLength(1)
    expect(diff[0].linea).toEqual({
      line_reference: '1',
      sku: '32A42K',
      expected_price: '150000.00',
      expected_compare_at_price: null,
      new_price: '140400.00',
      new_compare_at_price: null,
    })
    expect(diff[0]).toMatchObject({ actual: 150000, nuevo: 140400, deltaPct: -6.4, cuota: 15600, cambia: true, multiploPropio: true })
  })

  it('precio vigente igual al PVP: queda en el diff como sin cambio', () => {
    const { diff } = armarDiffGomarket([fila()], { '32A42K': { price: '140400.00', compareAt: null } })
    expect(diff[0].cambia).toBe(false)
    expect(diff[0].deltaPct).toBe(0)
  })

  it('excluye con motivo: sin costo, sin publicación, sin código y variación mayor a 50%', () => {
    const { diff, excluidas } = armarDiffGomarket(
      [
        fila({ productoId: 'a', nombre: 'A', codigo: 'A', costo: null, pvp: null, cuota: null }),
        fila({ productoId: 'b', nombre: 'B', codigo: 'B' }),
        fila({ productoId: 'c', nombre: 'C', codigo: null }),
        fila({ productoId: 'd', nombre: 'D', codigo: 'D' }),
        fila({ productoId: 'e', nombre: 'E', codigo: 'E' }),
      ],
      {
        A: { price: '100.00', compareAt: null },
        D: { price: '90000.00', compareAt: null }, // +56%
        E: { price: '93600.00', compareAt: null }, // +50% exacto: entra
      },
    )
    expect(diff.map(d => d.sku)).toEqual(['E'])
    expect(excluidas).toEqual([
      { nombre: 'A', motivo: 'sin costo cargado' },
      { nombre: 'B', motivo: 'sin publicación en GOmarket' },
      { nombre: 'C', motivo: 'sin publicación en GOmarket' },
      { nombre: 'D', motivo: 'cambia más de 50%: GOmarket no lo acepta, se carga desde su admin' },
    ])
  })

  it('conserva el tachado vigente si sigue por encima del precio nuevo', () => {
    const { diff } = armarDiffGomarket([fila()], { '32A42K': { price: '150000.00', compareAt: '200000' } })
    expect(diff[0].linea.expected_compare_at_price).toBe('200000.00')
    expect(diff[0].linea.new_compare_at_price).toBe('200000.00')
    expect(diff[0].avisos).toEqual([])
  })

  it('tachado vigente que no supera al precio nuevo: va null y avisa', () => {
    const { diff } = armarDiffGomarket([fila()], { '32A42K': { price: '120000.00', compareAt: '140400.00' } })
    expect(diff[0].linea.expected_compare_at_price).toBe('140400.00')
    expect(diff[0].linea.new_compare_at_price).toBeNull()
    expect(diff[0].avisos).toEqual(['el precio tachado deja de mostrarse'])
    expect(diff[0].cambia).toBe(true)
  })

  it('mismo precio pero el tachado se cae: cuenta como cambio', () => {
    const { diff } = armarDiffGomarket([fila()], { '32A42K': { price: '140400.00', compareAt: '140000.00' } })
    expect(diff[0].cambia).toBe(true)
  })

  it('un código repetido sin costo aparece una sola vez entre las excluidas', () => {
    const sin = { costo: null, pvp: null, cuota: null }
    const { excluidas } = armarDiffGomarket([fila({ productoId: 'x', ...sin }), fila({ productoId: 'y', ...sin })], {})
    expect(excluidas).toHaveLength(1)
  })

  it('código repetido: vale la fila que tiene costo, esté primera o segunda', () => {
    const sin = { costo: null, pvp: null, cuota: null }
    const { diff, excluidas } = armarDiffGomarket(
      [fila({ productoId: 'x', nombre: 'Sin costo', ...sin }), fila({ productoId: 'y', nombre: 'Con costo' })],
      { '32A42K': { price: '150000.00', compareAt: null } },
    )
    expect(excluidas).toEqual([])
    expect(diff.map(d => d.nombre)).toEqual(['Con costo'])
  })

  it('código repetido con precios distintos: no se publica ninguno', () => {
    const { diff, excluidas } = armarDiffGomarket(
      [fila({ productoId: 'x' }), fila({ productoId: 'y', pvp: 141300, cuota: 15700 })],
      { '32A42K': { price: '150000.00', compareAt: null } },
    )
    expect(diff).toEqual([])
    expect(excluidas).toEqual([{ nombre: 'TV 32" Hisense', motivo: 'código repetido en la lista con precios distintos' }])
  })

  it('dos productos con el mismo código dan una sola línea, numeradas de corrido', () => {
    const { diff } = armarDiffGomarket(
      [fila({ productoId: 'x' }), fila({ productoId: 'y' }), fila({ productoId: 'z', codigo: 'Z', multiploPropio: false })],
      { '32A42K': { price: '150000.00', compareAt: null }, Z: { price: '150000.00', compareAt: null } },
    )
    expect(diff.map(d => [d.linea.line_reference, d.sku, d.multiploPropio])).toEqual([['1', '32A42K', true], ['2', 'Z', false]])
  })

  it('precio vigente ilegible o en cero: se excluye, no se manda', () => {
    const { diff, excluidas } = armarDiffGomarket([fila()], { '32A42K': { price: 'abc', compareAt: null } })
    expect(diff).toEqual([])
    expect(excluidas[0].motivo).toBe('sin publicación en GOmarket')
  })
})

describe('traducirRespuestaPrecios', () => {
  // Subconjunto de un lote más grande: las referencias no arrancan en 1 ni son corridas
  const skus = [{ sku: 'A', line_reference: '3' }, { sku: 'B', line_reference: '7' }]

  it('ok: estado por línea, por sku o por line_reference', () => {
    const r = traducirRespuestaPrecios(skus, true, 200, {
      lines: [{ sku: 'A', status: 'would_update' }, { line_reference: '7', status: 'unchanged' }],
    })
    expect(r.mensaje).toBe('')
    expect(r.porSku).toEqual({ A: { ok: true, texto: 'Va a cambiar' }, B: { ok: true, texto: 'Sin cambio' } })
  })

  it('price_drift marca la línea y pide volver a probar', () => {
    const r = traducirRespuestaPrecios(skus, false, 409, { code: 'price_drift', errors: [{ path: 'lines[1].expected_price', code: 'price_drift' }] })
    expect(r.porSku).toEqual({ B: { ok: false, texto: 'Alguien cambió este precio en GOmarket después de leerlo' } })
    expect(r.mensaje).toContain('Volvé a probar')
  })

  it('price_drift muestra el precio actual que informa GOmarket', () => {
    const r = traducirRespuestaPrecios(skus, false, 409, { code: 'price_drift', errors: [{ path: 'lines[0].expected_price', code: 'price_drift', current_price: '801900.00', current_compare_at_price: null }] })
    expect(r.porSku.A.ok).toBe(false)
    expect(r.porSku.A.texto).toMatch(/^Alguien cambió este precio en GOmarket después de leerlo: ahora está a \$\s?801\.900$/)
  })

  it('price_drift con precio actual ilegible deja el texto de siempre', () => {
    const r = traducirRespuestaPrecios(skus, false, 409, { code: 'price_drift', errors: [{ path: 'lines[0].expected_price', code: 'price_drift', current_price: null }] })
    expect(r.porSku.A.texto).toBe('Alguien cambió este precio en GOmarket después de leerlo')
  })

  it('error que nombra la línea por sku', () => {
    const r = traducirRespuestaPrecios(skus, false, 422, { errors: [{ sku: 'A', code: 'price_delta_exceeded' }] })
    expect(r.porSku.A).toEqual({ ok: false, texto: 'Cambia más de 50%: GOmarket no lo acepta' })
  })

  it('apply apagado', () => {
    const r = traducirRespuestaPrecios(skus, false, 403, { code: 'endpoint_disabled' })
    expect(r.mensaje).toBe('GOmarket todavía no habilitó la publicación. La prueba sí funciona.')
    expect(r.porSku).toEqual({})
  })

  it('sin respuesta', () => {
    expect(traducirRespuestaPrecios(skus, false, 0, null).mensaje).toBe('GOmarket no respondió. Probá de nuevo en un momento.')
  })

  it('código desconocido: lo muestra tal cual', () => {
    expect(traducirRespuestaPrecios(skus, false, 400, { code: 'algo_raro' }).mensaje).toBe('GOmarket rechazó el envío (algo_raro).')
  })

  it('un 200 con una línea observada no la da por buena', () => {
    const r = traducirRespuestaPrecios(skus, true, 200, { lines: [{ sku: 'A', status: 'invalid_price' }, { sku: 'B', status: 'valid' }] })
    expect(r.porSku).toEqual({ A: { ok: false, texto: 'invalid_price' }, B: { ok: true, texto: 'valid' } })
  })

  it('una referencia que no mandamos no se le cuelga a otro producto', () => {
    const r = traducirRespuestaPrecios(skus, false, 422, { errors: [{ line_reference: '1', code: 'unknown_sku' }] })
    expect(r.porSku).toEqual({})
    expect(r.mensaje).toContain('GOmarket no reconoce este código')
  })

  it('ok sin cuerpo útil: no rompe', () => {
    expect(traducirRespuestaPrecios(skus, true, 200, {})).toEqual({ mensaje: '', porSku: {} })
  })
})

describe('enviarPreciosGomarket', () => {
  const linea: LineaPrecioGm = { line_reference: '1', sku: 'A', expected_price: '100.00', expected_compare_at_price: null, new_price: '110.00', new_compare_at_price: null }
  const res = (status: number, body: unknown) => ({ status, json: async () => body }) as unknown as Response

  beforeEach(() => {
    vi.stubEnv('GOMARKET_WEBHOOK_SECRET', 'secreto-de-prueba')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('firma el body que viaja y manda los tres headers', async () => {
    const f = vi.fn().mockResolvedValue(res(200, { result: 'ok' }))
    vi.stubGlobal('fetch', f)
    const r = await enviarPreciosGomarket('validate', 'LP-GM-20261217-101500', [linea])
    expect(r).toEqual({ ok: true, status: 200, body: { result: 'ok' } })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://gocelular.gocuotas.com/api/webhooks/commerce/v1/prices')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ mode: 'validate', storefront: 'go-market', batch_reference: 'LP-GM-20261217-101500', lines: [linea] })
    expect(init.headers['Idempotency-Key']).toBe('LP-GM-20261217-101500')
    expect(init.headers['X-Commerce-Signature']).toBe(signWebhook('secreto-de-prueba', init.headers['X-Commerce-Timestamp'], init.body))
  })

  it('un rechazo (409) no se reintenta', async () => {
    const f = vi.fn().mockResolvedValue(res(409, { code: 'price_drift' }))
    vi.stubGlobal('fetch', f)
    const r = await enviarPreciosGomarket('apply', 'LP-GM-1', [linea])
    expect(r.ok).toBe(false)
    expect(r.status).toBe(409)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('reintenta un 502 y la red caída con el mismo body', async () => {
    vi.useFakeTimers()
    const f = vi.fn().mockResolvedValueOnce(res(502, null)).mockRejectedValueOnce(new Error('red')).mockResolvedValueOnce(res(200, { result: 'ok' }))
    vi.stubGlobal('fetch', f)
    const p = enviarPreciosGomarket('apply', 'LP-GM-1', [linea])
    await vi.runAllTimersAsync()
    expect((await p).ok).toBe(true)
    expect(f).toHaveBeenCalledTimes(3)
    expect(f.mock.calls[2][1].body).toBe(f.mock.calls[0][1].body)
  })

  it('un 2xx sin cuerpo legible no se repite y queda dudoso, no rechazado', async () => {
    const f = vi.fn().mockResolvedValue(res(200, null))
    vi.stubGlobal('fetch', f)
    const r = await enviarPreciosGomarket('apply', 'LP-GM-1', [linea])
    expect(r.ok).toBe(false)
    expect(f).toHaveBeenCalledTimes(1)
    expect(resultadoDudoso(r)).toBe(true)
  })

  it('un 201 con cuerpo vale como aceptado', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(201, { result: 'ok' })))
    expect((await enviarPreciosGomarket('apply', 'LP-GM-1', [linea])).ok).toBe(true)
  })

  it('dudoso: sin respuesta y 5xx sí; rechazo, apagado y falta de clave no', () => {
    expect(resultadoDudoso({ ok: false, status: 0, body: null })).toBe(true)
    expect(resultadoDudoso({ ok: false, status: 502, body: { code: 'internal' } })).toBe(true)
    expect(resultadoDudoso({ ok: false, status: 409, body: { code: 'price_drift' } })).toBe(false)
    expect(resultadoDudoso({ ok: false, status: 403, body: { code: 'endpoint_disabled' } })).toBe(false)
    expect(resultadoDudoso({ ok: false, status: 0, body: { code: 'secret_no_configurado' } })).toBe(false)
    expect(resultadoDudoso({ ok: true, status: 200, body: {} })).toBe(false)
  })

  it('sin secret no llama', async () => {
    vi.stubEnv('GOMARKET_WEBHOOK_SECRET', '')
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const r = await enviarPreciosGomarket('validate', 'LP-GM-1', [linea])
    expect(r).toEqual({ ok: false, status: 0, body: { code: 'secret_no_configurado' } })
    expect(f).not.toHaveBeenCalled()
  })
})
