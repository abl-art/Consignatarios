import { describe, it, expect } from 'vitest'
import { detectarFilaEncabezado, proponerMapeo, extraerFilas, LIMITE_FILAS } from '@/lib/compras-import/lectura'
import { armarVistaPrevia, type EntradaVistaPrevia } from '@/lib/compras-import/vista-previa'
import type { FilaAnterior } from '@/lib/compras-import/tipos'

const SYNA = '5f2c9a1e-0000-4000-8000-00000000000b'
const OTRO = '9a9a9a9a-0000-4000-8000-00000000000a'
const APLICADA = '2026-12-03T12:00:00Z'

function ant(clave: string, productoId: string | null, precio: number, extra: Partial<FilaAnterior> = {}): FilaAnterior {
  return {
    clave_comparacion: clave, producto_id: productoId, precio_original: precio, moneda: 'ARS', incluye_iva: false,
    alicuota_iva: 21, cotizacion: null, costo_pesos: precio, aplicada_at: APLICADA, ...extra,
  }
}

const productos = [
  { id: 'p-a36', codigo: 'SAM-A36-256', nombre: 'Samsung Galaxy A36 256GB', plataforma: 'gocelular', proveedores: [SYNA] },
  { id: 'p-g35', codigo: 'MOTO-G35-128', nombre: 'Motorola G35 128GB', plataforma: 'gocelular', proveedores: [SYNA] },
  { id: 'p-cable', codigo: '1001', nombre: 'Cable USB-C 1m', plataforma: 'gocelular', proveedores: [OTRO] },
]

function entradaBase(filas: EntradaVistaPrevia['filas'], p: Partial<EntradaVistaPrevia> = {}): EntradaVistaPrevia {
  return {
    proveedorId: SYNA,
    filas,
    perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma' },
    cotizacion: null,
    recalcularPorCotizacion: false,
    catalogos: {
      equivalencias: [
        { proveedor_id: SYNA, clave_proveedor: 'SMA366BZKAARO', producto_id: 'p-a36', sku_color: 'SM-A366BZKAARO' },
        { proveedor_id: SYNA, clave_proveedor: 'SMA366BLVAARO', producto_id: 'p-a36', sku_color: 'SM-A366BLVAARO' },
        { proveedor_id: SYNA, clave_proveedor: 'XT25131', producto_id: 'p-g35', sku_color: null },
      ],
      productos,
      modelosReplica: [],
      skusColorReplica: [],
      skusComercioReplica: [],
      filasAnteriores: [
        ant('SMA366BZKAARO', 'p-a36', 412000),
        ant('SMA366BLVAARO', 'p-a36', 412000),
        ant('XT25131', 'p-g35', 150000),
      ],
      clavesModelo: [],
    },
    costosActuales: [
      { producto_id: 'p-a36', proveedor_id: SYNA, precio: 412000 },
      { producto_id: 'p-g35', proveedor_id: SYNA, precio: 150000 },
      { producto_id: 'p-cable', proveedor_id: OTRO, precio: 3000 },
    ],
    productosConBono: [],
    costosDejadosPorImportacion: [
      { producto_id: 'p-a36', costo_nuevo: 412000, created_at: APLICADA },
      { producto_id: 'p-g35', costo_nuevo: 150000, created_at: APLICADA },
    ],
    ...p,
  }
}

// Ejemplo fijo del diseño (5.11): 10 filas de datos + 1 fila de sección,
// perfil en pesos sin IVA, una importación anterior aplicada.
const planilla: unknown[][] = [
  ['DISTRIBUIDORA DE PRUEBA'],
  ['Lista 12/12/2026'],
  ['Código', 'Descripción', 'Precio'],
  ['SM-A366BZKAARO', 'Samsung Galaxy A36 256GB Negro', 412000], //  1 → fila 4
  ['SM-A366BLVAARO', 'Samsung Galaxy A36 256GB Lavanda', 415000], // 2 → fila 5
  ['SM-A366BLVAARO', 'Samsung Galaxy A36 256GB Lavanda', 415000], // 3 → fila 6
  ['XT2513-1', 'Motorola G35 128GB Verde', 198000], //               4 → fila 7
  ['1001', 'Cable USB-C 1m', 3500], //                                5 → fila 8
  [null, 'Funda para Tablet 10"', 4000], //                           6 → fila 9
  ['CN-NB65W', 'Cargador para Notebook 65W', 9000], //                7 → fila 10
  ['JBL-GO4-BLK', 'Parlante JBL Go 4 Negro', 45000], //               8 → fila 11
  ['LÍNEA BLANCA', null, null], //                                 sección → fila 12
  ['PH-HL300', 'Heladera Philco 300L', 650000], //                    9 → fila 13
  ['PH-LV8', 'Lavarropas Philco 8kg', null], //                      10 → fila 14
]

