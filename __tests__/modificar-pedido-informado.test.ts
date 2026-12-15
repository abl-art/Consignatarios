// Un pedido ya informado a GOcelular/GOmarket tiene una ASN abierta en Andreani:
// cambiarlo solo en el gestor los desincroniza (caso NP-1796873306000, 50
// cafeteras fantasma en tránsito).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { upsert, single, borrar } = vi.hoisted(() => ({ upsert: vi.fn(), single: vi.fn(), borrar: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ upsert, delete: () => ({ eq: borrar }), select: () => ({ eq: () => ({ single, maybeSingle: single }) }) }) }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { eliminarPedido, modificarItemsPedido, type Pedido } from '@/lib/actions/compras'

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
