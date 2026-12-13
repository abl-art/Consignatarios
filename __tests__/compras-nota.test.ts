// Paso 5a: lógica pura de la nota de pedido (diseño 4.4 y 5.7). Aportes de una
// importación (solo filas con cantidad) y proyección de los ítems desde el
// libro de eventos (compras_nota_eventos). Desde la revisión: un aporte es
// «una fila de una LISTA dentro de una NOTA» y se reemplaza, no se suma.
import { describe, it, expect } from 'vitest'
import {
  aportesDeImportacion,
  claveItem,
  detalleDeAporte,
  idAporte,
  proyectarItems,
  type AporteNota,
  type EventoNota,
  type FilaParaNota,
  type ProductoParaNota,
} from '@/lib/compras-import/nota'

const IMP = '67324310-0000-4000-8000-000000000001'
const NOTA = '0a0a0a0a-0000-4000-8000-000000000001'
const NOTA2 = '0a0a0a0a-0000-4000-8000-000000000002'
const PROV = '5f2c9a1e-0000-4000-8000-0000000000b9'
const HUELLA = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2'
const HUELLA2 = 'ffffeeeeddddccccbbbbaaaa99998888777766665555444433332222111100000'

const fila = (n: number, p: Partial<FilaParaNota> = {}): FilaParaNota => ({
  fila_numero: n,
  codigo: `PROV-${n}`,
  descripcion: `Descripción proveedor ${n}`,
  costo_pesos: 1000 * n,
  producto_id: null,
  fila_original: { color: null },
  clasificacion: { plataforma: 'gocelular' },
  ...p,
})

const TV: ProductoParaNota = { id: 'p-tv', codigo: 'PNE040288', nombre: 'Smart TV BGH 50"', plataforma: 'gomarket' }
const aportes = (p: Partial<Parameters<typeof aportesDeImportacion>[0]>) =>
  aportesDeImportacion({ importacionId: IMP, huellaLista: HUELLA, filas: [], decisiones: [], productos: [], ...p })

describe('aportesDeImportacion', () => {
  it('solo aportan las filas con cantidad > 0; una tildada sin cantidad no va a la nota', () => {
    const a = aportes({ filas: [fila(2), fila(3), fila(4), fila(5)], decisiones: [{ fila: 2, cantidad: 3 }, { fila: 3, cantidad: null }, { fila: 4, cantidad: 0 }] })
    expect(a.map(x => [x.fila_numero, x.cantidad])).toEqual([[2, 3]])
  })

  it('con producto: código, nombre y plataforma del producto; precio = costo_pesos; lleva la huella de la lista', () => {
    const [a] = aportes({
      filas: [fila(4, { codigo: 'BGH-B5023', descripcion: 'TV 50 BGH', costo_pesos: 206611.57, producto_id: 'p-tv', clasificacion: { plataforma: 'gocelular' } })],
      decisiones: [{ fila: 4, cantidad: 50 }],
      productos: [TV],
    })
    expect(a).toEqual({
      plataforma: 'gomarket',
      clave_item: 'PNE040288',
      huella_lista: HUELLA,
      importacion_id: IMP,
      fila_numero: 4,
      producto_id: 'p-tv',
      codigo: 'PNE040288',
      nombre: 'Smart TV BGH 50"',
      color: null,
      cantidad: 50,
      precio: 206611.57,
    })
  })

  it('sin producto (kit con alta pendiente): código y descripción del proveedor, producto vacío, plataforma de la clasificación', () => {
    const [a] = aportes({
      filas: [fila(5, { codigo: 'KS-MOTO-G06', descripcion: 'Kit de Seguridad Moto G06', costo_pesos: 9000, clasificacion: { plataforma: 'gomarket' } })],
      decisiones: [{ fila: 5, cantidad: 3 }],
    })
    expect(a).toMatchObject({ producto_id: null, codigo: 'KS-MOTO-G06', nombre: 'Kit de Seguridad Moto G06', plataforma: 'gomarket', clave_item: 'prov:KSMOTOG06', precio: 9000 })
  })

  it('sin plataforma en ningún lado: gocelular; el color sale de la fila original', () => {
    const [a] = aportes({ filas: [fila(2, { clasificacion: null, fila_original: { color: ' Negro ' } })], decisiones: [{ fila: 2, cantidad: 1 }] })
    expect(a).toMatchObject({ plataforma: 'gocelular', color: 'Negro', clave_item: 'prov:PROV2|negro' })
  })

  it('un producto_id que ya no está en el catálogo se trata como sin producto (no rompe la clave foránea)', () => {
    const [a] = aportes({ filas: [fila(2, { producto_id: 'p-borrado' })], decisiones: [{ fila: 2, cantidad: 1 }] })
    expect(a).toMatchObject({ producto_id: null, codigo: 'PROV-2', clave_item: 'prov:PROV2' })
  })
})

