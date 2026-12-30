// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PedidoLocalRaw } from '@/lib/despachos-locales'

type Fila = Record<string, unknown>
const h = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>,
  faltan: new Set<string>(),
  rows: [] as unknown[],
  replicaCaida: false,
  tareas: [] as { titulo: string; detalle: string; prioridad: string }[],
  mailError: null as string | null,
  tareaError: null as string | null,
  fallaGuardarTarea: false,
  escrituras: 0,
}))

const PK: Record<string, string> = { despachos_locales: 'group_id', despachos_locales_cortes: 'fecha', backlog_operaciones: 'id' }

// Supabase de mentira: guarda en memoria y entiende los filtros que usa el módulo
function consulta(tabla: string) {
  const filtros: ((f: Fila) => boolean)[] = []
  let accion: { tipo: 'select' } | { tipo: 'update'; cambios: Fila } | { tipo: 'upsert'; filas: Fila[] } | { tipo: 'insert'; fila: Fila } = { tipo: 'select' }
  let orden: { col: string; asc: boolean } | null = null
  let tope: number | null = null
  let rango: [number, number] | null = null
  const correr = () => {
    if (h.faltan.has(tabla)) return { data: null, error: { message: `Could not find the table 'public.${tabla}'` } }
    const todas = (h.tablas[tabla] ??= [])
    if (accion.tipo === 'upsert') {
      h.escrituras++
      for (const fila of accion.filas) {
        const previa = todas.find(x => x[PK[tabla]] === fila[PK[tabla]])
        if (previa) Object.assign(previa, fila); else todas.push({ ...fila })
      }
      return { data: null, error: null }
    }
    if (accion.tipo === 'insert') {
      const nueva = accion.fila
      if (todas.some(x => x[PK[tabla]] === nueva[PK[tabla]])) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      h.escrituras++
      todas.push({ ...nueva })
      return { data: [{ ...nueva }], error: null }
    }
    const elegidas = todas.filter(f => filtros.every(fn => fn(f)))
    if (accion.tipo === 'update' && tabla === 'despachos_locales_cortes' && h.fallaGuardarTarea && 'tarea_id' in accion.cambios && accion.cambios.tarea_id) {
      return { data: null, error: { message: 'timeout guardando el corte' } }
    }
    if (accion.tipo === 'update') { h.escrituras++; for (const f of elegidas) Object.assign(f, accion.cambios); return { data: elegidas.map(f => ({ ...f })), error: null } }
    let out = elegidas.map(f => ({ ...f }))
    if (orden) { const { col, asc } = orden; out.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1)) }
    if (rango) out = out.slice(rango[0], rango[1] + 1)
    if (tope !== null) out = out.slice(0, tope)
    if (!rango && tope === null) out = out.slice(0, 1000)   // tope por defecto de PostgREST
    return { data: out, error: null }
  }
  const q = {
    select: () => q,
    update: (cambios: Fila) => { accion = { tipo: 'update', cambios }; return q },
    insert: (fila: Fila) => { accion = { tipo: 'insert', fila }; return q },
    upsert: (filas: Fila | Fila[]) => { accion = { tipo: 'upsert', filas: Array.isArray(filas) ? filas : [filas] }; return q },
    eq: (c: string, v: unknown) => { filtros.push(f => f[c] === v); return q },
    lt: (c: string, v: string) => { filtros.push(f => String(f[c]) < v); return q },
    in: (c: string, vs: unknown[]) => { filtros.push(f => vs.includes(f[c])); return q },
    is: (c: string, v: null) => { filtros.push(f => (f[c] ?? null) === v); return q },
    not: (c: string, _op: string, v: null) => { filtros.push(f => (f[c] ?? null) !== v); return q },
    neq: (c: string, v: unknown) => { filtros.push(f => f[c] !== v); return q },
    like: () => q,
    or: (expr: string) => {
      const partes = expr.split(',').map(x => { const [c, , ...r] = x.split('.'); return { c, t: r.join('.').replace(/%/g, '').toLowerCase() } })
      filtros.push(f => partes.some(({ c, t }) => String(f[c] ?? '').toLowerCase().includes(t)))
      return q
    },
    ilike: (c: string, patron: string) => { const t = patron.replace(/%/g, '').toLowerCase(); filtros.push(f => String(f[c] ?? '').toLowerCase().includes(t)); return q },
    order: (col: string, o?: { ascending?: boolean }) => { orden = { col, asc: o?.ascending ?? true }; return q },
    limit: (n: number) => { tope = n; return q },
    range: (a: number, b: number) => { rango = [a, b]; return q },
    maybeSingle: async () => { const r = correr(); return { data: r.data?.[0] ?? null, error: r.error } },
    then: (ok: (v: unknown) => unknown, mal?: (e: unknown) => unknown) => Promise.resolve(correr()).then(ok, mal),
  }
  return q
}

