import { describe, it, expect } from 'vitest'
import {
  prepararIndicesCruce,
  cruzarFila,
  claveModelo,
  nombresSeParecen,
  listaAnteriorPorClave,
  type CatalogosCruce,
  type FilaParaCruce,
} from '@/lib/compras-import/cruce'
import type { FilaAnterior } from '@/lib/compras-import/tipos'

const PROV_A = 'prov-a'
const PROV_B = 'prov-b'

function catalogos(parcial: Partial<CatalogosCruce> = {}): CatalogosCruce {
  return {
    proveedorId: PROV_B,
    equivalencias: [],
    productos: [],
    modelosReplica: [],
    skusColorReplica: [],
    skusComercioReplica: [],
    filasAnteriores: [],
    clavesModelo: [],
    ...parcial,
  }
}

function fila(p: Partial<FilaParaCruce>): FilaParaCruce {
  return { clave: 'X', codigo: 'X', ean: null, descripcion: 'algo', color: null, ...p }
}

const a36 = { id: 'p-a36', codigo: 'SAM-A36-256', nombre: 'Samsung Galaxy A36 256GB', plataforma: 'gocelular', proveedores: [PROV_A] }
const cableA = { id: 'p-cable-a', codigo: '1001', nombre: 'Cable USB-C 1m Genérico', plataforma: 'gocelular', proveedores: [PROV_A] }
const cargadorB = { id: 'p-carg-b', codigo: '1001', nombre: 'Cargador 20W', plataforma: 'gocelular', proveedores: [PROV_B] }

