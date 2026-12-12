import { describe, it, expect } from 'vitest'
import {
  detectarFilaEncabezado,
  proponerMapeo,
  firmaEncabezados,
  elegirHoja,
  extraerFilas,
  LIMITE_FILAS,
} from '@/lib/compras-import/lectura'

const conLogo: unknown[][] = [
  ['DISTRIBUIDORA SYNA S.A.'],
  ['Lista de precios 12/12/2026', null, null],
  [],
  ['Condiciones: contado', null, null, null],
  ['Cód. Art.', 'Descripción', 'Marca', 'Precio USD', 'Cód. barras'],
  ['A-1', 'Cable USB-C', 'Genérico', 3.5, '7790895000782'],
]

describe('detectarFilaEncabezado', () => {
  it('saltea logo, fecha y condiciones: encuentra la primera fila con 3+ títulos reconocibles', () => {
    expect(detectarFilaEncabezado(conLogo)).toBe(4)
  })
  it('devuelve null si no hay encabezado reconocible', () => {
    expect(detectarFilaEncabezado([['a', 'b'], [1, 2], ['x', 3]])).toBeNull()
  })
  it('una fila con solo dos títulos no alcanza', () => {
    expect(detectarFilaEncabezado([['Código', 'Descripción', 'Otro'], ['Código', 'Detalle', 'Costo']])).toBe(1)
  })
})

describe('proponerMapeo', () => {
  it('reconoce sinónimos y acentos; EAN gana sobre código en "Cód. barras"', () => {
    expect(proponerMapeo(conLogo[4])).toEqual({ codigo: 0, descripcion: 1, marca: 2, precio: 3, ean: 4 })
  })
  it('sku / detalle / costo / rubro / color / iva', () => {
    expect(proponerMapeo(['SKU', 'Detalle', 'Costo', 'Rubro', 'Color', 'IVA %'])).toEqual({
      codigo: 0, descripcion: 1, precio: 2, categoria_proveedor: 3, color: 4, alicuota_iva: 5,
    })
  })
  it('part number, producto, neto, "$"', () => {
    expect(proponerMapeo(['Part Number', 'Producto', '$'])).toEqual({ codigo: 0, descripcion: 1, precio: 2 })
    expect(proponerMapeo(['Art', 'Producto', 'Neto'])).toEqual({ codigo: 0, descripcion: 1, precio: 2 })
  })
  it('cada campo se asigna una sola vez: la primera columna gana', () => {
    expect(proponerMapeo(['Código', 'Descripción', 'Precio lista', 'Precio oferta'])).toEqual({
      codigo: 0, descripcion: 1, precio: 2,
    })
  })
})

describe('firmaEncabezados', () => {
  it('normaliza mayúsculas, acentos, espacios y vacíos finales', () => {
    expect(firmaEncabezados([' Código ', 'DESCRIPCIÓN', 'Precio  USD', null, ''])).toBe('codigo|descripcion|precio usd')
    expect(firmaEncabezados(['codigo', 'descripcion', 'precio usd'])).toBe('codigo|descripcion|precio usd')
  })
  it('cambia si cambia el formato', () => {
    expect(firmaEncabezados(['Código', 'Precio', 'Descripción'])).not.toBe(firmaEncabezados(['Código', 'Descripción', 'Precio']))
  })
})

describe('elegirHoja', () => {
  it('propone la hoja con más filas con precio', () => {
    const portada = [['Bienvenidos'], ['Condiciones']]
    const celulares = [['Código', 'Descripción', 'Precio'], ['A', 'x', 10], ['B', 'y', 20]]
    const accesorios = [['Código', 'Descripción', 'Precio'], ['A', 'x', 10], ['B', 'y', 20], ['C', 'z', 30]]
    expect(elegirHoja([
      { nombre: 'Portada', matriz: portada },
      { nombre: 'Celulares', matriz: celulares },
      { nombre: 'Accesorios', matriz: accesorios },
    ])).toBe('Accesorios')
  })
  it('sin hojas con precio: la primera', () => {
    expect(elegirHoja([{ nombre: 'H1', matriz: [['a']] }, { nombre: 'H2', matriz: [] }])).toBe('H1')
    expect(elegirHoja([])).toBeNull()
  })
})

