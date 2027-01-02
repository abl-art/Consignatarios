// Acciones del conteo de inventario contra un Supabase en memoria y la réplica simulada.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crearSupabaseFalso } from './helpers/supabase-falso'
import type { FilaFoto, LecturaAndreani } from '@/lib/conteo-inventario-datos'
import type { ItemSerial } from '@/lib/conteo-inventario'

const UNICAS = {
  conteos_inventario: [['token']],
  conteos_inventario_lineas: [['conteo_id', 'deposito', 'sku']],
  conteos_inventario_seriales: [['conteo_id', 'codigo']],
}

const { falso, replica, permisos } = vi.hoisted(() => ({
  falso: { actual: null as unknown as ReturnType<typeof crearSupabaseFalso> },
  permisos: { ok: true },
  replica: {
    caida: false,
    foto: [] as FilaFoto[],
    lectura: [] as LecturaAndreani[],
    seriales: new Map<string, ItemSerial>(),
    genesio: new Set<string>(),
    conflicto: new Set<string>(),
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.actual.cliente }))
vi.mock('@/lib/permisos-server', () => ({
  getUsuarioActual: async () => ({ email: 'admin@ejemplo.com' }),
  requierePermiso: async () => { if (!permisos.ok) throw new Error('Sin permiso para esta acción') },
}))
vi.mock('@/lib/actions/despachos-locales', () => ({
  leerDepositosNotas: async () => ({ genesio: replica.genesio, conflicto: replica.conflicto }),
}))
vi.mock('@/lib/conteo-inventario-datos', () => ({
  fetchFoto: async (planilla: string) => replica.caida ? null
    : replica.foto.filter(f => f.ubicacion === (planilla === 'andreani' ? 'andreani_wh' : 'local')),
  fetchLecturaAndreani: async () => replica.caida ? null : replica.lectura,
  fetchVentas30PorModelo: async () => replica.caida ? null : new Map([['G06', 800]]),
  fetchAVerificar: async () => replica.caida ? null : [{ imei: '350000000000999', modelo: 'G06', pedido: 'SO-1', estado: 'requires_attention' }],
  fetchTransitoPorSku: async () => replica.caida ? null : new Map([['G06-N', 70]]),
  fetchDatosSku: async (skus: string[]) => replica.caida ? null
    : new Map(skus.map(s => [s, { sku: s, negocio: 'gomarket', tipo: 'gomarket', modelo: `Prod ${s}`, nombre: `Prod ${s}` }])),
  buscarSeriales: async (codigos: string[]) => replica.caida ? null
    : new Map(codigos.filter(c => replica.seriales.has(c)).map(c => [c, replica.seriales.get(c)!])),
}))
falso.actual = crearSupabaseFalso(UNICAS)

import {
  crearConteo, regenerarFoto, actualizarDesdeAndreani, guardarAndreaniManual, pegarAndreani,
  cerrarConteo, getConteoAdmin, guardarObjetivo, getConteoPublico, guardarContado, agregarFilaPublico, registrarLecturas,
} from '@/lib/actions/conteo-inventario'

const foto = (p: Partial<FilaFoto>): FilaFoto => ({
  ubicacion: 'andreani_wh', negocio: 'gocelular', tipo: 'celular', sku: 'X', modelo: 'X', nombre: 'X', nosotros: 1, ...p,
})
const lineas = () => falso.actual.db.conteos_inventario_lineas ?? []
const seriales = () => falso.actual.db.conteos_inventario_seriales ?? []
const lineaDe = (sku: string, deposito = 'andreani') => lineas().find(l => l.sku === sku && l.deposito === deposito)!

async function conteoAndreani() {
  const r = await crearConteo('andreani')
  if (!('ok' in r)) throw new Error(r.error)
  const token = falso.actual.db.conteos_inventario.find(c => c.id === r.id)!.token as string
  return { id: r.id, token }
}

beforeEach(() => {
  falso.actual.reiniciar()
  permisos.ok = true
  Object.assign(replica, {
    caida: false, genesio: new Set(), conflicto: new Set(), seriales: new Map(),
    foto: [
      foto({ sku: 'G06-N', modelo: 'G06', nombre: 'G06 negro', nosotros: 400 }),
      foto({ sku: 'G06-A', modelo: 'G06', nombre: 'G06 azul', nosotros: 421 }),
      foto({ sku: 'KIT', tipo: 'accesorio', modelo: 'Kit', nombre: 'Kit', nosotros: 50 }),
      foto({ sku: 'TV', negocio: 'gomarket', tipo: 'gomarket', modelo: 'TV 50', nombre: 'TV 50', nosotros: 6 }),
      foto({ ubicacion: 'local', sku: 'L-CEL', modelo: 'A27', nombre: 'A27', nosotros: 8 }),
      foto({ ubicacion: 'local', sku: 'L-GO', negocio: 'gomarket', tipo: 'gomarket', modelo: 'Licuadora', nombre: 'Licuadora', nosotros: 5 }),
      foto({ ubicacion: 'local', sku: 'L-GEN', negocio: 'gomarket', tipo: 'gomarket', modelo: 'Colchón', nombre: 'Colchón', nosotros: 9 }),
      foto({ ubicacion: 'local', sku: 'L-AMBOS', negocio: 'gomarket', tipo: 'gomarket', modelo: 'Silla', nombre: 'Silla', nosotros: 10 }),
    ],
    lectura: [
      { sku: 'G06-N', disponible: 399, total: 401, leidoAt: '2026-12-31T12:44:00.000Z' },
      { sku: 'TV', disponible: 6, total: null, leidoAt: '2026-12-31T17:00:00.000Z' },
      { sku: 'FANTASMA', disponible: 5, total: 5, leidoAt: '2026-12-31T17:00:00.000Z' },
      { sku: 'VACIO', disponible: 0, total: 0, leidoAt: '2026-12-31T17:00:00.000Z' },
    ],
  })
})

describe('crearConteo', () => {
  it('andreani: una línea por SKU de andreani_wh, con la lectura de Andreani y su origen', async () => {
    await conteoAndreani()
    expect(lineas().filter(l => ['G06-N', 'G06-A', 'KIT', 'TV'].includes(l.sku as string))).toHaveLength(4)
    expect(lineaDe('G06-N')).toMatchObject({ deposito: 'andreani', nosotros: 400, andreani: 399, andreani_total: 401, andreani_origen: 'lectura', contado: null })
    expect(lineaDe('G06-A')).toMatchObject({ andreani: null, andreani_origen: null })
    expect(lineas().some(l => l.sku === 'L-CEL')).toBe(false)
  })
  it('andreani: agrega con Nosotros = 0 lo que Andreani informa con disponible y nosotros no tenemos; no lo que informa en cero', async () => {
    await conteoAndreani()
    expect(lineaDe('FANTASMA')).toMatchObject({ nosotros: 0, andreani: 5, negocio: 'gomarket', modelo: 'Prod FANTASMA' })
    expect(lineas().some(l => l.sku === 'VACIO')).toBe(false)
  })
  it('andreani: calcula objetivos de seriales solo para celulares y guarda a verificar y tránsito', async () => {
    const { id } = await conteoAndreani()
    const c = falso.actual.db.conteos_inventario.find(x => x.id === id)!
    expect(c.objetivos).toEqual({ G06: 60 })
    expect(c.a_verificar).toHaveLength(1)
    expect(c.transito).toEqual({ 'G06-N': 70 })
  })
  it('locales: separa Go y Genesio, y duplica el SKU en conflicto con compartido = true', async () => {
    replica.genesio = new Set(['L-GEN', 'L-AMBOS']); replica.conflicto = new Set(['L-AMBOS'])
    const r = await crearConteo('locales')
    expect(r).toMatchObject({ ok: true })
    expect(lineaDe('L-CEL', 'go')).toMatchObject({ negocio: 'gocelular', compartido: false })
    expect(lineaDe('L-GO', 'go')).toBeTruthy()
    expect(lineaDe('L-GEN', 'genesio')).toMatchObject({ nosotros: 9, compartido: false })
    expect(lineaDe('L-AMBOS', 'go')).toMatchObject({ nosotros: 10, compartido: true })
    expect(lineaDe('L-AMBOS', 'genesio')).toMatchObject({ nosotros: 10, compartido: true })
    expect(lineas().every(l => l.andreani === null || l.andreani === undefined)).toBe(true)
  })
  it('si la réplica no responde no crea nada', async () => {
    replica.caida = true
    expect(await crearConteo('andreani')).toEqual({ error: expect.stringMatching(/reintent/i) })
    expect(falso.actual.db.conteos_inventario ?? []).toHaveLength(0)
  })
  it('sin permiso no crea nada', async () => {
    permisos.ok = false
    expect(await crearConteo('andreani')).toEqual({ error: expect.stringMatching(/permiso/i) })
    expect(falso.actual.db.conteos_inventario ?? []).toHaveLength(0)
  })
})

describe('link público', () => {
  it('getConteoPublico no expone nosotros ni andreani', async () => {
    const { token } = await conteoAndreani()
    const c = await getConteoPublico(token)
    expect(c!.lineas.length).toBeGreaterThan(0)
    expect(JSON.stringify(c)).not.toMatch(/nosotros|andreani_|"andreani":|399|401/i)
  })
  it('token inexistente: null y guardarContado no escribe', async () => {
    await conteoAndreani()
    expect(await getConteoPublico('otro')).toBeNull()
    expect(await guardarContado('otro', lineaDe('G06-N').id as string, 5, 'Ana')).toEqual({ error: expect.any(String) })
    expect(lineaDe('G06-N').contado).toBeNull()
  })
  it('guardarContado toca solo la fila indicada y registra quién', async () => {
    const { token } = await conteoAndreani()
    expect(await guardarContado(token, lineaDe('G06-N').id as string, 398, 'Ana')).toEqual({ ok: true })
    expect(lineaDe('G06-N')).toMatchObject({ contado: 398, contado_por: 'Ana' })
    expect(lineaDe('G06-N').contado_at).toEqual(expect.any(String))
    expect(lineaDe('G06-A').contado).toBeNull()
  })
  it('dos tablets guardan filas distintas sin pisarse', async () => {
    const { token } = await conteoAndreani()
    await Promise.all([
      guardarContado(token, lineaDe('G06-N').id as string, 398, 'Ana'),
      guardarContado(token, lineaDe('G06-A').id as string, 421, 'Beto'),
    ])
    expect(lineaDe('G06-N')).toMatchObject({ contado: 398, contado_por: 'Ana' })
    expect(lineaDe('G06-A')).toMatchObject({ contado: 421, contado_por: 'Beto' })
  })
  it('acepta 0 y null como valores distintos; rechaza negativos y decimales', async () => {
    const { token } = await conteoAndreani()
    const id = lineaDe('KIT').id as string
    expect(await guardarContado(token, id, 0, 'Ana')).toEqual({ ok: true })
    expect(lineaDe('KIT').contado).toBe(0)
    expect(await guardarContado(token, id, null, 'Ana')).toEqual({ ok: true })
    expect(lineaDe('KIT').contado).toBeNull()
    expect(await guardarContado(token, id, -1, 'Ana')).toEqual({ error: expect.any(String) })
    expect(await guardarContado(token, id, 2.5, 'Ana')).toEqual({ error: expect.any(String) })
    expect(lineaDe('KIT').contado).toBeNull()
  })
  it('no se puede guardar en una línea de otro conteo', async () => {
    const a = await conteoAndreani()
    const idLinea = lineaDe('G06-N').id as string
    await crearConteo('locales')
    const tokenLocales = falso.actual.db.conteos_inventario.find(c => c.planilla === 'locales')!.token as string
    expect(await guardarContado(tokenLocales, idLinea, 7, 'Ana')).toEqual({ error: expect.any(String) })
    expect(lineaDe('G06-N').contado).toBeNull()
    expect(a.token).not.toBe(tokenLocales)
  })
  it('agregarFilaPublico suma una fila marcada a mano con Nosotros = 0', async () => {
    const { token } = await conteoAndreani()
    expect(await agregarFilaPublico(token, { deposito: 'andreani', sku: ' caja-rara ', nombre: 'Caja sin etiqueta', contado: 3 }, 'Ana')).toEqual({ ok: true })
    expect(lineaDe('caja-rara')).toMatchObject({ nosotros: 0, contado: 3, agregada_a_mano: true, contado_por: 'Ana' })
  })
  it('conteo cerrado: no se puede guardar ni leer seriales', async () => {
    const { id, token } = await conteoAndreani()
    expect(await cerrarConteo(id, true)).toEqual({ ok: true })
    expect(await guardarContado(token, lineaDe('KIT').id as string, 1, 'Ana')).toEqual({ error: expect.stringMatching(/cerr/i) })
    expect(await registrarLecturas(token, ['350000000000011'], 'Ana')).toEqual({ error: expect.stringMatching(/cerr/i) })
  })
})

describe('registrarLecturas', () => {
  const ok: ItemSerial = { imei: '350000000000011', sku: 'G06-N', modelo: 'G06', status: 'available', ubicacion: 'andreani_wh' }
  it('guarda validado, alerta y no reconocido; no guarda descartado ni repetido', async () => {
    const { token } = await conteoAndreani()
    replica.seriales = new Map([[ok.imei, ok], ['350000000000037', { ...ok, imei: '350000000000037', status: 'assigned' }]])
    const r = await registrarLecturas(token, ['350000000000011', '350000000000037', '350000000000029', 'CAJA-1', ' 3500-00000000011 '], 'Ana')
    if (!('ok' in r)) throw new Error(r.error)
    expect(r.resultados.map(x => x.resultado)).toEqual(['validado', 'alerta', 'no_reconocido', 'descartado', 'repetido'])
    expect(seriales().map(s => [s.codigo, s.resultado])).toEqual([
      ['350000000000011', 'validado'], ['350000000000037', 'alerta'], ['350000000000029', 'no_reconocido'],
    ])
    expect(seriales()[0]).toMatchObject({ modelo: 'G06', sku: 'G06-N', leido_por: 'Ana' })
    expect(r.progreso).toEqual({ G06: 1 })
  })
  it('el mismo serial leído en otra tablet no suma dos veces', async () => {
    const { token } = await conteoAndreani()
    replica.seriales = new Map([[ok.imei, ok]])
    await registrarLecturas(token, [ok.imei], 'Ana')
    const r = await registrarLecturas(token, [ok.imei], 'Beto')
    if (!('ok' in r)) throw new Error(r.error)
    expect(r.resultados[0].resultado).toBe('repetido')
    expect(r.progreso).toEqual({ G06: 1 })
    expect(seriales()).toHaveLength(1)
  })
  it('si la réplica no responde no guarda nada y pide reintentar', async () => {
    const { token } = await conteoAndreani()
    replica.caida = true
    expect(await registrarLecturas(token, ['350000000000029'], 'Ana')).toEqual({ error: expect.stringMatching(/reintent/i) })
    expect(seriales()).toHaveLength(0)
  })
})

describe('columna Andreani', () => {
  it('actualizarDesdeAndreani trae lecturas nuevas pero no pisa lo manual ni lo pegado', async () => {
    const { id } = await conteoAndreani()
    expect(await guardarAndreaniManual(lineaDe('G06-N').id as string, 395)).toEqual({ ok: true })
    expect(await pegarAndreani(id, 'TV\t7')).toMatchObject({ ok: true, cargadas: 1, agregadas: 0 })
    replica.lectura = [
      { sku: 'G06-N', disponible: 111, total: 111, leidoAt: '2027-01-04T10:00:00.000Z' },
      { sku: 'TV', disponible: 222, total: null, leidoAt: '2027-01-04T10:00:00.000Z' },
      { sku: 'G06-A', disponible: 420, total: 420, leidoAt: '2027-01-04T10:00:00.000Z' },
    ]
    expect(await actualizarDesdeAndreani(id)).toMatchObject({ ok: true, actualizadas: 1 })
    expect(lineaDe('G06-N')).toMatchObject({ andreani: 395, andreani_origen: 'manual' })
    expect(lineaDe('TV')).toMatchObject({ andreani: 7, andreani_origen: 'pegado' })
    expect(lineaDe('G06-A')).toMatchObject({ andreani: 420, andreani_origen: 'lectura', andreani_leido_at: '2027-01-04T10:00:00.000Z' })
  })
  it('borrar el valor manual vuelve a dejar la fila sin origen, lista para la lectura', async () => {
    await conteoAndreani()
    const id = lineaDe('G06-N').id as string
    await guardarAndreaniManual(id, 395)
    expect(await guardarAndreaniManual(id, null)).toEqual({ ok: true })
    expect(lineaDe('G06-N')).toMatchObject({ andreani: null, andreani_origen: null })
  })
  it('pegarAndreani agrega con Nosotros = 0 los SKU que no estaban e informa lo ignorado', async () => {
    const { id } = await conteoAndreani()
    const r = await pegarAndreani(id, 'SKU\tCantidad\nNUEVO\t12\nbasura')
    expect(r).toMatchObject({ ok: true, cargadas: 1, agregadas: 1, ignoradas: ['basura'] })
    expect(lineaDe('NUEVO')).toMatchObject({ nosotros: 0, andreani: 12, andreani_origen: 'pegado' })
  })
})

describe('cierre y foto', () => {
  it('cerrarConteo sin forzar falla si hay filas sin contar; forzando cierra', async () => {
    const { id } = await conteoAndreani()
    expect(await cerrarConteo(id, false)).toEqual({ error: expect.stringMatching(/sin contar/i) })
    expect(await cerrarConteo(id, true)).toEqual({ ok: true })
    expect(falso.actual.db.conteos_inventario[0]).toMatchObject({ estado: 'cerrado', cerrado_por: 'admin@ejemplo.com' })
  })
  it('regenerarFoto rehace las líneas si no hay nada cargado, y falla si ya se contó algo', async () => {
    const { id, token } = await conteoAndreani()
    replica.foto = [foto({ sku: 'G06-N', modelo: 'G06', nombre: 'G06 negro', nosotros: 390 })]
    expect(await regenerarFoto(id)).toEqual({ ok: true })
    expect(lineaDe('G06-N').nosotros).toBe(390)
    expect(lineas().some(l => l.sku === 'KIT')).toBe(false)
    await guardarContado(token, lineaDe('G06-N').id as string, 1, 'Ana')
    expect(await regenerarFoto(id)).toEqual({ error: expect.stringMatching(/ya hay/i) })
  })
  it('getConteoAdmin arma líneas, resumen, progreso y sugerencias', async () => {
    const { id, token } = await conteoAndreani()
    await guardarContado(token, lineaDe('G06-N').id as string, 402, 'Ana')
    await guardarContado(token, lineaDe('G06-A').id as string, 419, 'Ana')
    const c = await getConteoAdmin(id)
    expect(c!.lineas.find(l => l.sku === 'G06-N')).toMatchObject({ nosotros: 400, andreani: 399, contado: 402, andreaniOrigen: 'lectura' })
    expect(c!.resumen[0]).toMatchObject({ negocio: 'total', filasConDiferencia: 2 })
    expect(c!.sugerencias[lineaDe('G06-N').id as string].join(' ')).toMatch(/cruce de color/i)
    expect(c!.objetivos).toEqual({ G06: 60 })
    expect(c!.aVerificar).toHaveLength(1)
  })
})

describe('hallazgos de la revisión final', () => {
  it('un SKU repetido en la foto o en la lectura de Andreani no rompe la creación: queda una sola fila', async () => {
    replica.foto.push(foto({ sku: 'DUP', modelo: 'Dup', nombre: 'Dup A', nosotros: 3 }), foto({ sku: 'DUP', modelo: 'Dup', nombre: 'Dup B', nosotros: 4 }))
    replica.lectura.push({ sku: 'FANTASMA', disponible: 9, total: null, leidoAt: '2026-12-30T10:00:00.000Z' })
    await conteoAndreani()
    expect(lineas().filter(l => l.sku === 'DUP')).toHaveLength(1)
    expect(lineaDe('DUP').nosotros).toBe(7)
    expect(lineas().filter(l => l.sku === 'FANTASMA')).toHaveLength(1)
    expect(lineaDe('FANTASMA')).toMatchObject({ andreani: 5, andreani_leido_at: '2026-12-31T17:00:00.000Z' })
  })
  it('regenerarFoto: si falla al guardar las filas nuevas, el conteo conserva las que tenía', async () => {
    const { id } = await conteoAndreani()
    const antes = lineas().map(l => l.sku).sort()
    falso.actual.fallarUnaVez('conteos_inventario_lineas', 'insert')
    expect(await regenerarFoto(id)).toEqual({ error: expect.any(String) })
    expect(lineas().map(l => l.sku).sort()).toEqual(antes)
  })
  it('un conteo cerrado no se modifica: ni Andreani a mano, ni objetivos, ni volver a cerrarlo', async () => {
    const { id } = await conteoAndreani()
    await cerrarConteo(id, true)
    const cierre = { ...falso.actual.db.conteos_inventario[0] }
    expect(await guardarAndreaniManual(lineaDe('G06-A').id as string, 5)).toEqual({ error: expect.stringMatching(/cerr/i) })
    expect(lineaDe('G06-A').andreani).toBeNull()
    expect(await guardarObjetivo(id, 'G06', 10)).toEqual({ error: expect.stringMatching(/cerr/i) })
    expect(await cerrarConteo(id, true)).toEqual({ error: expect.stringMatching(/cerr/i) })
    expect(falso.actual.db.conteos_inventario[0]).toMatchObject({ cerrado_at: cierre.cerrado_at, objetivos: { G06: 60 } })
  })
  it('cerrar un conteo que no existe devuelve error', async () => {
    expect(await cerrarConteo('no-existe', true)).toEqual({ error: expect.stringMatching(/inexistente/i) })
  })
})
