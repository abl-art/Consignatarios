// Paso 5a: sumarImportacionANota contra un Supabase en memoria (claves únicas
// de la migración, incluida la única parcial «una nota abierta por proveedor +
// plataforma»). No toca bases reales. Caso real: la importación de BGH con 4
// TV de GoMarket (filas 4 a 7, cantidades 50/100/20/20).
//
// Desde la revisión: el aporte es «una fila de una LISTA (huella) dentro de la
// nota ABIERTA» y se REEMPLAZA. Listas distintas del mismo producto suman.
import { describe, it, expect, beforeEach } from 'vitest'
import { crearSupabaseFalso, PARCIALES_IMPORTAR, UNICAS_IMPORTAR } from './helpers/supabase-falso'
import { sumarImportacionANota } from '@/lib/compras-import/nota-escritura'
import { idAporte, type FilaParaNota } from '@/lib/compras-import/nota'

const PROV = '5f2c9a1e-0000-4000-8000-0000000000b9'
const IMP = '67324310-0000-4000-8000-000000000001'
const IMP2 = '67324310-0000-4000-8000-000000000002'
const HUELLA = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2'
const HUELLA2 = 'ffffeeeeddddccccbbbbaaaa99998888777766665555444433332222111100000'
const AHORA = '2026-12-12T10:00:00.000Z'

let sb = crearSupabaseFalso(UNICAS_IMPORTAR, PARCIALES_IMPORTAR)
const filasDe = (t: string) => sb.db[t] ?? []
const ESCRIBE = ['insert', 'upsert', 'update', 'delete']
const escrituras = (t?: string) => sb.llamadas.filter(l => ESCRIBE.includes(l.op) && (!t || l.tabla === t))

const TVS = [
  { id: 'p-tv32', codigo: 'PNE040285', nombre: 'Smart TV BGH 32"', plataforma: 'gomarket', costo: 150000, fila: 4, cantidad: 50 },
  { id: 'p-tv43', codigo: 'PNE040286', nombre: 'Smart TV BGH 43"', plataforma: 'gomarket', costo: 180000, fila: 5, cantidad: 100 },
  { id: 'p-tv50', codigo: 'PNE040288', nombre: 'Smart TV BGH 50"', plataforma: 'gomarket', costo: 206611.57, fila: 6, cantidad: 20 },
  { id: 'p-tv55', codigo: 'PNE040289', nombre: 'Smart TV BGH 55"', plataforma: 'gomarket', costo: 250000, fila: 7, cantidad: 20 },
]

const fila = (n: number, p: Partial<FilaParaNota> = {}): FilaParaNota => ({
  fila_numero: n, codigo: `BGH-${n}`, descripcion: `TV BGH fila ${n}`, costo_pesos: 1000, producto_id: null,
  fila_original: { color: null }, clasificacion: { plataforma: 'gomarket' }, ...p,
})
const FILAS_BGH = [fila(2, { producto_id: null }), fila(3), ...TVS.map(t => fila(t.fila, { producto_id: t.id, costo_pesos: t.costo }))]
const DEC_BGH = TVS.map(t => ({ fila: t.fila, cantidad: t.cantidad }))

const sumar = (p: Partial<Parameters<typeof sumarImportacionANota>[1]> = {}) =>
  sumarImportacionANota(sb.cliente as never, {
    importacionId: IMP, proveedorId: PROV, huellaLista: HUELLA, usuario: 'compras@x.com', ahora: AHORA, filas: FILAS_BGH, decisiones: DEC_BGH, ...p,
  })

beforeEach(() => {
  sb = crearSupabaseFalso(UNICAS_IMPORTAR, PARCIALES_IMPORTAR)
  sb.db.compras_productos = TVS.map(t => ({ id: t.id, codigo: t.codigo, nombre: t.nombre, plataforma: t.plataforma, categoria: 'TV' }))
})

const cantidades = (notaId?: string) =>
  Object.fromEntries(filasDe('compras_nota_items').filter(i => !notaId || i.nota_id === notaId).map(i => [i.clave_item, i.cantidad]))
const BGH_OK = { PNE040285: 50, PNE040286: 100, PNE040288: 20, PNE040289: 20 }

