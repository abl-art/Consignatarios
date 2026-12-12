// Paso 3b, revisión independiente: los 7 escenarios del revisor
// (/home/cremi/revisor-3b/adversarial.test.ts) convertidos en tests de
// regresión que afirman el comportamiento CORRECTO.
//   C1: el freno de ±30% no se saltea en la lista siguiente (la base son las
//       filas sin error) y una fila frenada se aplica solo con «Aplicar igual».
//   I1: un producto cruzado sin costo de este proveedor recibe su primer costo;
//       transición: las importaciones con el flag apagado no cuentan como base.
//   I2: un cruce sugerido confirmado recibe su costo en la lista siguiente.
//   I3: un costo cargado a mano no se pisa sin freno (±30% contra el actual).
//   M1: dos pestañas a la vez → dos historiales con el mismo valor (anotado).
// El reloj avanza entre importaciones (M4: en la base falsa dos importaciones
// en el mismo milisegundo empatan en aplicada_at y esconden bugs de orden).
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
  getCategoriasGomarketConId: vi.fn(async () => []),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))
falso.actual = crearSupabaseFalso({ ...UNICAS_IMPORTAR, compras_precios: [['producto_id', 'proveedor_id']] })

import { confirmarImportacion, previsualizarLista, type ResultadoPrevisualizar } from '@/lib/actions/compras-import'
import { huellaVista, type DecisionFila } from '@/lib/compras-import/confirmacion'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const OTRO = '5f2c9a1e-0000-4000-8000-0000000000cc'
const sb = () => falso.actual
const filasDe = (t: string) => sb().db[t] ?? []
const precioDe = (pid: string) => filasDe('compras_precios').find(p => p.producto_id === pid && p.proveedor_id === PROV)
const cruda = (fila: number, codigo: string | null, descripcion: string, precio: number | null) => ({
  fila, codigo, descripcion, precio, marca: null, ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {},
})
const ARS = { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma', plataformaDefault: null }
const USD = { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto', plataformaDefault: null }
const cuerpo = (filas: unknown[], p: Record<string, unknown> = {}) => ({ proveedorId: PROV, filas, perfil: ARS, cotizacion: null, recalcularPorCotizacion: false, ...p })
const d = (fila: number, p: Partial<DecisionFila> = {}): DecisionFila => ({ fila, cantidad: null, tildada: false, cruce: null, sku: null, nombre: null, categoria: null, ...p })
const negro = (precio: number) => cruda(2, 'A-1', 'Modelo X Negro', precio)
const azul = (precio: number) => cruda(3, 'B-1', 'Modelo X Azul', precio)
// Fila sin cruzar: cambia la huella de la lista (una lista idéntica sería «repetida»)
const otra = (n = 1) => cruda(9, `Z-${n}`, `Otro producto ${n}`, 500)

let reloj = Date.parse('2026-12-01T12:00:00Z')
function avanzar() {
  reloj += 3600_000
  vi.setSystemTime(reloj)
}

async function confirmar(filas: unknown[], decisiones: DecisionFila[] = [], p: Record<string, unknown> = {}) {
  avanzar()
  const c = cuerpo(filas, p)
  const pv = await previsualizarLista(c)
  if ('error' in pv) throw new Error(pv.error)
  const huella = huellaVista(pv.vista.filas, pv.costos.habilitado ? pv.vista.modelos : undefined)
  const out = await confirmarImportacion({ ...c, archivoNombre: 'x.xlsx', perfilId: null, decisiones, huellaVista: huella })
  return { pv: pv as ResultadoPrevisualizar, out }
}
const ok = (out: unknown) => expect(out).toMatchObject({ ok: true })
const fila = (pv: ResultadoPrevisualizar, n: number) => pv.vista.filas.find(f => f.fila === n)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  sb().reiniciar()
  sb().db.compras_proveedores = [{ id: PROV, nombre: 'SYNA', notas: null }]
  // Un modelo, dos colores con SKU propio, los dos cruzan por equivalencia
  sb().db.compras_productos = [{ id: 'p-x', codigo: 'MOD-X', nombre: 'Modelo X', plataforma: 'gocelular', categoria: 'Accesorios' }]
  sb().db.compras_equivalencias = [
    { id: 'e-a', proveedor_id: PROV, clave_proveedor: 'A1', producto_id: 'p-x', sku_color: null },
    { id: 'e-b', proveedor_id: PROV, clave_proveedor: 'B1', producto_id: 'p-x', sku_color: null },
  ]
  sb().db.compras_precios = [{ id: 'cp-1', producto_id: 'p-x', proveedor_id: PROV, precio: 100000, plazo: '30', created_at: '2026-01-01T00:00:00.000Z' }]
  requierePermiso.mockReset().mockResolvedValue(undefined)
  getUsuarioActual.mockReset().mockResolvedValue({ email: 'x@x.com' })
  process.env.COMPRAS_IMPORT_APLICAR_COSTOS = 'on'
})
afterEach(() => {
  delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
  vi.useRealTimers()
})

