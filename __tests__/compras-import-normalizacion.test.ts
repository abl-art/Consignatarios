import { describe, it, expect } from 'vitest'
import {
  codigoMostrado,
  claveComparacion,
  claveDescripcion,
  normalizarEan,
  leerNumero,
  leerPrecio,
  leerAlicuota,
  netoDeIva,
  redondear2,
  costoEnPesos,
  codigoProvisorio,
  agruparDuplicados,
} from '@/lib/compras-import/normalizacion'

describe('codigoMostrado', () => {
  it('espacios, invisibles, minúsculas y espacios internos', () => {
    expect(codigoMostrado('  sm-a366bzkaaro\u00a0')).toEqual({ codigo: 'SM-A366BZKAARO', error: null })
    expect(codigoMostrado('ab\u200b  cd\n')).toEqual({ codigo: 'AB CD', error: null })
    expect(codigoMostrado('ab   cd')).toEqual({ codigo: 'AB CD', error: null })
  })
  it('celda numérica sin .0 ni notación científica', () => {
    expect(codigoMostrado(1001)).toEqual({ codigo: '1001', error: null })
    expect(codigoMostrado(7790895000782)).toEqual({ codigo: '7790895000782', error: null })
  })
  it('número leído como científico (texto "7.79E+12") es error', () => {
    const r = codigoMostrado('7.79E+12')
    expect(r.codigo).toBeNull()
    expect(r.error).toMatch(/notación científica \(7\.79E\+12\)/)
  })
  it('número más grande que lo que JS representa exacto: error (se perdieron dígitos)', () => {
    expect(codigoMostrado(12345678901234567890).error).toMatch(/notación científica|dígitos/)
  })
  it('vacío → null sin error', () => {
    expect(codigoMostrado('   ')).toEqual({ codigo: null, error: null })
    expect(codigoMostrado(null)).toEqual({ codigo: null, error: null })
  })
})

describe('claveComparacion', () => {
  it('sin guiones, barras, puntos ni espacios', () => {
    expect(claveComparacion('SM-A366B/ZK.AA RO')).toBe('SMA366BZKAARO')
  })
  it('sin ceros a la izquierda: 00123 y 123 colisionan', () => {
    expect(claveComparacion('00123')).toBe('123')
    expect(claveComparacion('123')).toBe('123')
    expect(claveComparacion('0-0123')).toBe('123')
  })
  it('un código solo de ceros queda "0"', () => {
    expect(claveComparacion('000')).toBe('0')
  })
  it('es idempotente', () => {
    expect(claveComparacion(claveComparacion('00-12.3'))).toBe('123')
  })
})

describe('claveDescripcion (filas sin código)', () => {
  it('normaliza acentos, mayúsculas y puntuación, con el color', () => {
    expect(claveDescripcion('Funda para Tablet 10"', null)).toBe('DESC:FUNDA PARA TABLET 10')
    expect(claveDescripcion('funda  para tablet 10', null)).toBe('DESC:FUNDA PARA TABLET 10')
    expect(claveDescripcion('Funda', 'Azul')).not.toBe(claveDescripcion('Funda', 'Rojo'))
  })
})

describe('normalizarEan', () => {
  it('EAN-13 válido', () => {
    expect(normalizarEan('7790895000782')).toEqual({ ean: '7790895000782', error: null, aviso: null })
    expect(normalizarEan(7790895000782)).toEqual({ ean: '7790895000782', error: null, aviso: null })
  })
  it('UPC de 12 dígitos se completa con cero adelante', () => {
    // 012345678905 es un UPC-A válido → 0012345678905
    expect(normalizarEan('012345678905').ean).toBe('0012345678905')
    expect(normalizarEan('12345678905').ean).toBeNull() // 11 dígitos: inválido
  })
  it('los ceros a la izquierda cuentan (no se recortan)', () => {
    expect(normalizarEan('0012345678905').ean).toBe('0012345678905')
  })
  it('EAN en notación científica es error', () => {
    const r = normalizarEan('7.79E+12')
    expect(r.ean).toBeNull()
    expect(r.error).toMatch(/notación científica/)
  })
  it('dígito verificador inválido: se ignora con aviso, no es error', () => {
    expect(normalizarEan('7790895000783')).toEqual({ ean: null, error: null, aviso: 'EAN inválido (7790895000783): no se usa para cruzar' })
  })
  it('vacío', () => {
    expect(normalizarEan(null)).toEqual({ ean: null, error: null, aviso: null })
  })
})