describe('sumarImportacionANota: primera vez e idempotencia', () => {
  it('primera vez: una nota abierta, 4 eventos y 4 ítems con 50/100/20/20', async () => {
    const r = await sumar()
    expect(r.error).toBeNull()
    expect(filasDe('compras_notas')).toHaveLength(1)
    const [nota] = filasDe('compras_notas')
    expect(nota).toMatchObject({ proveedor_id: PROV, plataforma: 'gomarket', estado: 'abierta', created_by: 'compras@x.com', numero: 1 })
    expect(r.data).toEqual({ notas: [{ notaId: nota.id, numero: 1, plataforma: 'gomarket', items: 4, unidades: 190 }], avisos: [] })
    const eventos = filasDe('compras_nota_eventos')
    expect(eventos.map(e => e.id).sort()).toEqual(TVS.map(t => idAporte(nota.id as string, PROV, HUELLA, t.fila)).sort())
    expect(eventos.every(e => e.tipo === 'item_agregado' && e.nota_id === nota.id && e.usuario === 'compras@x.com' && e.created_at === AHORA)).toBe(true)
    expect(eventos.map(e => (e.detalle as Record<string, unknown>).huella_lista)).toEqual([HUELLA, HUELLA, HUELLA, HUELLA])
    expect(cantidades()).toEqual(BGH_OK)
    const tv50 = filasDe('compras_nota_items').find(i => i.clave_item === 'PNE040288')!
    expect(tv50).toMatchObject({ nota_id: nota.id, producto_id: 'p-tv50', importacion_id: IMP, fila_numero: 6, codigo: 'PNE040288', nombre: 'Smart TV BGH 50"', color: null, precio: 206611.57, updated_at: AHORA })
  })

  it('segunda llamada idéntica: mismos 4 eventos, mismas cantidades (no 380) y no escribe nada', async () => {
    await sumar()
    const antes = escrituras().length
    const r = await sumar({ ahora: '2026-12-12T11:00:00.000Z' })
    expect(r.data?.notas).toEqual([expect.objectContaining({ items: 4, unidades: 190 })])
    expect(filasDe('compras_nota_eventos')).toHaveLength(4)
    expect(cantidades()).toEqual(BGH_OK)
    expect(escrituras().length).toBe(antes)
  })

  it('reintento tras corte (evento guardado, ítem no): deja los 4 ítems con sus cantidades', async () => {
    sb.fallarUnaVez('compras_nota_items', 'upsert')
    const r1 = await sumar()
    expect(r1.data).toBeNull()
    expect(r1.error).toBeTruthy()
    expect(filasDe('compras_nota_eventos')).toHaveLength(4)
    expect(filasDe('compras_nota_items')).toEqual([])
    const r2 = await sumar()
    expect(r2.error).toBeNull()
    expect(cantidades()).toEqual(BGH_OK)
    expect(filasDe('compras_nota_eventos')).toHaveLength(4)
    expect(filasDe('compras_notas')).toHaveLength(1)
  })
})

