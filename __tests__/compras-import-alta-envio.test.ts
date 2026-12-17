import { describe, expect, it } from 'vitest'
import { marcaDeAlta, prepararAltaGomarket } from '@/lib/compras-import/alta-envio'
import { esEan13Valido } from '@/lib/ean-provisorio'
import { filaAlta } from '@/lib/compras-import/escritura'
import { ENCABEZADOS_PLANILLA_ALTAS, filasPlanillaAltas } from '@/lib/compras-import/confirmacion'

const datos = { nombre: 'TV 43" BGH VIDAA', marca: 'BGH', categoria_id: 'cat-1' }

describe('prepararAltaGomarket', () => {
  it('sin EAN cargado va provisorio y sin número (el 299 lo genera Pedro), y queda lista', () => {
    const e = prepararAltaGomarket({ sku: 'PNE040289', ean: null, datos })
    expect(e.ean).toBeNull()
    expect(e.eanProvisorio).toBe(true)
    expect(e.llevaSerie).toBe(false)
    expect(e.faltantes).toEqual([])
  })
  it('el EAN del producto gana al de la lista; uno válido no es provisorio', () => {
    const e = prepararAltaGomarket({ sku: 'X', ean: '7790001000019', datos }, '7791234567898')
    expect(e.ean).toBe('7791234567898')
    expect(e.eanProvisorio).toBe(false)
    expect(prepararAltaGomarket({ sku: 'X', ean: '7791234567898', datos }).ean).toBe('7791234567898')
  })
  it('un EAN cargado que no es EAN-13 válido se avisa y se reemplaza por el provisorio', () => {
    const e = prepararAltaGomarket({ sku: 'ABC-1', ean: '7791234567890', datos })
    expect(esEan13Valido('7791234567890')).toBe(false)
    expect(e.ean).toBeNull()
    expect(e.eanProvisorio).toBe(true)
    expect(e.faltantes).toEqual([])
    expect(e.avisos.join(' ')).toMatch(/7791234567890.*no es válido/)
  })
  it('un UPC de 12 dígitos con cero adelante es un EAN-13 real (caso Turbo Magiclick)', () => {
    const e = prepararAltaGomarket({ sku: '102601026004', ean: '0102601026004', datos })
    expect(e.ean).toBe('0102601026004')
    expect(e.eanProvisorio).toBe(false)
    expect(e.faltantes).toEqual([])
  })
  it('dice qué falta: marca, categoría, nombre vacío', () => {
    expect(prepararAltaGomarket({ sku: 'X', ean: null, datos: { nombre: 'Algo' } }).faltantes).toEqual(['marca', 'categoría de GoMarket'])
    expect(prepararAltaGomarket({ sku: 'X', ean: null, datos: null }).faltantes).toContain('nombre')
  })
  it('un nombre de más de 60 caracteres va cortado, sin frenar; el color se busca en el nombre completo', () => {
    const largo = prepararAltaGomarket({ sku: 'X', ean: null, datos: { ...datos, nombre: `${'a'.repeat(59)} heladera blanca` } })
    // «Blanca » + nombre = 60, que es lo que admite Andreani
    expect(`Blanca ${largo.nombre}`).toHaveLength(60)
    expect(largo.variante).toBe('Blanca')
    expect(largo.faltantes).toEqual([])
    expect(largo.avisos.join()).toMatch(/van los primeros 53/)
  })
  it('lleva_serie solo si el alta lo marca', () => {
    expect(prepararAltaGomarket({ sku: 'X', ean: null, datos: { ...datos, lleva_serie: true } }).llevaSerie).toBe(true)
  })
})

describe('marcaDeAlta', () => {
  it('normaliza el casing y cae a la marca de una fila', () => {
    expect(marcaDeAlta({ marca: ' MAGICLICK ' })).toBe('Magiclick')
    expect(marcaDeAlta({ marca: 'BGH' })).toBe('BGH')
    expect(marcaDeAlta({ colores: [{ marca: null }, { marca: 'Oryx' }] })).toBe('Oryx')
    expect(marcaDeAlta({})).toBeNull()
  })
})

describe('el alta guarda la marca de la lista', () => {
  const ctx = { importacionId: 'imp', proveedorId: 'prov', proveedorNombre: 'BGH S.A.', ahora: '2026-12-14T00:00:00Z' }
  const color = { fila: 2, color: null, codigo: 'PNE1', ean: null, descripcion: 'TV', costoPesos: 1, precioOriginal: 1 }
  const base = {
    sku: 'PNE1', filas: [2], claves: [], costoPesos: 1, moneda: 'ARS', plataforma: 'gomarket', nombre: 'TV', categoria: 'TV',
    categoriaId: 'cat-1', grupo: null, ean: null, confianza: null, origen: null, claveModelo: null, productoExistente: null,
  }
  it('con columna Marca queda en datos.marca; sin ella, null', () => {
    const con = filaAlta({ ...base, colores: [{ ...color, marca: ' BGH ' }] } as never, ctx)
    expect(con.datos.marca).toBe('BGH')
    expect(filaAlta({ ...base, colores: [color] } as never, ctx).datos.marca).toBeNull()
  })
})

describe('planilla de altas con columnas de envío', () => {
  it('GoMarket muestra marca, EAN a enviar, serie y lo que falta; el resto queda vacío', () => {
    const fila = { plataforma: 'gomarket', sku: 'PH-1', color: null, ean: null, created_at: '2026-12-12T10:00:00Z', estado: 'pendiente', datos: { tipo: 'gomarket' } }
    const filas = filasPlanillaAltas([
      { ...fila, envio: { marca: 'BGH', ean: null, eanProvisorio: true, llevaSerie: false, faltantes: [] } },
      { ...fila, envio: { marca: null, ean: '7791234567898', eanProvisorio: false, llevaSerie: true, faltantes: ['marca'] } },
      { ...fila, plataforma: 'gocelular' },
    ])
    const n = ENCABEZADOS_PLANILLA_ALTAS.length
    expect(filas.every(f => f.length === n)).toBe(true)
    expect(filas[1].slice(-4)).toEqual(['BGH', 'Provisorio (lo genera GoMarket)', 'No', 'Nada: listo para enviar'])
    expect(filas[2].slice(-4)).toEqual([null, '7791234567898', 'Sí', 'marca'])
    expect(filas[3].slice(-4)).toEqual([null, null, null, null])
  })
})
