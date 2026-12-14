// Paso 3a de "Importar lista": plan de la confirmación (función pura). Decide,
// sobre la vista previa recalculada en el servidor, qué se registra, qué
// productos se crean, qué queda como alta pendiente y qué bloquea Confirmar.
import { describe, it, expect } from 'vitest'
import {
  CATEGORIAS_GOCELULAR,
  categoriaSugerida,
  claveSku,
  esKitSeguridad,
  filasPlanillaAltas,
  huellaVista,
  textoPendientesGomarket,
  nombreSugerido,
  planConfirmacion,
  skuCelular,
  skuSugerido,
  validarDecisiones,
  validarSku,
  type DecisionFila,
} from '@/lib/compras-import/confirmacion'
import { claveComparacion } from '@/lib/compras-import/normalizacion'
import type { FilaVistaPrevia, VistaPrevia } from '@/lib/compras-import/vista-previa'
import type { ClasificacionFila } from '@/lib/compras-import/clasificacion'

const verde = (p: Partial<ClasificacionFila> = {}): ClasificacionFila => ({
  plataforma: 'gocelular', grupo: 'Addons', categoria: null, categoriaId: null, confianza: 85, semaforo: 'verde',
  origen: 'palabras_clave', capa: 4, opciones: [], motivo: '', ...p,
})

