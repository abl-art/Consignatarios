// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { armarLocales, type PedidoLocalRaw } from '@/lib/despachos-locales'

type Fila = Record<string, unknown>
const h = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>,
  archivos: {} as Record<string, Uint8Array>,
  rows: [] as unknown[],
  replicaCaida: false,
  tareas: [] as { titulo: string; detalle: string; prioridad: string }[],
  tareaError: null as string | null,
  genesio: ['GEN-1'] as string[],
}))
const PK: Record<string, string> = { despachos_preparacion: 'group_id', despachos_preparacion_eventos: 'id', flujo_config: 'key' }

function consulta(tabla: string) {
  const filtros: ((f: Fila) => boolean)[] = []
  let accion: { tipo: 'select' } | { tipo: 'update'; cambios: Fila } | { tipo: 'upsert'; filas: Fila[] } | { tipo: 'insert'; filas: Fila[] } = { tipo: 'select' }
  let rango: [number, number] | null = null
  const correr = () => {
    const todas = (h.tablas[tabla] ??= [])
    if (accion.tipo === 'upsert') {
      for (const fila of accion.filas) {
        const previa = todas.find(x => x[PK[tabla]] === fila[PK[tabla]])
        if (previa) Object.assign(previa, fila); else todas.push({ ...fila })
      }
      return { data: accion.filas.map(f => ({ ...f })), error: null }
    }
    if (accion.tipo === 'insert') { for (const f of accion.filas) todas.push({ id: `ev-${todas.length + 1}`, ...f }); return { data: null, error: null } }
    const elegidas = todas.filter(f => filtros.every(fn => fn(f)))
    if (accion.tipo === 'update') { for (const f of elegidas) Object.assign(f, accion.cambios); return { data: elegidas.map(f => ({ ...f })), error: null } }
    let out = elegidas.map(f => ({ ...f }))
    if (rango) out = out.slice(rango[0], rango[1] + 1)
    return { data: out, error: null }
  }
  const q = {
    select: () => q,
    update: (cambios: Fila) => { accion = { tipo: 'update', cambios }; return q },
    insert: (f: Fila | Fila[]) => { accion = { tipo: 'insert', filas: Array.isArray(f) ? f : [f] }; return q },
    upsert: (f: Fila | Fila[]) => { accion = { tipo: 'upsert', filas: Array.isArray(f) ? f : [f] }; return q },
    eq: (c: string, v: unknown) => { filtros.push(f => (f[c] ?? null) === v); return q },
    is: (c: string, v: null) => { filtros.push(f => (f[c] ?? null) === v); return q },
    not: (c: string, _op: string, v: null) => { filtros.push(f => (f[c] ?? null) !== v); return q },
    order: () => q,
    range: (a: number, b: number) => { rango = [a, b]; return q },
    maybeSingle: async () => { const r = correr(); return { data: r.data?.[0] ?? null, error: r.error } },
    then: (ok: (v: unknown) => unknown, mal?: (e: unknown) => unknown) => Promise.resolve(correr()).then(ok, mal),
  }
  return q
}
const storage = {
  from: () => ({
    upload: async (path: string, cuerpo: Uint8Array) => { h.archivos[path] = cuerpo; return { data: { path }, error: null } },
    download: async (path: string) => h.archivos[path]
      ? { data: { arrayBuffer: async () => h.archivos[path].buffer.slice(h.archivos[path].byteOffset, h.archivos[path].byteOffset + h.archivos[path].byteLength) }, error: null }
      : { data: null, error: { message: 'Object not found' } },
  }),
}

vi.mock('next/cache', () => ({ revalidatePath: () => {}, unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (t: string) => consulta(t), storage }) }))
vi.mock('@/lib/actions/despachos-locales', () => ({
  getLocalesVivo: async (ahora: Date) => {
    if (h.replicaCaida) throw new Error('réplica caída')
    return armarLocales(h.rows as PedidoLocalRaw[], new Set(h.genesio), new Map(), ahora.toISOString())
  },
}))
vi.mock('@/lib/backlog-server', () => ({
  crearTareaYAvisar: async (titulo: string, detalle: string, prioridad: string) => { if (h.tareaError) return { error: h.tareaError }; h.tareas.push({ titulo, detalle, prioridad }); return { ok: true, id: `t-${h.tareas.length}` } },
}))

import {
  deshacerPreparado, descargarEtiqueta, descargarPendientes, leerPortal, leerTablero, marcarAvisoVisto, marcarPreparado, marcarSinStock,
  registrarEtiquetas, revertirSinStock, sincronizarPreparacion,
} from '@/lib/actions/despacho-genesio'