describe('cascada de cruce', () => {
  it('1. equivalencia guardada del proveedor → seguro, con el SKU de color', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [a36],
      equivalencias: [{ proveedor_id: PROV_B, clave_proveedor: 'SMA366BZKAARO', producto_id: 'p-a36', sku_color: 'SM-A366BZKAARO' }],
    }))
    const r = cruzarFila(fila({ clave: 'SMA366BZKAARO', codigo: 'SM-A366BZKAARO' }), idx)
    expect(r).toMatchObject({ nivel: 'seguro', paso: '1_equivalencia', productoId: 'p-a36', skuColor: 'SM-A366BZKAARO' })
  })

  it('las equivalencias de OTRO proveedor no cuentan', () => {
    const idx = prepararIndicesCruce(catalogos({
      equivalencias: [{ proveedor_id: PROV_A, clave_proveedor: 'X', producto_id: 'p-a36', sku_color: null }],
    }))
    expect(cruzarFila(fila({}), idx).nivel).toBe('nuevo')
  })

  it('2. EAN contra device_model_skus → modelo → nuestro producto (vía mapearProductosTienda)', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [a36],
      modelosReplica: [{ model_code: 'SAM-A36-256', name: 'Samsung Galaxy A36 256GB' }],
      skusColorReplica: [{ sku: 'SM-A366BZKAARO', ean: '7790895000782', model_code: 'SAM-A36-256' }],
    }))
    const r = cruzarFila(fila({ clave: 'OTRO', codigo: 'OTRO', ean: '7790895000782' }), idx)
    expect(r).toMatchObject({ nivel: 'seguro', paso: '2_ean', productoId: 'p-a36', skuColor: 'SM-A366BZKAARO' })
  })

  it('2. EAN contra commerce_skus → producto con ese código', () => {
    const heladera = { id: 'p-hel', codigo: 'GM-HEL-1', nombre: 'Heladera', plataforma: 'gomarket', proveedores: [] }
    const idx = prepararIndicesCruce(catalogos({
      productos: [heladera],
      skusComercioReplica: [{ sku: 'GM-HEL-1', ean: '4006381333931' }],
    }))
    expect(cruzarFila(fila({ ean: '4006381333931' }), idx)).toMatchObject({ nivel: 'seguro', paso: '2_ean', productoId: 'p-hel' })
  })

  it('3. código exacto contra el SKU de color de GoCelular (aunque el nombre del modelo difiera, cruza por model_code)', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [a36],
      modelosReplica: [{ model_code: 'SAM-A36-256', name: 'Galaxy A36 5G (256)' }],
      skusColorReplica: [{ sku: 'SM-A366BLVAARO', ean: null, model_code: 'SAM-A36-256' }],
    }))
    const r = cruzarFila(fila({ clave: 'SMA366BLVAARO', codigo: 'SM-A366BLVAARO' }), idx)
    expect(r).toMatchObject({ nivel: 'seguro', paso: '3_sku_color', productoId: 'p-a36', skuColor: 'SM-A366BLVAARO' })
  })

  it('4. código exacto de un producto que este proveedor ya vende → seguro', () => {
    const idx = prepararIndicesCruce(catalogos({ proveedorId: PROV_A, productos: [cableA] }))
    expect(cruzarFila(fila({ clave: '1001', codigo: '1001' }), idx)).toMatchObject({ nivel: 'seguro', paso: '4_codigo', productoId: 'p-cable-a' })
  })

  it('colisión entre proveedores: el "1001" de B NO cruza solo con el "1001" de A (queda "¿es este?")', () => {
    const idx = prepararIndicesCruce(catalogos({ proveedorId: PROV_B, productos: [cableA] }))
    const r = cruzarFila(fila({ clave: '1001', codigo: '1001', descripcion: 'Cable USB-C 1m' }), idx)
    expect(r).toMatchObject({ nivel: 'es_este', paso: '4_codigo_otro_proveedor', productoId: null, sugeridoId: 'p-cable-a', nombresNoSeParecen: false })
  })

  it('"¿es este?" avisa si los nombres no se parecen', () => {
    const idx = prepararIndicesCruce(catalogos({ proveedorId: PROV_B, productos: [cableA] }))
    const r = cruzarFila(fila({ clave: '1001', codigo: '1001', descripcion: 'Cargador 20W' }), idx)
    expect(r.nombresNoSeParecen).toBe(true)
    expect(r.motivo).toMatch(/los nombres no se parecen/)
  })

  it('si cada proveedor tiene su "1001", cada uno cruza con el suyo', () => {
    const idx = prepararIndicesCruce(catalogos({ proveedorId: PROV_B, productos: [cableA, cargadorB] }))
    expect(cruzarFila(fila({ clave: '1001', codigo: '1001' }), idx)).toMatchObject({ nivel: 'seguro', productoId: 'p-carg-b' })
  })

  it('códigos duplicados en el catálogo (00123 y 123) vendidos por este proveedor → ambiguo, no elige al azar', () => {
    const p1 = { id: 'p1', codigo: '00123', nombre: 'Uno', plataforma: 'gocelular', proveedores: [PROV_B] }
    const p2 = { id: 'p2', codigo: '123', nombre: 'Dos', plataforma: 'gocelular', proveedores: [PROV_B] }
    const r = cruzarFila(fila({ clave: '123', codigo: '123' }), prepararIndicesCruce(catalogos({ productos: [p1, p2] })))
    expect(r).toMatchObject({ nivel: 'ambiguo', productoId: null, motivo: 'Coincide con dos productos del catálogo' })
    expect(r.candidatos.sort()).toEqual(['p1', 'p2'])
  })

  it('código de dos productos de OTROS proveedores → ambiguo', () => {
    const p1 = { id: 'p1', codigo: '00123', nombre: 'Uno', plataforma: 'gocelular', proveedores: [PROV_A] }
    const p2 = { id: 'p2', codigo: '123', nombre: 'Dos', plataforma: 'gocelular', proveedores: [] }
    expect(cruzarFila(fila({ clave: '123', codigo: '123' }), prepararIndicesCruce(catalogos({ productos: [p1, p2] }))).nivel).toBe('ambiguo')
  })

  it('EAN que lleva a dos productos → ambiguo', () => {
    const g1 = { id: 'g1', codigo: 'GM-1', nombre: 'A', plataforma: 'gomarket', proveedores: [] }
    const g2 = { id: 'g2', codigo: 'GM-2', nombre: 'B', plataforma: 'gomarket', proveedores: [] }
    const idx = prepararIndicesCruce(catalogos({
      productos: [g1, g2],
      skusComercioReplica: [{ sku: 'GM-1', ean: '4006381333931' }, { sku: 'GM-2', ean: '4006381333931' }],
    }))
    expect(cruzarFila(fila({ ean: '4006381333931' }), idx).nivel).toBe('ambiguo')
  })

  it('4b. lista anterior del proveedor con producto → seguro', () => {
    const anteriores: FilaAnterior[] = [{
      clave_comparacion: 'XT25131', producto_id: 'p-g35', precio_original: 150000, moneda: 'ARS',
      incluye_iva: false, alicuota_iva: 21, cotizacion: null, costo_pesos: 150000, aplicada_at: '2026-12-01T10:00:00Z',
    }]
    const r = cruzarFila(fila({ clave: 'XT25131', codigo: 'XT2513-1' }), prepararIndicesCruce(catalogos({ filasAnteriores: anteriores })))
    expect(r).toMatchObject({ nivel: 'seguro', paso: '4b_lista_anterior', productoId: 'p-g35' })
  })

  it('4b sin producto (fila vista y no comprada) no corta la cascada', () => {
    const anteriores: FilaAnterior[] = [{
      clave_comparacion: 'X', producto_id: null, precio_original: 10, moneda: 'ARS',
      incluye_iva: false, alicuota_iva: 21, cotizacion: null, costo_pesos: 10, aplicada_at: '2026-12-01T10:00:00Z',
    }]
    expect(cruzarFila(fila({}), prepararIndicesCruce(catalogos({ filasAnteriores: anteriores }))).nivel).toBe('nuevo')
  })

  it('4c. clave canónica del modelo creado por 360 (otro proveedor) → sugerido', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [{ id: 'p-n', codigo: 'XIA-NOTE14P-256', nombre: 'Redmi Note 14 Pro 256GB', plataforma: 'gocelular', proveedores: [PROV_A] }],
      clavesModelo: [{ producto_id: 'p-n', clave_modelo: claveModelo('Xiaomi Redmi Note 14 Pro 8/256GB', null) }],
    }))
    const r = cruzarFila(fila({ clave: 'ZZ', codigo: 'ZZ', descripcion: 'Xiaomi Redmi Note 14 Pro 8/256GB Negro' }), idx)
    expect(r).toMatchObject({ nivel: 'sugerido', paso: '4c_clave_modelo', productoId: null, sugeridoId: 'p-n' })
  })

  it('5. nombre normalizado (normalizarModelo, sin el color) → sugerido, nunca seguro', () => {
    const idx = prepararIndicesCruce(catalogos({ productos: [a36] }))
    const r = cruzarFila(fila({ clave: 'NUEVO', codigo: 'NUEVO', descripcion: 'Samsung Galaxy A36 256 GB Lavanda' }), idx)
    expect(r).toMatchObject({ nivel: 'sugerido', paso: '5_nombre', productoId: null, sugeridoId: 'p-a36' })
  })

  it('nada coincide → nuevo', () => {
    expect(cruzarFila(fila({ descripcion: 'Heladera Philco 300L' }), prepararIndicesCruce(catalogos({ productos: [a36] })))).toMatchObject({
      nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null,
    })
  })

  it('se detiene en el primer acierto: la equivalencia gana al código', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [a36, cargadorB],
      equivalencias: [{ proveedor_id: PROV_B, clave_proveedor: '1001', producto_id: 'p-a36', sku_color: null }],
    }))
    expect(cruzarFila(fila({ clave: '1001', codigo: '1001' }), idx).productoId).toBe('p-a36')
  })
})

