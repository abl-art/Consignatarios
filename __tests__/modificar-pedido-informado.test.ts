// Un pedido ya informado a GOcelular/GOmarket tiene una ASN abierta en Andreani:
// cambiarlo solo en el gestor los desincroniza (caso NP-1796873306000, 50
// cafeteras fantasma en tránsito).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { upsert, single, borrar } = vi.hoisted(() => ({ upsert: vi.fn(), single: vi.fn(), borrar: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ upsert, delete: () => ({ eq: borrar }), select: () => ({ eq: () => ({ single, maybeSingle: single }) }) }) }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { eliminarPedido, modificarItemsPedido, setItemCotejado, type Pedido } from '@/lib/actions/compras'

const item = (codigo: string, cantidad: number) => ({ productoCodigo: codigo, cantidad, precio: 1 }) as Pedido['items'][number]
const guardado = (gocelular?: Pedido['gocelular']) =>
  single.mockResolvedValue({ data: { value: JSON.stringify({ id: 'NP-1', items: [item('A', 40), item('B', 50)], gocelular }) } })

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({ error: null })
  single.mockReset()
  borrar.mockReset().mockResolvedValue({ error: null })
})

describe('modificarItemsPedido', () => {
  it('rechaza un pedido ya informado y no escribe nada', async () => {
    guardado({ estado: 'informado' })
    const r = await modificarItemsPedido('NP-1', [item('A', 40), item('B', 0)])
    expect(r).toEqual({ error: expect.stringContaining('ya fue informado') })
    expect(upsert).not.toHaveBeenCalled()
  })

  it.each([undefined, 'no_enviado', 'validacion_fallida', 'error_reintentable', 'rechazado'] as const)(
    'permite modificar si todavía no se informó (%s)', async (estado) => {
      guardado(estado ? { estado } : undefined)
      expect(await modificarItemsPedido('NP-1', [item('A', 40), item('B', 0)])).toEqual({ ok: true })
      expect(JSON.parse(upsert.mock.calls[0][0].value).items).toEqual([item('A', 40)])
    })
})

describe('eliminarPedido', () => {
  it('rechaza cancelar un pedido ya informado y no borra nada', async () => {
    guardado({ estado: 'informado' })
    expect(await eliminarPedido('NP-1')).toEqual({ error: expect.stringContaining('ya fue informado') })
    expect(borrar).not.toHaveBeenCalled()
  })

  it('si no puede leer el pedido no borra: no sabe si está informado', async () => {
    single.mockResolvedValue({ data: null, error: { message: 'sin conexión' } })
    expect(await eliminarPedido('NP-1')).toEqual({ error: 'sin conexión' })
    expect(borrar).not.toHaveBeenCalled()
  })

  it.each([undefined, 'rechazado'] as const)('borra si no se informó (%s)', async (estado) => {
    guardado(estado ? { estado } : undefined)
    expect(await eliminarPedido('NP-1')).toEqual({ ok: true })
    expect(borrar).toHaveBeenCalledWith('key', 'pedido_NP-1')
  })
})

// Tilde de control "cotejado contra la factura": es solo una marca de proceso,
// no bloquea nada y se puede marcar aunque el pedido ya esté informado.
describe('setItemCotejado', () => {
  const conCotejados = (cotejados?: string[], gocelular?: Pedido['gocelular']) =>
    single.mockResolvedValue({ data: { value: JSON.stringify({
      id: 'NP-1', gocelular, cotejados,
      items: [{ productoId: 'p1', cantidad: 40, precio: 1 }, { productoId: 'p2', cantidad: 50, precio: 1 }],
    }) } })
  const escrito = () => JSON.parse(upsert.mock.calls[0][0].value) as Pedido

  it('marca un item sin tocar el resto del pedido', async () => {
    conCotejados(['p1'])
    expect(await setItemCotejado('NP-1', 'p2', true)).toEqual({ ok: true })
    expect(escrito().cotejados).toEqual(['p1', 'p2'])
    expect(escrito().items).toHaveLength(2)
  })

  it('desmarca y no duplica', async () => {
    conCotejados(['p1', 'p2'])
    await setItemCotejado('NP-1', 'p1', false)
    expect(escrito().cotejados).toEqual(['p2'])
    upsert.mockClear()
    await setItemCotejado('NP-1', 'p2', true)
    expect(escrito().cotejados).toEqual(['p1', 'p2'])
  })

  it('funciona con el pedido ya informado', async () => {
    conCotejados(undefined, { estado: 'informado' })
    expect(await setItemCotejado('NP-1', 'p1', true)).toEqual({ ok: true })
    expect(escrito().cotejados).toEqual(['p1'])
  })

  it('al modificar cantidades se pierde el tilde de los items que cambiaron', async () => {
    conCotejados(['p1', 'p2'])
    await modificarItemsPedido('NP-1', [
      { productoId: 'p1', cantidad: 40, precio: 1 }, { productoId: 'p2', cantidad: 30, precio: 1 },
    ] as Pedido['items'])
    expect(escrito().cotejados).toEqual(['p1'])
  })
})
