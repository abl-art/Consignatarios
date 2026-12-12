import { describe, it, expect } from 'vitest'
import {
  armarFilasAnteriores,
  armarProductosCatalogo,
  cotizacionAnterior,
  esTablaFaltante,
  productosConBonoNoTerminado,
  validarPerfil,
  validarPrevisualizar,
  MAX_CELDA,
} from '@/lib/compras-import/carga'
import { LIMITE_FILAS } from '@/lib/compras-import/lectura'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'

const fila = (n: number, extra: Record<string, unknown> = {}) => ({
  fila: n, codigo: 'A-1', descripcion: 'Algo', precio: 100, marca: null, ean: null, color: null, alicuota_iva: null,
  categoria_proveedor: null, original: { secreto: 'no viaja' }, ...extra,
})
const entrada = (p: Record<string, unknown> = {}) => ({
  proveedorId: PROV,
  filas: [fila(2)],
  perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma' },
  cotizacion: null,
  recalcularPorCotizacion: false,
  ...p,
})

describe('esTablaFaltante', () => {
  it('reconoce tabla inexistente por código de Postgres o de PostgREST', () => {
    expect(esTablaFaltante({ code: '42P01', message: 'relation "x" does not exist' })).toBe(true)
    expect(esTablaFaltante({ code: 'PGRST205', message: "Could not find the table 'public.x' in the schema cache" })).toBe(true)
    expect(esTablaFaltante({ message: 'Could not find the table public.x in the schema cache' })).toBe(true)
  })
  it('otros errores no son tabla faltante', () => {
    expect(esTablaFaltante(null)).toBe(false)
    expect(esTablaFaltante({ code: '42501', message: 'permission denied' })).toBe(false)
  })
})

describe('armarProductosCatalogo', () => {
  it('suma los proveedores que tienen precio para cada producto, sin repetir', () => {
    const r = armarProductosCatalogo(
      [{ id: 'p1', codigo: 'C1', nombre: 'Uno', plataforma: 'gocelular' }, { id: 'p2', codigo: null, nombre: null, plataforma: null }],
      [{ producto_id: 'p1', proveedor_id: 'a' }, { producto_id: 'p1', proveedor_id: 'b' }, { producto_id: 'p1', proveedor_id: 'a' }],
    )
    expect(r).toEqual([
      { id: 'p1', codigo: 'C1', nombre: 'Uno', plataforma: 'gocelular', proveedores: ['a', 'b'] },
      { id: 'p2', codigo: null, nombre: '', plataforma: null, proveedores: [] },
    ])
  })
})

describe('armarFilasAnteriores', () => {
  const base = { clave_comparacion: 'K', producto_id: null, moneda: 'USD', incluye_iva: false, alicuota_iva: '21', cotizacion: '1100', costo_pesos: '330000' }
  it('paso 3b: descarta las filas «Con error» y marca si la importación aplicó costos', () => {
    const r = armarFilasAnteriores(
      [
        { id: 'i1', aplicada_at: '2026-12-03T12:00:00Z', estado: 'aplicada', contadores: { costos_actualizados: 2 } },
        { id: 'i2', aplicada_at: '2026-12-01T12:00:00Z', estado: 'aplicada', contadores: { filas: 3 } },
      ],
      [
        { ...base, importacion_id: 'i1', precio_original: '300', resultado: 'cambiado' } as never,
        { ...base, clave_comparacion: 'B', importacion_id: 'i1', precio_original: '450', resultado: 'error' } as never,
        { ...base, clave_comparacion: 'C', importacion_id: 'i2', precio_original: '100', resultado: 'sin_cambios' } as never,
      ],
    )
    expect(r.map(f => [f.clave_comparacion, f.aplico_costos])).toEqual([['K', true], ['C', false]])
  })
  it('solo filas de importaciones aplicadas, con su fecha y números convertidos', () => {
    const r = armarFilasAnteriores(
      [{ id: 'i1', aplicada_at: '2026-12-03T12:00:00Z', estado: 'aplicada' }, { id: 'i2', aplicada_at: null, estado: 'previsualizada' }],
      [
        { ...base, importacion_id: 'i1', precio_original: '300' } as never,
        { ...base, importacion_id: 'i2', precio_original: '999' } as never,
        { ...base, importacion_id: 'otra', precio_original: '1' } as never,
      ],
    )
    expect(r).toEqual([{
      clave_comparacion: 'K', producto_id: null, precio_original: 300, moneda: 'USD', incluye_iva: false, alicuota_iva: 21,
      cotizacion: 1100, costo_pesos: 330000, aplicada_at: '2026-12-03T12:00:00Z',
    }])
  })
})

describe('cotizacionAnterior', () => {
  it('la de la importación en dólares más reciente', () => {
    const f = (cot: number | null, fecha: string, moneda = 'USD') => ({
      clave_comparacion: 'K', producto_id: null, precio_original: 1, moneda, incluye_iva: false, alicuota_iva: 21,
      cotizacion: cot, costo_pesos: 1, aplicada_at: fecha,
    })
    expect(cotizacionAnterior([f(1000, '2026-11-01'), f(1100, '2026-12-01'), f(5, '2026-12-10', 'ARS'), f(null, '2026-12-11')]))
      .toEqual({ valor: 1100, fecha: '2026-12-01' })
    expect(cotizacionAnterior([])).toBeNull()
  })
})