describe('C1: el freno de ±30% no se saltea en la lista siguiente', () => {
  it('escenario 1: un color frenado en la lista 1 NO entra al máximo de la lista 2 cuando no viene', async () => {
    ok((await confirmar([negro(100000), azul(100000)])).out)
    const l1 = await confirmar([negro(100000), azul(150000)])
    ok(l1.out)
    expect(fila(l1.pv, 3).estado).toBe('error')
    expect(precioDe('p-x')!.precio).toBe(100000)
    const l2 = await confirmar([negro(101000)])
    ok(l2.out)
    expect(precioDe('p-x')!.precio).toBe(101000)
  })

  it('escenario 2: el color frenado que vuelve igual sigue frenado (contra su último precio sin error) y no entra al máximo', async () => {
    await confirmar([negro(100000), azul(100000)])
    await confirmar([negro(100000), azul(150000)])
    const l2 = await confirmar([negro(101000), azul(150000)])
    expect(fila(l2.pv, 3)).toMatchObject({ estado: 'error', precioAnterior: 100000, variacionPct: 50 })
    expect(precioDe('p-x')!.precio).toBe(101000)
    expect(l2.out).toMatchObject({ ok: true, costos: { salteados: { freno: 1 } } })
  })

  it('escenario 3: una suba real de +50% sigue frenada en cada lista hasta que se tilda «Aplicar igual»; después converge', async () => {
    await confirmar([negro(100000)])
    await confirmar([negro(150000)])
    const l2 = await confirmar([negro(150000), otra()])
    expect(l2.out).toMatchObject({ ok: true, repetida: false, costos: { actualizados: 0, salteados: { freno: 1 } } })
    expect(fila(l2.pv, 2)).toMatchObject({ estado: 'error', precioAnterior: 100000 })
    expect(precioDe('p-x')!.precio).toBe(100000)
    const l3 = await confirmar([negro(150000)], [d(2, { aplicarIgual: true })])
    expect(l3.out).toMatchObject({ ok: true, costos: { actualizados: 1, forzados: [{ filas: [2], porcentaje: 50 }] } })
    expect(precioDe('p-x')!.precio).toBe(150000)
    // La fila aplicada igual queda como base: la lista siguiente sale sin cambios y no escribe
    const l4 = await confirmar([negro(150000)])
    expect(fila(l4.pv, 2).estado).toBe('sin_cambios')
    expect(l4.out).toMatchObject({ ok: true, costos: { actualizados: 0 } })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
  })

  it('«Aplicar igual» en una fila que no está frenada por el ±30% (u otro error): no escribe nada y lo dice', async () => {
    await confirmar([negro(100000)])
    const r = await confirmar([negro(101000), cruda(4, 'Z-1', 'Otro', null)], [d(2, { aplicarIgual: true }), d(4, { aplicarIgual: true })])
    expect(r.out).toMatchObject({ error: 'Todavía no se puede confirmar' })
    const bloqueos = 'bloqueos' in r.out ? r.out.bloqueos ?? [] : []
    expect(bloqueos).toEqual(expect.arrayContaining([expect.stringMatching(/^Fila 2: «Aplicar igual»/), expect.stringMatching(/^Fila 4: «Aplicar igual»/)]))
    expect(precioDe('p-x')!.precio).toBe(100000)
  })
})

describe('I1: primer costo y transición desde importaciones sin costos', () => {
  it('escenario 4: una lista aplicada con el flag apagado no es base; al encenderlo se escribe el primer costo', async () => {
    sb().db.compras_precios = []
    delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
    ok((await confirmar([negro(100000)])).out)
    expect(precioDe('p-x')).toBeUndefined()
    process.env.COMPRAS_IMPORT_APLICAR_COSTOS = 'on'
    const r = await confirmar([negro(100000)])
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-x')!.precio).toBe(100000)
  })

  it('transición: un precio que cambió en una importación con el flag apagado se pone al día al encenderlo', async () => {
    delete process.env.COMPRAS_IMPORT_APLICAR_COSTOS
    await confirmar([negro(110000)])
    expect(precioDe('p-x')!.precio).toBe(100000)
    process.env.COMPRAS_IMPORT_APLICAR_COSTOS = 'on'
    const r = await confirmar([negro(110000)])
    expect(fila(r.pv, 2).estado).toBe('sin_cambios')
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-x')!.precio).toBe(110000)
    // La misma lista otra vez sí es «repetida» (no vuelve a escribir)
    expect((await confirmar([negro(110000)])).out).toMatchObject({ ok: true, repetida: true })
    // Ya en régimen: la lista siguiente con el mismo precio no vuelve a escribir
    expect((await confirmar([negro(110000), otra()])).out).toMatchObject({ ok: true, repetida: false, costos: { actualizados: 0 } })
    expect(filasDe('compras_precios_historial')).toHaveLength(1)
  })

  it('primer costo con la fila «sin cambios» contra la lista anterior (que sí aplicó costos)', async () => {
    await confirmar([negro(100000)])
    sb().db.compras_precios = []
    const r = await confirmar([negro(100000), otra()])
    expect(fila(r.pv, 2).estado).toBe('sin_cambios')
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-x')!.precio).toBe(100000)
  })
})