describe('leerNumero / leerPrecio', () => {
  it('1.234,56 y 1,234.56 sin importar el formato', () => {
    for (const f of ['coma', 'punto', null] as const) {
      expect(leerNumero('1.234,56', f).valor).toBe(1234.56)
      expect(leerNumero('1,234.56', f).valor).toBe(1234.56)
    }
  })
  it('$ 1.234: miles con formato coma, decimal con formato punto, ambiguo sin formato', () => {
    expect(leerNumero('$ 1.234', 'coma').valor).toBe(1234)
    expect(leerNumero('$ 1.234', 'punto').valor).toBe(1.234)
    expect(leerNumero('$ 1.234', null)).toEqual({ valor: null, error: 'ambiguo' })
    expect(leerNumero('1,234', null)).toEqual({ valor: null, error: 'ambiguo' })
  })
  it('sin ambigüedad no hace falta formato', () => {
    expect(leerNumero('1.234.567', null).valor).toBe(1234567)
    expect(leerNumero('150.5', null).valor).toBe(150.5)
    expect(leerNumero('12,50', null).valor).toBe(12.5)
  })
  it('USD 150, U$S 1.200,00, números nativos', () => {
    expect(leerNumero('USD 150', null).valor).toBe(150)
    expect(leerNumero('U$S 1.200,00', 'coma').valor).toBe(1200)
    expect(leerNumero(412000, null).valor).toBe(412000)
  })
  it('vacío, texto, negativo, cero', () => {
    expect(leerPrecio('', 'coma')).toEqual({ precio: null, error: 'Precio vacío' })
    expect(leerPrecio(null, 'coma')).toEqual({ precio: null, error: 'Precio vacío' })
    expect(leerPrecio('consultar', 'coma')).toEqual({ precio: null, error: 'Precio no es un número («consultar»)' })
    expect(leerPrecio('-100', 'coma')).toEqual({ precio: null, error: 'Precio negativo' })
    expect(leerPrecio('(100)', 'coma')).toEqual({ precio: null, error: 'Precio negativo' })
    expect(leerPrecio(0, 'coma')).toEqual({ precio: null, error: 'Precio en cero' })
    expect(leerPrecio('$ 1.234', null).error).toBe('Precio ambiguo (1.234): definí en el perfil si la coma o el punto es decimal')
    expect(leerPrecio('$ 1.234,5', 'coma')).toEqual({ precio: 1234.5, error: null })
  })
  it('formato coma con un punto que no agrupa de a 3 es ambiguo', () => {
    expect(leerNumero('150.5', 'coma').error).toBe('ambiguo')
  })
})

describe('leerAlicuota', () => {
  it('acepta 21, "10,5%", 0.105', () => {
    expect(leerAlicuota(21)).toBe(21)
    expect(leerAlicuota('10,5%')).toBe(10.5)
    expect(leerAlicuota(0.105)).toBe(10.5)
    expect(leerAlicuota('x')).toBeNull()
    expect(leerAlicuota(null)).toBeNull()
  })
})

describe('netoDeIva / redondeo / pesos', () => {
  it('sin IVA queda igual; con 21% y 10,5% se divide', () => {
    expect(netoDeIva(1000, false, 21)).toBe(1000)
    expect(netoDeIva(1210, true, 21)).toBe(1000)
    expect(netoDeIva(1105, true, 10.5)).toBe(1000)
    expect(netoDeIva(100, true, 21)).toBe(82.64)
  })
  it('redondeo a 2 decimales', () => {
    expect(redondear2(1.005)).toBe(1.01)
    expect(redondear2(2.344)).toBe(2.34)
  })
  it('dólares con tipo de cambio; sin cotización no hay costo en pesos', () => {
    expect(costoEnPesos(300, 'USD', 1150)).toBe(345000)
    expect(costoEnPesos(10.555, 'USD', 1)).toBe(10.56)
    expect(costoEnPesos(300, 'USD', null)).toBeNull()
    expect(costoEnPesos(412000, 'ARS', null)).toBe(412000)
  })
})

describe('codigoProvisorio', () => {
  it('PROV- + proveedor + huella de la descripción, determinístico', () => {
    const a = codigoProvisorio('5f2c9a1e-0000-4000-8000-000000000000', 'Funda para Tablet 10"')
    expect(a).toMatch(/^PROV-5F2C9A1E-[0-9A-F]{8}$/)
    expect(codigoProvisorio('5f2c9a1e-0000-4000-8000-000000000000', ' funda PARA tablet 10" ')).toBe(a)
    expect(codigoProvisorio('5f2c9a1e-0000-4000-8000-000000000000', 'Funda para Tablet 8"')).not.toBe(a)
  })
})

describe('agruparDuplicados', () => {
  it('misma clave y mismo precio: se fusiona en la primera', () => {
    const r = agruparDuplicados([
      { fila: 2, clave: 'A', precioNeto: 415000 },
      { fila: 3, clave: 'A', precioNeto: 415000 },
      { fila: 4, clave: 'B', precioNeto: 1 },
    ])
    expect(r.get(2)).toEqual({ rol: 'principal', otras: [3] })
    expect(r.get(3)).toEqual({ rol: 'fusionada', otras: [2] })
    expect(r.get(4)).toEqual({ rol: 'unica', otras: [] })
  })
  it('misma clave con dos precios: todas en conflicto', () => {
    const r = agruparDuplicados([
      { fila: 12, clave: 'A', precioNeto: 100 },
      { fila: 40, clave: 'A', precioNeto: 110 },
    ])
    expect(r.get(12)).toEqual({ rol: 'conflicto', otras: [40] })
    expect(r.get(40)).toEqual({ rol: 'conflicto', otras: [12] })
  })
  it('claves 00123 y 123 de la lista son la misma fila', () => {
    const r = agruparDuplicados([
      { fila: 2, clave: claveComparacion('00123'), precioNeto: 5 },
      { fila: 3, clave: claveComparacion('123'), precioNeto: 5 },
    ])
    expect(r.get(3)?.rol).toBe('fusionada')
  })
})
