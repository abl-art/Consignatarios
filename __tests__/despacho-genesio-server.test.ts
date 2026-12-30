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
  post: [] as string[],
  postRes: null as unknown,
  getRes: null as unknown,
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
    lt: (c: string, v: string) => { filtros.push(f => typeof f[c] === 'string' && (f[c] as string) < v); return q },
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

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/gocelular-webhook', () => ({
  postEtiquetaLocal: async (groupId: string) => { h.post.push(groupId); return typeof h.postRes === 'function' ? (h.postRes as () => unknown)() : h.postRes },
  getEtiquetaLocal: async () => h.getRes,
}))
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
  registrarEtiquetas, revertirSinStock, sincronizarPreparacion, generarEtiqueta, marcarErrorEtiqueta, revertirErrorEtiqueta,
} from '@/lib/actions/despacho-genesio'

const AHORA = new Date('2026-12-28T15:00:00Z')   // lunes 12 hs AR
const MARCOS = { id: 'u1', nombre: 'Marcos' }
const LUCIA = { id: 'u2', nombre: 'Lucía' }
const YAMI = { id: 'y', nombre: 'Yami' }
const PDF = Buffer.from('%PDF-1.4 etiqueta')
const FALLO = (status: number, code: string, mensaje = '') => ({ ok: false, status, code, mensaje })
const T1 = '360000000000001'
/** Pedido de Genesio con la espera cumplida y sin etiqueta */
const listoSinEtiqueta = (over: Partial<PedidoLocalRaw> = {}) => raw({ tracking: null, acceptedAt: null, groupStatus: 'queued', orderStatus: 'paid_on_hold', ...over })
/** GoMarket ya refleja la etiqueta que se generó */
const yaEtiquetado = () => { h.rows = [raw({ tracking: T1, acceptedAt: AHORA.toISOString() })] }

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
  h.post = []; h.postRes = FALLO(0, 'sin_respuesta'); h.getRes = FALLO(0, 'sin_respuesta')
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
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 1, noEntregar: 1, retirados: 0 })
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 0, noEntregar: 0, retirados: 0 })
    expect(h.tareas).toHaveLength(1)
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringMatching(/NO ENTREGAR.*GM-1/) })
    const p = (await leerPortal(MARCOS, AHORA)).datos!
    expect(p.noEntregar.map(x => x.motivo)).toEqual(['cancelado'])
    expect(await marcarAvisoVisto('g1', LUCIA, AHORA)).toEqual({ ok: true })
    expect((await leerPortal(MARCOS, AHORA)).datos!.noEntregar).toEqual([])
  })
  it('cuando Genesio confirma que apartó el paquete, la tarea NO ENTREGAR de ese pedido se cierra sola', async () => {
    await listo(); await marcarPreparado('g1', MARCOS, AHORA)
    h.rows = [raw({ orderStatus: 'cancelled' })]
    await sincronizarPreparacion(AHORA)
    h.tablas.backlog_operaciones = [
      { id: 't1', titulo: 'NO ENTREGAR en Genesio: GM-1', realizado_at: null },
      { id: 't2', titulo: 'NO ENTREGAR en Genesio: GM-2', realizado_at: null },
      { id: 't3', titulo: 'NO ENTREGAR en Genesio: GM-1', realizado_at: '2026-12-20T10:00:00.000Z' },
    ]
    await marcarAvisoVisto('g1', LUCIA, AHORA)
    expect(h.tablas.backlog_operaciones.map(t => t.realizado_at)).toEqual([AHORA.toISOString(), null, '2026-12-20T10:00:00.000Z'])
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
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 1, noEntregar: 0, retirados: 0 })
  })
  it('cancelado sin haber sido tildado se anula sin tarea', async () => {
    await cargar()
    h.rows = [raw({ orderStatus: 'cancelled' })]
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 1, noEntregar: 0, retirados: 0 })
    expect(h.tareas).toHaveLength(0)
  })
  it('retirado por Andreani sin tilde se cierra como retirado sin marcar', async () => {
    await cargar()
    h.rows = [raw({ groupStatus: 'in_transit', admittedAt: '2026-12-28T14:00:00Z' })]
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 0, noEntregar: 0, retirados: 1 })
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