describe('I2: cruce sugerido confirmado', () => {
  it('escenario 5: no se escribe en la misma confirmación; sí en la lista siguiente', async () => {
    sb().db.compras_equivalencias = []
    sb().db.compras_precios = [{ id: 'cp-9', producto_id: 'p-x', proveedor_id: OTRO, precio: 90000, plazo: '' }]
    avanzar()
    const c = cuerpo([cruda(2, 'MOD-X', 'Modelo X', 100000)])
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    expect(pv.vista.filas[0].cruce.sugeridoId).toBe('p-x')
    const out = await confirmarImportacion({
      ...c, archivoNombre: null, perfilId: null, decisiones: [d(2, { cantidad: 1, cruce: 'confirmar', sugeridoId: 'p-x' })],
      huellaVista: huellaVista(pv.vista.filas, pv.vista.modelos),
    })
    expect(out).toMatchObject({ ok: true, costos: { actualizados: 0, salteados: { cruce_confirmado: 1 } } })
    expect(precioDe('p-x')).toBeUndefined()
    const r = await confirmar([cruda(2, 'MOD-X', 'Modelo X', 100000)])
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 1 } })
    expect(precioDe('p-x')!.precio).toBe(100000)
  })
})

describe('M1 (anotado en el spec, sección 6): dos pestañas con decisiones distintas a la vez', () => {
  it('escenario 6: el costo queda bien; el historial registra el mismo cambio dos veces (una por importación)', async () => {
    avanzar()
    const c = cuerpo([negro(110000)])
    const pv = await previsualizarLista(c)
    if ('error' in pv) throw new Error(pv.error)
    const huella = huellaVista(pv.vista.filas, pv.vista.modelos)
    const [a, b] = await Promise.all([
      confirmarImportacion({ ...c, archivoNombre: null, perfilId: null, decisiones: [d(2, { cantidad: 1 })], huellaVista: huella }),
      confirmarImportacion({ ...c, archivoNombre: null, perfilId: null, decisiones: [d(2, { cantidad: 2 })], huellaVista: huella }),
    ])
    ok(a)
    ok(b)
    expect(precioDe('p-x')!.precio).toBe(110000)
    const h = filasDe('compras_precios_historial')
    expect(h).toHaveLength(2)
    expect(new Set(h.map(x => x.costo_nuevo))).toEqual(new Set([110000]))
  })
})

describe('I3: un costo cargado a mano no se pisa sin freno', () => {
  it('escenario 7: +110% contra el costo actual: no se escribe, la fila avisa; con «Aplicar igual» sí', async () => {
    await confirmar([negro(100000)])
    sb().db.compras_precios[0].precio = 50000
    const r = await confirmar([negro(105000)])
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 0, salteados: { freno: 1 } } })
    expect(precioDe('p-x')!.precio).toBe(50000)
    expect(fila(r.pv, 2).avisos.join(' ')).toMatch(/más de 30% contra el costo actual/)
    expect(r.pv.vista.modelos[0]).toMatchObject({ frenado: true })
    const r2 = await confirmar([negro(105000)], [d(2, { aplicarIgual: true })])
    expect(r2.out).toMatchObject({ ok: true, costos: { actualizados: 1, forzados: [{ filas: [2], porcentaje: 110 }] } })
    expect(precioDe('p-x')!.precio).toBe(105000)
  })

  it('con el interruptor de cotización prendido y el costo actual igual al de la lista anterior: se recalcula sin freno', async () => {
    // (Un salto de cotización de más de 10% ya bloquea Confirmar por su lado;
    // la excepción de cotización del freno está cubierta en la prueba unitaria.)
    await confirmar([negro(100)], [], { perfil: USD, cotizacion: 1000 })
    expect(precioDe('p-x')!.precio).toBe(100000)
    const r = await confirmar([negro(100)], [], { perfil: USD, cotizacion: 1080, recalcularPorCotizacion: true })
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 1, porCotizacion: 1, salteados: { freno: 0 } } })
    expect(precioDe('p-x')!.precio).toBe(108000)
  })

  it('con el interruptor prendido pero un costo cargado a mano: la diferencia no es solo del dólar y se frena', async () => {
    await confirmar([negro(100)], [], { perfil: USD, cotizacion: 1000 })
    sb().db.compras_precios[0].precio = 80000
    const r = await confirmar([negro(100)], [], { perfil: USD, cotizacion: 1050, recalcularPorCotizacion: true })
    expect(r.out).toMatchObject({ ok: true, costos: { actualizados: 0, salteados: { freno: 1 } } })
    expect(precioDe('p-x')!.precio).toBe(80000)
  })
})
