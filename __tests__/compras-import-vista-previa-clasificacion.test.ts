// Paso 2a: clasificación integrada en armarVistaPrevia, el ejemplo fijo de
// 5.11, el caso real de BGH y "la segunda importación acierta lo corregido".
import { describe, it, expect } from 'vitest'
import { detectarFilaEncabezado, proponerMapeo, extraerFilas } from '@/lib/compras-import/lectura'
import { armarVistaPrevia, type EntradaVistaPrevia } from '@/lib/compras-import/vista-previa'
import type { ContextoClasificacion, ReglaClasif } from '@/lib/compras-import/clasificacion'
import { filasDeCorreccion, filaReglaCategoria, validarCorreccion, validarReglaCategoria } from '@/lib/compras-import/correccion'

const SYNA = '5f2c9a1e-0000-4000-8000-00000000000b'
const BGH = '7b7b7b7b-0000-4000-8000-00000000000c'
const CATS = [
  { id: '11', name: 'TV, sonido y electrónicos' },
  { id: '12', name: 'Tablets y computadoras' },
  { id: '13', name: 'Línea blanca' },
  { id: '14', name: 'Pequeños electrodomésticos' },
  { id: '15', name: 'Climatización' },
  { id: '16', name: 'Movilidad' },
]

function entrada(proveedorId: string, filas: EntradaVistaPrevia['filas'], clasif: Partial<Omit<ContextoClasificacion, 'proveedorId'>> | null): EntradaVistaPrevia {
  return {
    proveedorId,
    filas,
    perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma' },
    cotizacion: null,
    recalcularPorCotizacion: false,
    catalogos: {
      equivalencias: [{ proveedor_id: SYNA, clave_proveedor: 'SMA366BZKAARO', producto_id: 'p-a36', sku_color: null }],
      productos: [{ id: 'p-a36', codigo: 'SAM-A36-256', nombre: 'Samsung Galaxy A36 256GB', plataforma: 'gocelular', proveedores: [SYNA] }],
      modelosReplica: [],
      skusColorReplica: [],
      skusComercioReplica: [],
      filasAnteriores: [],
      clavesModelo: [],
    },
    costosActuales: [],
    productosConBono: [],
    costosDejadosPorImportacion: [],
    clasificacion: clasif === null
      ? undefined
      : {
          plataformaDefault: null,
          categoriasGomarket: CATS,
          reglas: [],
          productos: [{ id: 'p-a36', plataforma: 'gocelular', categoria: 'Celulares', grupo: null }],
          ...clasif,
        },
  }
}

const planilla: unknown[][] = [
  ['DISTRIBUIDORA DE PRUEBA'],
  ['Código', 'Descripción', 'Precio'],
  ['SM-A366BZKAARO', 'Samsung Galaxy A36 256GB Negro', 412000], // fila 3
  [null, 'Funda para Tablet 10"', 4000], //                        fila 4
  ['CN-NB65W', 'Cargador para Notebook 65W', 9000], //             fila 5
  ['JBL-GO4-BLK', 'Parlante JBL Go 4 Negro', 45000], //            fila 6
  ['LÍNEA BLANCA', null, null], //                                 fila 7 (sección)
  ['PH-HL300', 'Heladera Philco 300L', 650000], //                 fila 8
]
const enc = detectarFilaEncabezado(planilla)!
const filas = extraerFilas(planilla, enc, proponerMapeo(planilla[enc])).filas

describe('armarVistaPrevia con clasificación', () => {
  it('sin datos de clasificación, sigue en null (contrato del paso 1)', () => {
    const vp = armarVistaPrevia(entrada(SYNA, filas, null))
    expect(vp.filas.every(f => f.clasificacion === null)).toBe(true)
  })

  const vp = armarVistaPrevia(entrada(SYNA, filas, {}))
  const porFila = (n: number) => vp.filas.find(f => f.fila === n)!.clasificacion!

  it('producto cruzado en forma segura → capa 2 (catálogo), verde', () => {
    expect(porFila(3)).toMatchObject({ plataforma: 'gocelular', grupo: 'Celulares', semaforo: 'verde', origen: 'catalogo' })
  })

  it('ejemplo fijo: funda y cargador a GoCelular / Addons en amarillo; parlante amarillo con dos opciones; heladera verde', () => {
    expect(porFila(4)).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons', semaforo: 'amarillo' })
    expect(porFila(5)).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons', semaforo: 'amarillo' })
    expect(porFila(6).semaforo).toBe('amarillo')
    expect(porFila(6).opciones).toHaveLength(2)
    expect(porFila(8)).toMatchObject({ plataforma: 'gomarket', categoriaId: '13', confianza: 85, semaforo: 'verde' })
  })
})

