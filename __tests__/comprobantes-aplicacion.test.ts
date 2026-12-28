// Tarea 6: aplicación de los comprobantes (lectura → decisión → escritura) contra
// un Supabase en memoria. La lectura con IA va mockeada. Lo que más importa:
// nunca duplicar un egreso del flujo ni cargar un monto equivocado.
// El falso NO simula ON DELETE CASCADE: quitarComprobante borra los egresos
// explícitamente (además de la cascada de Postgres), así que el test lo cubre.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso } from './helpers/supabase-falso'
import type { Lectura } from '@/lib/comprobantes/decision'

const { falso, requierePermiso, leerComprobante, descargas } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof import('./helpers/supabase-falso').crearSupabaseFalso> },
  requierePermiso: vi.fn(),
  leerComprobante: vi.fn(),
  descargas: [] as string[],
}))

// Storage falso: cualquier path devuelve un PDF chico (un test lo cambia; beforeEach lo repone)
const descargaPdf = () => ({
  download: async (path: string) => {
    descargas.push(path)
    return { data: new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), error: null }
  },
})
const storage = { from: descargaPdf }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ ...falso.actual.cliente, storage }) }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso, getUsuarioActual: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))
vi.mock('@/lib/comprobantes/lectura', () => ({ leerComprobante }))

falso.actual = crearSupabaseFalso({
  pedido_comprobantes: [['factura_path']],
  flujo_egresos: [['comprobante_id', 'tramo']],
})

import { resolverComprobante, getComprobantesDePedidos, getComprobantesParaRevisar, getProformasConEgreso } from '@/lib/actions/comprobantes'
import { procesar, quitar } from '@/lib/comprobantes/aplicar'

// procesar/quitar no son server actions: compras.ts los llama con su cliente admin
const cliente = () => ({ ...falso.actual.cliente, storage }) as unknown as Parameters<typeof procesar>[0]
const procesarComprobante = (pedidoId: string, path: string) => procesar(cliente(), pedidoId, path)
const quitarComprobante = (path: string) => quitar(cliente(), path)

const sb = () => falso.actual
const comprobantes = () => sb().db.pedido_comprobantes ?? []
const egresos = () => sb().db.flujo_egresos ?? []
const comp = (path: string) => comprobantes().find(c => c.factura_path === path)

const PROV = 'prov-1'

function pedido(id: string, p: Record<string, unknown> = {}) {
  const v = {
    id, proveedorId: PROV, proveedorNombre: 'Proveedor X', proveedorWhatsapp: '', proveedorEmail: '',
    items: [], estado: 'enviado', fecha: '20/12/2026', ...p,
  }
  return { key: `pedido_${id}`, value: JSON.stringify(v) }
}

const lectura = (p: Partial<Lectura> = {}): Lectura => ({
  tipo: 'factura', numero: '0003-00012345', cuit_emisor: '30-11111111-1', fecha_documento: '2026-12-20',
  total: 1000, moneda: 'ARS', confianza: 0.95, ...p,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T15:00:00Z')) // lunes 28/12 en Argentina
  sb().reiniciar()
  descargas.length = 0
  storage.from = descargaPdf
  sb().db.compras_proveedores = [{ id: PROV, nombre: 'Proveedor X', cuit: '30111111111', plazo_dias: [30, 60] }]
  sb().db.flujo_config = [
    pedido('NP-PLAZO', { condicionPago: 'plazo_proveedor', plataforma: 'gomarket' }),
    pedido('NP-CONT', { condicionPago: 'contado' }),
  ]
  sb().db.flujo_egresos = []
  requierePermiso.mockReset().mockResolvedValue(undefined)
  leerComprobante.mockReset()
})
afterEach(() => { vi.useRealTimers() })

