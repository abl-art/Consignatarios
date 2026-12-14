// Paso 3b de "Importar lista": confirmarImportacion escribe costos
// (compras_precios + compras_precios_historial) SOLO con
// COMPRAS_IMPORT_APLICAR_COSTOS encendido, contra un Supabase en memoria.
// No toca bases reales. Cubre 5.3 y 5.11: flag apagado no escribe; misma forma
// que setPrecio; un cambio por modelo (máximo de sus colores) que converge;
// modelo con bono se aplica y se avisa ([Cambio del 12/12/2026 a pedido de
// Emiliano]); freno de ±30%; dólar; cotización; reintento,
// doble clic y falla a mitad sin duplicar historial ni pisar con otro valor.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const { falso, requierePermiso, getUsuarioActual } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof crearSupabaseFalso> },
  requierePermiso: vi.fn(),
  getUsuarioActual: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.actual.cliente }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso, getUsuarioActual }))
vi.mock('@/lib/gocelular', () => ({
  fetchCatalogoReplicaCompras: vi.fn(async () => ({ modelos: [], skusColor: [], skusComercio: [] })),
  getCategoriasGomarketConId: vi.fn(async () => [{ id: '11', name: 'TV, sonido y electrónicos' }, { id: '13', name: 'Línea blanca' }]),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))

// compras_precios no está en la migración del importador (su DDL no está versionado), pero setPrecio
// ya hace upsert por producto_id,proveedor_id: esa clave única existe en la base
falso.actual = crearSupabaseFalso({ ...UNICAS_IMPORTAR, compras_precios: [['producto_id', 'proveedor_id']] })

import { confirmarImportacion, previsualizarLista } from '@/lib/actions/compras-import'
import { setPrecio } from '@/lib/actions/compras'
import { huellaVista, type DecisionFila } from '@/lib/compras-import/confirmacion'
import { claveFila } from '@/lib/compras-import/normalizacion'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const PERFIL = '5f2c9a1e-0000-4000-8000-0000000000aa'
const sb = () => falso.actual
const filasDe = (t: string) => sb().db[t] ?? []
const ESCRIBE = ['insert', 'upsert', 'update', 'delete']
const escrituras = (t?: string) => sb().llamadas.filter(l => ESCRIBE.includes(l.op) && (!t || l.tabla === t))
const precioDe = (pid: string) => filasDe('compras_precios').find(p => p.producto_id === pid && p.proveedor_id === PROV)

const cruda = (fila: number, codigo: string | null, descripcion: string, precio: number | null, p: Record<string, unknown> = {}) => ({
  fila, codigo, descripcion, precio, marca: 'Acme', ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {}, ...p,
})
const ARS = { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma', plataformaDefault: null }
const USD = { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto', plataformaDefault: null }

const cuerpo = (p: Record<string, unknown> = {}) => ({
  proveedorId: PROV,
  filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3300)],
  perfil: ARS,
  cotizacion: null,
  recalcularPorCotizacion: false,
  ...p,
})
const d = (fila: number, p: Partial<DecisionFila> = {}): DecisionFila => ({ fila, cantidad: null, tildada: false, cruce: null, sku: null, nombre: null, categoria: null, ...p })

/** Lo que hace la pantalla: vista previa y confirmar con la huella de lo que vio (con costos si el flag está encendido) */
async function confirmar(decisiones: DecisionFila[] = [], p: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const c = cuerpo(p)
  const r = await previsualizarLista(c)
  if ('error' in r) throw new Error(r.error)
  const huella = huellaVista(r.vista.filas, r.costos.habilitado ? r.vista.modelos : undefined)
  return confirmarImportacion({ ...c, archivoNombre: 'lista.xlsx', perfilId: null, decisiones, huellaVista: huella, ...extra })
}

/** El cable ya existe, cruza por equivalencia y este proveedor lo tiene a $3.000 con plazo de 30 días */
function sembrar() {
  sb().db.compras_proveedores = [{ id: PROV, nombre: 'SYNA', notas: JSON.stringify({ plazos: '15 días' }) }]
  sb().db.compras_productos = [{ id: 'p-cab', codigo: 'CAB-1', nombre: 'Cable USB-C 1m', plataforma: 'gocelular', categoria: 'Accesorios' }]
  sb().db.compras_equivalencias = [{ id: 'e-1', proveedor_id: PROV, clave_proveedor: 'CAB1', producto_id: 'p-cab', sku_color: null }]
  sb().db.compras_precios = [{ id: 'cp-1', producto_id: 'p-cab', proveedor_id: PROV, precio: 3000, plazo: '30 días', created_at: '2026-01-01T00:00:00.000Z' }]
}

beforeEach(() => {
  sb().reiniciar()
  sembrar()
  requierePermiso.mockReset().mockResolvedValue(undefined)
  getUsuarioActual.mockReset().mockResolvedValue({ email: 'compras@x.com' })
  process.env.COMPRAS_IMPORT_APLICAR_COSTOS = 'on'
})
afterEach(() => {
  delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
})

describe('flag COMPRAS_IMPORT_APLICAR_COSTOS', () => {
  it('apagado (por defecto): no escribe compras_precios ni historial aunque el costo cambie; la vista dice que no está habilitado', async () => {
    delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
    const pv = await previsualizarLista(cuerpo())
    expect(pv).toMatchObject({ costos: { habilitado: false } })
    const r = await confirmar()
    expect(r).toMatchObject({ ok: true, costos: null })
    expect(escrituras('compras_precios')).toEqual([])
    expect(escrituras('compras_precios_historial')).toEqual([])
    expect(precioDe('p-cab')).toMatchObject({ precio: 3000 })
  })

  it('apagado: la huella es la de siempre (sin costos), como en el paso 3a', async () => {
    delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const r = await confirmarImportacion({ ...c, decisiones: [], huellaVista: huellaVista(pv.vista.filas) })
    expect(r).toMatchObject({ ok: true })
  })
})

describe('qué escribe con el flag encendido', () => {
  it('modelo cruzado con precio cambiado: compras_precios con la MISMA forma que setPrecio, conserva el plazo y deja historial', async () => {
    const r = await confirmar()
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1, nuevos: 0, porCotizacion: 0 } })
    if (!('ok' in r)) return
    const [imp] = filasDe('compras_importaciones')
    const llamada = escrituras('compras_precios')
    expect(llamada).toHaveLength(1)
    expect(llamada[0].opciones).toEqual({ onConflict: 'producto_id,proveedor_id' })
    expect(llamada[0].payload).toEqual([{ producto_id: 'p-cab', proveedor_id: PROV, precio: 3300, plazo: '30 días', created_at: imp.aplicada_at }])
    expect(filasDe('compras_precios')).toHaveLength(1)
    expect(precioDe('p-cab')).toMatchObject({ id: 'cp-1', precio: 3300, plazo: '30 días' })
    expect(filasDe('compras_precios_historial')).toEqual([
      expect.objectContaining({ producto_id: 'p-cab', proveedor_id: PROV, costo_anterior: 3000, costo_nuevo: 3300, porcentaje: 10, importacion_id: r.importacionId, origen: 'importador', usuario: 'compras@x.com' }),
    ])
    expect(imp.contadores).toMatchObject({ costos_actualizados: 1 })

    // Lo mismo que deja setPrecio (red de seguridad, 5.11): misma clave de upsert y mismas columnas
    const antes = sb().llamadas.length
    await setPrecio('p-cab', PROV, 3300, '30 días')
    const manual = sb().llamadas.slice(antes).find(l => l.tabla === 'compras_precios')!
    expect(manual.opciones).toEqual(llamada[0].opciones)
    expect(Object.keys(manual.payload as object).sort()).toEqual(Object.keys((llamada[0].payload as object[])[0]).sort())
  })

  it('el historial va antes que el costo (si se corta en el medio, el historial ya está)', async () => {
    await confirmar()
    const orden = sb().llamadas.filter(l => ESCRIBE.includes(l.op)).map(l => l.tabla)
    expect(orden.indexOf('compras_precios_historial')).toBeLessThan(orden.indexOf('compras_precios'))
    expect(orden.indexOf('compras_precios')).toBeLessThan(orden.lastIndexOf('compras_importaciones'))
  })

  it('sin cambios: no escribe nada de costos', async () => {
    const r = await confirmar([], { filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3000)] })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 0 } })
    expect(escrituras('compras_precios')).toEqual([])
    expect(escrituras('compras_precios_historial')).toEqual([])
  })

  it('primer costo de un producto existente para este proveedor: plazo del perfil (o el del proveedor), sin costo anterior', async () => {
    sb().db.compras_precios = []
    sb().db.compras_import_perfiles = [{ id: PERFIL, proveedor_id: PROV, firma_encabezados: 'x', plazo_default: 'Contado' }]
    const r = await confirmar([], {}, { perfilId: PERFIL })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300, plazo: 'Contado' })
    expect(filasDe('compras_precios_historial')[0]).toMatchObject({ costo_anterior: null, costo_nuevo: 3300, porcentaje: null })
  })

  it('sin perfil: el plazo del proveedor (como la carga manual)', async () => {
    sb().db.compras_precios = []
    await confirmar()
    expect(precioDe('p-cab')).toMatchObject({ plazo: '15 días' })
  })

  it('productos que se crean ahora (GoCelular y GoMarket): su primer costo; el kit no', async () => {
    const filas = [
      cruda(2, 'CAB-1', 'Cable USB-C 1m', 3000),
      cruda(3, 'FUN-1', 'Funda silicona Samsung A36', 4000),
      cruda(4, 'PH-HL300', 'Heladera Philco 300L', 650000, { categoria_proveedor: 'Línea blanca' }),
      cruda(5, 'KS-MOTO-G06', 'Kit de Seguridad Moto G06', 9000),
    ]
    const r = await confirmar([d(3, { cantidad: 1 }), d(4, { cantidad: 1 }), d(5, { cantidad: 1 })], { filas })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 2, nuevos: 2, salteados: { kit: 1 } } })
    const fun = filasDe('compras_productos').find(p => p.codigo === 'FUN-1')!
    const hel = filasDe('compras_productos').find(p => p.codigo === 'PH-HL300')!
    expect(precioDe(fun.id as string)).toMatchObject({ precio: 4000 })
    expect(precioDe(hel.id as string)).toMatchObject({ precio: 650000 })
    expect(filasDe('compras_precios')).toHaveLength(3)
    expect(filasDe('compras_precios_historial').map(h => h.producto_id).sort()).toEqual([fun.id, hel.id].sort())
  })

  it('colores con precios distintos: un solo costo por modelo (el más alto) y un solo historial; reimportar lo mismo converge', async () => {
    const color = (fila: number, nombre: string, precio: number) => cruda(fila, 'A36', `Samsung Galaxy A36 256GB ${nombre}`, precio, { color: nombre })
    sb().db.compras_productos.push({ id: 'p-a36', codigo: 'SAM-A36-256', nombre: 'Samsung Galaxy A36 256GB', plataforma: 'gocelular', categoria: 'Celulares' })
    sb().db.compras_equivalencias.push(
      { id: 'e-2', proveedor_id: PROV, clave_proveedor: claveFila('A36', '', 'Negro'), producto_id: 'p-a36', sku_color: null },
      { id: 'e-3', proveedor_id: PROV, clave_proveedor: claveFila('A36', '', 'Lavanda'), producto_id: 'p-a36', sku_color: null },
    )
    sb().db.compras_precios.push({ id: 'cp-2', producto_id: 'p-a36', proveedor_id: PROV, precio: 400000, plazo: '30 días' })
    const filas = [color(2, 'Negro', 412000), color(3, 'Lavanda', 415000)]
    const r1 = await confirmar([], { filas })
    expect(r1).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-a36')).toMatchObject({ precio: 415000 })
    expect(filasDe('compras_precios_historial')).toEqual([expect.objectContaining({ producto_id: 'p-a36', costo_anterior: 400000, costo_nuevo: 415000 })])

    // La lista siguiente trae lo mismo: cada color contra su anterior = sin cambios, no escribe
    const r2 = await confirmar([d(2, { cantidad: 1 })], { filas })
    expect(r2).toMatchObject({ ok: true, repetida: false, costos: { actualizados: 0 } })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
    expect(precioDe('p-a36')).toMatchObject({ precio: 415000 })
  })

  it('el servidor recalcula: ignora costos y modelos que mande el navegador', async () => {
    const r = await confirmar([{ ...d(2), costoPesos: 1, precio: 1 } as DecisionFila], {}, { vista: { modelos: [{ productoId: 'p-cab', costoNuevo: 1, cambia: true }] }, costos: [{ productoId: 'p-cab', precio: 1 }] })
    expect(r).toMatchObject({ ok: true })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })
})