describe('pedidos listos sin etiqueta', () => {
  beforeEach(() => { h.rows = [listoSinEtiqueta()] })

  it('entrar al portal da de alta el pedido que cumplió la espera, sin etiqueta y con su fecha de listo', async () => {
    const r = await leerPortal(MARCOS, AHORA)
    expect(r.datos!.paraPreparar.map(p => [p.orderNumber, p.conEtiqueta])).toEqual([['GM-1', false]])
    expect(fila()).toMatchObject({ tracking: null, listo_at: '2026-12-27T06:00:00Z', corte: '2026-12-28', proveedor: 'genesio' })
    await leerPortal(MARCOS, AHORA)
    expect(h.tablas.despachos_preparacion).toHaveLength(1)
    expect(eventos()).toEqual(['listo'])
  })
  it('generar: guarda el seguimiento y el PDF, y el pedido queda con etiqueta para imprimir', async () => {
    h.postRes = { ok: true, trackings: [T1] }; h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toEqual({ ok: true })
    expect(h.post).toEqual(['g1'])
    expect(fila()).toMatchObject({ tracking: T1, etiqueta_cargada_por: 'u1', etiqueta_path: `genesio/g1/${T1}.pdf`, generando_at: null })
    // La réplica todavía no se enteró: igual lo ve con etiqueta y la puede bajar
    const r = await leerPortal(MARCOS, AHORA)
    expect(r.datos!.paraPreparar[0]).toMatchObject({ conEtiqueta: true, faltaPdf: false, tracking: T1 })
    const d = await descargarEtiqueta('g1', MARCOS, AHORA)
    expect('pdf' in d && d.pdf.toString()).toBe(PDF.toString())
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toEqual({ ok: true })
  })
  it('dos cajas: el primer seguimiento es el del pedido y el segundo queda anotado', async () => {
    h.postRes = { ok: true, trackings: [T1, '360000000000002'] }; h.getRes = { ok: true, pdf: PDF }
    await generarEtiqueta('g1', MARCOS, AHORA)
    expect(fila().tracking).toBe(T1)
    expect(h.tablas.despachos_preparacion_eventos.find(e => e.tipo === 'etiqueta_generada')).toMatchObject({ tracking: T1, nota: 'caja 2: 360000000000002', nombre: 'Marcos' })
  })
  it('si el PDF no baja, queda con seguimiento y se completa al imprimir', async () => {
    h.postRes = { ok: true, trackings: [T1] }; h.getRes = FALLO(502, 'andreani_error')
    const r = await generarEtiqueta('g1', MARCOS, AHORA)
    expect(r).toMatchObject({ ok: true, aviso: expect.stringContaining('PDF') })
    expect(fila()).toMatchObject({ tracking: T1, etiqueta_path: null })
    expect(await descargarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('todavía no está disponible') })
    h.getRes = { ok: true, pdf: PDF }
    expect('pdf' in await descargarEtiqueta('g1', MARCOS, AHORA)).toBe(true)
    expect(fila().etiqueta_path).toBe(`genesio/g1/${T1}.pdf`)
  })
  it('dos operadores a la vez: sale un solo pedido a GOcelular', async () => {
    let soltar: (v: unknown) => void = () => {}
    h.postRes = () => new Promise(ok => { soltar = ok }); h.getRes = { ok: true, pdf: PDF }
    const primero = generarEtiqueta('g1', MARCOS, AHORA)
    await new Promise(r => setTimeout(r, 20))
    expect(await generarEtiqueta('g1', LUCIA, AHORA)).toMatchObject({ error: expect.stringContaining('ya está generando') })
    soltar({ ok: true, trackings: [T1] })
    expect(await primero).toEqual({ ok: true })
    expect(h.post).toEqual(['g1'])
  })
  it('no genera para un pedido de Go, con la espera sin cumplir, en revisión o que ya tiene etiqueta', async () => {
    h.postRes = { ok: true, trackings: [T1] }
    h.genesio = []
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toHaveProperty('error')
    h.genesio = ['GEN-1']; h.rows = [listoSinEtiqueta({ holdReleasedAt: null, holdUntil: '2026-12-28T20:00:00Z' })]
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toHaveProperty('error')
    h.rows = [listoSinEtiqueta({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', attentionReason: 'Falta el peso.' })]
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('revisando') })
    h.rows = [raw()]; await cargar()
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('ya tiene etiqueta') })
    expect(await generarEtiqueta('otro', MARCOS, AHORA)).toHaveProperty('error')
    expect(h.post).toEqual([])
  })
  it('con GoMarket caído no se pide nada', async () => {
    h.replicaCaida = true
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toEqual({ error: expect.stringContaining('GoMarket') })
    expect(h.post).toEqual([])
  })
  it('rechazo de GOcelular: queda trabado con el motivo y nos avisa una sola vez', async () => {
    h.postRes = FALLO(409, 'requiere_atencion', 'Al producto le falta el peso')
    const rechazo = await generarEtiqueta('g1', MARCOS, AHORA)
    expect(rechazo).toMatchObject({ error: expect.stringContaining('Trabados') })
    expect(JSON.stringify(rechazo)).not.toContain('peso')   // el motivo va a la tarea de Yami, no al operador
    expect(h.tareas[0]?.detalle).toContain('Al producto le falta el peso')
    expect(fila()).toMatchObject({ trabado_motivo: 'Al producto le falta el peso', trabado_origen: 'generar', generando_at: null, tracking: null })
    expect(h.tareas).toHaveLength(1)
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringContaining('GM-1') })
    const r = await leerPortal(MARCOS, AHORA)
    expect([r.datos!.paraPreparar.length, r.datos!.trabados[0].puedeReintentar]).toEqual([0, true])
    // Reintenta y sigue trabado: no llega otra tarea. Cuando se resuelve, sale de Trabados.
    await generarEtiqueta('g1', MARCOS, AHORA)
    expect(h.tareas).toHaveLength(1)
    h.postRes = { ok: true, trackings: [T1] }; h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toEqual({ ok: true })
    expect(fila()).toMatchObject({ trabado_at: null, tracking: T1 })
  })
  it('falla pasajera: no traba, no avisa y se puede volver a pedir', async () => {
    h.postRes = FALLO(503, 'reintentar', 'Andreani no responde')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('Probá de nuevo') })
    expect([fila().generando_at, fila().trabado_at ?? null, h.tareas.length]).toEqual([null, null, 0])
    h.postRes = { ok: true, trackings: [T1] }; h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toEqual({ ok: true })
  })
  it('sin respuesta de GOcelular no repite el pedido: consulta por el envío', async () => {
    h.postRes = FALLO(500, 'internal_error'); h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ ok: true, aviso: expect.stringContaining('generando') })
    expect(h.post).toHaveLength(1)
    expect(fila().generando_at).toBe(AHORA.toISOString())
    // El candado sigue: un segundo intento no sale
    expect(await generarEtiqueta('g1', LUCIA, AHORA)).toHaveProperty('error')
    expect(h.post).toHaveLength(1)
    // Cuando GoMarket lo refleja, la sincronización trae seguimiento y PDF
    yaEtiquetado()
    await sincronizarPreparacion(AHORA)
    expect(fila()).toMatchObject({ tracking: T1, etiqueta_path: `genesio/g1/${T1}.pdf`, generando_at: null })
  })
  it('error interno de GOcelular y el envío no salió: libera para reintentar', async () => {
    h.postRes = FALLO(500, 'internal_error'); h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('Probá de nuevo') })
    expect([fila().generando_at, h.tareas.length]).toEqual([null, 0])
  })
  it('tiempo agotado: aunque GOcelular diga que todavía no hay envío, no se suelta en el acto (puede seguir en curso)', async () => {
    h.postRes = FALLO(0, 'sin_respuesta'); h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ ok: true, aviso: expect.stringContaining('generando') })
    expect(fila().generando_at).toBe(AHORA.toISOString())
    expect(await generarEtiqueta('g1', LUCIA, new Date(AHORA.getTime() + 60_000))).toHaveProperty('error')
    expect(h.post).toHaveLength(1)
  })
  it('un corte intermedio (502) se trata como dudoso: consulta por el envío en vez de soltar', async () => {
    h.postRes = FALLO(502, 'http_502'); h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ ok: true, aviso: expect.stringContaining('generando') })
    expect(fila().generando_at).toBe(AHORA.toISOString())
  })
  it('candado vencido: no sale otro pedido si GOcelular dice que el envío existe o está en curso', async () => {
    h.postRes = FALLO(500, 'internal_error'); h.getRes = FALLO(503, 'generando')
    await generarEtiqueta('g1', MARCOS, AHORA)
    const despues = new Date(AHORA.getTime() + 20 * 60_000)
    h.postRes = { ok: true, trackings: [T1] }
    expect(await generarEtiqueta('g1', LUCIA, despues)).toMatchObject({ ok: true, aviso: expect.stringContaining('generando') })
    h.getRes = { ok: true, pdf: PDF }
    expect(await generarEtiqueta('g1', LUCIA, despues)).toMatchObject({ ok: true, aviso: expect.stringContaining('generando') })
    expect(h.post).toHaveLength(1)
  })
  it('candado vencido y GOcelular confirma que el envío no salió: recién ahí se puede pedir de nuevo', async () => {
    await leerPortal(MARCOS, AHORA)
    fila().generando_at = '2026-12-28T14:30:00Z'
    h.postRes = { ok: true, trackings: [T1] }
    h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    const r = await generarEtiqueta('g1', LUCIA, AHORA)
    expect(r).toMatchObject({ ok: true })
    expect([h.post.length, fila().tracking]).toEqual([1, T1])
  })
  it('estado dudoso: queda trabado sin «Reintentar» y un nuevo intento no sale', async () => {
    h.postRes = FALLO(500, 'internal_error'); h.getRes = FALLO(404, 'sin_etiqueta', 'grupo send_ambiguous')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('No pudimos confirmar') })
    expect(fila()).toMatchObject({ trabado_origen: 'dudoso', generando_at: null })
    expect(h.tareas[0].detalle).toContain('NO puede reintentar')
    expect((await leerPortal(MARCOS, AHORA)).datos!.trabados[0].puedeReintentar).toBe(false)
    h.postRes = { ok: true, trackings: [T1] }
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toHaveProperty('error')
    expect(h.post).toHaveLength(1)
    // Si GoMarket termina mostrando la etiqueta, la sincronización lo destraba
    yaEtiquetado(); h.getRes = { ok: true, pdf: PDF }
    await sincronizarPreparacion(AHORA)
    expect(fila()).toMatchObject({ tracking: T1, trabado_at: null })
  })
  it('«no lo tengo» no se puede marcar mientras se está generando la etiqueta, ni generar un pedido avisado sin stock', async () => {
    h.postRes = FALLO(500, 'internal_error'); h.getRes = FALLO(503, 'generando')
    await generarEtiqueta('g1', MARCOS, AHORA)
    expect(await marcarSinStock('g1', 'x', LUCIA, AHORA)).toMatchObject({ error: expect.stringContaining('generando') })
    expect(fila().sin_stock_at ?? null).toBeNull()
  })
  it('dos cajas que GOcelular entrega por separado: avisa para que alguien le pase las etiquetas', async () => {
    h.postRes = { ok: true, trackings: [T1, '360000000000002'] }; h.getRes = FALLO(409, 'etiquetas_separadas')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ ok: true, aviso: expect.stringContaining('dos cajas') })
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringContaining('dos etiquetas de GM-1') })
  })
  it('error de firma o de configuración: no traba ni avisa a Yami', async () => {
    h.postRes = FALLO(401, 'unauthorized')
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toEqual({ error: 'No pudimos generar la etiqueta. Avisanos.' })
    expect([fila().generando_at, fila().trabado_at ?? null, h.tareas.length]).toEqual([null, null, 0])
  })
  it('«no lo tengo» antes de generar: avisa y lo saca de la lista sin pedir etiqueta', async () => {
    await leerPortal(MARCOS, AHORA)
    expect(await marcarSinStock('g1', 'no llegó el camión', MARCOS, AHORA)).toEqual({ ok: true })
    expect(h.tareas[0].detalle).toContain('todavía sin etiqueta')
    const r = await leerPortal(MARCOS, AHORA)
    expect([r.datos!.paraPreparar.length, r.datos!.sinStock.length]).toEqual([0, 1])
    expect(await generarEtiqueta('g1', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('sin stock') })
    expect(h.post).toEqual([])
  })
})

