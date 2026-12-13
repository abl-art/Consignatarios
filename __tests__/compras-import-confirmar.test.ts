// Paso 3a de "Importar lista": la acción confirmarImportacion contra un
// Supabase en memoria (con las claves únicas de la migración). No toca bases
// reales. Cubre 5.11: recálculo en el servidor, solo lo comprado, GoMarket
// comprado crea producto (desde el 12/12/2026) y kits sin compras_productos, doble confirmación, falla a mitad, nunca
// compras_precios, y la segunda lista comparada contra la primera.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso, PARCIALES_IMPORTAR, UNICAS_IMPORTAR } from './helpers/supabase-falso'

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

falso.actual = crearSupabaseFalso(UNICAS_IMPORTAR, PARCIALES_IMPORTAR)

import { confirmarImportacion, previsualizarLista, getHistorialImportaciones, getAltasPendientes } from '@/lib/actions/compras-import'
import { huellaVista, type DecisionFila } from '@/lib/compras-import/confirmacion'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const sb = () => falso.actual
const filasDe = (t: string) => sb().db[t] ?? []
const ESCRIBE = ['insert', 'upsert', 'update', 'delete']
const escrituras = (t?: string) => sb().llamadas.filter(l => ESCRIBE.includes(l.op) && (!t || l.tabla === t))

const cruda = (fila: number, codigo: string | null, descripcion: string, precio: number | null, p: Record<string, unknown> = {}) => ({
  fila, codigo, descripcion, precio, marca: null, ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {}, ...p,
})

const LISTA = [
  cruda(2, 'CAB-1', 'Cable USB-C 1m', 3500),
  cruda(3, 'FUN-1', 'Funda silicona Samsung A36', 4000),
  cruda(4, 'PH-HL300', 'Heladera Philco 300L', 650000, { categoria_proveedor: 'Línea blanca' }),
  cruda(5, 'KS-MOTO-G06', 'Kit de Seguridad Moto G06', 9000),
  cruda(6, 'CAR-1', 'Cargador 20W', 5000),
]

const cuerpo = (p: Record<string, unknown> = {}) => ({
  proveedorId: PROV,
  filas: LISTA,
  perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma', plataformaDefault: null },
  cotizacion: null,
  recalcularPorCotizacion: false,
  ...p,
})

const d = (fila: number, p: Partial<DecisionFila> = {}): DecisionFila => ({ fila, cantidad: null, tildada: false, cruce: null, sku: null, nombre: null, categoria: null, ...p })

/** Lo que hace la pantalla: pide la vista previa y confirma con la huella de lo que vio */
async function confirmar(decisiones: DecisionFila[], p: Record<string, unknown> = {}) {
  const c = cuerpo(p)
  const r = await previsualizarLista(c)
  if ('error' in r) throw new Error(r.error)
  return confirmarImportacion({ ...c, archivoNombre: 'lista.xlsx', perfilId: null, decisiones, huellaVista: huellaVista(r.vista.filas) })
}

beforeEach(() => {
  sb().reiniciar()
  sb().db.compras_proveedores = [{ id: PROV, nombre: 'SYNA' }]
  requierePermiso.mockReset().mockResolvedValue(undefined)
  getUsuarioActual.mockReset().mockResolvedValue({ email: 'compras@x.com' })
})
afterEach(() => {
  // Nunca, en ningún test de este archivo, se escribe un costo (paso 3b)
  expect(escrituras('compras_precios')).toEqual([])
  expect(escrituras('compras_precios_historial')).toEqual([])
  delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
})

describe('confirmarImportacion: permisos y validación', () => {
  it('pide permiso operar; sin permiso no lee ni escribe', async () => {
    requierePermiso.mockRejectedValue(new Error('x'))
    const r = await confirmarImportacion({ ...cuerpo(), decisiones: [], huellaVista: 'x' })
    expect(r).toEqual({ error: 'No tenés permiso para importar listas de proveedores' })
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'importar', 'operar')
    expect(sb().llamadas).toHaveLength(0)
  })

  it('decisiones inválidas (cantidad negativa): error y no consulta', async () => {
    const r = await confirmarImportacion({ ...cuerpo(), decisiones: [{ fila: 2, cantidad: -3 }], huellaVista: 'x' })
    expect(r).toHaveProperty('error')
    expect(sb().llamadas).toHaveLength(0)
  })
})