describe('procesarComprobante', () => {
  it('factura a plazo [30,60]: 1 comprobante con_egreso y 2 egresos GOmarket por tramo', async () => {
    leerComprobante.mockResolvedValue(lectura())
    const r = await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    expect(r).toEqual({ estado: 'con_egreso' })
    expect(comprobantes()).toHaveLength(1)
    const c = comp('pedido_NP-PLAZO/f1.pdf')!
    expect(c).toMatchObject({ pedido_id: 'NP-PLAZO', estado: 'con_egreso', tipo: 'factura', total: 1000 })
    expect(leerComprobante).toHaveBeenCalledWith({ bytes: expect.any(Buffer), mimeType: 'application/pdf' })
    const eg = egresos().sort((a, b) => (a.tramo as number) - (b.tramo as number))
    expect(eg).toHaveLength(2)
    expect(eg.map(e => [e.tramo, e.flujo_dia, e.monto, e.concepto, e.origen, e.comprobante_id, e.medio_de_pago, e.cuotas])).toEqual([
      [1, '2027-01-19', 500, 'GOmarket', 'comprobante', c.id, 'Transferencia', 1],
      [2, '2027-02-18', 500, 'GOmarket', 'comprobante', c.id, 'Transferencia', 1],
    ])
  })

  it('pedido gocelular: concepto GOcelulares', async () => {
    sb().db.flujo_config.push(pedido('NP-GC', { condicionPago: 'plazo_proveedor' }))
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-GC', 'pedido_NP-GC/f.pdf')
    expect(egresos().map(e => e.concepto)).toEqual(['GOcelulares', 'GOcelulares'])
  })

  it('doble ejecución con el mismo path: sigue habiendo 1 comprobante y 2 egresos (y no relee)', async () => {
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    const r = await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    expect(r).toEqual({ estado: 'con_egreso' })
    expect(comprobantes()).toHaveLength(1)
    expect(egresos()).toHaveLength(2)
    expect(leerComprobante).toHaveBeenCalledTimes(1)
  })

  it('dos ejecuciones simultáneas no duplican egresos', async () => {
    leerComprobante.mockResolvedValue(lectura())
    const rs = await Promise.all([
      procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf'),
      procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf'),
    ])
    expect(rs).toEqual([{ estado: 'con_egreso' }, { estado: 'con_egreso' }])
    expect(comprobantes()).toHaveLength(1)
    expect(egresos()).toHaveLength(2)
  })

  it('la misma factura subida en otro pedido queda para revisar sin egreso', async () => {
    sb().db.flujo_config.push(pedido('NP-OTRO', { condicionPago: 'plazo_proveedor' }))
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    leerComprobante.mockResolvedValue(lectura({ numero: '0003 00012345' }))
    const r = await procesarComprobante('NP-OTRO', 'pedido_NP-OTRO/f1.pdf')
    expect(r).toEqual({ estado: 'para_revisar' })
    expect(comp('pedido_NP-OTRO/f1.pdf')).toMatchObject({ motivo_revision: 'Este comprobante ya está cargado' })
    expect(egresos()).toHaveLength(2)
  })

  it('posible duplicado de un egreso manual: para revisar, sin egreso', async () => {
    sb().db.flujo_egresos = [{ id: 'm1', flujo_dia: '2027-01-15', concepto: 'GOmarket', monto: 505, origen: 'manual', medio_de_pago: 'Transferencia', cuotas: 1 }]
    leerComprobante.mockResolvedValue(lectura())
    const r = await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    expect(r).toEqual({ estado: 'para_revisar' })
    expect(egresos()).toHaveLength(1)
  })

  it('proforma de contado → egreso; factura +1% → se ata: mismo egreso, nuevo comprobante y monto, fecha intacta', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    expect(await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')).toEqual({ estado: 'con_egreso' })
    expect(egresos()).toHaveLength(1)
    const [antes] = egresos().map(e => ({ ...e }))
    expect(antes).toMatchObject({ flujo_dia: '2026-12-29', monto: 1000, concepto: 'GOcelulares' })

    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1010 }))
    expect(await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')).toEqual({ estado: 'con_egreso' })
    const proforma = comp('pedido_NP-CONT/proforma.pdf')!
    const factura = comp('pedido_NP-CONT/factura.pdf')!
    expect(proforma.estado).toBe('reemplazada')
    expect(factura).toMatchObject({ estado: 'con_egreso', reemplaza_a: proforma.id })
    expect(egresos()).toHaveLength(1)
    expect(egresos()[0]).toMatchObject({ id: antes.id, comprobante_id: factura.id, monto: 1010, flujo_dia: '2026-12-29', tramo: 1 })
  })

  it('igual, pero con el egreso editado a mano: el monto no cambia', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    Object.assign(egresos()[0], { editado_manual: true, monto: 999 })
    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1010 }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')
    const factura = comp('pedido_NP-CONT/factura.pdf')!
    expect(egresos()).toHaveLength(1)
    expect(egresos()[0]).toMatchObject({ comprobante_id: factura.id, monto: 999, flujo_dia: '2026-12-29' })
  })

  it('proforma a plazo: sin_egreso y motivo vacío', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma' }))
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/p.pdf')).toEqual({ estado: 'sin_egreso' })
    expect(comp('pedido_NP-PLAZO/p.pdf')!.motivo_revision ?? null).toBeNull()
    expect(egresos()).toHaveLength(0)
  })

  it('leerComprobante tira → error_lectura, 0 egresos y no tira', async () => {
    leerComprobante.mockRejectedValue(new Error('API caída'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).resolves.toEqual({ estado: 'error_lectura' })
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ estado: 'error_lectura', motivo_revision: 'No se pudo leer el archivo', pedido_id: 'NP-PLAZO' })
    expect(egresos()).toHaveLength(0)
    err.mockRestore()
  })

  it('si ni siquiera puede guardar el error, igual no tira', async () => {
    leerComprobante.mockRejectedValue(new Error('API caída'))
    sb().fallarUnaVez('pedido_comprobantes', 'upsert')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).resolves.toEqual({ estado: 'error_lectura' })
    err.mockRestore()
  })

  it('falla la escritura de egresos → el comprobante queda en error_lectura', async () => {
    leerComprobante.mockResolvedValue(lectura())
    sb().fallarUnaVez('flujo_egresos', 'insert')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'error_lectura' })
    expect(comp('pedido_NP-PLAZO/f1.pdf')!.estado).toBe('error_lectura')
    expect(egresos()).toHaveLength(0)
    err.mockRestore()
  })

  it('error_lectura y se vuelve a procesar con lectura buena → con_egreso', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    leerComprobante.mockRejectedValueOnce(new Error('x'))
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    leerComprobante.mockResolvedValue(lectura())
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'con_egreso' })
    expect(comprobantes()).toHaveLength(1)
    expect(comp('pedido_NP-PLAZO/f1.pdf')!.motivo_revision).toBeNull()
    expect(egresos()).toHaveLength(2)
    err.mockRestore()
  })

  it('mime genérico del blob: se deduce de la extensión', async () => {
    storage.from = () => ({
      download: async (path: string) => {
        descargas.push(path)
        return { data: new Blob([Buffer.from('x')], { type: 'application/octet-stream' }), error: null }
      },
    })
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/foto.JPG')
    expect(leerComprobante).toHaveBeenCalledWith({ bytes: expect.any(Buffer), mimeType: 'image/jpeg' })
  })
})