describe('sincronización con etiquetas generadas por fuera y trabados', () => {
  it('una etiqueta generada en el admin de GoMarket entra sola al portal', async () => {
    h.getRes = { ok: true, pdf: PDF }
    const r = await sincronizarPreparacion(AHORA)
    expect(r).toMatchObject({ altas: 1, importadas: 1 })
    expect(fila()).toMatchObject({ tracking: T1, etiqueta_path: `genesio/g1/${T1}.pdf`, etiqueta_cargada_at: '2026-12-28T12:00:00Z' })
    expect(eventos()).toEqual(['listo', 'etiqueta_importada'])
    expect((await sincronizarPreparacion(AHORA)).importadas).toBe(0)
  })
  it('«requiere atención» en GoMarket: aparece en Trabados, avisa una vez y se destraba solo', async () => {
    h.rows = [listoSinEtiqueta({ orderStatus: 'requires_attention', attentionPreviousStatus: 'paid_on_hold', attentionReason: 'Falta el peso.' })]
    await sincronizarPreparacion(AHORA); await sincronizarPreparacion(AHORA)
    expect(h.tareas).toHaveLength(1)
    expect((await leerPortal(MARCOS, AHORA)).datos!.trabados.map(p => [p.orderNumber, p.puedeReintentar])).toEqual([['GM-1', false]])
    h.rows = [listoSinEtiqueta()]
    const r = await leerPortal(MARCOS, AHORA)
    expect([r.datos!.trabados.length, r.datos!.paraPreparar.length, fila().trabado_at]).toEqual([0, 1, null])
  })
  it('sin etiqueta y cancelado: se anula sin aviso', async () => {
    h.rows = [listoSinEtiqueta()]
    await sincronizarPreparacion(AHORA)
    h.rows = [listoSinEtiqueta({ orderStatus: 'cancelled' })]
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 1, noEntregar: 0 })
    expect(h.tareas).toEqual([])
  })
  it('un «generando» colgado se libera si GOcelular dice que el envío no salió', async () => {
    h.rows = [listoSinEtiqueta()]
    await sincronizarPreparacion(AHORA)
    fila().generando_at = '2026-12-28T14:30:00Z'
    h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    await sincronizarPreparacion(AHORA)
    expect(fila().generando_at).toBeNull()
  })
})