describe('extraerFilas', () => {
  const matriz: unknown[][] = [
    ['Código', 'Descripción', 'Precio'],
    ['CN-1', 'Cargador', 9000],
    [],
    ['LÍNEA BLANCA', null, null],
    ['PH-HL300', 'Heladera Philco 300L', 650000],
    [null, null, null],
    ['AIRES'],
    ['AA-1', 'Aire 3000 frigorías', 800000],
    ['TOTAL', null, 1459000],
  ]
  const r = extraerFilas(matriz, 0, { codigo: 0, descripcion: 1, precio: 2 })

  it('ignora vacías, secciones y totales; numera con la fila de la planilla (1-based)', () => {
    expect(r.filas.map(f => f.fila)).toEqual([2, 5, 8])
    expect(r.ignoradas).toEqual([
      { fila: 4, motivo: 'seccion' },
      { fila: 7, motivo: 'seccion' },
      { fila: 9, motivo: 'total' },
    ])
  })
  it('devuelve el texto de las filas tomadas como sección, con su número de fila', () => {
    expect(r.secciones).toEqual([
      { fila: 4, texto: 'LÍNEA BLANCA' },
      { fila: 7, texto: 'AIRES' },
    ])
  })
  it('las filas de sección dan la categoría del proveedor de las siguientes', () => {
    expect(r.filas.map(f => f.categoria_proveedor)).toEqual([null, 'LÍNEA BLANCA', 'AIRES'])
  })
  it('si el perfil tiene columna de categoría, manda la columna (la sección solo si la celda está vacía)', () => {
    const m: unknown[][] = [
      ['Código', 'Descripción', 'Precio', 'Rubro'],
      ['LÍNEA BLANCA'],
      ['A', 'Heladera', 10, 'Heladeras'],
      ['B', 'Lavarropas', 20, null],
    ]
    const x = extraerFilas(m, 0, { codigo: 0, descripcion: 1, precio: 2, categoria_proveedor: 3 })
    expect(x.filas.map(f => f.categoria_proveedor)).toEqual(['Heladeras', 'LÍNEA BLANCA'])
  })
  it('guarda la fila original con los títulos como claves y los valores crudos', () => {
    expect(r.filas[0]).toMatchObject({
      codigo: 'CN-1', descripcion: 'Cargador', precio: 9000,
      original: { 'Código': 'CN-1', 'Descripción': 'Cargador', 'Precio': 9000 },
    })
  })
  it('una fila sin precio pero con código y descripción NO es sección (queda para marcar error)', () => {
    const x = extraerFilas([['Código', 'Descripción', 'Precio'], ['PH-LV8', 'Lavarropas', null]], 0, { codigo: 0, descripcion: 1, precio: 2 })
    expect(x.filas).toHaveLength(1)
  })
  it(`rechaza más de ${LIMITE_FILAS} filas de datos`, () => {
    const m: unknown[][] = [['Código', 'Descripción', 'Precio']]
    for (let i = 0; i < LIMITE_FILAS + 1; i++) m.push([`C${i}`, 'x', 1])
    const x = extraerFilas(m, 0, { codigo: 0, descripcion: 1, precio: 2 })
    expect(x.error).toMatch(/5\.000 filas/)
    expect(x.filas).toEqual([])
  })
  it('exactamente el límite pasa', () => {
    const m: unknown[][] = [['Código', 'Descripción', 'Precio']]
    for (let i = 0; i < LIMITE_FILAS; i++) m.push([`C${i}`, 'x', 1])
    expect(extraerFilas(m, 0, { codigo: 0, descripcion: 1, precio: 2 }).filas).toHaveLength(LIMITE_FILAS)
  })
})

describe('correcciones de la revisión: sección vs. producto sin precio (8)', () => {
  const mapeo = { codigo: 0, descripcion: 1, precio: 2 }
  it('texto solo en la columna de DESCRIPCIÓN con precio vacío es un producto (Precio vacío), no una sección', () => {
    const m = [['Código', 'Descripción', 'Precio'], ['SECCIÓN', null, null], [null, 'Lavarropas 8kg', null], ['H1', 'Heladera', 1000]]
    const r = extraerFilas(m, 0, mapeo)
    expect(r.ignoradas).toEqual([{ fila: 2, motivo: 'seccion' }])
    expect(r.filas.map(f => f.descripcion)).toEqual(['Lavarropas 8kg', 'Heladera'])
    expect(r.filas[1].categoria_proveedor).toBe('SECCIÓN')
  })
  it('si la descripción es la primera columna, el texto solo en ella también es producto', () => {
    const r = extraerFilas([['Descripción', 'Precio'], ['Lavarropas 8kg', null]], 0, { descripcion: 0, precio: 1 })
    expect(r.filas).toHaveLength(1)
    expect(r.ignoradas).toEqual([])
  })
})