describe('procesarComprobante: resguardo y fallas (revisión)', () => {
  it('mientras lee ya existe la fila de resguardo en error_lectura (si la función muere, no se pierde)', async () => {
    let soltar: (l: Lectura) => void = () => {}
    leerComprobante.mockImplementation(() => new Promise<Lectura>(r => { soltar = r }))
    const enCurso = procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    await vi.waitFor(() => expect(leerComprobante).toHaveBeenCalled())
    expect(comprobantes()).toHaveLength(1)
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ estado: 'error_lectura', motivo_revision: 'No se pudo leer el archivo' })
    soltar(lectura())
    expect(await enCurso).toEqual({ estado: 'con_egreso' })
    expect(comprobantes()).toHaveLength(1)
    expect(egresos()).toHaveLength(2)
  })

  it('lectura que tira (timeout): queda exactamente una fila error_lectura', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    leerComprobante.mockRejectedValue(Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }))
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'error_lectura' })
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'error_lectura' })
    expect(comprobantes()).toHaveLength(1)
    expect(comprobantes()[0]).toMatchObject({ estado: 'error_lectura', motivo_revision: 'No se pudo leer el archivo' })
    err.mockRestore()
  })

  it('el resguardo no pisa una fila que ya está con_egreso', async () => {
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    // Otra ejecución que llega a escribir el resguardo después de que la primera terminó
    const c = comp('pedido_NP-PLAZO/f1.pdf')!
    const { asegurarResguardo } = await import('@/lib/comprobantes/aplicar')
    await asegurarResguardo(cliente(), 'NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    expect(comprobantes()).toHaveLength(1)
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ id: c.id, estado: 'con_egreso', motivo_revision: null })
  })

  it('egresos cargados y falla el guardado final: no queda error_lectura con egresos, pasa a para_revisar', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    leerComprobante.mockResolvedValue(lectura())
    // Falla solo el último paso (el que pone con_egreso)
    sb().fallarUnaVez('pedido_comprobantes', 'update', undefined, p => (p as { estado?: string }).estado === 'con_egreso')
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'para_revisar' })
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ estado: 'para_revisar', motivo_revision: 'El egreso se cargó pero no se terminó de guardar el comprobante: revisalo' })
    expect(egresos()).toHaveLength(2)
    // La misma factura subida otra vez (otro archivo): la ve como ya cargada, no duplica
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1-bis.pdf')).toEqual({ estado: 'para_revisar' })
    expect(egresos()).toHaveLength(2)
    err.mockRestore()
  })

  it('una ejecución simultánea que falla no degrada a error_lectura la que terminó con egresos', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fallarB: (e: Error) => void = () => {}
    // B lee primero y queda colgada; A lee bien y termina; después B falla (timeout)
    leerComprobante
      .mockImplementationOnce(() => new Promise<Lectura>((_, rej) => { fallarB = rej }))
      .mockResolvedValue(lectura())
    const b = procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    await vi.waitFor(() => expect(leerComprobante).toHaveBeenCalledTimes(1))
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'con_egreso' })
    fallarB(new Error('timeout'))
    expect(await b).toEqual({ estado: 'con_egreso' })
    expect(comprobantes()).toHaveLength(1)
    expect(comp('pedido_NP-PLAZO/f1.pdf')!.estado).toBe('con_egreso')
    expect(egresos()).toHaveLength(2)
    err.mockRestore()
  })
})