describe('qué NO escribe y por qué', () => {
  it('modelo con bono vigente: su costo se aplica igual y se avisa (12/12/2026)', async () => {
    sb().db.lista_precios_bonos = [{ id: 'b-1', producto_id: 'p-cab', hasta: '2099-12-31', precio_repuesto_at: null }]
    const pv = await previsualizarLista(cuerpo())
    if ('error' in pv) throw new Error(pv.error)
    expect(pv.vista.filas[0]).toMatchObject({ conBono: true, aplicarPorDefecto: true })
    const r = await confirmar()
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1, conBono: 1 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
  })

  it('bono vencido cuyo precio pleno no se repuso: también se aplica y se avisa', async () => {
    sb().db.lista_precios_bonos = [{ id: 'b-1', producto_id: 'p-cab', hasta: '2020-01-01', precio_repuesto_at: null }]
    expect(await confirmar()).toMatchObject({ ok: true, costos: { actualizados: 1, conBono: 1 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })

  it('bono terminado y repuesto: se aplica sin aviso', async () => {
    sb().db.lista_precios_bonos = [{ id: 'b-1', producto_id: 'p-cab', hasta: '2020-01-01', precio_repuesto_at: '2020-01-02T00:00:00Z' }]
    expect(await confirmar()).toMatchObject({ ok: true, costos: { actualizados: 1, conBono: 0 } })
  })

  it('con bono y el interruptor de cotización: también se recalcula (no hay excepción por bono)', async () => {
    sb().db.lista_precios_bonos = [{ id: 'b-1', producto_id: 'p-cab', hasta: '2099-12-31', precio_repuesto_at: null }]
    const usd = { perfil: USD, filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3)] }
    await confirmar([], { ...usd, cotizacion: 1000 })
    const r = await confirmar([], { ...usd, cotizacion: 1050, recalcularPorCotizacion: true })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1, porCotizacion: 1, conBono: 1 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3150 })
  })

  it('si no se pueden leer las campañas de bono: no se bloquea nada, se escribe y se avisa que no se pudo verificar', async () => {
    sb().fallarUnaVez('lista_precios_bonos', 'select')
    sb().fallarUnaVez('lista_precios_bonos', 'select')
    const r = await confirmar([d(3, { cantidad: 1 })], { filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3300), cruda(3, 'FUN-1', 'Funda silicona', 4000)] })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 2, bonosSinVerificar: true } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })

  it('freno de ±30%: la fila queda con error y no escribe', async () => {
    const r = await confirmar([], { filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 5000)] })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 0, salteados: { freno: 1, error: 0 } } })
    expect(escrituras('compras_precios')).toEqual([])
  })

  it('«¿es este?» confirmado ahora (producto de otro proveedor): guarda el cruce pero no escribe costo', async () => {
    sb().db.compras_productos.push({ id: 'p-otro', codigo: 'CAB-9', nombre: 'Cable USB-C 2m', plataforma: 'gocelular', categoria: 'Accesorios' })
    sb().db.compras_precios.push({ id: 'cp-9', producto_id: 'p-otro', proveedor_id: '5f2c9a1e-0000-4000-8000-0000000000cc', precio: 5000, plazo: '' })
    const c = cuerpo({ filas: [cruda(2, 'CAB-9', 'Cable USB-C 2m', 6000)] })
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const f = pv.vista.filas[0]
    expect(f.cruce.sugeridoId).toBe('p-otro')
    const r = await confirmarImportacion({
      ...c, decisiones: [d(2, { cantidad: 1, cruce: 'confirmar', sugeridoId: 'p-otro' })], huellaVista: huellaVista(pv.vista.filas, pv.vista.modelos),
    })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 0, salteados: { cruce_confirmado: 1 } } })
    expect(filasDe('compras_equivalencias').some(e => e.producto_id === 'p-otro')).toBe(true)
    expect(escrituras('compras_precios')).toEqual([])
  })

  it('filas que no cruzan y no se compran: sin cruce', async () => {
    const r = await confirmar([], { filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3000), cruda(3, 'X-1', 'Otro cable', 100)] })
    expect(r).toMatchObject({ ok: true, costos: { salteados: { sin_cruce: 1 } } })
  })

  it('si alguien cambia el costo a mano entre la vista previa y Confirmar: no pisa nada y pide actualizar', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    sb().db.compras_precios[0].precio = 3100
    const r = await confirmarImportacion({ ...c, decisiones: [], huellaVista: huellaVista(pv.vista.filas, pv.vista.modelos) })
    expect(r).toMatchObject({ vistaCambio: true })
    expect(escrituras()).toEqual([])
    expect(precioDe('p-cab')).toMatchObject({ precio: 3100 })
  })
})