const AHORA = new Date('2026-12-28T15:00:00Z')   // lunes 12 hs AR
const MARCOS = { id: 'u1', nombre: 'Marcos' }
const LUCIA = { id: 'u2', nombre: 'Lucía' }
const YAMI = { id: 'y', nombre: 'Yami' }
const PDF = Buffer.from('%PDF-1.4 etiqueta')

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g1', orderNumber: 'GM-1',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'accepted',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-26T15:00:00Z', holdReleasedAt: '2026-12-27T06:00:00Z',
    tracking: '360000000000001', sentAt: null, acceptedAt: '2026-12-28T12:00:00Z', admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const fila = (id = 'g1') => h.tablas.despachos_preparacion.find(f => f.group_id === id)!
const eventos = () => h.tablas.despachos_preparacion_eventos.map(e => e.tipo)
const cargar = (ids = ['g1']) => registrarEtiquetas(ids.map(groupId => ({ groupId, pdf: PDF })), YAMI, AHORA)
const listo = async () => { await cargar(); await descargarEtiqueta('g1', MARCOS, AHORA) }

beforeEach(() => {
  h.tablas = { despachos_preparacion: [], despachos_preparacion_eventos: [], flujo_config: [{ key: 'despacho_genesio_desde', value: '2026-12-26T03:00:00Z' }] }
  h.archivos = {}; h.rows = [raw()]; h.replicaCaida = false; h.tareas = []; h.tareaError = null; h.genesio = ['GEN-1']
})

describe('etiquetas', () => {
  it('cargar la etiqueta deja el pedido en el portal, en el día hábil que corresponde', async () => {
    expect(await cargar()).toEqual({ ok: true, guardadas: 1, rechazadas: [], sinApartar: [] })
    expect(fila()).toMatchObject({ proveedor: 'genesio', order_number: 'GM-1', tracking: '360000000000001', corte: '2026-12-28', etiqueta_cargada_por: 'y' })
    const r = await leerPortal(MARCOS, AHORA)
    expect(r.datos!.paraPreparar.map(p => p.orderNumber)).toEqual(['GM-1'])
  })
  it('no acepta una etiqueta para un pedido que no es de Genesio o no espera etiqueta', async () => {
    h.rows = [raw(), raw({ groupId: 'go', orderNumber: 'GM-GO', tracking: '360000000000002', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] })]
    expect(await cargar(['go', 'g1', 'no-existe'])).toEqual({ ok: true, guardadas: 1, rechazadas: ['go', 'no-existe'], sinApartar: [] })
    expect(h.tablas.despachos_preparacion.map(f => f.group_id)).toEqual(['g1'])
  })
  it('sin fecha de arranque configurada no se carga nada', async () => {
    h.tablas.flujo_config = []
    expect(await cargar()).toMatchObject({ error: expect.stringMatching(/fecha de arranque/i) })
  })
  it('bajar la etiqueta devuelve el PDF, la marca como impresa y lo registra', async () => {
    await cargar()
    const r = await descargarEtiqueta('g1', MARCOS, AHORA)
    expect('pdf' in r && r.pdf.toString()).toBe('%PDF-1.4 etiqueta')
    expect(fila().etiqueta_impresa_at).toBe(AHORA.toISOString())
    expect(eventos()).toEqual(['etiqueta_cargada', 'etiqueta_descargada'])
  })
  it('no entrega la etiqueta de un pedido que no está en el portal', async () => {
    h.rows = [raw(), raw({ groupId: 'go', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] })]
    expect(await descargarEtiqueta('go', MARCOS, AHORA)).toMatchObject({ error: expect.any(String) })
  })
  it('una etiqueta nueva para un pedido que cambió de tracking reemplaza a la anterior y lo vuelve a poner para preparar', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.rows = [raw({ tracking: '360000000000099' })]
    await sincronizarPreparacion(AHORA)
    expect(fila().anulado_motivo).toBe('etiqueta_regenerada')
    await marcarAvisoVisto('g1', LUCIA, AHORA)   // apartaron el paquete con la etiqueta vieja
    await cargar()
    expect(fila()).toMatchObject({ tracking: '360000000000099', anulado_at: null, preparado_at: null, etiqueta_impresa_at: null })
    expect((await leerPortal(MARCOS, AHORA)).datos!.paraPreparar).toHaveLength(1)
  })
})