describe('quitarComprobante', () => {
  it('de una factura: sus egresos desaparecen', async () => {
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    await quitarComprobante('pedido_NP-PLAZO/f1.pdf')
    expect(comprobantes()).toHaveLength(0)
    expect(egresos()).toHaveLength(0)
  })

  it('no toca egresos manuales ni de otros comprobantes', async () => {
    sb().db.flujo_egresos = [{ id: 'm1', flujo_dia: '2026-06-01', concepto: 'Sueldos', monto: 5, origen: 'manual' }]
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    leerComprobante.mockResolvedValue(lectura({ numero: '0003-00099999', total: 2000 }))
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f2.pdf')
    await quitarComprobante('pedido_NP-PLAZO/f1.pdf')
    expect(egresos().map(e => e.id === 'm1' || e.comprobante_id === comp('pedido_NP-PLAZO/f2.pdf')!.id)).toEqual([true, true, true])
  })

  it('de una proforma reemplazada: el egreso sigue, colgado de la factura', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1010 }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')
    const factura = comp('pedido_NP-CONT/factura.pdf')!

    await quitarComprobante('pedido_NP-CONT/proforma.pdf')
    expect(comp('pedido_NP-CONT/proforma.pdf')).toBeUndefined()
    expect(egresos()).toHaveLength(1)
    expect(egresos()[0].comprobante_id).toBe(factura.id)
  })

  it('de la factura que heredó: el egreso vuelve a la proforma (con_egreso) y no se borra', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1010 }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')
    const proforma = comp('pedido_NP-CONT/proforma.pdf')!
    expect(proforma.estado).toBe('reemplazada')

    await quitarComprobante('pedido_NP-CONT/factura.pdf')
    expect(comp('pedido_NP-CONT/factura.pdf')).toBeUndefined()
    expect(comp('pedido_NP-CONT/proforma.pdf')!.estado).toBe('con_egreso')
    expect(egresos()).toHaveLength(1)
    expect(egresos()[0].comprobante_id).toBe(proforma.id)
  })

  it('de la factura que heredó cuando la proforma ya no existe: el egreso se va con la factura', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1010 }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')
    await quitarComprobante('pedido_NP-CONT/proforma.pdf')

    await quitarComprobante('pedido_NP-CONT/factura.pdf')
    expect(egresos()).toHaveLength(0)
  })

  it('un path sin comprobante no hace nada', async () => {
    await expect(quitarComprobante('pedido_X/nada.pdf')).resolves.toBeUndefined()
  })
})