describe('aceptación: ejemplo fijo de 10 filas (5.11)', () => {
  const enc = detectarFilaEncabezado(planilla)!
  const ext = extraerFilas(planilla, enc, proponerMapeo(planilla[enc]))
  const vp = armarVistaPrevia(entradaBase(ext.filas))
  const porFila = (n: number) => vp.filas.find(f => f.fila === n)!

  it('lectura: encabezado en la 3ª fila, la sección no se importa', () => {
    expect(enc).toBe(2)
    expect(ext.filas).toHaveLength(10)
    expect(ext.ignoradas).toEqual([{ fila: 12, motivo: 'seccion' }])
  })

  it('contadores: Nuevos 5 · Precio cambiado 1 · Sin cambios 1 · Con error 2 (9 filas)', () => {
    expect(vp.filas).toHaveLength(9)
    expect(vp.contadores).toEqual({ nuevo: 5, cambiado: 1, sin_cambios: 1, error: 2 })
    expect(vp.errorGeneral).toBeNull()
    expect(vp.bloqueaConfirmar).toBe(false)
  })

  it('1: sin cambios, cruza con el modelo A36 256', () => {
    expect(porFila(4)).toMatchObject({ estado: 'sin_cambios', cruce: { nivel: 'seguro', productoId: 'p-a36' }, aplicarPorDefecto: false })
  })

  it('2 y 3: precio cambiado +0,73%, fusionada con la repetida; costo del modelo 415.000, un solo cambio', () => {
    const f = porFila(5)
    expect(f).toMatchObject({ estado: 'cambiado', variacionPct: 0.73, precioAnterior: 412000, aplicarPorDefecto: true, filasFusionadas: [6] })
    expect(f.avisos).toContain('repetido en filas 5 y 6')
    expect(vp.filas.find(x => x.fila === 6)).toBeUndefined()
    const cambian = vp.modelos.filter(m => m.cambia)
    expect(cambian).toHaveLength(1)
    expect(cambian[0]).toMatchObject({ productoId: 'p-a36', costoActual: 412000, costoNuevo: 415000 })
  })

  it('4: con error por cambio de +32%, destildada, y no cambia el costo del G35', () => {
    expect(porFila(7)).toMatchObject({
      estado: 'error', variacionPct: 32, aplicarPorDefecto: false,
      motivos: ['El precio cambió más de 30%: confirmá que la moneda es correcta'],
    })
    expect(vp.modelos.find(m => m.productoId === 'p-g35')).toMatchObject({ cambia: false })
  })

  it('5: "1001" de otro proveedor → Nuevo sin cruzar, con "¿es este?"; no escribe costo', () => {
    expect(porFila(8)).toMatchObject({
      estado: 'nuevo', aplicarPorDefecto: false,
      cruce: { nivel: 'es_este', productoId: null, sugeridoId: 'p-cable', nombresNoSeParecen: false },
    })
    expect(vp.modelos.find(m => m.productoId === 'p-cable')).toBeUndefined()
  })

  it('6: sin código → Nuevo con código provisorio PROV-…', () => {
    const f = porFila(9)
    expect(f.estado).toBe('nuevo')
    expect(f.codigo).toBeNull()
    expect(f.codigoProvisorio).toMatch(/^PROV-5F2C9A1E-[0-9A-F]{8}$/)
    expect(f.clave).toBe('DESC:FUNDA PARA TABLET 10')
  })

  it('7, 8 y 9: nuevos; la 9 con categoría del proveedor "LÍNEA BLANCA"; clasificación queda para el paso 2', () => {
    for (const n of [10, 11, 13]) expect(porFila(n)).toMatchObject({ estado: 'nuevo', cruce: { nivel: 'nuevo' }, clasificacion: null })
    expect(porFila(13).categoriaProveedor).toBe('LÍNEA BLANCA')
    expect(porFila(10).categoriaProveedor).toBeNull()
  })

  it('10: con error "Precio vacío"', () => {
    expect(porFila(14)).toMatchObject({ estado: 'error', motivos: ['Precio vacío'] })
  })
})