describe('descargar todas las etiquetas', () => {
  it('trae solo lo que está para preparar y lo deja habilitado para tildar', async () => {
    h.rows = [raw(), raw({ groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002' }), raw({ groupId: 'go', orderNumber: 'GM-GO', tracking: '360000000000003', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] })]
    await cargar(['g1', 'g2'])
    await descargarEtiqueta('g2', MARCOS, AHORA); await marcarPreparado('g2', MARCOS, AHORA)
    const r = await descargarPendientes(MARCOS, AHORA)
    expect('etiquetas' in r && r.etiquetas.map(e => e.orderNumber)).toEqual(['GM-1'])
    expect(fila('g1').etiqueta_impresa_at).toBe(AHORA.toISOString())
  })
})

describe('descargar las etiquetas de un producto', () => {
  it('con un SKU trae solo los pedidos que lo llevan', async () => {
    h.rows = [raw(), raw({ groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002', items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }, { sku: 'GEN-2', titulo: 'Plancha', cantidad: 1 }] })]
    h.genesio = ['GEN-1', 'GEN-2']
    await cargar(['g1', 'g2'])
    const r = await descargarPendientes(MARCOS, AHORA, 'gen-2')
    expect('etiquetas' in r && r.etiquetas.map(e => e.orderNumber)).toEqual(['GM-2'])
    expect(fila('g1').etiqueta_impresa_at ?? null).toBeNull()
  })
})

describe('tildar preparado', () => {
  it('no deja tildar sin haber impreso la etiqueta', async () => {
    await cargar()
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringMatching(/etiqueta/i) })
    expect(fila().preparado_at).toBeNull()
  })
  it('tilda, guarda quién y cuándo, y el pedido pasa a listos', async () => {
    await listo()
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toEqual({ ok: true })
    expect(fila()).toMatchObject({ preparado_at: AHORA.toISOString(), preparado_por: 'u1', preparado_nombre: 'Marcos' })
    expect((await leerPortal(MARCOS, AHORA)).datos!.listos).toHaveLength(1)
  })
  it('si otro operador ya lo tildó, gana el primero y al segundo se le dice quién fue', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    const r = await marcarPreparado('g1', LUCIA, new Date(AHORA.getTime() + 60_000))
    expect(r).toMatchObject({ error: expect.stringMatching(/Marcos.*12:00/) })
    expect(fila().preparado_por).toBe('u1')
  })
  it('no deja tildar un pedido que se canceló un minuto antes', async () => {
    await listo()
    h.rows = [raw({ orderStatus: 'cancelled' })]
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toMatchObject({ error: expect.any(String) })
    expect(fila().preparado_at).toBeNull()
  })
  it('un operador no puede tildar un pedido del depósito de Go', async () => {
    h.rows = [raw(), raw({ groupId: 'go', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] })]
    expect(await marcarPreparado('go', MARCOS, AHORA)).toMatchObject({ error: expect.any(String) })
  })
  it('con GoMarket caído no se tilda nada', async () => {
    await listo(); h.replicaCaida = true
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringMatching(/GoMarket/i) })
    expect(fila().preparado_at).toBeNull()
  })
  it('deshacer: solo quien tildó y dentro de los 30 minutos', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    expect(await deshacerPreparado('g1', LUCIA, AHORA)).toMatchObject({ error: expect.any(String) })
    expect(await deshacerPreparado('g1', MARCOS, new Date(AHORA.getTime() + 31 * 60_000))).toMatchObject({ error: expect.stringMatching(/30 minutos/) })
    expect(await deshacerPreparado('g1', MARCOS, new Date(AHORA.getTime() + 5 * 60_000))).toEqual({ ok: true })
    expect(fila()).toMatchObject({ preparado_at: null, preparado_por: null })
    expect(eventos()).toContain('deshecho')
  })
})

describe('no lo tengo', () => {
  it('avisa por el backlog como urgente, saca el pedido de la lista y se puede revertir', async () => {
    await listo()
    expect(await marcarSinStock('g1', 'vino roto', MARCOS, AHORA)).toEqual({ ok: true })
    expect(h.tareas).toHaveLength(1)
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringContaining('GM-1') })
    expect(h.tareas[0].detalle).toContain('vino roto')
    let p = (await leerPortal(MARCOS, AHORA)).datos!
    expect([p.paraPreparar.length, p.sinStock.length]).toEqual([0, 1])
    expect(await revertirSinStock('g1', LUCIA, AHORA)).toEqual({ ok: true })
    p = (await leerPortal(MARCOS, AHORA)).datos!
    expect([p.paraPreparar.length, p.sinStock.length]).toEqual([1, 0])
  })
  it('si no pudimos avisarnos, el pedido sigue en su lista y se lo dice para que reintente', async () => {
    await listo(); h.tareaError = 'timeout'
    expect(await marcarSinStock('g1', 'vino roto', MARCOS, AHORA)).toMatchObject({ error: expect.stringMatching(/avisar/i) })
    const p = (await leerPortal(MARCOS, AHORA)).datos!
    expect([p.paraPreparar.length, p.sinStock.length]).toEqual([1, 0])
  })
  it('pide un motivo', async () => {
    await listo()
    expect(await marcarSinStock('g1', '  ', MARCOS, AHORA)).toMatchObject({ error: expect.any(String) })
    expect(h.tareas).toHaveLength(0)
  })
})