describe('dólares y cotización (5.3)', () => {
  const lista = (precio: number) => [cruda(2, 'CAB-1', 'Cable USB-C 1m', precio)]
  it('mismo precio en dólares con otra cotización: sin cambios (interruptor apagado); prendido: recalcula por cotización', async () => {
    // Primera lista en dólares: USD 3 × 1.000 = 3.000 = costo actual
    expect(await confirmar([], { perfil: USD, cotizacion: 1000, filas: lista(3) })).toMatchObject({ ok: true, costos: { actualizados: 0 } })
    // Segunda: mismo USD 3, dólar a 1.050 → el proveedor no cambió el precio: no se toca el costo
    expect(await confirmar([], { perfil: USD, cotizacion: 1050, filas: lista(3) })).toMatchObject({ ok: true, costos: { actualizados: 0 } })
    expect(escrituras('compras_precios')).toEqual([])
    // Con el interruptor prendido: se recalcula con el dólar nuevo y se cuenta aparte
    const r = await confirmar([], { perfil: USD, cotizacion: 1050, filas: lista(3), recalcularPorCotizacion: true })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1, porCotizacion: 1 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3150 })
  })

  it('el proveedor sube el precio en dólares: se escribe el costo en pesos con la cotización cargada', async () => {
    await confirmar([], { perfil: USD, cotizacion: 1000, filas: lista(3) })
    const r = await confirmar([], { perfil: USD, cotizacion: 1000, filas: lista(3.3) })
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 1, porCotizacion: 0 } })
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })
})