describe('confirmarImportacion: el servidor recalcula y no confía en el navegador', () => {
  it('ignora la vista, los productos y los precios que mande el navegador: usa su propio cálculo', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const r = await confirmarImportacion({
      ...c,
      huellaVista: huellaVista(pv.vista.filas),
      decisiones: [{ ...d(2, { cantidad: 1 }), productoId: 'p-trucho', costoPesos: 1 }],
      // Una vista "manipulada": la fila 2 cruzada con otro producto y otro precio
      vista: { filas: [{ fila: 2, estado: 'sin_cambios', cruce: { nivel: 'seguro', productoId: 'p-trucho' }, precio: { costoPesos: 1 } }] },
    })
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_equivalencias').some(e => e.producto_id === 'p-trucho')).toBe(false)
    const f2 = filasDe('compras_importacion_filas').find(f => f.fila_numero === 2)!
    expect(f2).toMatchObject({ precio_original: 3500, costo_pesos: 3500, resultado: 'nuevo' })
    expect(f2.producto_id).toBe(filasDe('compras_productos')[0].id)
    expect(filasDe('compras_productos')).toHaveLength(1)
  })

  it('I3: un sí/no sobre OTRO sugerido que el que calcula el servidor: no escribe nada y pide actualizar la vista', async () => {
    sb().db.compras_productos = [{ id: 'p-cab', codigo: 'CAB-1', nombre: 'Cable USB-C', plataforma: 'gocelular', categoria: 'Cables' }]
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const conSugerido = pv.vista.filas.find(f => f.cruce.sugeridoId)
    if (!conSugerido) throw new Error('la lista de prueba no tiene un sugerido')
    const base = { ...c, archivoNombre: 'lista.xlsx', perfilId: null, huellaVista: huellaVista(pv.vista.filas) }
    const otro = await confirmarImportacion({ ...base, decisiones: [d(conSugerido.fila, { cantidad: 1, cruce: 'confirmar', sugeridoId: 'p-otro' })] })
    expect(otro).toMatchObject({ vistaCambio: true })
    const sinSugerido = pv.vista.filas.find(f => !f.cruce.sugeridoId)!
    expect(await confirmarImportacion({ ...base, decisiones: [d(sinSugerido.fila, { cruce: 'rechazar', sugeridoId: 'p-cab' })] })).toMatchObject({ vistaCambio: true })
    expect(escrituras()).toEqual([])
    const bien = await confirmarImportacion({ ...base, decisiones: [d(conSugerido.fila, { cantidad: 1, cruce: 'confirmar', sugeridoId: conSugerido.cruce.sugeridoId })] })
    expect(bien).toMatchObject({ ok: true })
  })

  it('si la vista recalculada no es la que vio el usuario: no escribe nada y pide actualizarla', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const vieja = huellaVista(pv.vista.filas)
    // Entre la vista previa y Confirmar, alguien da de alta el cable a mano
    sb().db.compras_productos = [{ id: 'p-manual', codigo: 'CAB-1', nombre: 'Cable USB-C', plataforma: 'gocelular', categoria: 'Accesorios' }]
    const r = await confirmarImportacion({ ...c, decisiones: [d(2, { cantidad: 1 })], huellaVista: vieja })
    expect(r).toMatchObject({ vistaCambio: true })
    expect('error' in r && r.error).toMatch(/Actualizá la vista previa/)
    expect(escrituras()).toEqual([])
  })

  it('con bloqueos (fila elegida con error): no escribe nada y devuelve los motivos', async () => {
    const r = await confirmar([d(7, { cantidad: 1 })], { filas: [...LISTA, cruda(7, 'PH-LV8', 'Lavarropas Philco 8kg', null)] })
    expect(r).toMatchObject({ error: 'Todavía no se puede confirmar' })
    expect('bloqueos' in r && r.bloqueos?.[0]).toMatch(/^Fila 7: tiene un error \(Precio vacío\)/)
    expect(escrituras()).toEqual([])
  })
})

describe('confirmarImportacion: qué escribe', () => {
  it('registra toda la lista, crea solo lo que se compra y deja la importación aplicada', async () => {
    const r = await confirmar([d(2, { cantidad: 10 }), d(3, { tildada: true })])
    expect(r).toMatchObject({ ok: true, repetida: false })
    if (!('ok' in r)) return
    // Toda la lista en compras_importacion_filas
    expect(filasDe('compras_importacion_filas').map(f => f.fila_numero).sort()).toEqual([2, 3, 4, 5, 6])
    // Solo lo elegido en compras_productos, con la forma del alta manual
    const prods = filasDe('compras_productos')
    expect(prods.map(p => p.codigo).sort()).toEqual(['CAB-1', 'FUN-1'])
    expect(prods.find(p => p.codigo === 'CAB-1')).toMatchObject({ nombre: 'Cable USB-C 1m', plataforma: 'gocelular', ean: null })
    expect(Object.keys(prods[0]).sort()).toEqual(['categoria', 'codigo', 'created_at', 'ean', 'id', 'nombre', 'plataforma'])
    // Extra, equivalencias y altas de esos dos
    expect(filasDe('compras_producto_extra')).toHaveLength(2)
    expect(filasDe('compras_equivalencias').map(e => e.clave_proveedor).sort()).toEqual(['CAB1', 'FUN1'])
    const altas = filasDe('compras_altas')
    expect(altas.map(a => `${a.plataforma}|${a.sku}|${a.producto_id ? 'con producto' : 'sin producto'}`).sort()).toEqual([
      'gocelular|CAB-1|con producto', 'gocelular|FUN-1|con producto',
    ])
    // Cabecera
    const [imp] = filasDe('compras_importaciones')
    expect(imp).toMatchObject({ id: r.importacionId, proveedor_id: PROV, estado: 'aplicada', usuario: 'compras@x.com', archivo_nombre: 'lista.xlsx', moneda: 'ARS' })
    expect(imp.aplicada_at).toBeTruthy()
    expect(imp.contadores).toMatchObject({ filas: 5, elegidas: 2, unidades: 10, productos_nuevos: 2, altas_pendientes: 0 })
    expect(r.productosCreados.map(p => p.sku).sort()).toEqual(['CAB-1', 'FUN-1'])
  })

  it('GoMarket comprado se crea en 360 con su alta ligada (cambio del 12/12/2026); el kit sigue sin producto', async () => {
    const r = await confirmar([d(4, { cantidad: 2 }), d(5, { cantidad: 3 })])
    expect(r).toMatchObject({ ok: true })
    if (!('ok' in r)) return
    const prods = filasDe('compras_productos')
    expect(prods).toHaveLength(1)
    expect(prods[0]).toMatchObject({ codigo: 'PH-HL300', nombre: 'Heladera Philco 300L', plataforma: 'gomarket', categoria: 'Línea blanca', ean: null })
    expect(Object.keys(prods[0]).sort()).toEqual(['categoria', 'codigo', 'created_at', 'ean', 'id', 'nombre', 'plataforma'])
    expect(filasDe('compras_producto_extra')).toEqual([expect.objectContaining({ producto_id: prods[0].id, grupo: null, clave_modelo: null })])
    expect(filasDe('compras_equivalencias').map(e => [e.clave_proveedor, e.producto_id])).toEqual([['PHHL300', prods[0].id]])
    const altas = filasDe('compras_altas')
    expect(altas.map(a => [a.plataforma, a.sku, a.producto_id, a.estado])).toEqual(
      expect.arrayContaining([['gomarket', 'PH-HL300', prods[0].id, 'pendiente'], ['gocelular', 'KS-MOTO-G06', null, 'pendiente']]),
    )
    expect(altas).toHaveLength(2)
    expect((altas.find(a => a.sku === 'PH-HL300')!.datos as Record<string, unknown>)).toMatchObject({ tipo: 'gomarket', categoria: 'Línea blanca', categoria_id: '13', proveedor_nombre: 'SYNA' })
    expect((altas.find(a => a.sku === 'KS-MOTO-G06')!.datos as Record<string, unknown>).tipo).toBe('kit')
    expect(filasDe('compras_importacion_filas').find(f => f.fila_numero === 4)!.producto_id).toBe(prods[0].id)
    // Aviso, no freno: quedan pendientes de crear en GoMarket
    expect(r.productosCreados).toEqual([{ sku: 'PH-HL300', nombre: 'Heladera Philco 300L', plataforma: 'gomarket' }])
    expect(r.pendientesGomarket).toEqual([{ sku: 'PH-HL300', nombre: 'Heladera Philco 300L' }])
    expect(r.avisos).toContain('1 producto de GoMarket quedó creado en 360 y pendiente de crear en GoMarket: ya se puede pedir; el informe de la compra a GoMarket espera a que exista allá.')
    expect(r.contadores).toMatchObject({ productos_nuevos: 1, pendientes_gomarket: 1, altas_pendientes: 2 })
  })

  it('M2: un kit que otra importación dio de alta al mismo tiempo no se cuenta como creado: se avisa', async () => {
    const cli = sb().cliente as { from: (t: string) => Record<string, unknown> }
    const original = cli.from
    cli.from = (t: string) => {
      const b = original(t)
      if (t === 'compras_altas') {
        const up = b.upsert as (p: unknown, o: unknown) => unknown
        b.upsert = (p: unknown, o: unknown) => {
          const kit = (Array.isArray(p) ? p : [p]).find((x: { datos?: { tipo?: string } }) => x.datos?.tipo === 'kit') as { sku: string } | undefined
          if (kit && !filasDe('compras_altas').some(a => a.sku === kit.sku)) {
            sb().db.compras_altas.push({ id: 'a-ajena', plataforma: 'gocelular', sku: kit.sku, importacion_id: null, estado: 'pendiente', producto_id: null })
          }
          return up(p, o)
        }
      }
      return b
    }
    let r: Awaited<ReturnType<typeof confirmar>>
    try {
      r = await confirmar([d(2, { cantidad: 1 }), d(5, { cantidad: 3 })])
    } finally {
      cli.from = original
    }
    expect(r).toMatchObject({ ok: true })
    if (!('ok' in r)) return
    expect(r.altasPendientes).toEqual([])
    expect(r.avisos).toContain('KS-MOTO-G06 ya lo estaba dando de alta otra importación: queda esa alta pendiente.')
    expect(r.contadores).toMatchObject({ altas_pendientes: 0, altas_ya_pendientes: 1, productos_nuevos: 1 })
    expect(filasDe('compras_importaciones')[0].contadores).toMatchObject({ altas_pendientes: 0, altas_ya_pendientes: 1 })
    expect(filasDe('compras_altas').filter(a => a.sku === 'KS-MOTO-G06')).toEqual([expect.objectContaining({ id: 'a-ajena', importacion_id: null })])
  })

  it('GoMarket no comprado: no crea producto ni alta', async () => {
    const r = await confirmar([d(2, { cantidad: 1 })])
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_productos').map(p => p.codigo)).toEqual(['CAB-1'])
    expect(filasDe('compras_altas').map(a => a.sku)).toEqual(['CAB-1'])
  })
})