describe('etiqueta generada por error', () => {
  it('avisa como urgente, saca el pedido de la lista y se puede revertir', async () => {
    await listo()
    expect(await marcarErrorEtiqueta('g1', 'me equivoqué de pedido', MARCOS, AHORA)).toEqual({ ok: true })
    expect(h.tareas[0]).toMatchObject({ prioridad: 'urgente', titulo: expect.stringContaining('por error: GM-1'), detalle: expect.stringContaining('me equivoqué de pedido') })
    let r = await leerPortal(MARCOS, AHORA)
    expect([r.datos!.paraPreparar.length, r.datos!.porError[0].errorMotivo]).toEqual([0, 'me equivoqué de pedido'])
    expect(await marcarPreparado('g1', MARCOS, AHORA)).toHaveProperty('error')
    expect(await revertirErrorEtiqueta('g1', MARCOS, AHORA)).toEqual({ ok: true })
    r = await leerPortal(MARCOS, AHORA)
    expect([r.datos!.paraPreparar.length, r.datos!.porError.length, h.tareas.length]).toEqual([1, 0, 1])
  })
  it('si no pudimos avisarnos, el pedido sigue en su lista', async () => {
    await listo(); h.tareaError = 'smtp'
    expect(await marcarErrorEtiqueta('g1', 'x', MARCOS, AHORA)).toMatchObject({ error: expect.stringContaining('No pudimos avisar') })
    expect(fila().error_etiqueta_at).toBeNull()
  })
  it('pide un motivo y no vale para un pedido ya preparado o sin etiqueta', async () => {
    await listo()
    expect(await marcarErrorEtiqueta('g1', '  ', MARCOS, AHORA)).toHaveProperty('error')
    await marcarPreparado('g1', MARCOS, AHORA)
    expect(await marcarErrorEtiqueta('g1', 'x', MARCOS, AHORA)).toHaveProperty('error')
    h.tablas.despachos_preparacion = []; h.rows = [listoSinEtiqueta()]
    await leerPortal(MARCOS, AHORA)
    expect(await marcarErrorEtiqueta('g1', 'x', MARCOS, AHORA)).toHaveProperty('error')
    expect(h.tareas).toEqual([])
  })
})