describe('idempotencia y fallas a mitad de camino', () => {
  it('doble confirmación: la segunda es repetida, no escribe y devuelve los mismos costos', async () => {
    const r1 = await confirmar()
    const antes = escrituras().length
    const r2 = await confirmarImportacion({ ...cuerpo(), decisiones: [], huellaVista: 'cualquiera' })
    expect(r2).toMatchObject({ ok: true, repetida: true, costos: { actualizados: 1 } })
    expect(escrituras().length).toBe(antes)
    expect('ok' in r1 && 'ok' in r2 && r2.importacionId === r1.importacionId).toBe(true)
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
  })

  it('doble clic (las dos a la vez): un solo historial y el mismo costo', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const input = { ...c, decisiones: [], huellaVista: huellaVista(pv.vista.filas, pv.vista.modelos) }
    const [a, b] = await Promise.all([confirmarImportacion(input), confirmarImportacion(input)])
    expect([a, b].some(x => 'ok' in x)).toBe(true)
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
    expect(filasDe('compras_precios')).toHaveLength(1)
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })

  it('falla al escribir el historial: no toca compras_precios; el reintento lo completa', async () => {
    sb().fallarUnaVez('compras_precios_historial', 'upsert')
    expect(await confirmar()).toMatchObject({ error: expect.stringMatching(/quedó sin terminar/) })
    expect(escrituras('compras_precios')).toEqual([])
    expect(filasDe('compras_importaciones')[0].estado).toBe('previsualizada')
    expect(await confirmar()).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
    expect(filasDe('compras_importaciones').map(i => i.estado)).toEqual(['aplicada'])
  })

  it('falla al escribir compras_precios (historial ya escrito): el reintento no duplica el historial', async () => {
    sb().fallarUnaVez('compras_precios', 'upsert')
    expect(await confirmar()).toMatchObject({ error: expect.stringMatching(/quedó sin terminar/) })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
    expect(precioDe('p-cab')).toMatchObject({ precio: 3000 })
    expect(await confirmar()).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(filasDe('compras_precios_historial')).toEqual([expect.objectContaining({ costo_anterior: 3000, costo_nuevo: 3300 })])
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })

  it('falla al aplicar (costo ya escrito): el reintento termina la misma importación, sin otro historial, y cuenta lo ya hecho', async () => {
    sb().fallarUnaVez('compras_importaciones', 'update')
    expect(await confirmar()).toHaveProperty('error')
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
    const r = await confirmar()
    expect(r).toMatchObject({ ok: true, repetida: false, costos: { actualizados: 1 } })
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
    expect(precioDe('p-cab')).toMatchObject({ precio: 3300 })
  })

  it('un intento anterior de ESTA importación escribió otro valor: no se pisa con uno distinto; se avisa', async () => {
    sb().fallarUnaVez('compras_importaciones', 'update')
    await confirmar()
    // Entre el intento cortado y el reintento, el historial de ese intento dice otro costo
    const h = filasDe('compras_precios_historial')[0]
    h.costo_nuevo = 3250
    sb().db.compras_precios[0].precio = 3000
    const r = await confirmar()
    expect(r).toMatchObject({ ok: true, costos: { actualizados: 0 } })
    expect('ok' in r && r.avisos.join(' ')).toMatch(/Cable USB-C 1m.*no se pisa/)
    expect(precioDe('p-cab')).toMatchObject({ precio: 3000 })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
  })
})

describe('nota en borrador del Gestor (paso 5) y el flag de costos', () => {
  it('la misma lista confirmada con el flag apagado (10) y otra vez igual con el flag encendido (id nuevo «|costos»): un solo borrador con 10', async () => {
    delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
    const r1 = await confirmar([d(2, { cantidad: 10 })])
    expect(r1).toMatchObject({ ok: true, costos: null })
    process.env.COMPRAS_IMPORT_APLICAR_COSTOS = 'on'
    const r2 = await confirmar([d(2, { cantidad: 10 })])
    expect(r2).toMatchObject({ ok: true, repetida: false })
    if (!('ok' in r1) || !('ok' in r2)) return
    expect(r2.importacionId).not.toBe(r1.importacionId)
    const pedidos = filasDe('flujo_config').map(f => JSON.parse(f.value as string) as { items: { productoCodigo: string; cantidad: number }[] })
    expect(pedidos.map(p => p.items.map(i => [i.productoCodigo, i.cantidad]))).toEqual([[['CAB-1', 10]]])
  })
})
