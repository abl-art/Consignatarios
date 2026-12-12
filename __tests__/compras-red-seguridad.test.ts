// Red de seguridad (Paso 0 de "Importar lista"): fija el comportamiento ACTUAL de
// setPrecio, getPrecios y guardarPedido de lib/actions/compras.ts con el cliente
// de Supabase simulado. Si un test falla al tocar esas funciones, es a propósito:
// revisar el diseño (docs/superpowers/specs/2026-12-12-compras-importar-lista-design.md).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { upsert, select, calls } = vi.hoisted(() => ({
  upsert: vi.fn(),
  select: vi.fn(),
  calls: [] as { tabla: string }[],
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (tabla: string) => {
      calls.push({ tabla })
      return { upsert, select }
    },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { setPrecio, getPrecios, guardarPedido, type Pedido } from '@/lib/actions/compras'

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({ error: null })
  select.mockReset()
  calls.length = 0
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-12T10:00:00.000Z'))
})
afterEach(() => vi.useRealTimers())

describe('setPrecio', () => {
  it('hace upsert en compras_precios con onConflict producto_id,proveedor_id', async () => {
    const r = await setPrecio('prod-1', 'prov-1', 412000, '30 días')
    expect(r).toEqual({ ok: true })
    expect(calls[0].tabla).toBe('compras_precios')
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][1]).toEqual({ onConflict: 'producto_id,proveedor_id' })
  })

  it('escribe exactamente producto_id, proveedor_id, precio, plazo y created_at', async () => {
    await setPrecio('prod-1', 'prov-1', 412000, '30 días')
    expect(upsert.mock.calls[0][0]).toEqual({
      producto_id: 'prod-1',
      proveedor_id: 'prov-1',
      precio: 412000,
      plazo: '30 días',
      created_at: '2026-12-12T10:00:00.000Z',
    })
  })

  it('refresca created_at en cada carga (último costo de /inventario)', async () => {
    await setPrecio('p', 'v', 1, 'x')
    vi.setSystemTime(new Date('2026-12-13T08:30:00.000Z'))
    await setPrecio('p', 'v', 1, 'x')
    expect(upsert.mock.calls[0][0].created_at).toBe('2026-12-12T10:00:00.000Z')
    expect(upsert.mock.calls[1][0].created_at).toBe('2026-12-13T08:30:00.000Z')
  })

  it('devuelve { error } con el mensaje de la base si el upsert falla', async () => {
    upsert.mockResolvedValue({ error: { message: 'boom' } })
    expect(await setPrecio('p', 'v', 1, 'x')).toEqual({ error: 'boom' })
  })
})

describe('getPrecios', () => {
  it('pide id, producto_id, proveedor_id, precio, plazo, created_at de compras_precios', async () => {
    select.mockResolvedValue({ data: [], error: null })
    await getPrecios()
    expect(calls[0].tabla).toBe('compras_precios')
    expect(select).toHaveBeenCalledWith('id, producto_id, proveedor_id, precio, plazo, created_at')
  })

  it('convierte precio a number y conserva el resto de los campos', async () => {
    select.mockResolvedValue({
      data: [{ id: 'a', producto_id: 'p', proveedor_id: 'v', precio: '412000.50', plazo: '30', created_at: null }],
      error: null,
    })
    expect(await getPrecios()).toEqual([
      { id: 'a', producto_id: 'p', proveedor_id: 'v', precio: 412000.5, plazo: '30', created_at: null },
    ])
  })

  it('devuelve [] si hay error o no hay data', async () => {
    select.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await getPrecios()).toEqual([])
    select.mockResolvedValue({ data: null, error: null })
    expect(await getPrecios()).toEqual([])
  })
})

describe('guardarPedido', () => {
  const pedido: Pedido = {
    id: 'NP-1790193408441-PROV',
    proveedorId: 'v',
    proveedorNombre: 'Prov',
    proveedorWhatsapp: '1',
    proveedorEmail: 'a@b.c',
    items: [],
    estado: 'borrador',
    fecha: '12/12/2026',
    plataforma: 'gomarket',
  }

  it('hace upsert en flujo_config con key pedido_<id> y el JSON completo del pedido', async () => {
    const r = await guardarPedido(pedido)
    expect(r).toEqual({ ok: true })
    expect(calls[0].tabla).toBe('flujo_config')
    expect(upsert).toHaveBeenCalledTimes(1)
    const fila = upsert.mock.calls[0][0]
    expect(Object.keys(fila).sort()).toEqual(['key', 'updated_at', 'value'])
    expect(fila.key).toBe('pedido_NP-1790193408441-PROV')
    expect(JSON.parse(fila.value)).toEqual(pedido)
    expect(fila.updated_at).toBe('2026-12-12T10:00:00.000Z')
  })

  it('pisa el JSON completo por id: no lee ni mezcla con lo guardado, ni usa onConflict propio', async () => {
    await guardarPedido({ ...pedido, gocelular: { estado: 'informado' }, imeiFile: 'x.xlsx' })
    await guardarPedido(pedido) // versión sin gocelular ni imeiFile
    expect(select).not.toHaveBeenCalled()
    expect(upsert.mock.calls[1]).toHaveLength(1) // sin opciones: conflicto por la PK de flujo_config
    const segundo = JSON.parse(upsert.mock.calls[1][0].value)
    expect(segundo).toEqual(pedido)
    expect(segundo.gocelular).toBeUndefined()
    expect(segundo.imeiFile).toBeUndefined()
  })

  it('devuelve { error } si el upsert falla', async () => {
    upsert.mockResolvedValue({ error: { message: 'nope' } })
    expect(await guardarPedido(pedido)).toEqual({ error: 'nope' })
  })
})
