// syncProductosGomarket con un Supabase en memoria y la réplica de GoMarket
// simulada: no oculta los productos con un alta de GoMarket pendiente o
// enviada (cambio del 12/12/2026), y si no puede leer las altas no oculta nada.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const { falso, filasReplica } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof crearSupabaseFalso> },
  filasReplica: { actual: [] as { sku: string; product_name: string; variant_name: string | null; categoria: string | null; is_active: boolean }[] },
}))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.actual.cliente }))
vi.mock('@/lib/db-pool', () => ({
  getPool: () => ({
    connect: async () => ({ query: async () => ({ rows: filasReplica.actual }), release: () => {} }),
  }),
}))

falso.actual = crearSupabaseFalso(UNICAS_IMPORTAR)

import { syncProductosGomarket } from '@/lib/actions/sync-gomarket'

const sb = () => falso.actual
const prod = (id: string, codigo: string, p: Record<string, unknown> = {}) => ({ id, codigo, nombre: codigo, categoria: 'Línea blanca', plataforma: 'gomarket', oculto: false, ...p })
const alta = (sku: string, estado: string, plataforma = 'gomarket') => ({ id: `a-${sku}-${estado}`, plataforma, sku, estado })
const oculto = (id: string) => sb().db.compras_productos.find(p => p.id === id)?.oculto

beforeEach(() => {
  sb().reiniciar()
  filasReplica.actual = [{ sku: 'ACTIVO-1', product_name: 'Activo', variant_name: null, categoria: 'Línea blanca', is_active: true }]
  sb().db.compras_productos = [
    prod('p-pend', 'PH-PEND'), prod('p-env', 'PH-ENV'), prod('p-conf', 'PH-CONF'), prod('p-sin', 'PH-SIN'), prod('p-kit', 'KS-1'),
    prod('p-act', 'ACTIVO-1', { nombre: 'Activo' }),
  ]
  sb().db.compras_altas = [alta('PH-PEND', 'pendiente'), alta('PH-ENV', 'enviada'), alta('PH-CONF', 'confirmada'), alta('KS-1', 'pendiente', 'gocelular')]
})

describe('syncProductosGomarket', () => {
  it('no oculta los que tienen alta de GoMarket pendiente o enviada; sí los demás que no están activos allá', async () => {
    await syncProductosGomarket()
    expect([oculto('p-pend'), oculto('p-env')]).toEqual([false, false])
    expect([oculto('p-conf'), oculto('p-sin'), oculto('p-kit')]).toEqual([true, true, true])
    expect(oculto('p-act')).toBe(false)
  })

  it('vuelve a mostrar los que tienen alta pendiente o enviada y quedaron ocultos (los ocultó un deploy viejo, 12/12/2026); no los demás ocultos', async () => {
    sb().db.compras_productos = [
      prod('p-pend', 'PH-PEND', { oculto: true }), prod('p-env', 'PH-ENV', { oculto: true }), prod('p-conf', 'PH-CONF', { oculto: true }),
      prod('p-act', 'ACTIVO-1', { nombre: 'Activo' }),
    ]
    await syncProductosGomarket()
    expect([oculto('p-pend'), oculto('p-env'), oculto('p-conf')]).toEqual([false, false, true])
  })

  it('lee las altas de a páginas (más de 1000)', async () => {
    sb().db.compras_altas = [
      ...Array.from({ length: 1000 }, (_, i) => alta(`X-${i}`, 'pendiente')),
      alta('PH-PEND', 'pendiente'),
    ]
    await syncProductosGomarket()
    expect(oculto('p-pend')).toBe(false)
    expect(oculto('p-sin')).toBe(true)
  })

  it('si no puede leer las altas (o la tabla no existe): no oculta nada en esa pasada, pero crea y actualiza', async () => {
    filasReplica.actual.push({ sku: 'NUEVO-1', product_name: 'Nuevo', variant_name: null, categoria: 'Línea blanca', is_active: true })
    sb().fijas.compras_altas = { data: null, error: { code: '42P01', message: 'relation "compras_altas" does not exist' } }
    await syncProductosGomarket()
    expect(sb().db.compras_productos.filter(p => p.oculto)).toEqual([])
    expect(sb().db.compras_productos.map(p => p.codigo)).toContain('NUEVO-1')
  })

  it('cuando el SKU aparece activo en GoMarket: actualiza el mismo producto creado desde Importar', async () => {
    filasReplica.actual.push({ sku: 'PH-PEND', product_name: 'Heladera Philco', variant_name: '300L', categoria: 'Línea blanca', is_active: true })
    await syncProductosGomarket()
    const mismos = sb().db.compras_productos.filter(p => p.codigo === 'PH-PEND')
    expect(mismos).toEqual([expect.objectContaining({ id: 'p-pend', nombre: 'Heladera Philco 300L', oculto: false })])
  })
})
