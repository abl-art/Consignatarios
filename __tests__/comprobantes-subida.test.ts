// Tarea 6: enganches de los comprobantes en el Gestor (subir/borrar factura) y
// en Finanzas (editar egreso). procesar/quitar (lib/comprobantes/aplicar) van mockeados: acá solo importa
// que la subida nunca falle por la lectura y que el borrado limpie el flujo.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { crearSupabaseFalso } from './helpers/supabase-falso'

const { falso, procesarComprobante, quitarComprobante, subidos, borrados } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof import('./helpers/supabase-falso').crearSupabaseFalso> },
  procesarComprobante: vi.fn(),
  quitarComprobante: vi.fn(),
  subidos: [] as string[],
  borrados: [] as string[],
}))

const storage = {
  from: () => ({
    upload: async (path: string) => { subidos.push(path); return { data: { path }, error: null } },
    remove: async (paths: string[]) => { borrados.push(...paths); return { data: null, error: null } },
  }),
}

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ ...falso.actual.cliente, storage }) }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso: vi.fn(async () => undefined), getUsuarioActual: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))
vi.mock('@/lib/comprobantes/aplicar', () => ({ procesar: procesarComprobante, quitar: quitarComprobante }))

falso.actual = crearSupabaseFalso()

import { requierePermiso } from '@/lib/permisos-server'
import { subirFacturaPedido, eliminarFacturaPedido } from '@/lib/actions/compras'
import { editarEgreso } from '@/lib/actions/finanzas'

const sb = () => falso.actual
const pedidoValor = (p: Record<string, unknown> = {}) =>
  JSON.stringify({ id: 'NP-1', proveedorId: 'p', proveedorNombre: 'X', items: [], estado: 'enviado', fecha: '1/12/2026', ...p })

function formConArchivo() {
  const fd = new FormData()
  fd.append('factura', new File([Buffer.from('%PDF-1.4')], 'Factura A.pdf', { type: 'application/pdf' }))
  return fd
}

beforeEach(() => {
  sb().reiniciar()
  subidos.length = 0
  borrados.length = 0
  sb().db.flujo_config = [{ id: 'c1', key: 'pedido_NP-1', value: pedidoValor() }]
  procesarComprobante.mockReset()
  quitarComprobante.mockReset().mockResolvedValue(undefined)
})

describe('subirFacturaPedido', () => {
  it('procesa el comprobante subido con su path', async () => {
    procesarComprobante.mockResolvedValue({ estado: 'con_egreso' })
    const r = await subirFacturaPedido('NP-1', formConArchivo())
    expect(r).toEqual({ ok: true })
    expect(subidos).toHaveLength(1)
    expect(procesarComprobante).toHaveBeenCalledWith(expect.anything(), 'NP-1', subidos[0])
  })

  it('si procesarComprobante tira, la subida devuelve ok igual', async () => {
    procesarComprobante.mockRejectedValue(new Error('se cayó todo'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await subirFacturaPedido('NP-1', formConArchivo())
    expect(r).toEqual({ ok: true })
    expect(subidos).toHaveLength(1)
    err.mockRestore()
  })

  it('si no se pudo guardar el pedido, no procesa', async () => {
    sb().fallarUnaVez('flujo_config', 'upsert')
    const r = await subirFacturaPedido('NP-1', formConArchivo())
    expect(r).toHaveProperty('error')
    expect(procesarComprobante).not.toHaveBeenCalled()
  })
})

describe('eliminarFacturaPedido', () => {
  const f = { path: 'pedido_NP-1/1_f.pdf', nombre: 'f.pdf', subidaAt: '2026-12-01T00:00:00Z' }

  it('borra del bucket y quita el comprobante', async () => {
    sb().db.flujo_config[0].value = pedidoValor({ facturas: [f], factura: f })
    const r = await eliminarFacturaPedido('NP-1', f.path)
    expect(r).toEqual({ ok: true })
    expect(borrados).toEqual([f.path])
    expect(quitarComprobante).toHaveBeenCalledWith(expect.anything(), f.path)
  })

  it('si no puede quitar el comprobante: error, la factura sigue en el pedido y en el bucket, y reintentar anda', async () => {
    sb().db.flujo_config[0].value = pedidoValor({ facturas: [f], factura: f })
    quitarComprobante.mockRejectedValueOnce(new Error('db'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await eliminarFacturaPedido('NP-1', f.path)
    expect(r).toEqual({ error: 'No se pudo quitar el egreso de esta factura del flujo de fondos. Probá de nuevo.' })
    expect(borrados).toEqual([])
    expect(sb().llamadas.filter(l => l.tabla === 'flujo_config' && l.op === 'upsert')).toHaveLength(0)
    expect(JSON.parse(sb().db.flujo_config[0].value as string).facturas).toHaveLength(1)
    err.mockRestore()

    expect(await eliminarFacturaPedido('NP-1', f.path)).toEqual({ ok: true })
    expect(borrados).toEqual([f.path])
  })
})

describe('editarEgreso', () => {
  const input = { flujo_dia: '2027-01-05', concepto: 'GOmarket', medio_de_pago: 'Transferencia', cuotas: 1, monto: 777 }

  it('un egreso de comprobante queda editado_manual', async () => {
    sb().db.flujo_egresos = [{ id: 'e1', origen: 'comprobante', editado_manual: false, monto: 1 }]
    expect(await editarEgreso('e1', input)).toEqual({ ok: true })
    expect(sb().db.flujo_egresos[0]).toMatchObject({ monto: 777, editado_manual: true })
    // Un solo update: no puede quedar el monto cambiado sin la marca
    expect(sb().llamadas.filter(l => l.tabla === 'flujo_egresos' && l.op === 'update')).toHaveLength(1)
  })

  it('egreso inexistente: error y no escribe', async () => {
    sb().db.flujo_egresos = []
    expect(await editarEgreso('nada', input)).toEqual({ error: 'Egreso no encontrado' })
    expect(sb().llamadas.filter(l => l.op === 'update')).toHaveLength(0)
  })

  it('un egreso manual no se marca', async () => {
    sb().db.flujo_egresos = [{ id: 'e2', origen: 'manual', editado_manual: false, monto: 1 }]
    await editarEgreso('e2', input)
    expect(sb().db.flujo_egresos[0]).toMatchObject({ monto: 777, editado_manual: false })
  })
})

describe('permisos del Gestor', () => {
  it('sin permiso, las tres actions rechazan y no escriben', async () => {
    vi.mocked(requierePermiso).mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x'))
    const { actualizarCondicionPago } = await import('@/lib/actions/compras')
    const sinPermiso = { error: 'Sin permiso para esta acción' }
    expect(await subirFacturaPedido('NP-1', formConArchivo())).toEqual(sinPermiso)
    expect(await eliminarFacturaPedido('NP-1', 'x')).toEqual(sinPermiso)
    expect(await actualizarCondicionPago('NP-1', 'contado', null)).toEqual(sinPermiso)
    expect(subidos).toHaveLength(0)
    expect(procesarComprobante).not.toHaveBeenCalled()
    expect(quitarComprobante).not.toHaveBeenCalled()
  })
})