describe('claveModelo / nombresSeParecen / listaAnteriorPorClave', () => {
  it('claveModelo quita el color (diccionario o columna) y usa normalizarModelo', () => {
    expect(claveModelo('Samsung Galaxy A36 256GB Negro', null)).toBe(claveModelo('Samsung Galaxy A36 256GB', null))
    expect(claveModelo('Samsung Galaxy A36 256GB Titanio Arena', 'Titanio Arena')).toBe(claveModelo('Samsung Galaxy A36 256GB', null))
    expect(claveModelo('Samsung Galaxy A36 128GB', null)).not.toBe(claveModelo('Samsung Galaxy A36 256GB', null))
  })
  it('nombresSeParecen: comparten una palabra significativa', () => {
    expect(nombresSeParecen('Cable USB-C 1m', 'Cable USB C Genérico')).toBe(true)
    expect(nombresSeParecen('Cargador para auto', 'Funda para celular')).toBe(false)
  })
  it('listaAnteriorPorClave se queda con la fila más reciente', () => {
    const base = { producto_id: null, moneda: 'ARS', incluye_iva: false, alicuota_iva: 21, cotizacion: null, costo_pesos: null }
    const m = listaAnteriorPorClave([
      { ...base, clave_comparacion: 'A', precio_original: 1, aplicada_at: '2026-11-01T00:00:00Z' },
      { ...base, clave_comparacion: 'A', precio_original: 2, aplicada_at: '2026-12-01T00:00:00Z' },
      { ...base, clave_comparacion: 'A', precio_original: 3, aplicada_at: '2026-10-01T00:00:00Z' },
      { ...base, clave_comparacion: 'B', precio_original: null, aplicada_at: '2026-12-01T00:00:00Z' },
    ])
    expect(m.get('A')?.precio_original).toBe(2)
    expect(m.has('B')).toBe(false)
  })
})