describe('armarVistaPrevia: otros casos', () => {
  const fila = (n: number, codigo: unknown, descripcion: string, precio: unknown) => ({
    fila: n, codigo, descripcion, precio, marca: null, ean: null, color: null, alicuota_iva: null,
    categoria_proveedor: null, original: {},
  })

  it('misma clave con dos precios → las dos con error y el texto del diseño', () => {
    const vp = armarVistaPrevia(entradaBase([fila(12, 'ABC-1', 'X', 100), fila(40, 'abc1', 'X', 110)]))
    expect(vp.contadores.error).toBe(2)
    expect(vp.filas[0].motivos).toContain('Código repetido en la lista con dos precios distintos (fila 12 y fila 40)')
  })

  it('ceros a la izquierda: 00123 y 123 en la lista son la misma fila', () => {
    const vp = armarVistaPrevia(entradaBase([fila(2, '00123', 'X', 100), fila(3, 123, 'X', 100)]))
    expect(vp.filas).toHaveLength(1)
    expect(vp.filas[0].filasFusionadas).toEqual([3])
  })

  it('EAN en notación científica → Con error', () => {
    const f = { ...fila(2, 'A', 'X', 100), ean: '7.79E+12' }
    expect(armarVistaPrevia(entradaBase([f])).filas[0].estado).toBe('error')
  })

  it('código que es un UPC de 12 dígitos sirve como EAN para cruzar', () => {
    const vp = armarVistaPrevia(entradaBase([fila(2, '012345678905', 'X', 100)], {
      catalogos: {
        ...entradaBase([]).catalogos,
        productos: [{ id: 'g1', codigo: 'GM-1', nombre: 'Y', plataforma: 'gomarket', proveedores: [] }],
        skusComercioReplica: [{ sku: 'GM-1', ean: '0012345678905' }],
      },
    }))
    expect(vp.filas[0].ean).toBe('0012345678905')
    expect(vp.filas[0].cruce).toMatchObject({ nivel: 'seguro', paso: '2_ean', productoId: 'g1' })
  })

  it('"1.234" sin formato en el perfil → Con error para revisar', () => {
    const e = entradaBase([fila(2, 'A', 'X', '1.234')])
    e.perfil.formatoNumero = null
    expect(armarVistaPrevia(e).filas[0].motivos[0]).toMatch(/^Precio ambiguo/)
  })

  it('modelo con bono: precio cambiado pero destildado, y su costo no cambia sin tilde', () => {
    const vp = armarVistaPrevia(entradaBase([fila(2, 'SM-A366BLVAARO', 'A36 Lavanda', 415000)], { productosConBono: ['p-a36'] }))
    expect(vp.filas[0]).toMatchObject({ estado: 'cambiado', conBono: true, aplicarPorDefecto: false })
    expect(vp.filas[0].avisos).toContain('Este modelo tiene un bono: su costo no se actualiza solo.')
    expect(vp.modelos[0]).toMatchObject({ productoId: 'p-a36', cambia: false, conBono: true })
  })

  it('dólares: la cotización cambia y el precio del proveedor no → sin cambios + aviso global', () => {
    const e = entradaBase([fila(2, 'SM-A366BZKAARO', 'A36 Negro', 'USD 300')], {
      perfil: { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto' },
      cotizacion: 1150,
    })
    e.catalogos.filasAnteriores = [ant('SMA366BZKAARO', 'p-a36', 300, { moneda: 'USD', cotizacion: 1100, costo_pesos: 330000 })]
    e.costosActuales = [{ producto_id: 'p-a36', proveedor_id: SYNA, precio: 330000 }]
    e.costosDejadosPorImportacion = [{ producto_id: 'p-a36', costo_nuevo: 330000, created_at: APLICADA }]
    const vp = armarVistaPrevia(e)
    expect(vp.filas[0]).toMatchObject({ estado: 'sin_cambios', precio: { neto: 300, costoPesos: 345000 }, costoCargadoAMano: false })
    expect(vp.avisos).toEqual([{
      tipo: 'cotizacion_distinta',
      mensaje: 'La cotización que cargaste (1.150) es 4,5% distinta de la de la lista anterior (1.100). Los costos en pesos de 1 productos se recalcularían.',
      bloqueaConfirmar: false,
    }])
    expect(vp.modelos[0]).toMatchObject({ cambia: false, costoNuevo: 330000 })
    // con el interruptor prendido se recalcula
    expect(armarVistaPrevia({ ...e, recalcularPorCotizacion: true }).modelos[0]).toMatchObject({ cambia: true, costoNuevo: 345000, porCotizacion: true })
  })

  it('lista en dólares sin cotización → aviso que bloquea Confirmar', () => {
    const vp = armarVistaPrevia(entradaBase([fila(2, 'Z', 'X', 10)], { perfil: { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto' } }))
    expect(vp.avisos[0].tipo).toBe('sin_cotizacion')
    expect(vp.bloqueaConfirmar).toBe(true)
  })

  it('aviso global: lista entera ×1,21 (IVA mal marcado) bloquea Confirmar', () => {
    const anteriores: FilaAnterior[] = []
    const filas = []
    for (let i = 0; i < 6; i++) {
      anteriores.push(ant(`C${i}`, null, 1000))
      filas.push(fila(i + 2, `C${i}`, `Producto ${i}`, 1210))
    }
    const e = entradaBase(filas)
    e.catalogos.filasAnteriores = anteriores
    const vp = armarVistaPrevia(e)
    expect(vp.avisos.map(a => a.tipo)).toContain('mapeo_sospechoso')
    expect(vp.bloqueaConfirmar).toBe(true)
  })

  it('aviso global: lista entera +35% bloquea Confirmar', () => {
    const anteriores: FilaAnterior[] = []
    const filas = []
    for (let i = 0; i < 5; i++) {
      anteriores.push(ant(`C${i}`, null, 1000))
      filas.push(fila(i + 2, `C${i}`, `Producto ${i}`, 1350))
    }
    const e = entradaBase(filas)
    e.catalogos.filasAnteriores = anteriores
    expect(armarVistaPrevia(e).bloqueaConfirmar).toBe(true)
  })

  it('costo cargado a mano entre importaciones: avisa y no lo pisa', () => {
    const e = entradaBase([fila(2, 'SM-A366BZKAARO', 'A36 Negro', 412000)])
    e.costosActuales = [{ producto_id: 'p-a36', proveedor_id: SYNA, precio: 430000 }]
    const vp = armarVistaPrevia(e)
    expect(vp.filas[0]).toMatchObject({ estado: 'sin_cambios', costoCargadoAMano: true })
    expect(vp.modelos[0].cambia).toBe(false)
  })

  it('entrada inválida: más de 5.000 filas o cotización negativa → error general, sin filas', () => {
    const muchas = Array.from({ length: LIMITE_FILAS + 1 }, (_, i) => fila(i + 2, `C${i}`, 'X', 1))
    expect(armarVistaPrevia(entradaBase(muchas))).toMatchObject({ filas: [], bloqueaConfirmar: true })
    expect(armarVistaPrevia(entradaBase(muchas)).errorGeneral).toMatch(/máximo/)
    expect(armarVistaPrevia(entradaBase([], { cotizacion: -1 })).errorGeneral).toMatch(/cotización/)
  })
})

describe('correcciones de la revisión: primera importación', () => {
  const fila = (n: number, codigo: unknown, descripcion: string, precio: unknown, extra: Record<string, unknown> = {}) => ({
    fila: n, codigo, descripcion, precio, marca: null, ean: null, color: null, alicuota_iva: null,
    categoria_proveedor: null, original: {}, ...extra,
  })
  const primera = (precio: number) => {
    const prods = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, codigo: `Q-${i}`, nombre: `Producto ${i}`, plataforma: 'gocelular', proveedores: [SYNA] }))
    const e = entradaBase(prods.map((p, i) => fila(i + 2, p.codigo, p.nombre, precio)))
    e.catalogos = { ...e.catalogos, equivalencias: [], productos: prods, filasAnteriores: [] }
    e.costosActuales = prods.map(p => ({ producto_id: p.id, proveedor_id: SYNA, precio: 412000 }))
    return armarVistaPrevia(e)
  }

  it('1: lista en dólares cargada como pesos (350 contra 412.000) → freno en cada fila y aviso global que bloquea', () => {
    const vp = primera(350)
    expect(vp.filas.every(f => f.estado === 'error' && !f.aplicarPorDefecto)).toBe(true)
    expect(vp.filas[0]).toMatchObject({ comparadoContra: 'costo_pesos', variacionPct: -99.92 })
    expect(vp.avisos.map(a => a.tipo)).toContain('mapeo_sospechoso')
    expect(vp.bloqueaConfirmar).toBe(true)
    expect(vp.modelos.some(m => m.cambia)).toBe(false)
  })

  it('1: IVA mal marcado en la primera importación (+21% contra el costo en pesos) → aviso global', () => {
    const vp = primera(498520)
    expect(vp.filas[0].variacionPct).toBe(21)
    expect(vp.avisos.map(a => a.tipo)).toContain('mapeo_sospechoso')
    expect(vp.bloqueaConfirmar).toBe(true)
  })
})

describe('correcciones de la revisión: código de modelo + columna Color (7)', () => {
  const fila = (n: number, codigo: unknown, descripcion: string, precio: unknown, color: string | null) => ({
    fila: n, codigo, descripcion, precio, marca: null, ean: null, color, alicuota_iva: null,
    categoria_proveedor: null, original: {},
  })

  it('mismo código, colores distintos y precios distintos → dos filas válidas, no "Código repetido"', () => {
    const e = entradaBase([fila(2, 'SAM-A36-256', 'A36 256', 412000, 'Negro'), fila(3, 'SAM-A36-256', 'A36 256', 415000, 'Lavanda')])
    e.catalogos.filasAnteriores = [ant('SAMA36256|NEGRO', 'p-a36', 412000), ant('SAMA36256|LAVANDA', 'p-a36', 412000)]
    const vp = armarVistaPrevia(e)
    expect(vp.filas.map(f => [f.clave, f.estado])).toEqual([['SAMA36256|NEGRO', 'sin_cambios'], ['SAMA36256|LAVANDA', 'cambiado']])
    expect(vp.filas.every(f => f.cruce.productoId === 'p-a36')).toBe(true)
    expect(vp.modelos).toHaveLength(1)
    expect(vp.modelos[0]).toMatchObject({ costoNuevo: 415000, cambia: true })
  })

  it('mismo código y mismo precio en dos colores → no se fusionan (Azul no desaparece)', () => {
    const vp = armarVistaPrevia(entradaBase([fila(2, 'A35', 'Galaxy A35', 300000, 'Negro'), fila(3, 'A35', 'Galaxy A35', 300000, 'Azul')]))
    expect(vp.filas).toHaveLength(2)
    expect(vp.filas.map(f => f.color)).toEqual(['Negro', 'Azul'])
  })

  it('la equivalencia guardada con la clave con color cruza', () => {
    const e = entradaBase([fila(2, 'A35', 'Galaxy A35', 300000, 'azul ')])
    e.catalogos.equivalencias = [{ proveedor_id: SYNA, clave_proveedor: 'A35|AZUL', producto_id: 'p-g35', sku_color: null }]
    expect(armarVistaPrevia(e).filas[0].cruce).toMatchObject({ nivel: 'seguro', paso: '1_equivalencia', productoId: 'p-g35' })
  })
})

describe('correcciones de la revisión: costo que dejó la importación (11)', () => {
  const fila = (n: number, codigo: unknown, precio: unknown) => ({
    fila: n, codigo, descripcion: 'A36', precio, marca: null, ean: null, color: null, alicuota_iva: null,
    categoria_proveedor: null, original: {},
  })
  it('una fila anterior que NO escribió costo (Lavanda en error, 430.000) no cuenta: no avisa "costo cargado a mano"', () => {
    const e = entradaBase([fila(2, 'SM-A366BZKAARO', 412000)])
    e.catalogos.filasAnteriores = [ant('SMA366BZKAARO', 'p-a36', 412000), ant('SMA366BLVAARO', 'p-a36', 430000)]
    e.costosActuales = [{ producto_id: 'p-a36', proveedor_id: SYNA, precio: 412000 }]
    // el historial dice que la importación escribió 412.000
    const vp = armarVistaPrevia(e)
    expect(vp.filas[0]).toMatchObject({ costoCargadoAMano: false })
    expect(vp.filas[0].avisos).not.toContain('costo cargado a mano')
  })
  it('vale la escritura más reciente del historial del producto', () => {
    const e = entradaBase([fila(2, 'SM-A366BZKAARO', 412000)], {
      costosDejadosPorImportacion: [
        { producto_id: 'p-a36', costo_nuevo: 400000, created_at: '2026-11-01T00:00:00Z' },
        { producto_id: 'p-a36', costo_nuevo: 412000, created_at: '2026-12-03T00:00:00Z' },
      ],
    })
    e.costosActuales = [{ producto_id: 'p-a36', proveedor_id: SYNA, precio: 412000 }]
    expect(armarVistaPrevia(e).filas[0].costoCargadoAMano).toBe(false)
    e.costosActuales = [{ producto_id: 'p-a36', proveedor_id: SYNA, precio: 400000 }]
    expect(armarVistaPrevia(e).filas[0].costoCargadoAMano).toBe(true)
  })
})