vi.mock('next/cache', () => ({ revalidatePath: () => {}, unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (t: string) => consulta(t) }) }))
vi.mock('@/lib/gocelular', () => {
  const leer = async () => { if (h.replicaCaida) throw new Error('réplica caída'); return h.rows }
  return { fetchPedidosLocalesRawVivo: leer, fetchPedidosLocalesRaw: leer }
})
vi.mock('@/lib/backlog-server', () => ({
  crearTareaYAvisar: async (titulo: string, detalle: string, prioridad: string) => {
    if (h.tareaError) return { error: h.tareaError }
    h.tareas.push({ titulo, detalle, prioridad })
    const id = `tarea-${h.tareas.length}`
    ;(h.tablas.backlog_operaciones ??= []).push({ id, titulo, realizado_at: null })
    return h.mailError ? { ok: true, id, mailError: h.mailError } : { ok: true, id }
  },
}))

import { ejecutarCorte, getHistorialLocales, getLocales, leerDepositosNotas, leerFijados, leerSkusGenesio } from '@/lib/actions/despachos-locales'

const DIA1 = new Date('2026-12-24T03:00:00Z')   // 0 hs AR del 24/12
const DIA2 = new Date('2026-12-25T03:00:00Z')

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g1', orderNumber: 'GM-1',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-22T15:00:00Z', holdReleasedAt: '2026-12-23T06:00:00Z',
    tracking: null, sentAt: null, acceptedAt: null, admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const notaGenesio = (sku = 'GEN-1') => ({
  key: `pedido_NP-${sku}`,
  value: JSON.stringify({ proveedorNombre: 'Genesio Hogar', plataforma: 'gomarket', gocelular: { estado: 'informado' }, items: [{ productoCodigo: sku }] }),
})
const fila = (id: string) => h.tablas.despachos_locales.find(f => f.group_id === id)!

beforeEach(() => {
  h.tablas = { flujo_config: [notaGenesio()], despachos_locales: [], despachos_locales_cortes: [], backlog_operaciones: [] }
  h.faltan = new Set(); h.rows = [raw()]; h.replicaCaida = false; h.tareas = []; h.mailError = null; h.tareaError = null; h.fallaGuardarTarea = false; h.escrituras = 0
})