describe('sincronización', () => {
  it('un pedido tildado que se cancela pasa a NO ENTREGAR y nos avisa una sola vez aunque corra dos veces', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.rows = [raw({ orderStatus: 'cancelled' })]
    expect(await sincronizarPreparacion(AHORA)).toEqual({ anulados: 1, noEntregar: 1, retirados: 0 })
    expect(await sincronizarPreparacion(AHORA)).toEqual({ anulados: 0, noEntregar: 0, retirados: 0 })
    expect(h.tareas).toHaveLength(1)
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringMatching(/NO ENTREGAR.*GM-1/) })
    const p = (await leerPortal(MARCOS, AHORA)).datos!
    expect(p.noEntregar.map(x => x.motivo)).toEqual(['cancelado'])
    expect(await marcarAvisoVisto('g1', LUCIA, AHORA)).toEqual({ ok: true })
    expect((await leerPortal(MARCOS, AHORA)).datos!.noEntregar).toEqual([])
  })
  it('cargar la etiqueta nueva no borra un NO ENTREGAR que Genesio todavía no confirmó', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.rows = [raw({ tracking: '360000000000002' })]
    await sincronizarPreparacion(AHORA)
    expect(await cargar()).toEqual({ ok: true, guardadas: 0, rechazadas: [], sinApartar: ['GM-1'] })
    expect((await leerPortal(MARCOS, AHORA)).datos!.noEntregar).toHaveLength(1)
    await marcarAvisoVisto('g1', LUCIA, AHORA)
    expect(await cargar()).toEqual({ ok: true, guardadas: 1, rechazadas: [], sinApartar: [] })
    const p = (await leerPortal(MARCOS, AHORA)).datos!
    expect([p.noEntregar.length, p.paraPreparar.length]).toEqual([0, 1])
  })
  it('si la tarea de NO ENTREGAR no se pudo crear, no la cuenta como avisada', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.rows = [raw({ orderStatus: 'cancelled' })]; h.tareaError = 'timeout'
    expect(await sincronizarPreparacion(AHORA)).toEqual({ anulados: 1, noEntregar: 0, retirados: 0 })
  })
  it('cancelado sin haber sido tildado se anula sin tarea', async () => {
    await cargar()
    h.rows = [raw({ orderStatus: 'cancelled' })]
    expect(await sincronizarPreparacion(AHORA)).toEqual({ anulados: 1, noEntregar: 0, retirados: 0 })
    expect(h.tareas).toHaveLength(0)
  })
  it('retirado por Andreani sin tilde se cierra como retirado sin marcar', async () => {
    await cargar()
    h.rows = [raw({ groupStatus: 'in_transit', admittedAt: '2026-12-28T14:00:00Z' })]
    expect(await sincronizarPreparacion(AHORA)).toEqual({ anulados: 0, noEntregar: 0, retirados: 1 })
    expect(fila()).toMatchObject({ retirado_at: '2026-12-28T14:00:00Z', retirado_sin_marcar: true })
  })
  it('con GoMarket caído no escribe nada y el portal lo dice en vez de mostrar una lista vacía', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.replicaCaida = true
    await expect(sincronizarPreparacion(AHORA)).rejects.toThrow()
    const r = await leerPortal(MARCOS, AHORA)
    expect(r.datos).toBeNull()
    expect(r.error).toMatch(/GoMarket/i)
    expect(fila().anulado_at ?? null).toBeNull()
  })
  it('entrar al portal sincroniza: lo cancelado no se ve como para preparar', async () => {
    await cargar()
    h.rows = [raw({ orderStatus: 'cancelled' })]
    const r = await leerPortal(MARCOS, AHORA)
    expect(r.datos!.paraPreparar).toEqual([])
    expect(fila().anulado_motivo).toBe('cancelado')
  })
})

describe('tablero', () => {
  it('cuenta lo del día', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    const t = await leerTablero(AHORA)
    expect(t.datos!.hoy).toMatchObject({ dia: '2026-12-28', recibidos: 1, preparados: 1, pendientes: 0 })
  })
})