describe('listas grandes (revisión I4)', () => {
  const cables = (n: number) => Array.from({ length: n }, (_, i) => cruda(i + 2, `CB-${i + 1}`, `Cable USB-C modelo ${i + 1}`, 3000 + i))
  const todas = (n: number) => Array.from({ length: n }, (_, i) => d(i + 2, { cantidad: 1 }))

  it('N productos nuevos: el extra y el ligado de altas van en tandas (no 2 viajes por producto)', async () => {
    const n = 30
    const r = await confirmar(todas(n), { filas: cables(n) })
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_productos')).toHaveLength(n)
    expect(filasDe('compras_producto_extra')).toHaveLength(n)
    expect(filasDe('compras_altas').every(a => a.producto_id)).toBe(true)
    expect(escrituras('compras_producto_extra')).toHaveLength(1)
    // candado + ligar
    expect(escrituras('compras_altas').length).toBeLessThanOrEqual(2)
    // Paso 5a: la nota (7c) suma unas 11 consultas fijas, no por producto
    expect(sb().llamadas.filter(l => !l.tabla.startsWith('compras_nota')).length).toBeLessThan(40)
    expect(sb().llamadas.filter(l => l.tabla.startsWith('compras_nota')).length).toBeLessThan(15)
  })

  it('ningún .in() manda la lista entera de SKU (tandas): con 250 productos nuevos, de a 100 como máximo', async () => {
    const n = 250
    const r = await confirmar(todas(n), { filas: cables(n) })
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_productos')).toHaveLength(n)
    expect(Math.max(...sb().llamadas.map(l => l.inMax ?? 0))).toBeLessThanOrEqual(100)
    expect(filasDe('compras_altas').filter(a => a.producto_id)).toHaveLength(n)
  })

  it('si otro producto toma la misma clave de modelo en el medio: ese queda sin clave y se avisa; el resto del lote se guarda', async () => {
    const filas = [cruda(2, null, 'Samsung Galaxy A36 5G 8/256GB Negro', 500000), cruda(3, 'CB-1', 'Cable USB-C 1m', 3000)]
    const cli = sb().cliente as { from: (t: string) => Record<string, unknown> }
    const original = cli.from
    let hecho = false
    cli.from = (t: string) => {
      const b = original(t)
      if (t === 'compras_producto_extra') {
        const up = b.upsert as (p: unknown, o: unknown) => unknown
        b.upsert = (p: unknown, o: unknown) => {
          const conClave = (Array.isArray(p) ? p : [p]).find((x: Record<string, unknown>) => x.clave_modelo)
          if (conClave && !hecho) {
            hecho = true
            sb().db.compras_producto_extra.push({ producto_id: 'p-ajeno', clave_modelo: conClave.clave_modelo })
          }
          return up(p, o)
        }
      }
      return b
    }
    try {
      const r = await confirmar([d(2, { cantidad: 1 }), d(3, { cantidad: 1 })], { filas })
      expect(hecho).toBe(true)
      expect(r).toMatchObject({ ok: true, avisos: [expect.stringMatching(/parece el mismo que otro producto/)] })
    } finally {
      cli.from = original
    }
    const extra = filasDe('compras_producto_extra').filter(x => x.producto_id !== 'p-ajeno')
    expect(extra).toHaveLength(2)
    expect(extra.find(x => x.grupo === 'Celulares')).toMatchObject({ clave_modelo: null })
  })
})