describe('sumarImportacionANota: reemplazo por lista (revisión C1, C2, I1)', () => {
  it('C2/I1: otra importación de la MISMA lista con las mismas cantidades no suma (10, no 20)', async () => {
    await sumar()
    const r = await sumar({ importacionId: IMP2, ahora: '2026-12-12T12:00:00.000Z' })
    expect(r.error).toBeNull()
    expect(cantidades()).toEqual(BGH_OK)
    expect(filasDe('compras_nota_eventos')).toHaveLength(4)
    // El aporte vigente es el de la última confirmación
    expect(filasDe('compras_nota_eventos').every(e => (e.detalle as Record<string, unknown>).importacion_id === IMP2)).toBe(true)
    expect(filasDe('compras_nota_items').every(i => i.importacion_id === IMP2)).toBe(true)
  })

  it('C1: la misma lista reconfirmada con otra cantidad deja la nueva (6, no 5 + 6)', async () => {
    await sumar({ decisiones: [{ fila: 4, cantidad: 5 }] })
    const r = await sumar({ importacionId: IMP2, decisiones: [{ fila: 4, cantidad: 6 }], ahora: '2026-12-12T12:00:00.000Z' })
    expect(r.data?.notas).toEqual([expect.objectContaining({ items: 1, unidades: 6 })])
    expect(cantidades()).toEqual({ PNE040285: 6 })
    expect(filasDe('compras_nota_eventos')).toHaveLength(1)
    // El aporte reescrito conserva su fecha: no se mueve en el orden del libro
    expect(filasDe('compras_nota_eventos')[0].created_at).toBe(AHORA)
  })

  it('una fila de la misma lista que dejó de tener cantidad pasa a 0 (y la pantalla la oculta)', async () => {
    await sumar()
    const r = await sumar({ importacionId: IMP2, decisiones: [{ fila: 4, cantidad: 50 }, { fila: 5, cantidad: 0 }] })
    expect(r.error).toBeNull()
    expect(cantidades()).toEqual({ PNE040285: 50, PNE040286: 0, PNE040288: 0, PNE040289: 0 })
    expect(r.quitadas).toBe(3)
    expect(r.data?.notas).toEqual([expect.objectContaining({ items: 1, unidades: 50 })])
  })

  it('la misma lista reconfirmada SIN ninguna cantidad: sus aportes pasan a 0; no crea nota ni devuelve nota', async () => {
    await sumar()
    const r = await sumar({ importacionId: IMP2, decisiones: [{ fila: 4, cantidad: null }] })
    expect(r).toEqual({ data: null, error: null, quitadas: 4 })
    expect(cantidades()).toEqual({ PNE040285: 0, PNE040286: 0, PNE040288: 0, PNE040289: 0 })
    // Otra vez igual: ya no hay nada que quitar
    expect(await sumar({ importacionId: IMP2, decisiones: [{ fila: 4, cantidad: null }] })).toEqual({ data: null, error: null })
    expect(filasDe('compras_notas')).toHaveLength(1)
  })

  it('una lista DISTINTA del mismo producto con otro precio: suma la cantidad, queda el precio nuevo y avisa', async () => {
    await sumar()
    const r = await sumar({
      importacionId: IMP2, huellaLista: HUELLA2, ahora: '2026-12-12T12:00:00.000Z',
      filas: [fila(9, { producto_id: 'p-tv50', costo_pesos: 210000 })], decisiones: [{ fila: 9, cantidad: 5 }],
    })
    expect(r.data?.notas).toEqual([expect.objectContaining({ numero: 1, items: 1, unidades: 5 })])
    expect(r.data?.avisos).toEqual(['Smart TV BGH 50": precio actualizado de $206.611,57 a $210.000'])
    const tv50 = filasDe('compras_nota_items').find(i => i.clave_item === 'PNE040288')!
    expect(tv50).toMatchObject({ cantidad: 25, precio: 210000, importacion_id: IMP2, fila_numero: 9 })
    // Y los aportes de la otra lista no se tocan
    expect(cantidades()).toEqual({ ...BGH_OK, PNE040288: 25 })
  })

  it('M1: dos listas con una fila sin producto ni código en la misma posición son dos ítems', async () => {
    const sinCodigo = (h: string) => sumar({ huellaLista: h, filas: [fila(7, { codigo: null, descripcion: 'Algo sin código', clasificacion: { plataforma: 'gocelular' } })], decisiones: [{ fila: 7, cantidad: 2 }] })
    await sinCodigo(HUELLA)
    await sinCodigo(HUELLA2)
    expect(cantidades()).toEqual({ 'prov:a1b2c3d4e5f6:fila-7': 2, 'prov:ffffeeeedddd:fila-7': 2 })
  })
})