describe('resolverComprobante', () => {
  async function paraRevisar() {
    // CUIT de otro: queda para revisar
    leerComprobante.mockResolvedValue(lectura({ cuit_emisor: '20999999999' }))
    expect(await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')).toEqual({ estado: 'para_revisar' })
    return comp('pedido_NP-PLAZO/f1.pdf')!
  }

  it('sin permiso: rechaza y no escribe', async () => {
    const c = await paraRevisar()
    requierePermiso.mockRejectedValue(new Error('Sin permiso'))
    const r = await resolverComprobante(c.id as string, { accion: 'generar' })
    expect(r).toHaveProperty('error')
    expect(requierePermiso).toHaveBeenCalledWith('finanzas', 'egresos', 'operar')
    expect(egresos()).toHaveLength(0)
    expect(comp('pedido_NP-PLAZO/f1.pdf')!.estado).toBe('para_revisar')
  })

  it('un comprobante ya resuelto no se resuelve de nuevo', async () => {
    const c = await paraRevisar()
    await resolverComprobante(c.id as string, { accion: 'generar' })
    expect(await resolverComprobante(c.id as string, { accion: 'generar' })).toEqual({ error: 'El comprobante ya fue resuelto' })
    expect(egresos()).toHaveLength(2)
  })

  it('generar con correccion.total: egresos con el total corregido, salteando los controles', async () => {
    const c = await paraRevisar()
    expect(await resolverComprobante(c.id as string, { accion: 'generar', correccion: { total: 3000 } })).toEqual({ ok: true })
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ estado: 'con_egreso', total: 3000, motivo_revision: null })
    expect(egresos().map(e => [e.tramo, e.monto, e.flujo_dia, e.comprobante_id, e.origen])).toEqual([
      [1, 1500, '2027-01-19', c.id, 'comprobante'],
      [2, 1500, '2027-02-18', c.id, 'comprobante'],
    ])
  })

  it('generar dos veces no duplica: reemplaza los egresos del comprobante', async () => {
    const c = await paraRevisar()
    await resolverComprobante(c.id as string, { accion: 'generar' })
    comp('pedido_NP-PLAZO/f1.pdf')!.estado = 'para_revisar' // vuelve a la lista para poder resolverlo otra vez
    await resolverComprobante(c.id as string, { accion: 'generar', correccion: { fecha_documento: '2026-12-21' } })
    expect(egresos()).toHaveLength(2)
    expect(egresos().map(e => e.flujo_dia).sort()).toEqual(['2027-01-20', '2027-02-19'])
  })

  it('generar sin plazo del proveedor: error con el motivo', async () => {
    const c = await paraRevisar()
    sb().db.compras_proveedores[0].plazo_dias = null
    expect(await resolverComprobante(c.id as string, { accion: 'generar' })).toEqual({ error: 'El proveedor no tiene el plazo de pago cargado' })
    expect(egresos()).toHaveLength(0)
  })

  it('corrección inválida: error', async () => {
    const c = await paraRevisar()
    expect(await resolverComprobante(c.id as string, { accion: 'generar', correccion: { total: -5 } })).toHaveProperty('error')
    expect(await resolverComprobante(c.id as string, { accion: 'generar', correccion: { fecha_documento: '2026-02-30' } })).toHaveProperty('error')
    expect(egresos()).toHaveLength(0)
  })

  it('sin_egreso: borra sus egresos y marca el motivo', async () => {
    const c = await paraRevisar()
    await resolverComprobante(c.id as string, { accion: 'generar' })
    comp('pedido_NP-PLAZO/f1.pdf')!.estado = 'para_revisar' // vuelve a la lista para poder resolverlo otra vez
    expect(await resolverComprobante(c.id as string, { accion: 'sin_egreso' })).toEqual({ ok: true })
    expect(comp('pedido_NP-PLAZO/f1.pdf')).toMatchObject({ estado: 'sin_egreso', motivo_revision: 'Marcado sin egreso' })
    expect(egresos()).toHaveLength(0)
  })

  it('atar: exige una proforma con egreso del mismo pedido y hereda su egreso', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    // Total muy distinto: queda para revisar
    leerComprobante.mockResolvedValue(lectura({ fecha_documento: '2026-12-28', total: 1500 }))
    expect(await procesarComprobante('NP-CONT', 'pedido_NP-CONT/factura.pdf')).toEqual({ estado: 'para_revisar' })
    const proforma = comp('pedido_NP-CONT/proforma.pdf')!
    const factura = comp('pedido_NP-CONT/factura.pdf')!

    expect(await resolverComprobante(factura.id as string, { accion: 'atar' })).toHaveProperty('error')
    expect(await resolverComprobante(factura.id as string, { accion: 'atar', proformaId: 'otra' })).toHaveProperty('error')
    expect(await resolverComprobante(factura.id as string, { accion: 'atar', proformaId: proforma.id as string })).toEqual({ ok: true })
    expect(comp('pedido_NP-CONT/proforma.pdf')!.estado).toBe('reemplazada')
    expect(comp('pedido_NP-CONT/factura.pdf')).toMatchObject({ estado: 'con_egreso', reemplaza_a: proforma.id, motivo_revision: null })
    expect(egresos()).toHaveLength(1)
    expect(egresos()[0]).toMatchObject({ comprobante_id: factura.id, monto: 1500, flujo_dia: '2026-12-29' })
  })
})