describe('confirmarImportacion: idempotencia', () => {
  it('doble confirmación (seguida): la segunda no escribe nada y devuelve la primera', async () => {
    const dec = [d(2, { cantidad: 1 }), d(4, { cantidad: 1 })]
    const r1 = await confirmar(dec)
    const antes = escrituras().length
    // Lo que ve el navegador después de la primera: la fila 2 ya cruza con el producto creado
    const r2 = await confirmarImportacion({ ...cuerpo(), archivoNombre: 'lista.xlsx', perfilId: null, decisiones: dec, huellaVista: 'cualquiera' })
    expect(r2).toMatchObject({ ok: true, repetida: true })
    if (!('ok' in r1) || !('ok' in r2)) return
    expect(r2.importacionId).toBe(r1.importacionId)
    expect(escrituras().length).toBe(antes)
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_productos')).toHaveLength(2)
    expect(filasDe('compras_altas')).toHaveLength(2)
  })

  it('doble clic (las dos a la vez): una sola importación, un solo producto, una sola alta por SKU', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const input = { ...c, archivoNombre: 'lista.xlsx', perfilId: null, decisiones: [d(2, { cantidad: 1 }), d(4, { cantidad: 1 })], huellaVista: huellaVista(pv.vista.filas) }
    const [a, b] = await Promise.all([confirmarImportacion(input), confirmarImportacion(input)])
    expect(a).toMatchObject({ ok: true })
    expect(b).toMatchObject({ ok: true })
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    expect(filasDe('compras_productos')).toHaveLength(2)
    expect(filasDe('compras_altas')).toHaveLength(2)
    expect(filasDe('compras_importacion_filas')).toHaveLength(5)
  })

  it('reimportar la misma lista con otra compra: importación nueva; lo ya creado cruza y no se duplica', async () => {
    const r1 = await confirmar([d(2, { cantidad: 1 })])
    const r2 = await confirmar([d(2, { cantidad: 5 }), d(6, { cantidad: 1 })])
    expect(r2).toMatchObject({ ok: true, repetida: false })
    if (!('ok' in r1) || !('ok' in r2)) return
    expect(r2.importacionId).not.toBe(r1.importacionId)
    expect(filasDe('compras_importaciones')).toHaveLength(2)
    expect(filasDe('compras_productos').map(p => p.codigo).sort()).toEqual(['CAB-1', 'CAR-1'])
  })
})

describe('confirmarImportacion: falla a mitad de camino', () => {
  it('falla al crear los productos: la importación queda sin terminar; el reintento la completa sin duplicar', async () => {
    const dec = [d(2, { cantidad: 1 }), d(4, { cantidad: 1 })]
    sb().fallarUnaVez('compras_productos', 'upsert')
    const r1 = await confirmar(dec)
    expect(r1).toMatchObject({ error: expect.stringMatching(/quedó sin terminar/) })
    const [imp] = filasDe('compras_importaciones')
    expect(imp.estado).toBe('previsualizada')
    expect(filasDe('compras_productos')).toEqual([])
    // Visible en el historial como sin terminar
    const h = await getHistorialImportaciones(PROV)
    expect('importaciones' in h && h.importaciones[0]).toMatchObject({ id: imp.id, estado: 'previsualizada' })

    const r2 = await confirmar(dec)
    expect(r2).toMatchObject({ ok: true, importacionId: imp.id })
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    expect(filasDe('compras_productos')).toHaveLength(2)
    expect(filasDe('compras_altas')).toHaveLength(2)
  })

  it('falla al registrar las filas (último paso antes de aplicar): el reintento termina la misma importación', async () => {
    const dec = [d(4, { cantidad: 1 })]
    sb().fallarUnaVez('compras_importacion_filas', 'upsert')
    expect(await confirmar(dec)).toHaveProperty('error')
    expect(filasDe('compras_importaciones')[0].estado).toBe('previsualizada')
    expect(filasDe('compras_altas')).toHaveLength(1)
    const r = await confirmar(dec)
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_altas')).toHaveLength(1)
    expect(filasDe('compras_importacion_filas')).toHaveLength(5)
  })

  it('falla al ligar el alta con el producto: el reintento reusa el producto creado (no crea otro)', async () => {
    const dec = [d(2, { cantidad: 1 })]
    // El ligado es el upsert de compras_altas que lleva producto_id
    sb().fallarUnaVez('compras_altas', 'upsert', undefined, p => (p as Record<string, unknown>[]).some(x => x.producto_id))
    expect(await confirmar(dec)).toHaveProperty('error')
    expect(filasDe('compras_productos')).toHaveLength(1)
    // El producto ya existe: la vista previa nueva lo muestra («¿es este?») y el usuario confirma de nuevo
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const f2 = pv.vista.filas.find(f => f.fila === 2)!
    const dec2 = f2.cruce.sugeridoId ? [d(2, { cantidad: 1, cruce: 'confirmar', sugeridoId: f2.cruce.sugeridoId })] : dec
    const r = await confirmarImportacion({ ...c, archivoNombre: 'lista.xlsx', perfilId: null, decisiones: dec2, huellaVista: huellaVista(pv.vista.filas) })
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_productos')).toHaveLength(1)
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    expect(filasDe('compras_equivalencias').map(e => e.producto_id)).toEqual([filasDe('compras_productos')[0].id])
    // Y el alta quedó ligada a ese producto
    expect(filasDe('compras_altas')[0]).toMatchObject({ sku: 'CAB-1', producto_id: filasDe('compras_productos')[0].id })
  })

  it('falla al aplicar (cambio de estado): todo escrito, queda sin terminar y el reintento solo lo aplica', async () => {
    const dec = [d(2, { cantidad: 1 })]
    sb().fallarUnaVez('compras_importaciones', 'update')
    expect(await confirmar(dec)).toHaveProperty('error')
    expect(filasDe('compras_importaciones')[0].estado).toBe('previsualizada')
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const r = await confirmarImportacion({ ...c, archivoNombre: 'lista.xlsx', perfilId: null, decisiones: dec, huellaVista: huellaVista(pv.vista.filas) })
    expect(r).toMatchObject({ ok: true })
    expect(filasDe('compras_productos')).toHaveLength(1)
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
  })
})

