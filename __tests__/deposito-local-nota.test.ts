import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ fila: null as { value: string } | null, guardado: null as Record<string, unknown> | null, permiso: true, pedido: [] as string[] }))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: h.fila }) }) }),
      upsert: async (f: { value: string }) => { h.guardado = JSON.parse(f.value); return { error: null } },
    }),
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async (...a: string[]) => { h.pedido = a; if (!h.permiso) throw new Error('Sin permiso para esta acción') },
}))

import { actualizarDepositoLocalPedido, actualizarDestinoPedido } from '@/lib/actions/compras'

const pedido = (over: Record<string, unknown> = {}) => {
  h.fila = { value: JSON.stringify({ id: 'NP-1', plataforma: 'gomarket', destino: 'local', items: [], ...over }) }
}

beforeEach(() => { h.fila = null; h.guardado = null; h.permiso = true; h.pedido = [] })

describe('actualizarDepositoLocalPedido', () => {
  it('guarda el depósito en una nota local de GoMarket', async () => {
    pedido()
    expect(await actualizarDepositoLocalPedido('NP-1', 'genesio')).toEqual({ ok: true })
    expect(h.guardado?.depositoLocal).toBe('genesio')
  })
  it('se puede corregir aunque la nota ya esté informada: GoMarket no recibe este dato', async () => {
    pedido({ gocelular: { estado: 'informado' }, depositoLocal: 'genesio' })
    expect(await actualizarDepositoLocalPedido('NP-1', 'go')).toEqual({ ok: true })
    expect(h.guardado?.depositoLocal).toBe('go')
  })
  it('exige permiso para operar el Gestor de Pedidos: sin él no toca la nota', async () => {
    pedido(); h.permiso = false
    expect(await actualizarDepositoLocalPedido('NP-1', 'genesio')).toEqual({ error: 'Sin permiso para esta acción' })
    expect(h.pedido).toEqual(['compras', 'gestor', 'operar'])
    expect(h.guardado).toBeNull()
  })
  it('rechaza un depósito que no existe', async () => {
    pedido()
    expect(await actualizarDepositoLocalPedido('NP-1', 'otro')).toEqual({ error: 'Depósito inválido' })
    expect(h.guardado).toBeNull()
  })
  it('rechaza una nota que no es local de GoMarket', async () => {
    pedido({ destino: 'andreani_wh' })
    expect((await actualizarDepositoLocalPedido('NP-1', 'genesio') as { error: string }).error).toMatch(/local de GOmarket/)
    pedido({ plataforma: 'gocelular' })
    expect((await actualizarDepositoLocalPedido('NP-1', 'genesio') as { error: string }).error).toMatch(/local de GOmarket/)
    expect(h.guardado).toBeNull()
  })
  it('avisa si el pedido no existe', async () => {
    expect(await actualizarDepositoLocalPedido('NP-9', 'go')).toEqual({ error: 'Pedido no encontrado' })
  })
})

describe('actualizarDestinoPedido', () => {
  it('al sacar el destino local se borra el depósito elegido', async () => {
    pedido({ depositoLocal: 'genesio' })
    await actualizarDestinoPedido('NP-1', 'andreani_wh')
    expect(h.guardado?.destino).toBe('andreani_wh')
    expect('depositoLocal' in (h.guardado ?? {})).toBe(false)
  })
  it('si sigue local conserva el depósito', async () => {
    pedido({ depositoLocal: 'genesio', destino: 'andreani_wh' })
    await actualizarDestinoPedido('NP-1', 'local')
    expect(h.guardado?.depositoLocal).toBe('genesio')
  })
})