describe('correcciones de la revisión', () => {
  it('5: el SKU de commerce_skus solo une con productos de GoMarket por SKU exacto (no "001001" con el "1001" de otro)', () => {
    const cable = { id: 'p-cable', codigo: '1001', nombre: 'Cable USB-C', plataforma: 'gocelular', proveedores: [PROV_A] }
    const idx = prepararIndicesCruce(catalogos({
      productos: [cable],
      skusComercioReplica: [{ sku: '001001', ean: '4006381333931' }],
    }))
    const r = cruzarFila(fila({ clave: 'HEL300', codigo: 'HEL-300', ean: '4006381333931', descripcion: 'Heladera' }), idx)
    expect(r.nivel).not.toBe('seguro')
    expect(r.productoId).toBeNull()
  })
  it('5: un producto de GoMarket con código que solo coincide por clave (sin ceros/guiones) tampoco cruza seguro', () => {
    const gm = { id: 'g1', codigo: '1001', nombre: 'Heladera', plataforma: 'gomarket', proveedores: [] }
    const idx = prepararIndicesCruce(catalogos({ productos: [gm], skusComercioReplica: [{ sku: '001001', ean: '4006381333931' }] }))
    expect(cruzarFila(fila({ clave: 'HEL300', codigo: 'HEL-300', ean: '4006381333931' }), idx).productoId).toBeNull()
  })
  it('6: dos productos con el mismo código que reclaman el mismo modelo → ambiguo (no el primero)', () => {
    const p1 = { id: 'p1', codigo: 'SAM-A36', nombre: 'Samsung A36', plataforma: 'gocelular', proveedores: [PROV_B] }
    const p2 = { id: 'p2', codigo: 'SAM-A36', nombre: 'Samsung A36 (dup)', plataforma: 'gocelular', proveedores: [PROV_B] }
    const idx = prepararIndicesCruce(catalogos({
      productos: [p1, p2],
      modelosReplica: [{ model_code: 'SAM-A36', name: 'Samsung Galaxy A36' }],
      skusColorReplica: [{ sku: 'SM-A366BZKAARO', ean: '7790895000782', model_code: 'SAM-A36' }],
    }))
    const r = cruzarFila(fila({ clave: 'SMA366BZKAARO', codigo: 'SM-A366BZKAARO' }), idx)
    expect(r).toMatchObject({ nivel: 'ambiguo', productoId: null })
    expect(r.candidatos.sort()).toEqual(['p1', 'p2'])
    expect(cruzarFila(fila({ clave: 'Z', codigo: 'Z', ean: '7790895000782' }), idx).nivel).toBe('ambiguo')
  })
  it('13: el EAN de la réplica se normaliza igual que el de la lista (UPC de 12 → 13)', () => {
    const idx = prepararIndicesCruce(catalogos({
      productos: [a36],
      modelosReplica: [{ model_code: 'SAM-A36-256', name: 'Samsung Galaxy A36 256GB' }],
      skusColorReplica: [{ sku: 'SM-A366BZKAARO', ean: '012345678905', model_code: 'SAM-A36-256' }],
    }))
    expect(cruzarFila(fila({ clave: 'Z', codigo: 'Z', ean: '0012345678905' }), idx)).toMatchObject({ nivel: 'seguro', paso: '2_ean', productoId: 'p-a36' })
  })
})
