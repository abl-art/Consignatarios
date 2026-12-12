// Paso 5a: lógica pura de la nota de pedido (diseño 4.4 y 5.7). Aportes de una
// importación (solo filas con cantidad) y proyección de los ítems desde el
// libro de eventos (compras_nota_eventos).
import { describe, it, expect } from 'vitest'
import {
  aportesDeImportacion,
  claveItem,
  detalleDeAporte,
  idAporte,
  proyectarItems,
  type EventoNota,
  type FilaParaNota,
  type ProductoParaNota,
} from '@/lib/compras-import/nota'

const IMP = '67324310-0000-4000-8000-000000000001'
const IMP2 = '67324310-0000-4000-8000-000000000002'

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

describe('aportesDeImportacion', () => {
  it('solo aportan las filas con cantidad > 0; una tildada sin cantidad no va a la nota', () => {
    const a = aportesDeImportacion({
      importacionId: IMP,
      filas: [fila(2), fila(3), fila(4), fila(5)],
      decisiones: [{ fila: 2, cantidad: 3 }, { fila: 3, cantidad: null }, { fila: 4, cantidad: 0 }],
      productos: [],
    })
    expect(a.map(x => [x.fila_numero, x.cantidad])).toEqual([[2, 3]])
  })

  it('con producto: código, nombre y plataforma del producto; precio = costo_pesos', () => {
    const [a] = aportesDeImportacion({
      importacionId: IMP,
      filas: [fila(4, { codigo: 'BGH-B5023', descripcion: 'TV 50 BGH', costo_pesos: 206611.57, producto_id: 'p-tv', clasificacion: { plataforma: 'gocelular' } })],
      decisiones: [{ fila: 4, cantidad: 50 }],
      productos: [TV],
    })
    expect(a).toEqual({
      id: idAporte(IMP, 4),
      plataforma: 'gomarket',
      clave_item: 'PNE040288',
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
    const [a] = aportesDeImportacion({
      importacionId: IMP,
      filas: [fila(5, { codigo: 'KS-MOTO-G06', descripcion: 'Kit de Seguridad Moto G06', costo_pesos: 9000, clasificacion: { plataforma: 'gomarket' } })],
      decisiones: [{ fila: 5, cantidad: 3 }],
      productos: [],
    })
    expect(a).toMatchObject({ producto_id: null, codigo: 'KS-MOTO-G06', nombre: 'Kit de Seguridad Moto G06', plataforma: 'gomarket', clave_item: 'prov:KSMOTOG06', precio: 9000 })
  })

  it('sin plataforma en ningún lado: gocelular; el color sale de la fila original', () => {
    const [a] = aportesDeImportacion({
      importacionId: IMP,
      filas: [fila(2, { clasificacion: null, fila_original: { color: ' Negro ' } })],
      decisiones: [{ fila: 2, cantidad: 1 }],
      productos: [],
    })
    expect(a).toMatchObject({ plataforma: 'gocelular', color: 'Negro', clave_item: 'prov:PROV2|negro' })
  })

  it('un producto_id que ya no está en el catálogo se trata como sin producto (no rompe la clave foránea)', () => {
    const [a] = aportesDeImportacion({ importacionId: IMP, filas: [fila(2, { producto_id: 'p-borrado' })], decisiones: [{ fila: 2, cantidad: 1 }], productos: [] })
    expect(a).toMatchObject({ producto_id: null, codigo: 'PROV-2', clave_item: 'prov:PROV2' })
  })
})

describe('idAporte', () => {
  it('es estable y distinto por fila e importación', () => {
    expect(idAporte(IMP, 4)).toBe(idAporte(IMP, 4))
    expect(idAporte(IMP, 4)).not.toBe(idAporte(IMP, 5))
    expect(idAporte(IMP, 4)).not.toBe(idAporte(IMP2, 4))
    expect(idAporte(IMP, 4)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('claveItem', () => {
  const base = { productoCodigo: 'A-36', productoId: 'p-1', codigoProveedor: 'X', fila: 2 }
  it('mismo producto con dos colores: dos claves; mayúsculas y espacios del color no cambian la clave', () => {
    expect(claveItem({ ...base, color: 'Negro' })).not.toBe(claveItem({ ...base, color: 'Azul' }))
    expect(claveItem({ ...base, color: '  AZUL   Marino ' })).toBe(claveItem({ ...base, color: 'azul marino' }))
    expect(claveItem({ ...base, color: 'azul marino' })).toBe('A36|azul marino')
    expect(claveItem({ ...base, color: null })).toBe('A36')
  })
  it('con producto sin código usa el id; sin producto, el código del proveedor o la fila', () => {
    expect(claveItem({ ...base, productoCodigo: null, color: null })).toBe('P1')
    expect(claveItem({ productoCodigo: null, productoId: null, codigoProveedor: 'ks-01', fila: 7, color: null })).toBe('prov:KS01')
    expect(claveItem({ productoCodigo: null, productoId: null, codigoProveedor: '  ', fila: 7, color: null })).toBe('prov:fila-7')
  })
})

describe('proyectarItems', () => {
  const ev = (id: string, tipo: string, detalle: Record<string, unknown>, created_at: string): EventoNota => ({ id, tipo, detalle, created_at })
  const aporte = (imp: string, f: number, cantidad: number, precio: number) =>
    detalleDeAporte({
      id: idAporte(imp, f), plataforma: 'gomarket', clave_item: 'PNE040288', importacion_id: imp, fila_numero: f, producto_id: 'p-tv',
      codigo: 'PNE040288', nombre: 'Smart TV', color: null, cantidad, precio,
    })

  it('dos aportes del mismo ítem: suma, queda el precio más reciente y avisa el cambio', () => {
    // Llegan desordenados: se ordena por fecha
    const r = proyectarItems([
      ev('e2', 'item_agregado', aporte(IMP2, 9, 20, 120), '2026-12-12T11:00:00.000Z'),
      ev('e1', 'item_agregado', aporte(IMP, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
    ])
    expect(r.items).toEqual([
      { clave_item: 'PNE040288', producto_id: 'p-tv', importacion_id: IMP2, fila_numero: 9, codigo: 'PNE040288', nombre: 'Smart TV', color: null, cantidad: 70, precio: 120 },
    ])
    expect(r.avisos).toEqual(['Smart TV: precio actualizado de $100 a $120'])
    expect(r.avisosDetalle).toEqual([{ clave_item: 'PNE040288', eventoId: 'e2', aviso: 'Smart TV: precio actualizado de $100 a $120' }])
  })

  it('el precio va con formato argentino', () => {
    const r = proyectarItems([
      ev('e1', 'item_agregado', aporte(IMP, 4, 1, 206611.57), '2026-12-12T10:00:00.000Z'),
      ev('e2', 'item_agregado', aporte(IMP2, 4, 1, 210000), '2026-12-12T11:00:00.000Z'),
    ])
    expect(r.avisos).toEqual(['Smart TV: precio actualizado de $206.611,57 a $210.000'])
  })

  it('el mismo evento repetido en la entrada cuenta una sola vez; mismo precio no avisa', () => {
    const e = ev('e1', 'item_agregado', aporte(IMP, 4, 50, 100), '2026-12-12T10:00:00.000Z')
    const r = proyectarItems([e, { ...e }, ev('e3', 'item_agregado', aporte(IMP2, 4, 5, 100), '2026-12-12T12:00:00.000Z')])
    expect(r.items[0].cantidad).toBe(55)
    expect(r.avisos).toEqual([])
  })

  it('item_modificado suma su delta y nunca deja la cantidad negativa', () => {
    const r = proyectarItems([
      ev('e1', 'item_agregado', aporte(IMP, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', 'item_modificado', { clave_item: 'PNE040288', delta: -80 }, '2026-12-12T11:00:00.000Z'),
    ])
    expect(r.items[0].cantidad).toBe(0)
    const r2 = proyectarItems([
      ev('e1', 'item_agregado', aporte(IMP, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', 'item_modificado', { clave_item: 'PNE040288', delta: -10 }, '2026-12-12T11:00:00.000Z'),
    ])
    expect(r2.items[0].cantidad).toBe(40)
  })

  it('ítems distintos quedan separados; los eventos de estado no tocan ítems', () => {
    const otro = { ...aporte(IMP, 5, 3, 10), clave_item: 'OTRO', nombre: 'Otro' }
    const r = proyectarItems([
      ev('e1', 'item_agregado', aporte(IMP, 4, 50, 100), '2026-12-12T10:00:00.000Z'),
      ev('e2', 'item_agregado', otro, '2026-12-12T10:00:00.000Z'),
      ev('e3', 'estado', { de: 'abierta', a: 'cerrada' }, '2026-12-12T13:00:00.000Z'),
    ])
    expect(r.items.map(i => [i.clave_item, i.cantidad]).sort()).toEqual([['OTRO', 3], ['PNE040288', 50]])
  })
})