describe('sincronización: correcciones de la revisión', () => {
  it('con la réplica atrasada más de la gracia no anula una etiqueta que GOcelular confirma', async () => {
    h.rows = [listoSinEtiqueta()]
    h.postRes = { ok: true, trackings: [T1] }; h.getRes = { ok: true, pdf: PDF }
    await generarEtiqueta('g1', MARCOS, AHORA)
    await descargarEtiqueta('g1', MARCOS, AHORA); await marcarPreparado('g1', MARCOS, AHORA)
    const despues = new Date(AHORA.getTime() + 40 * 60_000)   // la réplica sigue sin el seguimiento
    expect(await sincronizarPreparacion(despues)).toMatchObject({ anulados: 0, noEntregar: 0 })
    expect([fila().anulado_at, h.tareas.length]).toEqual([null, 0])
    // Si GOcelular dice que ese envío ya no existe, sí se anula y avisa
    h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    expect(await sincronizarPreparacion(despues)).toMatchObject({ anulados: 1, noEntregar: 1 })
  })
  it('un pedido sin etiqueta que pasa al depósito de Go sale del portal sin aviso', async () => {
    h.rows = [listoSinEtiqueta()]
    await sincronizarPreparacion(AHORA)
    h.genesio = []
    expect(await sincronizarPreparacion(AHORA)).toMatchObject({ anulados: 1, noEntregar: 0 })
    expect(fila().anulado_motivo).toBe('ya_no_corresponde')
    expect(h.tareas).toEqual([])
  })
  it('abrir el portal no revisa candados colgados (eso lo hace el cron)', async () => {
    h.rows = [listoSinEtiqueta()]
    await sincronizarPreparacion(AHORA)
    fila().generando_at = '2026-12-28T14:30:00Z'
    h.getRes = FALLO(404, 'sin_etiqueta', 'grupo queued, orden paid_on_hold')
    await leerPortal(MARCOS, AHORA)
    expect(fila().generando_at).toBe('2026-12-28T14:30:00Z')
    await sincronizarPreparacion(AHORA)
    expect(fila().generando_at).toBeNull()
  })
})