describe('lecturas', () => {
  const preparado = () => raw({ groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-23T12:00:00Z' })
  const tildes = (over: Record<string, unknown> = {}) => [{ group_id: 'g1', preparado_at: '2026-12-23T14:00:00Z', preparado_nombre: 'Lucas', anulado_at: null, ...over }]
  it('la pestaña trae el tilde de Genesio de cada pedido', async () => {
    h.rows = [preparado()]; h.tablas.despachos_preparacion = tildes()
    const [p] = (await getLocales()).pedidos
    expect([p.preparadoGenesioAt, p.preparadoGenesioPor]).toEqual(['2026-12-23T14:00:00Z', 'Lucas'])
  })
  it('la pestaña calcula la etapa de lo de Genesio con la fecha de arranque del portal', async () => {
    h.rows = [preparado()]
    expect((await getLocales()).pedidos[0].etapa).toBe('preparado')   // sin arranque cargado: como antes
    h.tablas.flujo_config.push({ key: 'despacho_genesio_desde', value: '2026-12-22T03:00:00Z' })
    expect((await getLocales()).pedidos[0]).toMatchObject({ etapa: 'a_preparar', tracking: '360001' })
    h.tablas.despachos_preparacion = [{ group_id: 'g1', tracking: '360001', etiqueta_cargada_at: '2026-12-23T13:00:00Z', preparado_at: null, preparado_nombre: null, anulado_at: null }]
    expect((await getLocales()).pedidos[0].etapa).toBe('en_preparacion')
  })
  it('con más de mil tildes los lee todos (PostgREST corta en mil por consulta)', async () => {
    h.rows = [preparado()]
    h.tablas.despachos_preparacion = [...Array.from({ length: 1000 }, (_, i) => tildes({ group_id: `v${String(i).padStart(4, '0')}` })[0]), ...tildes({ group_id: 'g1' })]
    await ejecutarCorte({ ahora: DIA1 })
    expect(fila('g1').preparado_genesio_at).toBe('2026-12-23T14:00:00Z')
  })
  it('un tilde anulado no cuenta, y sin la tabla del portal la pestaña sigue andando', async () => {
    h.rows = [preparado()]; h.tablas.despachos_preparacion = tildes({ anulado_at: '2026-12-23T15:00:00Z' })
    expect((await getLocales()).pedidos[0].preparadoGenesioAt).toBeNull()
    h.faltan.add('despachos_preparacion')
    const r = await getLocales()
    expect([r.error, r.pedidos[0].preparadoGenesioAt]).toEqual([null, null])
  })
  it('el corte copia al historial cuándo lo preparó Genesio', async () => {
    h.rows = [preparado()]; h.tablas.despachos_preparacion = tildes()
    await ejecutarCorte({ ahora: DIA1 })
    expect(fila('g1').preparado_genesio_at).toBe('2026-12-23T14:00:00Z')
  })
  it('sin la tabla del portal el corte no escribe la columna nueva (la migración puede no estar aplicada)', async () => {
    h.faltan.add('despachos_preparacion')
    await ejecutarCorte({ ahora: DIA1 })
    expect('preparado_genesio_at' in fila('g1')).toBe(false)
  })
  it('una orden de GOcelular con arrepentimiento registrado no se lista; si el arrepentimiento se descartó, sí', async () => {
    const cel = (n: string) => raw({ groupId: `cel-${n}`, orderNumber: n, origen: 'gocelular', orderStatus: 'paid', items: [{ sku: null, titulo: 'Moto G15', cantidad: 1 }] })
    h.rows = [cel('SO-ARREP'), cel('SO-DESC'), cel('SO-OK'), raw({ groupId: 'gm', orderNumber: 'SO-ARREP' })]
    h.tablas.arrepentimientos = [{ order_number: 'SO-ARREP', estado: 'pendiente' }, { order_number: 'SO-DESC', estado: 'descartada' }]
    const r = await getLocales()
    const estado = (id: string) => r.pedidos.find(p => p.groupId === id)!.estado
    expect([estado('cel-SO-ARREP'), estado('cel-SO-DESC'), estado('cel-SO-OK'), estado('gm')]).toEqual(['no_listo', 'a_preparar', 'a_preparar', 'a_preparar'])
  })
  it('el corte diario tampoco manda a preparar una orden de GOcelular con arrepentimiento', async () => {
    h.rows = [raw({ groupId: 'cel-1', orderNumber: 'SO-ARREP', origen: 'gocelular', orderStatus: 'paid' })]
    h.tablas.arrepentimientos = [{ order_number: 'SO-ARREP', estado: 'confirmada' }]
    const r = await ejecutarCorte({ ahora: DIA1 })
    expect([r.aPreparar, h.tareas.length]).toEqual([0, 0])
  })
  it('leerDepositosNotas también lee las notas de otro proveedor con depósito elegido y detecta el conflicto', async () => {
    const n = (id: string, proveedorNombre: string, depositoLocal: string) => ({
      key: `pedido_NP-${id}`,
      value: JSON.stringify({ id: `NP-${id}`, proveedorNombre, plataforma: 'gomarket', destino: 'local', depositoLocal, gocelular: { estado: 'informado' }, items: [{ productoCodigo: 'DOS-1' }] }),
    })
    h.tablas.flujo_config.push(n('a', 'Genesio Hogar', 'genesio'), n('b', 'Avenida Hogar', 'go'), { key: 'pedido_NP-c', value: JSON.stringify({ proveedorNombre: 'BGH', items: [] }) })
    const d = await leerDepositosNotas()
    expect([...d.genesio].sort()).toEqual(['DOS-1', 'GEN-1'])
    expect([...d.conflicto]).toEqual(['DOS-1'])
  })
  it('leerSkusGenesio saca los SKU de las notas informadas e ignora una nota rota', async () => {
    h.tablas.flujo_config.push({ key: 'pedido_NP-rota', value: '{no es json' })
    expect([...(await leerSkusGenesio())]).toEqual(['GEN-1'])
  })
  it('sin las tablas del historial, leerFijados devuelve vacío y la pestaña igual tiene pedidos', async () => {
    h.faltan.add('despachos_locales')
    expect((await leerFijados()).size).toBe(0)
    const r = await getLocales()
    expect(r.error).toBeNull()
    expect(r.pedidos.map(p => [p.orderNumber, p.deposito, p.estado])).toEqual([['GM-1', 'genesio', 'a_preparar']])
  })
  it('con la réplica caída getLocales avisa en vez de devolver cero pedidos sin más', async () => {
    h.replicaCaida = true
    const r = await getLocales()
    expect(r.pedidos).toEqual([])
    expect(r.error).toMatch(/GoMarket/)
  })
})

describe('ejecutarCorte', () => {
  // Sin nota de Genesio el pedido de prueba es del depósito de Go: lo de Genesio no va a la lista diaria
  beforeEach(() => { h.tablas.flujo_config = [] })

  it('crea la tarea del día, guarda el corte y registra cada pedido con su primer corte', async () => {
    const r = await ejecutarCorte({ ahora: DIA1 })
    expect(r).toMatchObject({ fecha: '2026-12-24', aPreparar: 1, tareaCreada: true, yaExistia: false, tareaId: 'tarea-1', simulado: false })
    expect(h.tareas).toHaveLength(1)
    expect(h.tareas[0].prioridad).toBe('durante_dia')
    expect(h.tareas[0].titulo).toBe('Despachos locales del 24/12: 1 a preparar en Go')
    expect(h.tablas.despachos_locales_cortes[0]).toMatchObject({ fecha: '2026-12-24', tarea_id: 'tarea-1', mail_error: null })
    expect(fila('g1')).toMatchObject({ order_number: 'GM-1', deposito: 'go', estado: 'a_preparar', primer_corte: '2026-12-24', cliente: 'Ana Pérez', entrega: 'Domicilio' })
    expect(fila('g1').items).toEqual([{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1, deposito: 'go' }])
  })
  it('si corre dos veces el mismo día no duplica la tarea', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    const r = await ejecutarCorte({ ahora: new Date('2026-12-24T03:20:00Z') })
    expect(r).toMatchObject({ yaExistia: true, tareaCreada: false, tareaId: 'tarea-1' })
    expect(h.tareas).toHaveLength(1)
    expect(h.tablas.despachos_locales_cortes).toHaveLength(1)
  })
  it('sábado y domingo no manda tarea ni cierra la del viernes; el lunes sí', async () => {
    await ejecutarCorte({ ahora: DIA2 })                                    // viernes 25/12
    for (const finde of ['2026-12-26T03:10:00Z', '2026-12-27T03:10:00Z']) {
      const r = await ejecutarCorte({ ahora: new Date(finde) })
      expect(r).toMatchObject({ tareaCreada: false, cerradas: 0, aPreparar: 1 })
    }
    expect(h.tareas).toHaveLength(1)
    expect(h.tablas.backlog_operaciones[0].realizado_at).toBeNull()
    const lunes = await ejecutarCorte({ ahora: new Date('2026-12-28T03:10:00Z') })
    expect(lunes).toMatchObject({ tareaCreada: true, cerradas: 1 })
    expect(h.tareas).toHaveLength(2)
  })
  it('un día con solo pedidos de Genesio fluyendo normal no le manda tarea a Yami, pero registra el historial', async () => {
    h.tablas.flujo_config = [notaGenesio(), { key: 'despacho_genesio_desde', value: '2026-12-22T03:00:00Z' }]
    const r = await ejecutarCorte({ ahora: DIA1 })
    expect([r.aPreparar, r.tareaCreada, h.tareas.length]).toEqual([1, false, 0])
    expect(fila('g1')).toMatchObject({ deposito: 'genesio', estado: 'a_preparar', primer_corte: '2026-12-24' })
  })
  it('un pedido de Genesio trabado sí le llega, con el motivo que guardó el portal', async () => {
    h.tablas.flujo_config = [notaGenesio(), { key: 'despacho_genesio_desde', value: '2026-12-22T03:00:00Z' }]
    h.tablas.despachos_preparacion = [{ group_id: 'g1', tracking: null, preparado_at: null, preparado_nombre: null, anulado_at: null, trabado_at: '2026-12-23T15:00:00Z', trabado_motivo: 'Al producto le falta el peso.' }]
    await ejecutarCorte({ ahora: DIA1 })
    expect(h.tareas[0].titulo).toBe('Despachos locales del 24/12: 0 a preparar en Go · Genesio: 1 trabado')
    expect(h.tareas[0].detalle).toContain('1. GM-1 | 22/12 | 1× Ventilador (GEN-1) | Al producto le falta el peso.')
  })
  it('al día siguiente cierra la tarea vieja y lo que sigue pendiente sale como de fechas anteriores', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    h.rows = [raw(), raw({ groupId: 'g2', orderNumber: 'GM-2' })]
    const r = await ejecutarCorte({ ahora: DIA2 })
    expect(r).toMatchObject({ tareaCreada: true, tareaId: 'tarea-2', cerradas: 1 })
    expect(h.tablas.backlog_operaciones.find(t => t.id === 'tarea-1')!.realizado_at).toBeTruthy()
    expect(h.tablas.backlog_operaciones.find(t => t.id === 'tarea-2')!.realizado_at).toBeNull()
    expect(fila('g1').primer_corte).toBe('2026-12-24')
    expect(fila('g2').primer_corte).toBe('2026-12-25')
    expect(h.tareas[1].detalle).toContain('Pendientes de fechas anteriores (1)\nPedido | Origen | Pagado | Días | Productos | Cliente | Entrega\n1. GM-1 ')
    expect(h.tareas[1].detalle).toContain('Preparación del día (1)\nPedido | Origen | Pagado | Productos | Cliente | Entrega\n1. GM-2 ')
  })
  it('no toca una tarea vieja que Yami ya había marcado', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    h.tablas.backlog_operaciones[0].realizado_at = '2026-12-24T15:00:00Z'
    const r = await ejecutarCorte({ ahora: DIA2 })
    expect(r.cerradas).toBe(0)
    expect(h.tablas.backlog_operaciones[0].realizado_at).toBe('2026-12-24T15:00:00Z')
  })
  it('el depósito ya registrado no cambia aunque después el SKU pase a ser de Genesio, y el recorrido sí se actualiza', async () => {
    h.tablas.flujo_config = []
    await ejecutarCorte({ ahora: DIA1 })
    expect(fila('g1').deposito).toBe('go')
    h.tablas.flujo_config = [notaGenesio()]
    h.rows = [raw({ groupStatus: 'accepted', tracking: 'T1', acceptedAt: '2026-12-24T14:00:00Z' })]
    await ejecutarCorte({ ahora: DIA2 })
    expect(fila('g1')).toMatchObject({ deposito: 'go', estado: 'preparado', tracking: 'T1', tracking_at: '2026-12-24T14:00:00Z', primer_corte: '2026-12-24' })
    expect(fila('g1').items).toEqual([{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1, deposito: 'go' }])
  })
  it('sin nada a preparar no crea tarea, guarda el corte vacío e igual cierra la de ayer', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    h.rows = [raw({ groupStatus: 'accepted', tracking: 'T1', acceptedAt: '2026-12-24T14:00:00Z' })]
    const r = await ejecutarCorte({ ahora: DIA2 })
    expect(r).toMatchObject({ aPreparar: 0, tareaCreada: false, tareaId: null, cerradas: 1 })
    expect(h.tareas).toHaveLength(1)
    expect(h.tablas.despachos_locales_cortes.find(c => c.fecha === '2026-12-25')).toMatchObject({ tarea_id: null })
  })
  it('con la réplica caída falla sin escribir nada ni cerrar tareas', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    const antes = h.escrituras
    h.replicaCaida = true
    await expect(ejecutarCorte({ ahora: DIA2 })).rejects.toThrow('réplica caída')
    expect(h.escrituras).toBe(antes)
    expect(h.tablas.backlog_operaciones[0].realizado_at).toBeNull()
    expect(h.tareas).toHaveLength(1)
  })
  it('en simulación devuelve la lista sin escribir nada', async () => {
    const r = await ejecutarCorte({ ahora: DIA1, simular: true })
    expect(r).toMatchObject({ simulado: true, aPreparar: 1, tareaCreada: false })
    expect(r.detalle).toContain('DEPÓSITO GO — 1 a preparar')
    expect(h.escrituras).toBe(0)
    expect(h.tareas).toHaveLength(0)
  })
  it('si el mail falla queda anotado en el corte y el reintento no duplica la tarea', async () => {
    h.mailError = 'La tarea se creó pero el mail falló: smtp'
    const r = await ejecutarCorte({ ahora: DIA1 })
    expect(r.mailError).toMatch(/smtp/)
    expect(h.tablas.despachos_locales_cortes[0].mail_error).toMatch(/smtp/)
    await ejecutarCorte({ ahora: DIA1 })
    expect(h.tareas).toHaveLength(1)
  })
  it('si otra corrida ya tomó el día (fila del corte con la lista y sin tarea), no crea una segunda tarea', async () => {
    h.tablas.despachos_locales_cortes.push({ fecha: '2026-12-24', detalle: 'lista en curso', tarea_id: null, mail_error: null })
    const r = await ejecutarCorte({ ahora: DIA1 })
    expect(r).toMatchObject({ yaExistia: true, tareaCreada: false })
    expect(h.tareas).toHaveLength(0)
  })
  it('si la tarea se creó pero no se pudo anotar en el corte, el reintento no manda otra', async () => {
    h.fallaGuardarTarea = true
    await expect(ejecutarCorte({ ahora: DIA1 })).rejects.toThrow(/quedó creada/)
    expect(h.tareas).toHaveLength(1)
    h.fallaGuardarTarea = false
    const r = await ejecutarCorte({ ahora: new Date('2026-12-24T04:00:00Z') })
    expect(r).toMatchObject({ yaExistia: true, tareaCreada: false })
    expect(h.tareas).toHaveLength(1)
  })
  it('si no se pudo crear la tarea nueva, la de ayer sigue abierta y el reintento la crea', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    h.tareaError = 'base caída'
    await expect(ejecutarCorte({ ahora: DIA2 })).rejects.toThrow(/No se pudo crear la tarea/)
    expect(h.tablas.backlog_operaciones.find(t => t.id === 'tarea-1')!.realizado_at).toBeNull()
    h.tareaError = null
    const r = await ejecutarCorte({ ahora: DIA2 })
    expect(r).toMatchObject({ tareaCreada: true, cerradas: 1 })
    expect(h.tareas).toHaveLength(2)
  })
  it('un día sin tarea que después tiene algo a preparar sí la crea al volver a correr', async () => {
    h.rows = []
    expect((await ejecutarCorte({ ahora: DIA1 })).tareaCreada).toBe(false)
    h.rows = [raw()]
    const r = await ejecutarCorte({ ahora: new Date('2026-12-24T12:00:00Z') })
    expect(r).toMatchObject({ tareaCreada: true, yaExistia: false })
    expect(h.tablas.despachos_locales_cortes).toHaveLength(1)
    expect(h.tablas.despachos_locales_cortes[0].tarea_id).toBe('tarea-1')
  })
  it('sin las tablas creadas el corte real falla sin crear la tarea, y la simulación funciona', async () => {
    h.faltan = new Set(['despachos_locales', 'despachos_locales_cortes'])
    await expect(ejecutarCorte({ ahora: DIA1 })).rejects.toThrow(/tablas del historial/)
    expect(h.tareas).toHaveLength(0)
    expect((await ejecutarCorte({ ahora: DIA1, simular: true })).detalle).toContain('GM-1')
  })
})

describe('getHistorialLocales', () => {
  it('devuelve los cortes, lo más nuevo arriba, y busca pedidos por número', async () => {
    await ejecutarCorte({ ahora: DIA1 })
    h.rows = [raw(), raw({ groupId: 'g2', orderNumber: 'GM-2' })]
    await ejecutarCorte({ ahora: DIA2 })
    const r = await getHistorialLocales('gm-2')
    expect(r.aviso).toBeNull()
    expect(r.cortes.map(c => c.fecha)).toEqual(['2026-12-25', '2026-12-24'])
    expect(r.pedidos.map(p => p.orderNumber)).toEqual(['GM-2'])
  })
  it('sin las tablas avisa y no rompe', async () => {
    h.faltan = new Set(['despachos_locales', 'despachos_locales_cortes'])
    expect(await getHistorialLocales()).toEqual({ cortes: [], pedidos: [], aviso: 'Faltan crear las tablas del historial' })
  })
})