describe('idAporte: una fila de una lista dentro de una nota', () => {
  it('es estable y distinto por nota, proveedor, lista y fila (no depende de la importación)', () => {
    const base = idAporte(NOTA, PROV, HUELLA, 4)
    expect(idAporte(NOTA, PROV, HUELLA, 4)).toBe(base)
    expect(idAporte(NOTA, PROV, HUELLA, 5)).not.toBe(base)
    expect(idAporte(NOTA2, PROV, HUELLA, 4)).not.toBe(base)
    expect(idAporte(NOTA, PROV, HUELLA2, 4)).not.toBe(base)
    expect(idAporte(NOTA, '5f2c9a1e-0000-4000-8000-0000000000c1', HUELLA, 4)).not.toBe(base)
    expect(base).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('claveItem', () => {
  const base = { productoCodigo: 'A-36', productoId: 'p-1', codigoProveedor: 'X', fila: 2, huellaLista: HUELLA }
  it('mismo producto con dos colores: dos claves; mayúsculas y espacios del color no cambian la clave', () => {
    expect(claveItem({ ...base, color: 'Negro' })).not.toBe(claveItem({ ...base, color: 'Azul' }))
    expect(claveItem({ ...base, color: '  AZUL   Marino ' })).toBe(claveItem({ ...base, color: 'azul marino' }))
    expect(claveItem({ ...base, color: 'azul marino' })).toBe('A36|azul marino')
    expect(claveItem({ ...base, color: null })).toBe('A36')
  })
  it('con producto sin código usa el id; sin producto, el código del proveedor', () => {
    expect(claveItem({ ...base, productoCodigo: null, color: null })).toBe('P1')
    expect(claveItem({ productoCodigo: null, productoId: null, codigoProveedor: 'ks-01', fila: 7, color: null, huellaLista: HUELLA })).toBe('prov:KS01')
  })
  it('M1: sin producto ni código, la fila va con la lista: la fila 7 de dos listas distintas son dos ítems', () => {
    const sinCodigo = { productoCodigo: null, productoId: null, codigoProveedor: '  ', fila: 7, color: null }
    expect(claveItem({ ...sinCodigo, huellaLista: HUELLA })).toBe('prov:a1b2c3d4e5f6:fila-7')
    expect(claveItem({ ...sinCodigo, huellaLista: HUELLA2 })).not.toBe(claveItem({ ...sinCodigo, huellaLista: HUELLA }))
  })
})

describe('proyectarItems', () => {
  const ev = (id: string, detalle: Record<string, unknown>, created_at: string, tipo = 'item_agregado'): EventoNota => ({ id, tipo, detalle, created_at })
  const aporte = (huella: string, f: number, cantidad: number, precio: number | null, p: Partial<AporteNota> = {}) =>
    detalleDeAporte({
      plataforma: 'gomarket', clave_item: 'PNE040288', huella_lista: huella, importacion_id: IMP, fila_numero: f, producto_id: 'p-tv',
      codigo: 'PNE040288', nombre: 'Smart TV', color: null, cantidad, precio, ...p,
    })

  it('el detalle guarda la huella de la lista y la fila', () => {
    expect(aporte(HUELLA, 4, 1, 1)).toMatchObject({ huella_lista: HUELLA, fila_numero: 4 })
  })

  it('dos listas distintas del mismo ítem: suma, queda el precio más reciente y avisa el cambio', () => {
    // Llegan desordenados: se ordena por fecha
    const r = proyectarItems([
      ev('e2', aporte(HUELLA2, 9, 20, 120), '2026-12-12T11:00:00.000Z'),
      ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
    ])
    expect(r.items).toEqual([
      { clave_item: 'PNE040288', producto_id: 'p-tv', importacion_id: IMP, fila_numero: 9, codigo: 'PNE040288', nombre: 'Smart TV', color: null, cantidad: 70, precio: 120 },
    ])
    expect(r.avisos).toEqual(['Smart TV: precio actualizado de $100 a $120'])
    expect(r.avisosDetalle).toEqual([{ clave_item: 'PNE040288', eventoId: 'e2', aviso: 'Smart TV: precio actualizado de $100 a $120' }])
  })

  it('el precio va con formato argentino', () => {
    const r = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 1, 206611.57), '2026-12-12T10:00:00.000Z'),
      ev('e2', aporte(HUELLA2, 4, 1, 210000), '2026-12-12T11:00:00.000Z'),
    ])
    expect(r.avisos).toEqual(['Smart TV: precio actualizado de $206.611,57 a $210.000'])
  })

  it('dos filas de la MISMA lista con precios distintos: suman y no avisan (el aviso compara listas)', () => {
    const r = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 5, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', aporte(HUELLA, 5, 5, 110), '2026-12-12T10:00:00.000Z'),
    ])
    expect(r.items[0].cantidad).toBe(10)
    expect(r.avisos).toEqual([])
  })

  it('el mismo evento repetido en la entrada cuenta una sola vez; mismo precio no avisa', () => {
    const e = ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z')
    const r = proyectarItems([e, { ...e }, ev('e3', aporte(HUELLA2, 4, 5, 100), '2026-12-12T12:00:00.000Z')])
    expect(r.items[0].cantidad).toBe(55)
    expect(r.avisos).toEqual([])
  })

  it('un aporte en 0 (fila que dejó de tener cantidad) no define nombre ni precio si hay otro con cantidad, y no avisa', () => {
    const r = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', aporte(HUELLA2, 9, 0, 999, { nombre: 'Otro nombre', importacion_id: 'imp-2', fila_numero: 9 }), '2026-12-12T11:00:00.000Z'),
    ])
    expect(r.items).toEqual([expect.objectContaining({ cantidad: 50, precio: 100, nombre: 'Smart TV', importacion_id: IMP, fila_numero: 4 })])
    expect(r.avisos).toEqual([])
    // Si todos están en 0, el ítem queda en 0 (la pantalla lo oculta)
    expect(proyectarItems([ev('e2', aporte(HUELLA2, 9, 0, 999), '2026-12-12T11:00:00.000Z')]).items[0].cantidad).toBe(0)
  })

  it('item_modificado suma su delta y nunca deja la cantidad negativa', () => {
    const r = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', { clave_item: 'PNE040288', delta: -80 }, '2026-12-12T11:00:00.000Z', 'item_modificado'),
    ])
    expect(r.items[0].cantidad).toBe(0)
    const r2 = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', { clave_item: 'PNE040288', delta: -10 }, '2026-12-12T11:00:00.000Z', 'item_modificado'),
    ])
    expect(r2.items[0].cantidad).toBe(40)
  })

  it('ítems distintos quedan separados; los eventos de estado no tocan ítems', () => {
    const otro = aporte(HUELLA, 5, 3, 10, { clave_item: 'OTRO', nombre: 'Otro' })
    const r = proyectarItems([
      ev('e1', aporte(HUELLA, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', otro, '2026-12-12T10:00:00.000Z'),
      ev('e3', { de: 'abierta', a: 'cerrada' }, '2026-12-12T13:00:00.000Z', 'estado'),
    ])
    expect(r.items.map(i => [i.clave_item, i.cantidad]).sort()).toEqual([['OTRO', 3], ['PNE040288', 50]])
  })

  it('revisión 13/12 (4): el piso en 0 se aplica al final: el orden entre una edición manual y un aporte no cambia el total', () => {
    const ag = (created_at: string) => ({ id: 'a', tipo: 'item_agregado', created_at, detalle: { clave_item: 'X', cantidad: 6, huella_lista: 'h' } })
    const mod = { id: 'm', tipo: 'item_modificado', created_at: '2026-12-12T11:00:00.000Z', detalle: { clave_item: 'X', delta: -2 } }
    expect(proyectarItems([ag('2026-12-12T10:00:00.000Z'), mod]).items[0].cantidad).toBe(4)
    expect(proyectarItems([mod, ag('2026-12-12T12:00:00.000Z')]).items[0].cantidad).toBe(4)
    expect(proyectarItems([mod]).items[0].cantidad).toBe(0)
  })

})