describe('a medias con decisiones distintas (revisión C1, I1, I2)', () => {
  it("C1 A': falla tras crear el producto con SKU editado; la vista nueva no ofrece «¿es este?» hacia el propio producto; reintentar con otro SKU no escribe nada; con las mismas decisiones se termina", async () => {
    sb().fallarUnaVez('compras_equivalencias', 'upsert')
    expect(await confirmar([d(2, { cantidad: 1, sku: 'MI-CABLE' })])).toHaveProperty('error')
    expect(filasDe('compras_productos').map(p => p.codigo)).toEqual(['MI-CABLE'])
    const pv = await previsualizarLista(cuerpo())
    if ('error' in pv) throw new Error(pv.error)
    expect(pv.vista.filas.find(f => f.fila === 2)!.cruce.nivel).toBe('nuevo')
    expect(pv.codigosCatalogo).not.toContain('MICABLE')
    const antes = escrituras().length
    const r2 = await confirmar([d(2, { cantidad: 1, sku: 'OTRO-CABLE' })])
    expect(r2).toMatchObject({ error: expect.stringMatching(/quedó sin terminar y ya dio de alta MI-CABLE/) })
    expect('aMedias' in r2 && r2.aMedias?.decisiones).toEqual([d(2, { cantidad: 1, sku: 'MI-CABLE', sugeridoId: null })])
    expect(escrituras().length).toBe(antes)
    const r3 = await confirmar([d(2, { cantidad: 1, sku: 'MI-CABLE' })])
    expect(r3).toMatchObject({ ok: true, repetida: false })
    expect(filasDe('compras_productos').map(p => p.codigo)).toEqual(['MI-CABLE'])
    expect(filasDe('compras_altas').map(a => [a.sku, a.producto_id])).toEqual([['MI-CABLE', filasDe('compras_productos')[0].id]])
    expect(filasDe('compras_importaciones').map(i => i.estado)).toEqual(['aplicada'])
    expect(filasDe('compras_importacion_filas').find(f => f.fila_numero === 2)!.producto_id).toBe(filasDe('compras_productos')[0].id)
  })

  it("C1 B': el reintento ya no elige la fila del producto creado: no escribe nada (no deja un producto huérfano)", async () => {
    sb().fallarUnaVez('compras_equivalencias', 'upsert')
    await confirmar([d(2, { cantidad: 1, sku: 'MI-CABLE' }), d(6, { cantidad: 1 })])
    const antes = escrituras().length
    const r = await confirmar([d(6, { cantidad: 1 })])
    expect(r).toMatchObject({ error: expect.stringMatching(/ya dio de alta/) })
    expect(escrituras().length).toBe(antes)
    expect(filasDe('compras_importaciones').map(i => i.estado)).toEqual(['previsualizada'])
  })

  it('I2: reintento con otra cantidad sobre una a medias no crea otra importación; repetirlo tampoco; con las mismas decisiones se termina y el doble clic es repetida', async () => {
    sb().fallarUnaVez('compras_importacion_filas', 'upsert')
    await confirmar([d(4, { cantidad: 1 })])
    expect(await confirmar([d(4, { cantidad: 2 })])).toHaveProperty('error')
    expect(await confirmar([d(4, { cantidad: 2 })])).toHaveProperty('error')
    expect(filasDe('compras_importaciones')).toHaveLength(1)
    expect(await confirmar([d(4, { cantidad: 1 })])).toMatchObject({ ok: true, repetida: false })
    expect(await confirmar([d(4, { cantidad: 1 })])).toMatchObject({ ok: true, repetida: true })
    expect(filasDe('compras_importaciones').map(i => i.estado)).toEqual(['aplicada'])
    expect(filasDe('compras_importacion_filas')).toHaveLength(5)
  })

  it('una a medias que no llegó a dar de alta nada no frena: la confirmación con otras decisiones es otra importación', async () => {
    sb().fallarUnaVez('compras_altas', 'upsert')
    expect(await confirmar([d(2, { cantidad: 1 })])).toHaveProperty('error')
    expect(await confirmar([d(6, { cantidad: 1 })])).toMatchObject({ ok: true, repetida: false })
    expect(filasDe('compras_importaciones').map(i => i.estado).sort()).toEqual(['aplicada', 'previsualizada'])
    expect(filasDe('compras_productos').map(p => p.codigo)).toEqual(['CAR-1'])
  })

  it('I1: dos pestañas, misma lista, decisiones distintas, B llega con A escribiendo: dos importaciones separadas, ninguna "repetida", filas sin mezclar', async () => {
    const c = cuerpo()
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const h = huellaVista(pv.vista.filas)
    let liberar: () => void = () => {}
    const compuerta = new Promise<void>(r => { liberar = r })
    let frenadas = 0
    const cli = sb().cliente as { from: (t: string) => Record<string, unknown> }
    const original = cli.from
    cli.from = (t: string) => {
      const b = original(t)
      if (t === 'compras_altas') {
        const up = b.upsert as (...a: unknown[]) => Record<string, unknown>
        b.upsert = (...a: unknown[]) => {
          const r = up(...a)
          const th = r.then as (ok: unknown, ko: unknown) => unknown
          frenadas++
          if (frenadas >= 2) liberar()
          r.then = (ok: unknown, ko: unknown) => compuerta.then(() => th(ok, ko))
          return r
        }
      }
      return b
    }
    try {
      const pA = confirmarImportacion({ ...c, decisiones: [d(2, { cantidad: 1 })], huellaVista: h })
      while (!filasDe('compras_importaciones').length) await new Promise(r => setTimeout(r, 0))
      const pB = confirmarImportacion({ ...c, decisiones: [d(6, { cantidad: 1 })], huellaVista: h })
      const [a, b] = await Promise.all([pA, pB])
      expect(a).toMatchObject({ ok: true, repetida: false })
      expect(b).toMatchObject({ ok: true, repetida: false })
    } finally {
      cli.from = original
    }
    const imps = filasDe('compras_importaciones')
    expect(imps.map(i => i.estado)).toEqual(['aplicada', 'aplicada'])
    for (const i of imps) {
      expect((i.contadores as Record<string, number>).elegidas).toBe(1)
      const conProducto = filasDe('compras_importacion_filas').filter(f => f.importacion_id === i.id && f.producto_id).map(f => f.fila_numero)
      expect(conProducto).toHaveLength(1)
    }
    expect(filasDe('compras_productos').map(p => p.codigo).sort()).toEqual(['CAB-1', 'CAR-1'])
  })
})

