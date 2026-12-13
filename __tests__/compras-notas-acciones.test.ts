// Paso 5a: getNotasAbiertas (Compras → Notas de pedido, solo lectura) contra
// un Supabase en memoria. No toca bases reales.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { crearSupabaseFalso, PARCIALES_IMPORTAR, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const { falso, requierePermiso } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof crearSupabaseFalso> },
  requierePermiso: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.actual.cliente }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso, getUsuarioActual: vi.fn(async () => ({ email: 'x@x.com' })) }))

falso.actual = crearSupabaseFalso(UNICAS_IMPORTAR, PARCIALES_IMPORTAR)

import { getNotasAbiertas } from '@/lib/actions/compras-notas'

const sb = () => falso.actual
const SYNA = '5f2c9a1e-0000-4000-8000-00000000000a'
const BGH = '5f2c9a1e-0000-4000-8000-00000000000b'
const IMP = '67324310-0000-4000-8000-000000000001'

const item = (nota: string, clave: string, p: Record<string, unknown> = {}) => ({
  id: `item-${nota}-${clave}`, nota_id: nota, clave_item: clave, producto_id: `p-${clave}`, importacion_id: IMP, fila_numero: 4,
  codigo: clave, nombre: `Producto ${clave}`, color: null, cantidad: 1, precio: 100, created_at: '2026-12-12T10:00:00.000Z', updated_at: '2026-12-12T10:00:00.000Z', ...p,
})

beforeEach(() => {
  sb().reiniciar()
  requierePermiso.mockReset().mockResolvedValue(undefined)
  sb().db.compras_proveedores = [{ id: SYNA, nombre: 'SYNA' }, { id: BGH, nombre: 'BGH' }]
  sb().db.compras_importaciones = [{ id: IMP, proveedor_id: BGH, archivo_nombre: 'bgh-diciembre.xlsx', created_at: '2026-12-10T09:00:00.000Z', aplicada_at: '2026-12-10T09:05:00.000Z', estado: 'aplicada' }]
  sb().db.compras_notas = [
    { id: 'n-syna-gc', numero: 3, proveedor_id: SYNA, plataforma: 'gocelular', estado: 'abierta', created_at: '2026-12-11T00:00:00.000Z', updated_at: '2026-12-12T00:00:00.000Z' },
    { id: 'n-bgh-gm', numero: 1, proveedor_id: BGH, plataforma: 'gomarket', estado: 'abierta', created_at: '2026-12-10T09:05:00.000Z', updated_at: '2026-12-10T09:05:00.000Z' },
    { id: 'n-bgh-gc', numero: 2, proveedor_id: BGH, plataforma: 'gocelular', estado: 'abierta', created_at: '2026-12-10T09:05:00.000Z', updated_at: '2026-12-10T09:05:00.000Z' },
    { id: 'n-bgh-vieja', numero: 0, proveedor_id: BGH, plataforma: 'gomarket', estado: 'cerrada', created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z' },
  ]
  sb().db.compras_nota_items = [
    item('n-bgh-gm', 'PNE040288', { cantidad: 20, precio: 206611.57 }),
    item('n-bgh-gm', 'PNE040285', { cantidad: 50, precio: '150000' }),
    item('n-bgh-gm', 'CERO', { cantidad: 0 }),
    item('n-bgh-gc', 'prov:KSMOTOG06', { producto_id: null, codigo: 'KS-MOTO-G06', nombre: 'Kit de Seguridad Moto G06', cantidad: 3, precio: null, importacion_id: null }),
    item('n-syna-gc', 'CAB1', { cantidad: 2, precio: 3500, color: 'Negro' }),
    item('n-bgh-vieja', 'VIEJO', { cantidad: 9 }),
  ]
})

describe('getNotasAbiertas', () => {
  it('pide permiso de ver Notas de pedido; sin permiso devuelve error y no lee', async () => {
    requierePermiso.mockRejectedValue(new Error('x'))
    expect(await getNotasAbiertas()).toEqual({ error: 'No tenés permiso para ver las notas de pedido' })
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'notas', 'ver')
    expect(sb().llamadas).toEqual([])
  })

  it('solo notas abiertas, por proveedor y plataforma, con subtotales y totales sin IVA; excluye ítems en 0 y marca «espera alta»', async () => {
    const r = await getNotasAbiertas()
    if ('error' in r) throw new Error(r.error)
    expect(r.notas.map(n => [n.proveedorNombre, n.plataforma, n.numero])).toEqual([
      ['BGH', 'gocelular', 2], ['BGH', 'gomarket', 1], ['SYNA', 'gocelular', 3],
    ])
    const gm = r.notas.find(n => n.id === 'n-bgh-gm')!
    expect(gm).toMatchObject({ proveedorId: BGH, estado: 'abierta', createdAt: '2026-12-10T09:05:00.000Z', unidades: 70, total: 50 * 150000 + 20 * 206611.57 })
    expect(gm.items.map(i => i.codigo)).toEqual(['PNE040285', 'PNE040288'])
    expect(gm.items[0]).toEqual({
      id: 'item-n-bgh-gm-PNE040285', codigo: 'PNE040285', nombre: 'Producto PNE040285', color: null, cantidad: 50, precio: 150000, subtotal: 7500000,
      esperaAlta: false, origen: { archivo: 'bgh-diciembre.xlsx', fecha: '2026-12-10T09:05:00.000Z' },
    })
    const kit = r.notas.find(n => n.id === 'n-bgh-gc')!
    expect(kit.items).toEqual([expect.objectContaining({ codigo: 'KS-MOTO-G06', esperaAlta: true, precio: null, subtotal: null, origen: null })])
    expect(kit).toMatchObject({ unidades: 3, total: 0 })
    expect(r.notas.some(n => n.items.some(i => i.codigo === 'VIEJO' || i.codigo === 'CERO'))).toBe(false)
  })

  it('sin notas abiertas: lista vacía', async () => {
    sb().db.compras_notas = []
    expect(await getNotasAbiertas()).toEqual({ notas: [] })
  })

  it('más de 1000 ítems en una nota: los trae todos', async () => {
    sb().db.compras_nota_items = Array.from({ length: 1200 }, (_, i) => item('n-syna-gc', `X${String(i).padStart(4, '0')}`))
    const r = await getNotasAbiertas()
    if ('error' in r) throw new Error(r.error)
    expect(r.notas.find(n => n.id === 'n-syna-gc')!.items).toHaveLength(1200)
  })

  it('si falla la lectura: error claro', async () => {
    sb().fallarUnaVez('compras_nota_items', 'select')
    expect(await getNotasAbiertas()).toEqual({ error: 'No se pudieron leer las notas de pedido. Probá de nuevo en un rato.' })
  })
})