describe('sumarImportacionANota: siempre contra la nota abierta (revisión I2)', () => {
  it('nota cerrada: no se escribe ni se proyecta nada en ella; la lista reconfirmada entra entera en una nota abierta nueva', async () => {
    await sumar({ decisiones: [{ fila: 4, cantidad: 50 }] })
    const [n1] = filasDe('compras_notas')
    n1.estado = 'cerrada'
    // Un ítem de la nota cerrada "desactualizado": no se toca (I2)
    filasDe('compras_nota_items')[0].cantidad = 999
    const antesCerrada = sb.llamadas.length
    // Reintento de la MISMA importación después de cerrar la nota
    const r = await sumar({ decisiones: [{ fila: 4, cantidad: 50 }, { fila: 5, cantidad: 100 }] })
    expect(r.error).toBeNull()
    const notas = filasDe('compras_notas')
    expect(notas.map(n => [n.numero, n.estado])).toEqual([[1, 'cerrada'], [2, 'abierta']])
    const n2 = notas[1]
    expect(cantidades(n1.id as string)).toEqual({ PNE040285: 999 })
    expect(cantidades(n2.id as string)).toEqual({ PNE040285: 50, PNE040286: 100 })
    const escritasEnN1 = sb.llamadas.slice(antesCerrada).filter(l => ESCRIBE.includes(l.op) && JSON.stringify(l.payload ?? '').includes(n1.id as string))
    expect(escritasEnN1).toEqual([])
    expect(r.data?.notas).toEqual([{ notaId: n2.id, numero: 2, plataforma: 'gomarket', items: 2, unidades: 150 }])
  })

  it('GoCelular y GoMarket nunca comparten nota; un ítem sin producto (kit) entra con producto vacío', async () => {
    const r = await sumar({
      filas: [...FILAS_BGH, fila(8, { codigo: 'KS-MOTO-G06', descripcion: 'Kit de Seguridad Moto G06', costo_pesos: 9000, clasificacion: { plataforma: 'gocelular' } })],
      decisiones: [{ fila: 4, cantidad: 50 }, { fila: 8, cantidad: 3 }],
    })
    expect(filasDe('compras_notas').map(n => n.plataforma).sort()).toEqual(['gocelular', 'gomarket'])
    expect(r.data?.notas.map(n => [n.plataforma, n.items, n.unidades]).sort()).toEqual([['gocelular', 1, 3], ['gomarket', 1, 50]])
    const kit = filasDe('compras_nota_items').find(i => i.clave_item === 'prov:KSMOTOG06')!
    expect(kit).toMatchObject({ producto_id: null, codigo: 'KS-MOTO-G06', nombre: 'Kit de Seguridad Moto G06', cantidad: 3, precio: 9000 })
  })

  it('una fila que cambia de plataforma: su aporte viejo queda en 0 en la otra nota abierta', async () => {
    await sumar({ filas: [fila(8, { codigo: 'X-1', clasificacion: { plataforma: 'gocelular' } })], decisiones: [{ fila: 8, cantidad: 3 }] })
    await sumar({ importacionId: IMP2, filas: [fila(8, { codigo: 'X-1', clasificacion: { plataforma: 'gomarket' } })], decisiones: [{ fila: 8, cantidad: 3 }] })
    const gc = filasDe('compras_notas').find(n => n.plataforma === 'gocelular')!
    const gm = filasDe('compras_notas').find(n => n.plataforma === 'gomarket')!
    expect(cantidades(gc.id as string)).toEqual({ 'prov:X1': 0 })
    expect(cantidades(gm.id as string)).toEqual({ 'prov:X1': 3 })
  })
})