function fila(n: number, p: Partial<FilaVistaPrevia> = {}): FilaVistaPrevia {
  return {
    fila: n, filasFusionadas: [], codigo: `C-${n}`, codigoProvisorio: null, clave: `C${n}`, descripcion: `Producto ${n}`,
    marca: 'Acme', color: null, categoriaProveedor: null, ean: null,
    precio: { original: 100, neto: 100, moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, cotizacion: null, costoPesos: 100 },
    cruce: { nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' },
    estado: 'nuevo', motivos: [], avisos: [], comparadoContra: null, precioAnterior: null, variacionPct: null, costoActual: null,
    variacionPesosPct: null, vistoEl: null, costoCargadoAMano: false, conBono: false, aplicarPorDefecto: false,
    clasificacion: verde(), original: {}, ...p,
  }
}

const vista = (filas: FilaVistaPrevia[], p: Partial<VistaPrevia> = {}): VistaPrevia => ({
  filas, contadores: { nuevo: 0, cambiado: 0, sin_cambios: 0, error: 0 }, modelos: [], avisos: [], bloqueaConfirmar: false, errorGeneral: null, ...p,
})

const d = (n: number, p: Partial<DecisionFila> = {}): DecisionFila => ({ fila: n, cantidad: null, tildada: false, cruce: null, sku: null, nombre: null, categoria: null, ...p })

const seguro = (pid: string) => ({ nivel: 'seguro' as const, paso: '1_equivalencia' as const, productoId: pid, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' })
const sugerido = (pid: string) => ({ nivel: 'es_este' as const, paso: '4_codigo_otro_proveedor' as const, productoId: null, sugeridoId: pid, candidatos: [], skuColor: 'SKU-COLOR', nombresNoSeParecen: false, motivo: '' })

describe('SKU sugerido', () => {
  it('celulares: reproduce los códigos de la migración 20260720 (MARCA-MODELO-MEMORIA)', () => {
    const casos: [string, string][] = [
      ['Motorola Moto G06 64GB', 'MOTO-G06-64'],
      ['Motorola Moto G06 4/128GB Negro', 'MOTO-G06-128'],
      ['Motorola G17 128GB', 'MOTO-G17-128'],
      ['MOTOROLA MOTO G17 8+256GB', 'MOTO-G17-256'],
      ['Motorola Moto G56 5G 256GB', 'MOTO-G56-256'],
      ['Motorola Moto G67 256 GB', 'MOTO-G67-256'],
      ['Motorola Moto G77 256GB', 'MOTO-G77-256'],
      ['Samsung Galaxy A07 64GB', 'SAM-A07-64'],
      ['Samsung Galaxy A07 4/128GB', 'SAM-A07-128'],
      ['Samsung Galaxy A16 128GB', 'SAM-A16-128'],
      ['Samsung Galaxy A17 128GB', 'SAM-A17-128'],
      ['Samsung Galaxy A17 5G 256GB', 'SAM-A17-256'],
      ['Samsung Galaxy A36 256GB Lavanda', 'SAM-A36-256'],
      ['Samsung Galaxy A56 8/256GB', 'SAM-A56-256'],
      ['Xiaomi Redmi 14C 128GB', 'XIA-14C-128'],
      ['Xiaomi Redmi 14C 256GB', 'XIA-14C-256'],
      ['Xiaomi Redmi Note 14 128GB', 'XIA-NOTE14-128'],
      ['Xiaomi Redmi Note 14 Pro 8/256GB', 'XIA-NOTE14P-256'],
      ['Nubia Music 2', 'NUB-MUSIC2'],
      ['Samsung Galaxy A11 Plus 128GB', 'SAM-A11PLUS-128'],
    ]
    for (const [desc, sku] of casos) expect(skuCelular(desc, null), desc).toBe(sku)
  })

  it('celulares: el color de la columna no entra en el SKU', () => {
    expect(skuCelular('Samsung Galaxy A36 256GB Azul Hielo', 'Azul Hielo')).toBe('SAM-A36-256')
  })

  it('marca sin prefijo conocido: sin propuesta (hay que escribirlo)', () => {
    expect(skuCelular('Nokia C32 128GB', null)).toBeNull()
    expect(skuCelular('Redmi Note 14 128GB', null)).toBeNull()
  })

  it('addons y GoMarket: el SKU del proveedor, o el provisorio si no trae', () => {
    expect(skuSugerido(fila(1, { codigo: 'CN-NB65W' }), 'Addons')).toBe('CN-NB65W')
    expect(skuSugerido(fila(1, { codigo: null, codigoProvisorio: 'PROV-AAAA-1234' }), 'Addons')).toBe('PROV-AAAA-1234')
    expect(skuSugerido(fila(1, { descripcion: 'Samsung Galaxy A36 256GB' }), 'Celulares')).toBe('SAM-A36-256')
  })

  it('validarSku: no vacío, máximo 60, sin caracteres de fórmula al principio', () => {
    expect(validarSku('sam-a36-256')).toEqual({ ok: true, valor: 'SAM-A36-256' })
    expect(validarSku('  ')).toMatchObject({ ok: false })
    expect(validarSku('=HYPERLINK("x")')).toMatchObject({ ok: false })
    expect(validarSku('-1')).toMatchObject({ ok: false })
    expect(validarSku('A'.repeat(61))).toMatchObject({ ok: false })
  })

  it('claveSku es la misma clave de comparación que usa el cruce', () => {
    for (const s of ['SAM-A36-256', '00123', 'a.b/c d', '0', 'X-001']) expect(claveSku(s)).toBe(claveComparacion(s))
  })
})

describe('nombre y categoría sugeridos', () => {
  it('celulares: sin el color', () => {
    expect(nombreSugerido(fila(1, { descripcion: 'Samsung Galaxy A36 256GB Negro' }), 'Celulares')).toBe('Samsung Galaxy A36 256GB')
    expect(nombreSugerido(fila(1, { descripcion: 'Motorola G35 Verde Menta 128GB', color: 'Verde Menta' }), 'Celulares')).toBe('Motorola G35 128GB')
  })
  it('addons: la descripción tal cual', () => {
    expect(nombreSugerido(fila(1, { descripcion: 'Cable USB-C 1m Negro' }), 'Addons')).toBe('Cable USB-C 1m Negro')
  })
  it('categoría fina: Celulares; addons por palabras de categoriaAccesorio, si no Accesorios (nunca Tablets solo)', () => {
    expect(categoriaSugerida('Celulares', 'Samsung A36')).toBe('Celulares')
    expect(categoriaSugerida('Addons', 'Parlante JBL Go 4')).toBe('Parlantes')
    expect(categoriaSugerida('Addons', 'Auricular Buds 6')).toBe('Auriculares')
    expect(categoriaSugerida('Addons', 'Smartwatch Band 9')).toBe('Smartwatches')
    expect(categoriaSugerida('Addons', 'Funda para Tablet 10"')).toBe('Accesorios')
    expect(CATEGORIAS_GOCELULAR).toContain('Tablets')
  })
})

describe('esKitSeguridad', () => {
  it('por SKU KS- o por la descripción', () => {
    expect(esKitSeguridad('KS-MOTO-G06', 'Kit')).toBe(true)
    expect(esKitSeguridad('X1', 'Kit de Seguridad Moto G06')).toBe(true)
    expect(esKitSeguridad(null, 'KIT SEGURIDAD A07')).toBe(true)
    expect(esKitSeguridad('X1', 'Kit cargador + cable')).toBe(false)
  })
})

describe('validarDecisiones', () => {
  it('copia solo los campos conocidos y valida tipos', () => {
    const r = validarDecisiones([{ fila: 2, cantidad: 3, tildada: false, cruce: null, sku: ' sam-a36-256 ', nombre: 'A36', categoria: 'Celulares', extra: 'x' }])
    expect(r).toEqual({ ok: true, valor: [{ fila: 2, cantidad: 3, tildada: false, cruce: null, sugeridoId: null, sku: ' sam-a36-256 ', nombre: 'A36', categoria: 'Celulares' }] })
  })

  it('un sí/no sobre el sugerido tiene que decir sobre cuál producto (revisión I3)', () => {
    expect(validarDecisiones([{ fila: 2, cruce: 'confirmar' }])).toEqual({ ok: false, error: 'Fila 2: falta el producto sugerido del cruce' })
    expect(validarDecisiones([{ fila: 2, cruce: 'rechazar', sugeridoId: '' }])).toMatchObject({ ok: false })
    expect(validarDecisiones([{ fila: 2, cruce: 'rechazar', sugeridoId: 'p-9' }])).toMatchObject({ ok: true, valor: [{ cruce: 'rechazar', sugeridoId: 'p-9' }] })
    expect(validarDecisiones([{ fila: 2, cantidad: 1, sugeridoId: 'p-9' }])).toMatchObject({ ok: true, valor: [{ sugeridoId: null }] })
  })
  it('rechaza cantidades negativas o con decimales, filas repetidas, categorías inventadas', () => {
    expect(validarDecisiones([{ fila: 2, cantidad: -1, tildada: false }])).toMatchObject({ ok: false })
    expect(validarDecisiones([{ fila: 2, cantidad: 1.5, tildada: false }])).toMatchObject({ ok: false })
    expect(validarDecisiones([{ fila: 2, tildada: true }, { fila: 2, tildada: false }])).toMatchObject({ ok: false })
    expect(validarDecisiones([{ fila: 2, tildada: true, categoria: 'Kits de Seguridad' }])).toMatchObject({ ok: false })
    expect(validarDecisiones('x')).toMatchObject({ ok: false })
  })
})

describe('planConfirmacion: solo se crea lo que se compra', () => {
  it('una fila nueva sin cantidad ni tilde no crea nada; con cantidad > 0 o tildada, sí', () => {
    const v = vista([fila(1), fila(2), fila(3)])
    const p = planConfirmacion({ vista: v, decisiones: [d(2, { cantidad: 5 }), d(3, { tildada: true }), d(1, { cantidad: 0 })], codigosCatalogo: [] })
    expect(p.bloqueos).toEqual([])
    expect(p.productos.map(x => x.sku)).toEqual(['C-2', 'C-3'])
    expect(p.filas.find(f => f.fila === 1)).toMatchObject({ elegida: false, accion: 'ninguna' })
    expect(p.resumen).toMatchObject({ elegidas: 2, unidades: 5, productosNuevos: 2, altasPendientes: 0 })
  })

  it('lo que se crea en compras_productos: los mismos campos que el alta manual', () => {
    const v = vista([fila(1, { descripcion: 'Parlante JBL Go 4', ean: '7790000000001', codigo: 'JBL-GO4' })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 2 })], codigosCatalogo: [] })
    expect(p.productos[0]).toMatchObject({ sku: 'JBL-GO4', nombre: 'Parlante JBL Go 4', categoria: 'Parlantes', grupo: 'Addons', ean: '7790000000001', filas: [1], claves: ['C1'] })
  })

  it('GoMarket comprado crea producto en 360 (cambio del 12/12/2026); los kits siguen yendo solo a altas pendientes', () => {
    const v = vista([
      fila(1, { descripcion: 'Heladera Philco 300L', codigo: 'PH-HL300', ean: '779123', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoria: 'Línea blanca', categoriaId: '13' }) }),
      fila(2, { descripcion: 'Kit de Seguridad Moto G06', codigo: 'KS-MOTO-G06' }),
      fila(3, { descripcion: 'Kit seguridad A07', codigo: 'X-77' }),
    ])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 1 }), d(2, { cantidad: 1 }), d(3, { tildada: true })], codigosCatalogo: [] })
    expect(p.bloqueos).toEqual([])
    expect(p.productos).toHaveLength(1)
    expect(p.productos[0]).toMatchObject({
      plataforma: 'gomarket', sku: 'PH-HL300', nombre: 'Heladera Philco 300L', categoria: 'Línea blanca', categoriaId: '13',
      grupo: null, claveModelo: null, ean: '779123', filas: [1], claves: ['C1'],
    })
    expect(p.filas[0]).toMatchObject({ accion: 'crear_producto', sku: 'PH-HL300' })
    expect(p.altas.map(a => [a.tipo, a.plataforma, a.sku])).toEqual([
      ['kit', 'gocelular', 'KS-MOTO-G06'],
      ['kit', 'gocelular', 'X-77'],
    ])
    expect(p.resumen).toMatchObject({ productosNuevos: 1, productosGomarket: 1, altasPendientes: 2 })
  })

  it('GoMarket comprado sin marca en el Excel: se frena esa fila; sin comprar o de GoCelular, no', () => {
    const gm = verde({ plataforma: 'gomarket', grupo: null, categoria: 'Línea blanca', categoriaId: '13' })
    const v = vista([
      fila(1, { codigo: 'PH-1', marca: null, clasificacion: gm }),
      fila(2, { codigo: 'PH-2', marca: '  ', clasificacion: gm }),
      fila(3, { codigo: 'PH-3', marca: null, clasificacion: gm }),
      fila(4, { descripcion: 'Parlante JBL Go 4', codigo: 'JBL-GO4', marca: null }),
    ])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 1 }), d(2, { cantidad: 1 }), d(4, { cantidad: 1 })], codigosCatalogo: [] })
    expect(p.bloqueos).toHaveLength(2)
    expect(p.bloqueos[0]).toMatch(/^Fila 1: falta la marca\. Agregá la columna Marca en el Excel/)
    expect(p.bloqueos[1]).toMatch(/^Fila 2: falta la marca/)
    expect(p.puedeConfirmar).toBe(false)
    expect(p.filas[0].accion).toBe('bloqueada')
    expect(p.productos.map(x => x.sku)).toEqual(['JBL-GO4'])
  })

  it('GoMarket no comprado (sin cantidad ni tilde): no crea nada', () => {
    const v = vista([fila(1, { codigo: 'PH-1', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoria: 'Línea blanca', categoriaId: '13' }) })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 0 })], codigosCatalogo: [] })
    expect(p.productos).toEqual([])
    expect(p.altas).toEqual([])
    expect(p.resumen).toMatchObject({ productosNuevos: 0, productosGomarket: 0 })
  })

  it('fila elegida que ya existe (cruce seguro): no crea nada', () => {
    const v = vista([fila(1, { cruce: seguro('p-1'), estado: 'sin_cambios' })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 4 })], codigosCatalogo: [] })
    expect(p.productos).toEqual([])
    expect(p.filas[0]).toMatchObject({ accion: 'existente', productoId: 'p-1', cantidad: 4 })
  })

  it('colores del mismo modelo (mismo SKU) se agrupan en un solo producto', () => {
    const cel = verde({ grupo: 'Celulares' })
    const v = vista([
      fila(1, { descripcion: 'Samsung Galaxy A36 256GB Negro', codigo: 'SM-A366BZK', clasificacion: cel }),
      fila(2, { descripcion: 'Samsung Galaxy A36 256GB Lavanda', codigo: 'SM-A366BLV', clasificacion: cel }),
    ])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 2 }), d(2, { cantidad: 1 })], codigosCatalogo: [] })
    expect(p.productos).toHaveLength(1)
    expect(p.productos[0]).toMatchObject({ sku: 'SAM-A36-256', nombre: 'Samsung Galaxy A36 256GB', categoria: 'Celulares', filas: [1, 2], claves: ['C1', 'C2'] })
    expect(p.productos[0].colores.map(c => c.codigo)).toEqual(['SM-A366BZK', 'SM-A366BLV'])
  })
})