describe('confirmarImportacion: nota de pedido (paso 5a)', () => {
  const todasLasNotas = () => ['compras_notas', 'compras_nota_items', 'compras_nota_eventos'].flatMap(t => filasDe(t))
  const cantidadesNota = () => Object.fromEntries(filasDe('compras_nota_items').map(i => [i.codigo, i.cantidad]))
  /** Como una importación aplicada antes de que existiera la nota: sin tablas de nota y sin la marca nota_ok */
  const sinNota = () => {
    for (const t of ['compras_notas', 'compras_nota_items', 'compras_nota_eventos']) sb().db[t] = []
    for (const i of filasDe('compras_importaciones')) {
      const { nota_ok: _n, ...resto } = i.contadores as Record<string, unknown>
      i.contadores = resto
    }
  }

  it('con cantidades: devuelve la nota con los ítems y deja la importación aplicada', async () => {
    const r = await confirmar([d(2, { cantidad: 10 }), d(4, { cantidad: 2 }), d(5, { cantidad: 3 }), d(3, { tildada: true })])
    expect(r).toMatchObject({ ok: true, repetida: false })
    if (!('ok' in r)) return
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    const notas = filasDe('compras_notas')
    expect(notas.map(n => [n.plataforma, n.estado, n.proveedor_id]).sort()).toEqual([['gocelular', 'abierta', PROV], ['gomarket', 'abierta', PROV]])
    const gc = notas.find(n => n.plataforma === 'gocelular')!
    const gm = notas.find(n => n.plataforma === 'gomarket')!
    // El cable (producto nuevo) y el kit (alta pendiente, sin producto) van a GoCelular; la heladera a GoMarket
    expect(r.nota?.notas.map(n => [n.plataforma, n.items, n.unidades]).sort()).toEqual([['gocelular', 2, 13], ['gomarket', 1, 2]])
    const items = filasDe('compras_nota_items')
    const cable = filasDe('compras_productos').find(p => p.codigo === 'CAB-1')!
    expect(items.find(i => i.codigo === 'CAB-1')).toMatchObject({ nota_id: gc.id, producto_id: cable.id, cantidad: 10, precio: 3500, importacion_id: r.importacionId, fila_numero: 2 })
    expect(items.find(i => i.codigo === 'KS-MOTO-G06')).toMatchObject({ nota_id: gc.id, producto_id: null, cantidad: 3, nombre: 'Kit de Seguridad Moto G06' })
    expect(items.find(i => i.codigo === 'PH-HL300')).toMatchObject({ nota_id: gm.id, cantidad: 2, precio: 650000 })
    // La fila tildada sin cantidad no va a la nota
    expect(items.some(i => i.codigo === 'FUN-1')).toBe(false)
    expect(filasDe('compras_nota_eventos')).toHaveLength(3)
    // Los eventos llevan la huella de la lista que se guarda en la importación
    const huella = filasDe('compras_importaciones')[0].archivo_huella
    expect(filasDe('compras_nota_eventos').every(e => (e.detalle as Record<string, unknown>).huella_lista === huella)).toBe(true)
  })

  it('la nota se escribe DESPUÉS de aplicar: si falla, la importación queda aplicada, sin nota y con aviso; la «repetida» la completa', async () => {
    const dec = [d(4, { cantidad: 2 })]
    sb().fallarUnaVez('compras_nota_eventos', 'upsert')
    const r1 = await confirmar(dec)
    expect(r1).toMatchObject({ ok: true, repetida: false, nota: null })
    if (!('ok' in r1)) return
    expect(r1.avisos).toContain('No se pudieron sumar las cantidades a la nota: volvé a confirmar.')
    expect(filasDe('compras_importaciones')[0].estado).toBe('aplicada')
    const r2 = await confirmar(dec)
    expect(r2).toMatchObject({ ok: true, repetida: true })
    expect(filasDe('compras_notas')).toHaveLength(1)
    expect(filasDe('compras_nota_items').map(i => i.cantidad)).toEqual([2])
  })

  it('C1: una confirmación que falla al aplicar no deja nada en la nota; la corregida (otra cantidad) queda sola (6, no 5 + 6)', async () => {
    // El producto ya está en el catálogo (lo dio de alta una confirmación anterior, sin cantidad):
    // así el intento que falla no deja altas propias y nada frena a la confirmación corregida
    expect(await confirmar([d(4, { tildada: true })])).toMatchObject({ ok: true, nota: null })
    sb().fallarUnaVez('compras_importaciones', 'update')
    expect(await confirmar([d(4, { cantidad: 5 })])).toHaveProperty('error')
    expect(filasDe('compras_importaciones').map(i => i.estado)).toEqual(['aplicada', 'previsualizada'])
    expect(todasLasNotas()).toEqual([])
    // El usuario corrige a 6: es otra importación (otras decisiones) de la misma lista
    const r = await confirmar([d(4, { cantidad: 6 })])
    expect(r).toMatchObject({ ok: true, repetida: false })
    expect(cantidadesNota()).toEqual({ 'PH-HL300': 6 })
  })

  it('C1 bis: la misma lista ya aplicada con 5 y reconfirmada con 6: queda 6', async () => {
    await confirmar([d(4, { cantidad: 5 })])
    expect(await confirmar([d(4, { cantidad: 6 })])).toMatchObject({ ok: true, repetida: false })
    expect(filasDe('compras_importaciones')).toHaveLength(2)
    expect(cantidadesNota()).toEqual({ 'PH-HL300': 6 })
  })

  it('la misma lista reconfirmada sin la cantidad de una fila: esa fila sale de la nota y se avisa', async () => {
    await confirmar([d(2, { cantidad: 10 }), d(4, { cantidad: 2 })])
    const r = await confirmar([d(2, { cantidad: 10 })])
    expect(r).toMatchObject({ ok: true, repetida: false })
    if (!('ok' in r)) return
    expect(cantidadesNota()).toEqual({ 'CAB-1': 10, 'PH-HL300': 0 })
    expect(r.avisos).toContain('Se quitó de la nota 1 ítem de esta misma lista que ahora no tiene cantidad.')
  })

  it('I1: la misma lista ya aplicada, reconfirmada con una tilde más: las cantidades no se suman otra vez', async () => {
    await confirmar([d(2, { cantidad: 10 }), d(4, { cantidad: 2 })])
    const r = await confirmar([d(2, { cantidad: 10 }), d(4, { cantidad: 2 }), d(6, { tildada: true })])
    expect(r).toMatchObject({ ok: true, repetida: false })
    expect(cantidadesNota()).toEqual({ 'CAB-1': 10, 'PH-HL300': 2 })
  })

  it('«repetida» (BGH: aplicada antes de que existiera la nota): la completa una sola vez; la tercera no cambia nada', async () => {
    const dec = [d(2, { cantidad: 50 }), d(4, { cantidad: 100 }), d(6, { cantidad: 20 })]
    const r1 = await confirmar(dec)
    expect(r1).toMatchObject({ ok: true })
    // Como quedó la importación de BGH: aplicada, sin nota
    sinNota()
    const r2 = await confirmar(dec)
    expect(r2).toMatchObject({ ok: true, repetida: true })
    if (!('ok' in r2)) return
    expect(r2.nota?.notas.map(n => [n.plataforma, n.items, n.unidades]).sort()).toEqual([['gocelular', 2, 70], ['gomarket', 1, 100]])
    expect(filasDe('compras_nota_items').map(i => i.cantidad).sort((a, b) => Number(a) - Number(b))).toEqual([20, 50, 100])
    const antes = escrituras().length
    const r3 = await confirmar(dec)
    expect(r3).toMatchObject({ ok: true, repetida: true })
    expect(escrituras().length).toBe(antes)
    expect(filasDe('compras_nota_items').map(i => i.cantidad).sort((a, b) => Number(a) - Number(b))).toEqual([20, 50, 100])
    expect(filasDe('compras_nota_eventos')).toHaveLength(3)
    expect(filasDe('compras_importaciones')).toHaveLength(1)
  })

  it('«repetida» con la nota que falla: devuelve igual la repetida, sin nota y con aviso', async () => {
    const dec = [d(4, { cantidad: 2 })]
    await confirmar(dec)
    sinNota()
    sb().fallarUnaVez('compras_notas', 'insert')
    const r = await confirmar(dec)
    expect(r).toMatchObject({ ok: true, repetida: true, nota: null })
    if (!('ok' in r)) return
    expect(r.avisos).toContain('No se pudieron sumar las cantidades a la nota: volvé a confirmar.')
    const r2 = await confirmar(dec)
    expect(r2).toMatchObject({ ok: true, repetida: true, avisos: [] })
    expect(filasDe('compras_nota_items').map(i => i.cantidad)).toEqual([2])
  })

  it('M4: «repetida» sin ninguna cantidad no valida ni toca nada (aunque las decisiones guardadas ya no validen): sin aviso', async () => {
    const dec = [d(2, { tildada: true })]
    await confirmar(dec)
    // Decisiones guardadas que hoy no pasan la validación (p. ej. una categoría que ya no existe)
    const imp = filasDe('compras_importaciones')[0]
    imp.contadores = { ...(imp.contadores as object), decisiones: [{ ...d(2, { tildada: true }), categoria: 'Categoría vieja' }] }
    const antes = sb().llamadas.length
    const r = await confirmar(dec)
    expect(r).toMatchObject({ ok: true, repetida: true, nota: null, avisos: [] })
    expect(sb().llamadas.slice(antes).filter(l => l.tabla.startsWith('compras_nota'))).toEqual([])
  })

  it('revisión 13/12 (1): con la nota ya enviada, la «repetida» no vuelve a poner la lista en una nota nueva', async () => {
    const dec = [d(4, { cantidad: 50 })]
    await confirmar(dec)
    expect(filasDe('compras_importaciones')[0].contadores).toMatchObject({ nota_ok: true })
    filasDe('compras_notas')[0].estado = 'enviada'
    const antes = escrituras().length
    expect(await confirmar(dec)).toMatchObject({ ok: true, repetida: true, nota: null, avisos: [] })
    expect(escrituras().length).toBe(antes)
    expect(filasDe('compras_notas')).toHaveLength(1)
  })

  it('revisión 13/12 (2): confirmación sin cantidades cuya nota falla: la «repetida» termina de quitar lo que la lista había dejado', async () => {
    await confirmar([d(4, { cantidad: 50 })])
    sb().fallarUnaVez('compras_nota_eventos', 'upsert')
    const sin = [d(4, { tildada: true })]
    const r1 = await confirmar(sin)
    expect(r1).toMatchObject({ ok: true, repetida: false, nota: null })
    expect(cantidadesNota()).toEqual({ 'PH-HL300': 50 })
    const r2 = await confirmar(sin)
    expect(r2).toMatchObject({ ok: true, repetida: true })
    expect(cantidadesNota()).toEqual({ 'PH-HL300': 0 })
    if ('ok' in r2) expect(r2.avisos).toContain('Se quitó de la nota 1 ítem de esta misma lista que ahora no tiene cantidad.')
  })

  it('revisión 13/12 (3): la «repetida» de una confirmación vieja no pisa a una más nueva de la misma lista', async () => {
    await confirmar([d(4, { cantidad: 50 })])
    await confirmar([d(4, { cantidad: 80 })])
    // Aunque la vieja no tuviera la marca (aplicada antes del 5a), la nota es de la última
    const vieja = filasDe('compras_importaciones')[0]
    const { nota_ok: _n, ...resto } = vieja.contadores as Record<string, unknown>
    vieja.contadores = resto
    vieja.aplicada_at = '2026-01-01T00:00:00.000Z'
    expect(await confirmar([d(4, { cantidad: 50 })])).toMatchObject({ ok: true, repetida: true, nota: null, avisos: [] })
    expect(cantidadesNota()).toEqual({ 'PH-HL300': 80 })
  })

  it('sin cantidades: nota null y no se crea ninguna nota', async () => {
    const r = await confirmar([d(2, { tildada: true }), d(3, { cantidad: 0, tildada: true })])
    expect(r).toMatchObject({ ok: true, nota: null })
    expect(filasDe('compras_notas')).toEqual([])
    expect(escrituras('compras_nota_eventos')).toEqual([])
    // Y la repetida tampoco
    expect(await confirmar([d(2, { tildada: true }), d(3, { cantidad: 0, tildada: true })])).toMatchObject({ ok: true, repetida: true, nota: null })
    expect(filasDe('compras_notas')).toEqual([])
  })
})

