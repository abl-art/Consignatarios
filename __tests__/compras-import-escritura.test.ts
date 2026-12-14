// Paso 3a de "Importar lista": filas que escribe Confirmar (funciones puras de
// servidor). Idempotencia por ids determinísticos y huella de la lista.
import { describe, it, expect } from 'vitest'
import {
  contadoresConfirmacion,
  elegirImportacion,
  enriquecerAltas,
  equivalenciasAEscribir,
  filaAlta,
  filaCabecera,
  filaExtra,
  filaProductoNuevo,
  filasImportacion,
  huellaDecisiones,
  huellaLista,
  idImportacion,
  idProductoNuevo,
  neutralizarSugeridosPropios,
  productoIdsPorSku,
  productosDeAltas,
  uuidDe,
} from '@/lib/compras-import/escritura'
import { planConfirmacion, type DecisionFila } from '@/lib/compras-import/confirmacion'
import type { FilaVistaPrevia, VistaPrevia } from '@/lib/compras-import/vista-previa'
import type { ClasificacionFila } from '@/lib/compras-import/clasificacion'
import type { PrevisualizarInput } from '@/lib/compras-import/carga'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const IMP = '7a7a7a7a-0000-4000-8000-000000000001'

const verde = (p: Partial<ClasificacionFila> = {}): ClasificacionFila => ({
  plataforma: 'gocelular', grupo: 'Addons', categoria: null, categoriaId: null, confianza: 85, semaforo: 'verde',
  origen: 'palabras_clave', capa: 4, opciones: [], motivo: '', ...p,
})