describe('planConfirmacion: lo que bloquea Confirmar', () => {
  it('avisos globales que bloquean y error general', () => {
    const v = vista([fila(1)], { bloqueaConfirmar: true, avisos: [{ tipo: 'mapeo_sospechoso', mensaje: 'Casi toda la lista varía', bloqueaConfirmar: true }] })
    const p = planConfirmacion({ vista: v, decisiones: [], codigosCatalogo: [] })
    expect(p.puedeConfirmar).toBe(false)
    expect(p.bloqueos.join(' ')).toMatch(/Casi toda la lista varía/)
  })

  it('fila elegida con error', () => {
    const v = vista([fila(1, { estado: 'error', motivos: ['Precio vacío'] }), fila(2, { estado: 'error', motivos: ['Precio vacío'] })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [] })
    expect(p.puedeConfirmar).toBe(false)
    expect(p.bloqueos).toEqual(['Fila 1: tiene un error (Precio vacío). Corregilo en la lista o sacale la cantidad y el tilde.'])
  })

  it('fila elegida nueva con categoría en rojo, sin plataforma elegida o GoMarket sin categoría', () => {
    const v = vista([
      fila(1, { clasificacion: verde({ plataforma: null, grupo: null, semaforo: 'rojo', confianza: 0 }) }),
      fila(2, { clasificacion: verde({ semaforo: 'amarillo', confianza: 60, opciones: [
        { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null, categoria: null },
        { plataforma: 'gomarket', grupo: null, categoriaId: '11', categoria: 'TV' },
      ] }) }),
      fila(3, { clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: null }) }),
      fila(4, { clasificacion: verde({ semaforo: 'amarillo', confianza: 70 }) }),
    ])
    const p = planConfirmacion({ vista: v, decisiones: [1, 2, 3, 4].map(n => d(n, { tildada: true })), codigosCatalogo: [] })
    expect(p.bloqueos.map(b => b.slice(0, 7))).toEqual(['Fila 1:', 'Fila 2:', 'Fila 3:'])
    // Amarillo con una sola plataforma posible: se puede dar de alta
    expect(p.productos.map(x => x.filas)).toEqual([[4]])
  })

  it('categoría en rojo en una fila que NO se compra no bloquea', () => {
    const v = vista([fila(1, { clasificacion: verde({ plataforma: null, semaforo: 'rojo' }) })])
    expect(planConfirmacion({ vista: v, decisiones: [], codigosCatalogo: [] }).puedeConfirmar).toBe(true)
  })

  it('sugerido sin decidir; SKU que ya existe; SKU vacío; SKU repetido entre productos distintos', () => {
    const v = vista([
      fila(1, { cruce: sugerido('p-9') }),
      fila(2, { codigo: 'EXISTE-1' }),
      fila(3, { codigo: null, codigoProvisorio: null }),
      fila(4, { codigo: 'DUP', clasificacion: verde({ grupo: 'Addons' }) }),
      fila(5, { codigo: 'DUP', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: '13', categoria: 'Línea blanca' }) }),
    ])
    const p = planConfirmacion({ vista: v, decisiones: [1, 2, 3, 4, 5].map(n => d(n, { cantidad: 1 })), codigosCatalogo: [claveSku('EXISTE-1')] })
    expect(p.bloqueos).toEqual([
      'Fila 1: decí si es el producto sugerido o si es otro producto.',
      'Fila 2: ya existe un producto con el SKU EXISTE-1. Si es el mismo, cruzalo; si no, usá otro SKU.',
      'Fila 3: escribí el SKU del producto nuevo.',
      'El SKU DUP está en filas que no son el mismo producto (4 y 5). Usá un SKU distinto para cada uno.',
    ])
  })

  it('datos manipulados: una decisión para una fila que no está en la vista es un bloqueo', () => {
    const p = planConfirmacion({ vista: vista([fila(1)]), decisiones: [d(99, { cantidad: 1 })], codigosCatalogo: [] })
    expect(p.bloqueos).toEqual(['La fila 99 no está en la lista.'])
  })

  it('clave de modelo que ya existe (servidor): bloquea con el modelo existente', () => {
    const cel = verde({ grupo: 'Celulares' })
    const v = vista([fila(1, { descripcion: 'Samsung Galaxy A36 256GB', clasificacion: cel })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1, sku: 'SAM-A36-256B' })], codigosCatalogo: [],
      claveModeloDe: () => '256gb a36 galaxy samsung',
      clavesModeloExistentes: new Map([['256gb a36 galaxy samsung', 'p-otro']]),
    })
    expect(p.bloqueos).toEqual(['Fila 1: ya existe un modelo con la misma descripción (marca, modelo y capacidad). Si es el mismo, confirmá el cruce sugerido.'])
  })
})