describe('segunda lista del mismo proveedor', () => {
  it('se compara contra la primera en la moneda original (dólares), no contra el costo en pesos', async () => {
    const usd = { perfil: { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto', plataformaDefault: null } }
    const r1 = await confirmar([d(2, { cantidad: 1 })], { ...usd, cotizacion: 1000, filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 10), cruda(3, 'FUN-1', 'Funda silicona', 20)] })
    expect(r1).toMatchObject({ ok: true })
    const r2 = await previsualizarLista(cuerpo({ ...usd, cotizacion: 1200, filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 11), cruda(3, 'FUN-1', 'Funda silicona', 20)] }))
    if ('error' in r2) throw new Error(r2.error)
    const [cable, funda] = r2.vista.filas
    // El cable (comprado: cruza por la equivalencia) subió 10% en dólares
    expect(cable).toMatchObject({ comparadoContra: 'lista_anterior', precioAnterior: 10, variacionPct: 10, estado: 'cambiado' })
    expect(cable.cruce).toMatchObject({ nivel: 'seguro', productoId: filasDe('compras_productos')[0].id })
    // La funda (no comprada) se ve contra la lista anterior: mismo precio en dólares = sin cambios, aunque cambió el dólar
    expect(funda).toMatchObject({ comparadoContra: 'lista_anterior', precioAnterior: 20 })
    expect(funda.vistoEl).toBeTruthy()
    expect(funda.estado).not.toBe('cambiado')
  })
})