describe('productosConBonoNoTerminado', () => {
  const hoy = '2026-12-12'
  it('vigente, por empezar, sin fecha de fin y que vence hoy cuentan; vencida con precio repuesto no', () => {
    const r = productosConBonoNoTerminado([
      { productoId: 'vigente', hasta: '2026-12-20' },
      { productoId: 'por-empezar', hasta: '2027-01-31' },
      { productoId: 'sin-fin', hasta: undefined },
      { productoId: 'vence-hoy', hasta: '2026-12-12' },
      { productoId: 'vencida', hasta: '2026-12-11', precioRepuestoAt: '2026-12-12T03:00:00Z' },
    ], hoy)
    expect(r.sort()).toEqual(['por-empezar', 'sin-fin', 'vence-hoy', 'vigente'])
  })
  it('3: vencida SIN precio repuesto (el cron todavía la va a republicar) lleva candado, sea cual sea la fecha', () => {
    expect(productosConBonoNoTerminado([
      { productoId: 'vencida-ayer', hasta: '2026-12-11', precioRepuestoAt: null },
      { productoId: 'vencida-hace-meses', hasta: '2026-01-01' },
    ], hoy).sort()).toEqual(['vencida-hace-meses', 'vencida-ayer'].sort())
  })
  it('un producto con una campaña vencida y otra futura queda marcado (una vez)', () => {
    expect(productosConBonoNoTerminado([{ productoId: 'p', hasta: '2026-01-01' }, { productoId: 'p', hasta: '2027-01-01' }, { productoId: 'p', hasta: null }], hoy))
      .toEqual(['p'])
  })
})

describe('validarPrevisualizar', () => {
  it('acepta una entrada válida y arma un objeto nuevo sin `original` ni claves extra', () => {
    const r = validarPrevisualizar({ ...entrada(), extra: 'x' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.valor.filas[0].original).toEqual({})
    expect(r.valor).not.toHaveProperty('extra')
    expect(r.valor.filas[0]).toMatchObject({ fila: 2, codigo: 'A-1', precio: 100, categoria_proveedor: null })
  })

  it('recorta textos largos', () => {
    const r = validarPrevisualizar(entrada({ filas: [fila(2, { descripcion: 'x'.repeat(5000), categoria_proveedor: 'c'.repeat(900) })] }))
    expect(r.ok && (r.valor.filas[0].descripcion as string).length).toBe(MAX_CELDA)
    expect(r.ok && (r.valor.filas[0].categoria_proveedor as string).length).toBe(MAX_CELDA)
  })

  it.each([
    ['no es objeto', null],
    ['proveedor no uuid', entrada({ proveedorId: "1' or 1=1" })],
    ['sin filas', entrada({ filas: [] })],
    ['filas no es array', entrada({ filas: 'x' })],
    ['más del límite', entrada({ filas: Array.from({ length: LIMITE_FILAS + 1 }, (_, i) => fila(i + 2)) })],
    ['celda objeto', entrada({ filas: [fila(2, { precio: { $gt: 0 } })] })],
    ['celda NaN', entrada({ filas: [fila(2, { precio: NaN })] })],
    ['número de fila inválido', entrada({ filas: [fila(0)] })],
    ['fila repetida', entrada({ filas: [fila(2), fila(2)] })],
    ['moneda inválida', entrada({ perfil: { moneda: 'EUR', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma' } })],
    ['alícuota fuera de rango', entrada({ perfil: { moneda: 'ARS', incluyeIva: true, alicuotaIva: 210, formatoNumero: 'coma' } })],
    ['formato inválido', entrada({ perfil: { moneda: 'ARS', incluyeIva: true, alicuotaIva: 21, formatoNumero: 'x' } })],
    ['cotización negativa', entrada({ cotizacion: -1 })],
    ['cotización texto', entrada({ cotizacion: '1100' })],
    ['interruptor no booleano', entrada({ recalcularPorCotizacion: 'si' })],
    ['categoría no texto', entrada({ filas: [fila(2, { categoria_proveedor: 5 })] })],
  ])('rechaza: %s', (_n, input) => {
    const r = validarPrevisualizar(input)
    expect(r.ok).toBe(false)
  })
})

describe('validarPerfil', () => {
  const perfil = (p: Record<string, unknown> = {}) => ({
    proveedorId: PROV, nombre: null, firmaEncabezados: 'codigo|descripcion|precio', hoja: 'Hoja1', filaEncabezado: 2,
    columnas: { codigo: 0, descripcion: 1, precio: 2 }, moneda: 'USD', incluyeIva: true, alicuotaIva: 10.5,
    formatoNumero: 'punto', plataformaDefault: 'gocelular', plazoDefault: null, ...p,
  })
  it('acepta un perfil válido', () => {
    const r = validarPerfil(perfil())
    expect(r).toMatchObject({ ok: true, valor: { columnas: { codigo: 0, descripcion: 1, precio: 2 }, moneda: 'USD', alicuotaIva: 10.5 } })
  })
  it('el código puede faltar (supuesto S1)', () => {
    expect(validarPerfil(perfil({ columnas: { descripcion: 0, precio: 1 } })).ok).toBe(true)
  })
  it.each([
    ['sin descripción', perfil({ columnas: { codigo: 0, precio: 2 } })],
    ['sin precio', perfil({ columnas: { codigo: 0, descripcion: 1 } })],
    ['campo desconocido', perfil({ columnas: { descripcion: 1, precio: 2, hack: 3 } })],
    ['columna repetida', perfil({ columnas: { descripcion: 1, precio: 1 } })],
    ['índice negativo', perfil({ columnas: { descripcion: -1, precio: 2 } })],
    ['firma vacía', perfil({ firmaEncabezados: '' })],
    ['plataforma inválida', perfil({ plataformaDefault: 'amazon' })],
    ['proveedor inválido', perfil({ proveedorId: 'x' })],
    ['hoja muy larga', perfil({ hoja: 'h'.repeat(300) })],
  ])('rechaza: %s', (_n, input) => {
    expect(validarPerfil(input).ok).toBe(false)
  })
})