describe('planConfirmacion: cruces confirmados', () => {
  it('confirmar «¿es este?» guarda la equivalencia aunque la fila no se compre', () => {
    const v = vista([fila(1, { cruce: sugerido('p-9') })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cruce: 'confirmar' })], codigosCatalogo: [] })
    expect(p.equivalencias).toEqual([{ fila: 1, clave: 'C1', productoId: 'p-9', skuColor: 'SKU-COLOR' }])
    expect(p.filas[0]).toMatchObject({ productoId: 'p-9', accion: 'equivalencia' })
  })

  it('confirmar un cruce que el servidor no sugiere no hace nada', () => {
    const v = vista([fila(1)])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cruce: 'confirmar' })], codigosCatalogo: [] })
    expect(p.equivalencias).toEqual([])
  })

  it('rechazar el sugerido y comprar: producto nuevo', () => {
    const v = vista([fila(1, { cruce: sugerido('p-9') })])
    const p = planConfirmacion({ vista: v, decisiones: [d(1, { cruce: 'rechazar', cantidad: 1 })], codigosCatalogo: [] })
    expect(p.equivalencias).toEqual([])
    expect(p.productos).toHaveLength(1)
  })
})

describe('planConfirmacion: reintento de una importación a medias', () => {
  it('alta de ESTA importación con producto ya creado: lo reusa y no exige que el SKU no exista', () => {
    const v = vista([fila(1, { codigo: 'C-1' })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [claveSku('C-1')],
      importacionId: 'imp-1', altasExistentes: [{ plataforma: 'gocelular', sku: 'C-1', producto_id: 'p-new', importacion_id: 'imp-1' }],
    })
    expect(p.bloqueos).toEqual([])
    expect(p.productos[0]).toMatchObject({ sku: 'C-1', productoExistente: 'p-new' })
  })

  it('alta de OTRA importación con el mismo SKU: bloquea (no se crea un producto encima de otra alta)', () => {
    const v = vista([fila(1, { codigo: 'C-1' })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [],
      importacionId: 'imp-2', altasExistentes: [{ plataforma: 'gocelular', sku: 'C-1', producto_id: null, importacion_id: 'imp-1' }],
    })
    expect(p.bloqueos).toEqual(['Fila 1: el SKU C-1 ya tiene un alta pendiente de otra importación.'])
  })

  it('kit con alta pendiente de otra importación: no bloquea (se cuenta como ya pendiente)', () => {
    const v = vista([fila(1, { codigo: 'KS-1', descripcion: 'Kit de Seguridad A07' })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [],
      altasExistentes: [{ plataforma: 'gocelular', sku: 'KS-1', producto_id: null, importacion_id: 'imp-0' }],
    })
    expect(p.bloqueos).toEqual([])
    expect(p.altas[0]).toMatchObject({ yaPendiente: true })
  })

  it('GoMarket con alta de otra importación: bloquea como un producto de GoCelular (desde el 12/12/2026 crea producto)', () => {
    const v = vista([fila(1, { codigo: 'PH-1', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: '13', categoria: 'Línea blanca' }) })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [],
      altasExistentes: [{ plataforma: 'gomarket', sku: 'PH-1', producto_id: null, importacion_id: 'imp-0' }],
    })
    expect(p.bloqueos).toEqual(['Fila 1: el SKU PH-1 ya tiene un alta pendiente de otra importación.'])
  })

  it('GoMarket que creó un intento anterior de ESTA importación: reusa el producto', () => {
    const v = vista([fila(1, { codigo: 'PH-1', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: '13', categoria: 'Línea blanca' }) })])
    const p = planConfirmacion({
      vista: v, decisiones: [d(1, { cantidad: 1 })], codigosCatalogo: [claveSku('PH-1')], importacionId: 'imp-1',
      altasExistentes: [{ plataforma: 'gomarket', sku: 'PH-1', producto_id: 'p-gm', importacion_id: 'imp-1' }],
    })
    expect(p.bloqueos).toEqual([])
    expect(p.productos[0]).toMatchObject({ plataforma: 'gomarket', productoExistente: 'p-gm' })
    expect(p.resumen).toMatchObject({ productosNuevos: 0, productosGomarket: 0 })
  })
})