function fila(n: number, p: Partial<FilaVistaPrevia> = {}): FilaVistaPrevia {
  return {
    fila: n, filasFusionadas: [], codigo: `C-${n}`, codigoProvisorio: null, clave: `C${n}`, descripcion: `Producto ${n}`,
    marca: 'Acme', color: null, categoriaProveedor: null, ean: null,
    precio: { original: 121, neto: 100, moneda: 'USD', incluyeIva: true, alicuotaIva: 21, cotizacion: 1000, costoPesos: 100000 },
    cruce: { nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' },
    estado: 'nuevo', motivos: [], avisos: [], comparadoContra: null, precioAnterior: null, variacionPct: null, costoActual: null,
    variacionPesosPct: null, vistoEl: null, costoCargadoAMano: false, conBono: false, aplicarPorDefecto: false,
    clasificacion: verde(), original: {}, ...p,
  }
}
const vista = (filas: FilaVistaPrevia[]): VistaPrevia => ({
  filas, contadores: { nuevo: filas.length, cambiado: 0, sin_cambios: 0, error: 0 }, modelos: [], avisos: [], bloqueaConfirmar: false, errorGeneral: null,
})
const d = (n: number, p: Partial<DecisionFila> = {}): DecisionFila => ({ fila: n, cantidad: null, tildada: false, cruce: null, sku: null, nombre: null, categoria: null, ...p })
const cruda = (n: number, p: Record<string, unknown> = {}) => ({
  fila: n, codigo: `C-${n}`, descripcion: `Producto ${n}`, precio: 121, marca: 'Acme', ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {}, ...p,
})
const entrada = (p: Partial<PrevisualizarInput> = {}): PrevisualizarInput => ({
  proveedorId: PROV,
  filas: [cruda(2), cruda(3)] as PrevisualizarInput['filas'],
  perfil: { moneda: 'USD', incluyeIva: true, alicuotaIva: 21, formatoNumero: 'punto' },
  cotizacion: 1000,
  recalcularPorCotizacion: false,
  plataformaDefault: null,
  ...p,
})

describe('huellas e ids determinísticos', () => {
  it('uuidDe: formato uuid, estable, distinto por texto', () => {
    const a = uuidDe('x')
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(uuidDe('x')).toBe(a)
    expect(uuidDe('y')).not.toBe(a)
  })

  it('huellaLista: misma lista = misma huella; cambia con una celda, la cotización o el perfil', () => {
    const h = huellaLista(entrada())
    expect(huellaLista(entrada())).toBe(h)
    expect(huellaLista(entrada({ filas: [cruda(2), cruda(3, { precio: 122 })] as PrevisualizarInput['filas'] }))).not.toBe(h)
    expect(huellaLista(entrada({ cotizacion: 1001 }))).not.toBe(h)
    expect(huellaLista(entrada({ perfil: { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto' } }))).not.toBe(h)
  })

  it('huellaDecisiones: ignora el orden y las decisiones vacías (cantidad 0 = sin cargar)', () => {
    const h = huellaDecisiones([d(2, { cantidad: 3 }), d(5, { tildada: true })])
    expect(huellaDecisiones([d(5, { tildada: true }), d(9), d(7, { cantidad: 0 }), d(2, { cantidad: 3 })])).toBe(h)
    expect(huellaDecisiones([d(2, { cantidad: 4 }), d(5, { tildada: true })])).not.toBe(h)
  })

  it('id de importación depende de proveedor, lista y decisiones; el del producto, de la importación y el SKU', () => {
    expect(idImportacion(PROV, 'h1', 'd1')).toBe(idImportacion(PROV, 'h1', 'd1'))
    expect(idImportacion(PROV, 'h1', 'd2')).not.toBe(idImportacion(PROV, 'h1', 'd1'))
    expect(idProductoNuevo(IMP, 'sam-a36-256')).toBe(idProductoNuevo(IMP, 'SAM-A36-256'))
    expect(idProductoNuevo(IMP, 'SAM-A36-256')).not.toBe(idProductoNuevo('otra', 'SAM-A36-256'))
  })
})

describe('elegirImportacion (doble clic, reintento, reimportar)', () => {
  const imp = (id: string, estado: string, created_at = '2026-12-12T10:00:00Z') => ({ id, estado, created_at, aplicada_at: estado === 'aplicada' ? created_at : null, contadores: { filas: 2 } })

  it('sin previas: nueva con el id exacto', () => {
    expect(elegirImportacion([], 'E')).toEqual({ tipo: 'nueva', id: 'E', otrasAMedias: [] })
  })
  it('la misma confirmación ya aplicada (doble clic): repetida, no se escribe nada', () => {
    expect(elegirImportacion([imp('E', 'aplicada')], 'E')).toMatchObject({ tipo: 'repetida', importacion: { id: 'E' } })
  })
  it('la misma confirmación (mismas decisiones = mismo id) a medias: se reanuda esa', () => {
    expect(elegirImportacion([imp('E', 'previsualizada'), imp('A', 'previsualizada')], 'E')).toEqual({ tipo: 'reanudar', id: 'E', otrasAMedias: ['A'] })
  })
  it('a medias con OTRAS decisiones: nunca se reanuda; es nueva y se informan las otras a medias (la acción decide si frena)', () => {
    expect(elegirImportacion([imp('B', 'previsualizada', '2026-12-12T11:00:00Z'), imp('A', 'previsualizada', '2026-12-12T10:00:00Z'), imp('Z', 'aplicada')], 'E'))
      .toEqual({ tipo: 'nueva', id: 'E', otrasAMedias: ['A', 'B'] })
  })
  it('la misma lista ya aplicada con OTRAS decisiones: importación nueva', () => {
    expect(elegirImportacion([imp('A', 'aplicada')], 'E')).toEqual({ tipo: 'nueva', id: 'E', otrasAMedias: [] })
  })
  it('anulada con el mismo id: no se reusa', () => {
    expect(elegirImportacion([imp('E', 'anulada')], 'E')).toEqual({ tipo: 'anulada' })
  })
})

describe('filas que escribe Confirmar', () => {
  const v = vista([
    fila(2, { cruce: { nivel: 'seguro', paso: '1_equivalencia', productoId: 'p-1', sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' }, estado: 'sin_cambios', filasFusionadas: [4] }),
    fila(3, { codigo: 'JBL-1', descripcion: 'Parlante JBL', clasificacion: verde() }),
    fila(5, { estado: 'error', motivos: ['Precio vacío'], precio: { original: null, neto: null, moneda: 'USD', incluyeIva: true, alicuotaIva: 21, cotizacion: 1000, costoPesos: null } }),
    fila(6, { codigo: 'PH-1', descripcion: 'Heladera', clasificacion: verde({ plataforma: 'gomarket', grupo: null, categoriaId: '13', categoria: 'Línea blanca' }) }),
  ])
  const crudas = [cruda(2), cruda(3, { codigo: 'JBL-1', descripcion: 'Parlante JBL' }), cruda(4), cruda(5, { precio: null }), cruda(6)] as PrevisualizarInput['filas']
  const plan = planConfirmacion({ vista: v, decisiones: [d(2, { cantidad: 1 }), d(3, { cantidad: 2 }), d(6, { tildada: true })], codigosCatalogo: [] })
  const ids = productoIdsPorSku(plan, IMP)

  it('el plan del ejemplo no tiene bloqueos', () => expect(plan.bloqueos).toEqual([]))

  it('registra TODA la lista (también las fusionadas y las con error), con precio en moneda original', () => {
    const filas = filasImportacion({ importacionId: IMP, proveedorId: PROV, crudas, vista: v, plan, productoIds: ids })
    expect(filas.map(f => f.fila_numero)).toEqual([2, 3, 4, 5, 6])
    expect(filas[0]).toMatchObject({
      importacion_id: IMP, proveedor_id: PROV, codigo: 'C-2', clave_comparacion: 'C2', precio_original: 121, moneda: 'USD',
      incluye_iva: true, alicuota_iva: 21, cotizacion: 1000, costo_pesos: 100000, resultado: 'sin_cambios', producto_id: 'p-1', motivo: null,
    })
    expect(filas[0].fila_original).toMatchObject({ codigo: 'C-2', precio: 121 })
    expect(filas[0].fila_original).not.toHaveProperty('original')
    // La fusionada copia a su principal y dice de cuál es
    expect(filas[2]).toMatchObject({ fila_numero: 4, resultado: 'sin_cambios', producto_id: 'p-1', motivo: 'Repetida de la fila 2' })
    expect(filas[3]).toMatchObject({ fila_numero: 5, resultado: 'error', motivo: 'Precio vacío', precio_original: null, producto_id: null })
    // Producto nuevo: el id determinístico; GoMarket también (cambio del 12/12/2026)
    expect(filas[1].producto_id).toBe(idProductoNuevo(IMP, 'JBL-1'))
    expect(filas[4].producto_id).toBe(idProductoNuevo(IMP, 'PH-1'))
    expect(filas[1].clasificacion).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons' })
  })

  it('producto nuevo: los mismos campos que el alta manual (codigo, nombre, categoria, plataforma, ean) + id', () => {
    const p = plan.productos.find(x => x.sku === 'JBL-1')!
    expect(filaProductoNuevo(p, 'ID')).toEqual({ id: 'ID', codigo: 'JBL-1', nombre: 'Parlante JBL', categoria: 'Parlantes', plataforma: 'gocelular', ean: null })
    expect(filaExtra(p, 'ID', '2026-12-12T10:00:00Z')).toEqual({ producto_id: 'ID', grupo: 'Addons', confianza: 85, origen: 'palabras_clave', clave_modelo: null, updated_at: '2026-12-12T10:00:00Z' })
  })

  it('producto nuevo de GoMarket: la forma que le da el sync (categoría = nombre de la de GoMarket), sin grupo ni clave de modelo', () => {
    const p = plan.productos.find(x => x.sku === 'PH-1')!
    expect(filaProductoNuevo(p, 'ID')).toEqual({ id: 'ID', codigo: 'PH-1', nombre: 'Heladera', categoria: 'Línea blanca', plataforma: 'gomarket', ean: null })
    expect(filaExtra(p, 'ID', '2026-12-12T10:00:00Z')).toMatchObject({ producto_id: 'ID', grupo: null, clave_modelo: null })
  })

  it('altas: una por SKU, con los datos de la planilla (el producto se liga después)', () => {
    const ctx = { importacionId: IMP, proveedorId: PROV, proveedorNombre: 'SYNA', ahora: '2026-12-12T10:00:00Z' }
    const a = filaAlta(plan.productos.find(x => x.sku === 'PH-1')!, ctx)
    expect(a).toMatchObject({ plataforma: 'gomarket', sku: 'PH-1', importacion_id: IMP, producto_id: null, estado: 'pendiente', color: null })
    expect(a.datos).toMatchObject({ tipo: 'gomarket', nombre: 'Heladera', categoria: 'Línea blanca', categoria_id: '13', codigos_proveedor: ['PH-1'], costo_pesos: 100000, proveedor_nombre: 'SYNA', filas: [6] })
    const b = filaAlta(plan.productos.find(x => x.sku === 'JBL-1')!, ctx)
    expect(b).toMatchObject({ plataforma: 'gocelular', sku: 'JBL-1', producto_id: null })
    expect(b.datos).toMatchObject({ tipo: 'producto', categoria: 'Parlantes', grupo: 'Addons' })
  })

  it('equivalencias: los cruces confirmados y cada clave de un producto nuevo', () => {
    expect(equivalenciasAEscribir(plan, ids, PROV)).toEqual([
      { proveedor_id: PROV, clave_proveedor: 'C3', producto_id: idProductoNuevo(IMP, 'JBL-1'), sku_color: null },
      { proveedor_id: PROV, clave_proveedor: 'C6', producto_id: idProductoNuevo(IMP, 'PH-1'), sku_color: null },
    ])
  })

  it('cabecera en estado previsualizada, con huella y contadores', () => {
    const cont = contadoresConfirmacion(v, plan, crudas.length)
    expect(cont).toMatchObject({ nuevo: 4, filas: 5, elegidas: 3, unidades: 3, productos_nuevos: 2, pendientes_gomarket: 1, altas_pendientes: 1, equivalencias: 0, existentes: 1 })
    const c = filaCabecera({ id: IMP, proveedorId: PROV, perfilId: null, usuario: 'u@x', archivoNombre: 'lista.xlsx', huella: 'H', moneda: 'USD', cotizacion: 1000, contadores: cont })
    expect(c).toEqual({ id: IMP, proveedor_id: PROV, perfil_id: null, usuario: 'u@x', archivo_nombre: 'lista.xlsx', archivo_huella: 'H', moneda: 'USD', tipo_cambio: 1000, estado: 'previsualizada', contadores: cont })
  })
})

describe('productos propios de una confirmación a medias', () => {
  it('productosDeAltas: el producto ligado o, si no se llegó a ligar, el id determinístico que existe en el catálogo', () => {
    const p1 = idProductoNuevo(IMP, 'MI-CABLE')
    const altas = [
      { plataforma: 'gocelular', sku: 'MI-CABLE', producto_id: null, importacion_id: IMP },
      { plataforma: 'gomarket', sku: 'PH-1', producto_id: 'p-gm', importacion_id: IMP },
      { plataforma: 'gocelular', sku: 'KS-1', producto_id: null, importacion_id: IMP },
    ]
    expect([...productosDeAltas(altas, new Set([p1, 'p-gm']))].sort()).toEqual([p1, 'p-gm'].sort())
  })

  it('neutralizarSugeridosPropios: un «¿es este?» hacia un producto propio vuelve a "nuevo"; el resto no se toca', () => {
    const sug = (id: string) => ({ nivel: 'es_este' as const, paso: '4_codigo_otro_proveedor' as const, productoId: null, sugeridoId: id, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '¿Es este?' })
    const v = vista([fila(2, { cruce: sug('propio') }), fila(3, { cruce: sug('ajeno') })])
    const r = neutralizarSugeridosPropios(v, new Set(['propio']))
    expect(r.filas[0].cruce).toMatchObject({ nivel: 'nuevo', sugeridoId: null, productoId: null })
    expect(r.filas[1].cruce).toBe(v.filas[1].cruce)
    expect(neutralizarSugeridosPropios(v, new Set())).toBe(v)
  })
})

describe('enriquecerAltas (reintento después de crear el producto y antes de ligarlo al alta)', () => {
  it('completa producto_id con el id determinístico si ese producto ya existe', () => {
    const pid = idProductoNuevo(IMP, 'C-1')
    const altas = [
      { plataforma: 'gocelular', sku: 'C-1', producto_id: null, importacion_id: IMP },
      { plataforma: 'gocelular', sku: 'C-2', producto_id: null, importacion_id: IMP },
      { plataforma: 'gocelular', sku: 'C-3', producto_id: null, importacion_id: 'otra' },
    ]
    const r = enriquecerAltas(altas, IMP, new Set([pid, idProductoNuevo('otra', 'C-3')]))
    expect(r.map(a => a.producto_id)).toEqual([pid, null, null])
  })

  it('también las de GoMarket (desde el 12/12/2026 crean producto)', () => {
    const pid = idProductoNuevo(IMP, 'PH-1')
    const r = enriquecerAltas([{ plataforma: 'gomarket', sku: 'PH-1', producto_id: null, importacion_id: IMP }], IMP, new Set([pid]))
    expect(r[0].producto_id).toBe(pid)
  })
})