describe('vista previa de una lista ya importada', () => {
  it('avisa cuándo se importó (5.6) y si quedó una confirmación sin terminar', async () => {
    const antes = await previsualizarLista(cuerpo())
    expect(antes).toMatchObject({ yaImportada: null, sinTerminar: false })
    sb().fallarUnaVez('compras_importacion_filas', 'upsert')
    await confirmar([d(4, { cantidad: 1 })])
    expect(await previsualizarLista(cuerpo())).toMatchObject({ yaImportada: null, sinTerminar: true })
    await confirmar([d(4, { cantidad: 1 })])
    const r = await previsualizarLista(cuerpo())
    expect(r).toMatchObject({ sinTerminar: false })
    expect('yaImportada' in r && r.yaImportada).toBeTruthy()
    // Otra lista (un precio distinto): no avisa
    expect(await previsualizarLista(cuerpo({ filas: [cruda(2, 'CAB-1', 'Cable USB-C 1m', 3600)] }))).toMatchObject({ yaImportada: null })
  })
})

describe('historial y altas pendientes', () => {
  it('historial del proveedor (más reciente primero) y planilla de altas pendientes', async () => {
    await confirmar([d(4, { cantidad: 1 }), d(2, { cantidad: 1 })])
    const h = await getHistorialImportaciones(PROV)
    expect(h).toMatchObject({ importaciones: [{ estado: 'aplicada', usuario: 'compras@x.com', archivo_nombre: 'lista.xlsx' }] })
    const a = await getAltasPendientes()
    expect('altas' in a && a.altas.map(x => x.sku).sort()).toEqual(['CAB-1', 'PH-HL300'])
    expect(requierePermiso).toHaveBeenLastCalledWith('compras', 'importar', 'ver')
  })

  it('historial: proveedor inválido no consulta', async () => {
    expect(await getHistorialImportaciones('x')).toEqual({ error: 'Proveedor inválido' })
    expect(sb().llamadas).toHaveLength(0)
  })
})