describe('resolverComprobante atar: solo facturas (revisión)', () => {
  it('un comprobante que no es factura no puede atarse; con corrección de tipo sí', async () => {
    leerComprobante.mockResolvedValue(lectura({ tipo: 'proforma', numero: 'P-1', fecha_documento: '2026-12-22' }))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/proforma.pdf')
    // Nota de crédito: queda para revisar
    leerComprobante.mockResolvedValue(lectura({ tipo: 'nota_credito', fecha_documento: '2026-12-28' }))
    expect(await procesarComprobante('NP-CONT', 'pedido_NP-CONT/nc.pdf')).toEqual({ estado: 'para_revisar' })
    const proforma = comp('pedido_NP-CONT/proforma.pdf')!
    const nc = comp('pedido_NP-CONT/nc.pdf')!
    expect(await resolverComprobante(nc.id as string, { accion: 'atar', proformaId: proforma.id as string }))
      .toEqual({ error: 'Solo una factura puede reemplazar a una proforma' })
    expect(comp('pedido_NP-CONT/proforma.pdf')!.estado).toBe('con_egreso')
    expect(egresos()[0].comprobante_id).toBe(proforma.id)
    expect(await resolverComprobante(nc.id as string, { accion: 'atar', proformaId: proforma.id as string, correccion: { tipo: 'factura' } }))
      .toEqual({ ok: true })
    expect(comp('pedido_NP-CONT/nc.pdf')).toMatchObject({ tipo: 'factura', estado: 'con_egreso' })
    expect(egresos()[0].comprobante_id).toBe(nc.id)
  })
})

describe('lecturas', () => {
  it('getComprobantesDePedidos y getComprobantesParaRevisar arman la vista con egresos, proveedor y plataforma', async () => {
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    leerComprobante.mockRejectedValue(new Error('x'))
    await procesarComprobante('NP-CONT', 'pedido_NP-CONT/f.pdf')
    err.mockRestore()

    const vistas = await getComprobantesDePedidos(['NP-PLAZO'])
    expect(vistas).toHaveLength(1)
    expect(vistas[0]).toMatchObject({
      pedido_id: 'NP-PLAZO', estado: 'con_egreso', total: 1000, proveedorNombre: 'Proveedor X', plataforma: 'gomarket',
    })
    expect(vistas[0].egresos).toEqual([{ flujo_dia: '2027-01-19', monto: 500 }, { flujo_dia: '2027-02-18', monto: 500 }])
    expect(await getComprobantesDePedidos([])).toEqual([])

    const revisar = await getComprobantesParaRevisar()
    expect(revisar.map(v => [v.pedido_id, v.estado, v.plataforma])).toEqual([['NP-CONT', 'error_lectura', 'gocelular']])
  })

  it('las lecturas piden permiso de ver (Gestor y Egresos)', async () => {
    await getComprobantesDePedidos(['NP-PLAZO'])
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'gestor', 'ver')
    await getComprobantesParaRevisar()
    expect(requierePermiso).toHaveBeenCalledWith('finanzas', 'egresos', 'ver')
    requierePermiso.mockRejectedValue(new Error('Sin permiso para esta acción'))
    await expect(getComprobantesDePedidos(['NP-PLAZO'])).rejects.toThrow()
    await expect(getComprobantesParaRevisar()).rejects.toThrow()
  })
})

describe('getProformasConEgreso', () => {
  it('pide permiso de Egresos (no de Gestor) y devuelve solo proformas con egreso', async () => {
    leerComprobante.mockResolvedValue(lectura())
    await procesarComprobante('NP-PLAZO', 'pedido_NP-PLAZO/f1.pdf')
    expect(await getProformasConEgreso(['NP-PLAZO'])).toEqual([]) // es factura
    expect(requierePermiso).toHaveBeenCalledWith('finanzas', 'egresos', 'ver')
    expect(requierePermiso).not.toHaveBeenCalledWith('compras', 'gestor', 'ver')
    comp('pedido_NP-PLAZO/f1.pdf')!.tipo = 'proforma'
    expect((await getProformasConEgreso(['NP-PLAZO'])).map(v => v.pedido_id)).toEqual(['NP-PLAZO'])
    expect(await getProformasConEgreso([])).toEqual([])
    requierePermiso.mockRejectedValue(new Error('Sin permiso'))
    await expect(getProformasConEgreso(['NP-PLAZO'])).rejects.toThrow()
  })
})