describe('huellaVista (lo que vio el usuario contra lo que recalcula el servidor)', () => {
  it('igual con la misma vista; cambia si cambia el estado, el cruce o la clasificación', () => {
    const base = [fila(1), fila(2, { cruce: seguro('p-1'), estado: 'sin_cambios' })]
    const h = huellaVista(base)
    expect(huellaVista([fila(1), fila(2, { cruce: seguro('p-1'), estado: 'sin_cambios' })])).toBe(h)
    expect(huellaVista([fila(1, { estado: 'error' }), base[1]])).not.toBe(h)
    expect(huellaVista([fila(1), fila(2, { cruce: seguro('p-2'), estado: 'sin_cambios' })])).not.toBe(h)
    expect(huellaVista([fila(1, { clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: '13' }) }), base[1]])).not.toBe(h)
    expect(huellaVista([base[0]])).not.toBe(h)
  })
  it('no depende de la confianza ni del motivo de la clasificación', () => {
    expect(huellaVista([fila(1, { clasificacion: verde({ confianza: 100, motivo: 'x', origen: 'correccion' }) })])).toBe(huellaVista([fila(1)]))
  })
})

describe('filasPlanillaAltas', () => {
  it('encabezados con "SKU" y celdas que empiezan con = + - @ escapadas', () => {
    const filas = filasPlanillaAltas([
      { plataforma: 'gomarket', sku: 'PH-1', color: null, ean: null, created_at: '2026-12-12T10:00:00Z', estado: 'pendiente',
        datos: { tipo: 'gomarket', nombre: '=HYPERLINK("x")', categoria: 'Línea blanca', codigos_proveedor: ['+54'], descripcion_proveedor: '@cmd', costo_pesos: 650000, proveedor_nombre: 'SYNA' } },
    ])
    expect(filas[0]).toContain('SKU')
    expect(filas[0].join(' ')).not.toMatch(/c[oó]digo/i)
    const fila = filas[1]
    expect(fila).toContain("'=HYPERLINK(\"x\")")
    expect(fila).toContain("'+54")
    expect(fila).toContain("'@cmd")
    expect(fila).toContain(650000)
  })
})