describe('la segunda importación del mismo proveedor acierta lo corregido', () => {
  it('corrección exacta del parlante → la próxima lista lo trae en verde, origen corrección', () => {
    const primera = armarVistaPrevia(entrada(SYNA, filas, {}))
    const parlante = primera.filas.find(f => f.fila === 6)!
    const v = validarCorreccion(
      {
        proveedorId: SYNA,
        clave: parlante.clave,
        categoriaProveedor: parlante.categoriaProveedor,
        productoId: null,
        destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' },
        anterior: parlante.clasificacion,
        patron: null,
      },
      CATS,
    )
    expect(v.ok).toBe(true)
    if (!v.ok) return
    const { reglas } = filasDeCorreccion(v.valor, 'u@x', '2026-12-12T10:00:00Z', CATS)
    const segunda = armarVistaPrevia(entrada(SYNA, filas, { reglas: reglas as ReglaClasif[] }))
    expect(segunda.filas.find(f => f.fila === 6)!.clasificacion).toMatchObject({
      plataforma: 'gomarket', categoriaId: '11', confianza: 100, semaforo: 'verde', origen: 'correccion',
    })
    // Otro proveedor con el mismo SKU no hereda la corrección exacta
    const otro = armarVistaPrevia(entrada(BGH, filas, { reglas: reglas as ReglaClasif[] }))
    expect(otro.filas.find(f => f.fila === 6)!.clasificacion!.origen).not.toBe('correccion')
  })

  it('con "aplicar a todo lo que contenga parlante", otro parlante del mismo u otro proveedor sale en verde', () => {
    const v = validarCorreccion(
      { proveedorId: SYNA, clave: 'JBLGO4BLK', categoriaProveedor: null, productoId: null, destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null }, anterior: null, patron: 'Parlante' },
      CATS,
    )
    expect(v.ok).toBe(true)
    if (!v.ok) return
    const { reglas } = filasDeCorreccion(v.valor, null, '2026-12-12T10:00:00Z', CATS)
    expect(reglas.map(r => r.tipo)).toEqual(['exacta', 'patron'])
    const otraLista = extraerFilas([['Código', 'Descripción', 'Precio'], ['X1', 'Parlante Philips 10W', 1000]], 0, { codigo: 0, descripcion: 1, precio: 2 }).filas
    const vp = armarVistaPrevia(entrada(BGH, otraLista, { reglas: reglas as ReglaClasif[] }))
    expect(vp.filas[0].clasificacion).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons', semaforo: 'verde', origen: 'regla_patron' })
  })

  it('regla por categoría del proveedor → la próxima lista clasifica toda esa categoría', () => {
    const v = validarReglaCategoria({ proveedorId: SYNA, categoriaProveedor: ' Audio ', destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' } }, CATS)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    const regla = filaReglaCategoria(v.valor, null, '2026-12-12T10:00:00Z')
    expect(regla).toMatchObject({ tipo: 'categoria_proveedor', alcance: SYNA, valor: 'audio', plataforma: 'gomarket', categoria: '11', grupo: null })
    const lista = extraerFilas([['Código', 'Descripción', 'Precio', 'Rubro'], ['B1', 'Barra Philips 2.1', 1000, 'AUDIO']], 0, { codigo: 0, descripcion: 1, precio: 2, categoria_proveedor: 3 }).filas
    const vp = armarVistaPrevia(entrada(SYNA, lista, { reglas: [regla as ReglaClasif] }))
    expect(vp.filas[0].clasificacion).toMatchObject({ categoriaId: '11', semaforo: 'verde', origen: 'regla_categoria_proveedor' })
  })
})

describe('caso real BGH (perfil GoMarket, columna Categoría a mano)', () => {
  const matriz: unknown[][] = [
    ['SKU', 'MARCA', 'MODELO', 'DESCRIPCIÓN', 'PVC 60 DIAS', 'PVC sin IVA', 'Categoria'],
    [5861037375, 'Moulinex', 'Licuadoras', 'Lic OPTIMIX PL Neg 550W MOUL LI2778A0', 44479, 36759.5, 'Prquenos Electrodomesticos'],
    ['PNE040288', 'BGH', 'B3225H5', 'TV 32" BGH VIDAA - B3225H5 ', 250000, 206611.57, 'TV, Sonido y Electronicos'],
    ['PNE040312', 'BGH', 'B5026UH6G', 'TV 50" BGH GOOGLE TV - B5026UH6G', 515000, 425619.83, 'TV, Sonido y Electronicos'],
  ]
  const ext = extraerFilas(matriz, 0, { codigo: 0, marca: 1, descripcion: 3, precio: 5, categoria_proveedor: 6 })
  const vp = armarVistaPrevia(entrada(BGH, ext.filas, { plataformaDefault: 'gomarket' }))

  it('las tres filas resuelven a la categoría real de GoMarket, en verde', () => {
    expect(vp.filas.map(f => [f.codigo, f.clasificacion?.categoria, f.clasificacion?.semaforo])).toEqual([
      ['5861037375', 'Pequeños electrodomésticos', 'verde'],
      ['PNE040288', 'TV, sonido y electrónicos', 'verde'],
      ['PNE040312', 'TV, sonido y electrónicos', 'verde'],
    ])
  })
})

describe('validación de la corrección', () => {
  const base = { proveedorId: SYNA, clave: 'X1', categoriaProveedor: null, productoId: null, anterior: null, patron: null }
  it.each([
    ['categoría de GoMarket que no existe', { destino: { plataforma: 'gomarket', grupo: null, categoriaId: '999' } }],
    ['GoMarket sin categoría', { destino: { plataforma: 'gomarket', grupo: null, categoriaId: null } }],
    ['GoCelular con grupo inventado', { destino: { plataforma: 'gocelular', grupo: 'Tablets', categoriaId: null } }],
    ['plataforma inválida', { destino: { plataforma: 'amazon', grupo: 'Addons', categoriaId: null } }],
    ['proveedor inválido', { proveedorId: 'x' }],
    ['clave vacía', { clave: '' }],
    ['clave enorme', { clave: 'x'.repeat(2000) }],
    ['producto que no es uuid', { productoId: 'abc', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } }],
    ['patrón de una letra', { patron: 'a', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } }],
    ['patrón de relleno', { patron: 'con', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } }],
    ['patrón numérico', { patron: '128', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } }],
    ['patrón de marca', { patron: 'Samsung', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } }],
  ])('rechaza: %s', (_n, p) => {
    expect(validarCorreccion({ ...base, destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null }, ...p }, CATS).ok).toBe(false)
  })

  it('sin lista de categorías de GoMarket no acepta correcciones hacia GoMarket', () => {
    expect(validarCorreccion({ ...base, destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' } }, []).ok).toBe(false)
  })

  it('GoCelular ignora la categoría y GoMarket ignora el grupo', () => {
    const r = validarCorreccion({ ...base, destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: '11' } }, CATS)
    expect(r.ok && r.valor.destino).toEqual({ plataforma: 'gocelular', grupo: 'Addons', categoriaId: null })
  })

  it('el historial anota el antes y el después en palabras, con la confianza anterior', () => {
    const v = validarCorreccion(
      {
        ...base,
        productoId: '1b1b1b1b-0000-4000-8000-000000000001',
        destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' },
        anterior: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null, confianza: 60 },
      },
      CATS,
    )
    expect(v.ok).toBe(true)
    if (!v.ok) return
    const { historial } = filasDeCorreccion(v.valor, 'u@x', '2026-12-12T10:00:00Z', CATS)
    expect(historial).toEqual({
      producto_id: '1b1b1b1b-0000-4000-8000-000000000001',
      valor_anterior: 'GoCelular / Addons',
      valor_nuevo: 'GoMarket / TV, sonido y electrónicos',
      origen: 'manual',
      confianza: 60,
      usuario: 'u@x',
    })
  })
})