describe('sumarImportacionANota: casos borde', () => {
  it('sin filas con cantidad y sin nota abierta: data null, no crea nota ni escribe', async () => {
    const r = await sumar({ decisiones: [{ fila: 4, cantidad: null }, { fila: 5, cantidad: 0 }] })
    expect(r).toEqual({ data: null, error: null })
    expect(filasDe('compras_notas')).toEqual([])
    expect(escrituras()).toEqual([])
  })

  it('más de 1000 eventos en la nota: la proyección los cuenta todos', async () => {
    await sumar({ decisiones: [{ fila: 4, cantidad: 50 }] })
    const [nota] = filasDe('compras_notas')
    const base = filasDe('compras_nota_eventos')[0]
    for (let i = 0; i < 1200; i++) {
      sb.db.compras_nota_eventos.push({
        ...base, id: `viejo-${String(i).padStart(5, '0')}`, created_at: '2026-12-01T00:00:00.000Z',
        detalle: { ...(base.detalle as object), huella_lista: `otra-${i}`, cantidad: 1 },
      })
    }
    const r = await sumar({ importacionId: IMP2, huellaLista: HUELLA2, filas: [fila(4, { producto_id: 'p-tv32', costo_pesos: 150000 })], decisiones: [{ fila: 4, cantidad: 2 }] })
    expect(r.error).toBeNull()
    expect(filasDe('compras_nota_items').find(i => i.nota_id === nota.id && i.clave_item === 'PNE040285')!.cantidad).toBe(50 + 1200 + 2)
  })

  it('dos listas a la vez del mismo proveedor: una sola nota abierta (23505 y relectura) y ninguna cantidad perdida', async () => {
    const [a, b] = await Promise.all([
      sumar({ decisiones: [{ fila: 4, cantidad: 50 }] }),
      sumar({ importacionId: IMP2, huellaLista: HUELLA2, filas: [fila(4, { producto_id: 'p-tv32', costo_pesos: 150000 })], decisiones: [{ fila: 4, cantidad: 7 }] }),
    ])
    expect(a.error).toBeNull()
    expect(b.error).toBeNull()
    expect(filasDe('compras_notas')).toHaveLength(1)
    // Las dos intentaron crearla: la segunda chocó con la única parcial y releyó
    expect(sb.llamadas.filter(l => l.tabla === 'compras_notas' && l.op === 'insert')).toHaveLength(2)
    expect(cantidades()).toEqual({ PNE040285: 57 })
  })

  it('otra petición suma al mismo ítem entre que esta proyecta y escribe: se reproyecta y no se pierde su cantidad', async () => {
    await sumar({ decisiones: [{ fila: 4, cantidad: 50 }] })
    const [nota] = filasDe('compras_notas')
    const base = filasDe('compras_nota_eventos')[0]
    let inyectado = false
    // Engancho el upsert de ítems de ESTA petición: justo antes, otra lista
    // registra su evento y deja el ítem bien (50 + 50 + 7)
    sb.fallarUnaVez('compras_nota_items', 'upsert', undefined, () => {
      if (!inyectado) {
        inyectado = true
        sb.db.compras_nota_eventos.push({ ...base, id: 'evento-de-otra', created_at: '2026-12-12T10:30:00.000Z', detalle: { ...(base.detalle as object), huella_lista: 'otra', cantidad: 7 } })
        filasDe('compras_nota_items')[0].cantidad = 107
      }
      return false
    })
    const r = await sumar({ importacionId: IMP2, huellaLista: HUELLA2, filas: [fila(4, { producto_id: 'p-tv32', costo_pesos: 150000 })], decisiones: [{ fila: 4, cantidad: 50 }] })
    expect(r.error).toBeNull()
    expect(inyectado).toBe(true)
    expect(filasDe('compras_nota_items').find(i => i.nota_id === nota.id)!.cantidad).toBe(107)
  })

  it('M5: si los eventos siguen cambiando después de las vueltas de reproyección, devuelve error (no éxito)', async () => {
    await sumar({ decisiones: [{ fila: 4, cantidad: 50 }] })
    const base = filasDe('compras_nota_eventos')[0]
    let n = 0
    for (let i = 0; i < 5; i++) {
      sb.fallarUnaVez('compras_nota_items', 'upsert', undefined, () => {
        sb.db.compras_nota_eventos.push({ ...base, id: `intruso-${n++}`, detalle: { ...(base.detalle as object), huella_lista: `intrusa-${n}`, cantidad: 1 } })
        return false
      })
    }
    const r = await sumar({ importacionId: IMP2, huellaLista: HUELLA2, filas: [fila(4, { producto_id: 'p-tv32', costo_pesos: 150000 })], decisiones: [{ fila: 4, cantidad: 1 }] })
    expect(r.data).toBeNull()
    expect(r.error?.message).toMatch(/cambiando/)
  })

  it('si falla la lectura de productos: devuelve el error y no escribe nada', async () => {
    sb.fallarUnaVez('compras_productos', 'select')
    const r = await sumar()
    expect(r.data).toBeNull()
    expect(r.error).toBeTruthy()
    expect(escrituras()).toEqual([])
  })
})