describe('pendientes de crear en GoMarket (cambio del 12/12/2026)', () => {
  const alta = (plataforma: string, estado: string) => ({ plataforma, estado })
  it('cuenta las altas de GoMarket pendientes o enviadas; ninguna = sin aviso', () => {
    expect(textoPendientesGomarket([])).toBeNull()
    expect(textoPendientesGomarket([alta('gocelular', 'pendiente'), alta('gomarket', 'confirmada')])).toBeNull()
    expect(textoPendientesGomarket([alta('gomarket', 'pendiente')])).toBe('1 producto pendiente de crear en GoMarket')
    expect(textoPendientesGomarket([alta('gomarket', 'pendiente'), alta('gomarket', 'enviada'), alta('gocelular', 'pendiente')])).toBe('2 productos pendientes de crear en GoMarket')
  })
  it('la planilla dice que el de GoMarket ya está en 360 y falta crearlo en GoMarket', () => {
    const [, f] = filasPlanillaAltas([{ plataforma: 'gomarket', sku: 'PH-1', color: null, ean: null, created_at: '2026-12-12T10:00:00Z', estado: 'pendiente', datos: { tipo: 'gomarket' } }])
    expect(f[0]).toBe('GoMarket')
    expect(f[1]).toBe('GoMarket: ya está en 360, pendiente de crear en GoMarket')
  })
})
