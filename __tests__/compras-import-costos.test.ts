// Paso 3b de "Importar lista": qué costos escribe Confirmar (función pura,
// 5.3). Sobre la vista previa que recalcula el servidor y el plan de 3a decide
// qué modelos escriben compras_precios (+ historial, uno por modelo) y por qué
// se saltean los demás: fila con error, sin cruce, kit o cruce recién
// confirmado. Los modelos con bono se escriben y se avisa ([Cambio del
// 12/12/2026 a pedido de Emiliano]).
import { describe, it, expect } from 'vitest'
import { planCostos, costosHabilitados, SALTEOS_VACIOS } from '@/lib/compras-import/costos'
import { lineasCostos } from '@/lib/compras-import/pantalla'
import type { PlanConfirmacion, PlanFila, ProductoACrear } from '@/lib/compras-import/confirmacion'
import type { CostoModelo, FilaVistaPrevia } from '@/lib/compras-import/vista-previa'

function fila(n: number, p: Partial<FilaVistaPrevia> = {}): FilaVistaPrevia {
  return {
    fila: n, filasFusionadas: [], codigo: `C-${n}`, codigoProvisorio: null, clave: `C${n}`, descripcion: `Producto ${n}`,
    marca: null, color: null, categoriaProveedor: null, ean: null,
    precio: { original: 100, neto: 100, moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, cotizacion: null, costoPesos: 100 },
    cruce: { nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' },
    estado: 'nuevo', motivos: [], avisos: [], comparadoContra: null, precioAnterior: null, variacionPct: null, costoActual: null,
    variacionPesosPct: null, vistoEl: null, costoCargadoAMano: false, conBono: false, aplicarPorDefecto: false,
    clasificacion: null, original: {}, ...p,
  }
}
const seguro = (pid: string) => ({ nivel: 'seguro' as const, paso: '1_equivalencia' as const, productoId: pid, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' })
const modelo = (pid: string, p: Partial<CostoModelo> = {}): CostoModelo => ({
  productoId: pid, costoActual: 100, costoNuevo: 110, cambia: true, variacionPct: 10, filas: [], coloresConPrecioDistinto: 0, conBono: false, porCotizacion: false, frenado: false, colores: [], costoOtrosColores: null, ...p,
})
const pf = (n: number, p: Partial<PlanFila> = {}): PlanFila => ({ fila: n, elegida: false, cantidad: null, accion: 'ninguna', productoId: null, sku: null, ...p })
const nuevo = (sku: string, filas: number[], costoPesos: number | null, p: Partial<ProductoACrear> = {}): ProductoACrear => ({
  sku, filas, claves: [], colores: [], costoPesos, moneda: 'ARS', plataforma: 'gocelular', nombre: sku, categoria: 'Accesorios', categoriaId: null,
  grupo: 'Addons', ean: null, confianza: 85, origen: 'palabras_clave', claveModelo: null, productoExistente: null, ...p,
})
const plan = (p: Partial<Pick<PlanConfirmacion, 'filas' | 'productos' | 'altas'>> = {}): Pick<PlanConfirmacion, 'filas' | 'productos' | 'altas'> => ({
  filas: [], productos: [], altas: [], ...p,
})

describe('costosHabilitados (flag COMPRAS_IMPORT_APLICAR_COSTOS)', () => {
  it('apagado por defecto; encendido solo con 1, true u on', () => {
    expect(costosHabilitados(undefined)).toBe(false)
    expect(costosHabilitados('')).toBe(false)
    expect(costosHabilitados('0')).toBe(false)
    expect(costosHabilitados('false')).toBe(false)
    expect(costosHabilitados('off')).toBe(false)
    expect(costosHabilitados('1')).toBe(true)
    expect(costosHabilitados('true')).toBe(true)
    expect(costosHabilitados(' ON ')).toBe(true)
  })
})

describe('planCostos: qué se escribe', () => {
  it('un modelo cruzado cuyo costo cambia: una escritura por modelo (no por color), con anterior, nuevo y %', () => {
    const vista = {
      filas: [
        fila(2, { cruce: seguro('p-a36'), estado: 'sin_cambios' }),
        fila(3, { cruce: seguro('p-a36'), estado: 'cambiado', aplicarPorDefecto: true }),
      ],
      modelos: [modelo('p-a36', { costoActual: 412000, costoNuevo: 415000, variacionPct: 0.73, filas: [2, 3] })],
    }
    const r = planCostos({ vista, plan: plan({ filas: [pf(2), pf(3)] }), sinBonos: false })
    expect(r.escribir).toEqual([
      { productoId: 'p-a36', sku: null, costoAnterior: 412000, costoNuevo: 415000, porcentaje: 0.73, nuevo: false, porCotizacion: false, forzado: false, filas: [2, 3] },
    ])
    expect(r.resumen).toEqual({ actualizados: 1, nuevos: 0, porCotizacion: 0, conBono: 0, bonosSinVerificar: false, salteados: SALTEOS_VACIOS, forzados: [] })
  })

  it('un modelo que no cambia no escribe ni cuenta como salteado', () => {
    const vista = { filas: [fila(2, { cruce: seguro('p-1'), estado: 'sin_cambios' })], modelos: [modelo('p-1', { cambia: false, costoNuevo: 100 })] }
    const r = planCostos({ vista, plan: plan({ filas: [pf(2)] }), sinBonos: false })
    expect(r.escribir).toEqual([])
    expect(r.resumen.salteados).toEqual(SALTEOS_VACIOS)
  })

  it('por cotización (interruptor prendido): se escribe y se cuenta aparte', () => {
    const vista = { filas: [fila(2, { cruce: seguro('p-1'), estado: 'sin_cambios' })], modelos: [modelo('p-1', { porCotizacion: true })] }
    const r = planCostos({ vista, plan: plan({ filas: [pf(2)] }), sinBonos: false })
    expect(r.escribir).toHaveLength(1)
    expect(r.resumen).toMatchObject({ actualizados: 1, porCotizacion: 1 })
  })

  it('producto nuevo que se crea ahora (GoCelular o GoMarket): su primer costo, sin anterior; el SKU identifica al producto', () => {
    const r = planCostos({
      vista: { filas: [fila(2), fila(3)], modelos: [] },
      plan: plan({
        filas: [pf(2, { elegida: true, accion: 'crear_producto', sku: 'CAB-1' }), pf(3, { elegida: true, accion: 'crear_producto', sku: 'PH-HL300' })],
        productos: [nuevo('CAB-1', [2], 3500), nuevo('PH-HL300', [3], 650000, { plataforma: 'gomarket' })],
      }),
      sinBonos: false,
    })
    expect(r.escribir).toEqual([
      { productoId: null, sku: 'CAB-1', costoAnterior: null, costoNuevo: 3500, porcentaje: null, nuevo: true, porCotizacion: false, forzado: false, filas: [2] },
      { productoId: null, sku: 'PH-HL300', costoAnterior: null, costoNuevo: 650000, porcentaje: null, nuevo: true, porCotizacion: false, forzado: false, filas: [3] },
    ])
    expect(r.resumen).toMatchObject({ actualizados: 2, nuevos: 2 })
  })

  it('producto nuevo sin costo en pesos (dólares sin cotización): no escribe', () => {
    const r = planCostos({
      vista: { filas: [fila(2)], modelos: [] },
      plan: plan({ filas: [pf(2, { elegida: true, accion: 'crear_producto', sku: 'X' })], productos: [nuevo('X', [2], null)] }),
      sinBonos: false,
    })
    expect(r.escribir).toEqual([])
  })
})

describe('planCostos: qué se saltea y por qué', () => {
  it('modelo con bono: se escribe igual que el resto y se cuenta para el aviso (12/12/2026)', () => {
    const vista = {
      filas: [
        fila(2, { cruce: seguro('p-bono'), estado: 'cambiado', conBono: true }),
        fila(3, { cruce: seguro('p-bono'), estado: 'cambiado', conBono: true }),
      ],
      modelos: [modelo('p-bono', { conBono: true, cambia: true, filas: [2, 3] })],
    }
    const r = planCostos({ vista, plan: plan({ filas: [pf(2), pf(3)] }), sinBonos: false })
    expect(r.escribir.map(x => x.productoId)).toEqual(['p-bono'])
    expect(r.resumen).toEqual({ actualizados: 1, nuevos: 0, porCotizacion: 0, conBono: 1, bonosSinVerificar: false, salteados: SALTEOS_VACIOS, forzados: [] })
  })

  it('modelo con bono cuyo costo no cambia: ni se escribe ni se avisa', () => {
    const vista = { filas: [fila(2, { cruce: seguro('p-bono'), estado: 'sin_cambios', conBono: true })], modelos: [modelo('p-bono', { conBono: true, cambia: false })] }
    expect(planCostos({ vista, plan: plan({ filas: [pf(2)] }), sinBonos: false }).resumen).toMatchObject({ actualizados: 0, conBono: 0 })
  })

  it('filas con error, sin cruce, kits y cruces recién confirmados: no escriben y cada una dice por qué', () => {
    const vista = {
      filas: [
        fila(2, { cruce: seguro('p-1'), estado: 'error', motivos: ['El precio cambió más de 30%'] }),
        fila(3),
        fila(4),
        fila(5),
        fila(6, { estado: 'error', motivos: ['Precio vacío'] }),
      ],
      modelos: [modelo('p-1', { cambia: false })],
    }
    const r = planCostos({
      vista,
      plan: plan({
        filas: [pf(2), pf(3), pf(4, { elegida: true, accion: 'alta_pendiente', sku: 'KS-1' }), pf(5, { accion: 'equivalencia', productoId: 'p-9' }), pf(6)],
      }),
      sinBonos: false,
    })
    expect(r.escribir).toEqual([])
    expect(r.resumen.salteados).toEqual({ ...SALTEOS_VACIOS, error: 2, sin_cruce: 1, kit: 1, cruce_confirmado: 1 })
  })

  it('un cruce confirmado que además se compra (existente) tampoco escribe en esta importación', () => {
    const r = planCostos({
      vista: { filas: [fila(2, { cruce: { ...seguro('x'), nivel: 'es_este', productoId: null, sugeridoId: 'p-9' } })], modelos: [] },
      plan: plan({ filas: [pf(2, { elegida: true, accion: 'existente', productoId: 'p-9' })] }),
      sinBonos: false,
    })
    expect(r.escribir).toEqual([])
    expect(r.resumen.salteados.cruce_confirmado).toBe(1)
  })

  it('sin datos de bonos no se bloquea nada: se escribe igual y queda marcado para avisar que no se pudo verificar', () => {
    const r = planCostos({
      vista: { filas: [fila(2, { cruce: seguro('p-1'), estado: 'cambiado' }), fila(3)], modelos: [modelo('p-1')] },
      plan: plan({ filas: [pf(2), pf(3, { elegida: true, accion: 'crear_producto', sku: 'N-1' })], productos: [nuevo('N-1', [3], 50)] }),
      sinBonos: true,
    })
    expect(r.escribir).toHaveLength(2)
    expect(r.resumen).toMatchObject({ actualizados: 2, bonosSinVerificar: true })
  })
})

describe('planCostos: freno de ±30% y «Aplicar igual» (revisión C1/I3)', () => {
  const MOTIVO = 'El precio cambió más de 30%: confirmá que la moneda es correcta'
  it('fila frenada por el ±30%: no escribe y cuenta como freno; con «Aplicar igual» se recalcula el máximo con su costo real', () => {
    const vista = {
      filas: [
        fila(2, { cruce: seguro('p-1'), estado: 'sin_cambios', precio: { ...fila(2).precio, costoPesos: 100 } }),
        fila(3, { cruce: seguro('p-1'), estado: 'error', motivos: [MOTIVO], precio: { ...fila(3).precio, costoPesos: 150 } }),
      ],
      modelos: [modelo('p-1', { cambia: false, costoActual: 100, costoNuevo: 100, filas: [2, 3], colores: [{ fila: 2, costo: 100 }, { fila: 3, costo: 100 }] })],
    }
    const sin = planCostos({ vista, plan: plan({ filas: [pf(2), pf(3)] }), sinBonos: false })
    expect(sin.escribir).toEqual([])
    expect(sin.resumen.salteados.freno).toBe(1)
    const con = planCostos({ vista, plan: plan({ filas: [pf(2), pf(3)] }), sinBonos: false, decisiones: [{ fila: 3, aplicarIgual: true }] })
    expect(con.bloqueos).toEqual([])
    expect(con.escribir).toEqual([expect.objectContaining({ productoId: 'p-1', costoAnterior: 100, costoNuevo: 150, porcentaje: 50, forzado: true })])
    expect(con.resumen).toMatchObject({ actualizados: 1, forzados: [{ filas: [3], porcentaje: 50 }], salteados: SALTEOS_VACIOS })
    expect(con.filasForzadas).toEqual([3])
  })
  it('modelo frenado contra el costo actual: no escribe; con «Aplicar igual» en una de sus filas, sí', () => {
    const vista = { filas: [fila(2, { cruce: seguro('p-1'), estado: 'cambiado' })], modelos: [modelo('p-1', { costoActual: 50, costoNuevo: 105, variacionPct: 110, frenado: true, filas: [2], colores: [{ fila: 2, costo: 105 }] })] }
    expect(planCostos({ vista, plan: plan({ filas: [pf(2)] }), sinBonos: false }).resumen).toMatchObject({ actualizados: 0, salteados: { freno: 1 } })
    const con = planCostos({ vista, plan: plan({ filas: [pf(2)] }), sinBonos: false, decisiones: [{ fila: 2, aplicarIgual: true }] })
    expect(con.escribir).toEqual([expect.objectContaining({ costoNuevo: 105, porcentaje: 110, forzado: true })])
    expect(con.filasForzadas).toEqual([])
  })
  it('«Aplicar igual» en otra clase de error, en una fila sin cruce o sin freno: bloquea', () => {
    const vista = {
      filas: [fila(2, { cruce: seguro('p-1'), estado: 'error', motivos: ['Precio vacío'] }), fila(3), fila(4, { cruce: seguro('p-1'), estado: 'cambiado' })],
      modelos: [modelo('p-1', { filas: [2, 4] })],
    }
    const r = planCostos({ vista, plan: plan(), sinBonos: false, decisiones: [{ fila: 2, aplicarIgual: true }, { fila: 3, aplicarIgual: true }, { fila: 4, aplicarIgual: true }] })
    expect(r.bloqueos.map(b => b.slice(0, 7))).toEqual(['Fila 2:', 'Fila 3:', 'Fila 4:'])
  })
})

describe('lineasCostos (resumen «Vas a:» y resultado)', () => {
  const resumen = { actualizados: 14, nuevos: 3, porCotizacion: 2, conBono: 2, bonosSinVerificar: false, salteados: { freno: 0, error: 1, sin_cruce: 60, kit: 1, cruce_confirmado: 1 }, forzados: [] }
  it('antes de confirmar: cuántos se actualizan, cuáles se saltean y por qué', () => {
    expect(lineasCostos(resumen, 'antes')).toEqual([
      'Actualizar 14 costos de modelo en Modelos y Precios, con su historial (3 son el primer costo de un producto nuevo; 2 solo por la nueva cotización). Puede cambiar el PVP sugerido de esos modelos en la Lista de Precios; no se publica nada en la tienda.',
      '2 modelos tienen bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.',
      '1 fila con error no actualiza su costo.',
      '60 filas sin cruzar con el catálogo no escriben costo.',
      '1 Kit de Seguridad no escribe costo: se escribe cuando exista en GoCelular.',
      '1 fila con un cruce que confirmás ahora no actualiza su costo en esta importación: revisalo en Modelos y Precios.',
    ])
  })
  it('después de confirmar: en pasado', () => {
    const l = lineasCostos({ ...resumen, nuevos: 0, porCotizacion: 0 }, 'despues')
    expect(l[0]).toBe('Se actualizaron 14 costos de modelo en Modelos y Precios, con su historial.')
    expect(l[1]).toBe('2 modelos tienen bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.')
    expect(l).toContain('1 fila con error no actualizó su costo.')
  })
  it('sin nada que actualizar; un modelo con bono; campañas sin verificar', () => {
    const vacio = { actualizados: 0, nuevos: 0, porCotizacion: 0, conBono: 0, bonosSinVerificar: false, salteados: SALTEOS_VACIOS, forzados: [] }
    expect(lineasCostos(vacio, 'antes')).toEqual(['No cambia ningún costo.'])
    expect(lineasCostos({ ...vacio, actualizados: 1, conBono: 1 }, 'antes')[1]).toBe(
      '1 modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.',
    )
    expect(lineasCostos({ ...vacio, actualizados: 1, bonosSinVerificar: true }, 'antes')[1]).toMatch(/^No se pudieron leer las campañas de bono: no se pudo verificar/)
    expect(lineasCostos({ ...vacio, bonosSinVerificar: true }, 'antes')).toEqual(['No cambia ningún costo.'])
    expect(lineasCostos({ ...vacio, actualizados: 1 }, 'antes')[0]).toBe(
      'Actualizar 1 costo de modelo en Modelos y Precios, con su historial. Puede cambiar el PVP sugerido de ese modelo en la Lista de Precios; no se publica nada en la tienda.',
    )
  })
  it('freno y «Aplicar igual» con su porcentaje', () => {
    const r = { ...resumen, salteados: { ...resumen.salteados, freno: 2 }, forzados: [{ filas: [3], porcentaje: 50 }, { filas: [7, 8], porcentaje: -35.5 }] }
    const l = lineasCostos(r, 'antes')
    expect(l).toContain('Aplicar igual 2 costos frenados por el ±30% porque los tildaste: fila 3 (+50%); filas 7 y 8 (-35,50%).')
    expect(l).toContain('2 costos frenados por el ±30% no se aplican: revisá la moneda o el costo actual, o tildá «Aplicar igual este costo».')
    expect(lineasCostos(r, 'despues')).toContain('Se aplicaron igual 2 costos frenados por el ±30% porque los tildaste: fila 3 (+50%); filas 7 y 8 (-35,50%).')
  })
  it('nunca dice «código»', () => {
    expect([...lineasCostos(resumen, 'antes'), ...lineasCostos(resumen, 'despues')].join(' ')).not.toMatch(/c[oó]digo/i)
  })
})

import { huellaVista } from '@/lib/compras-import/confirmacion'
import { filaHistorialCosto, filaPrecioCosto, idHistorialCosto } from '@/lib/compras-import/escritura'

describe('huellaVista con costos (flag encendido)', () => {
  const filas = [fila(2, { cruce: seguro('p-1'), estado: 'cambiado' })]
  it('sin modelos es la huella de siempre (flag apagado: comportamiento idéntico)', () => {
    expect(huellaVista(filas, undefined)).toBe(huellaVista(filas))
  })
  it('con modelos cambia si cambia el costo actual, el nuevo, si cambia o el bono', () => {
    const h = huellaVista(filas, [modelo('p-1')])
    expect(h).not.toBe(huellaVista(filas))
    expect(huellaVista(filas, [modelo('p-1')])).toBe(h)
    expect(huellaVista(filas, [modelo('p-1', { costoActual: 101 })])).not.toBe(h)
    expect(huellaVista(filas, [modelo('p-1', { costoNuevo: 111 })])).not.toBe(h)
    expect(huellaVista(filas, [modelo('p-1', { cambia: false })])).not.toBe(h)
    expect(huellaVista(filas, [modelo('p-1', { conBono: true })])).not.toBe(h)
  })
})

describe('filas que escribe el paso 3b', () => {
  it('compras_precios: exactamente la forma de setPrecio (producto_id, proveedor_id, precio, plazo, created_at)', () => {
    expect(filaPrecioCosto({ productoId: 'p-1', proveedorId: 'v-1', precio: 415000, plazo: '30 días', ahora: '2026-12-12T10:00:00.000Z' })).toEqual({
      producto_id: 'p-1', proveedor_id: 'v-1', precio: 415000, plazo: '30 días', created_at: '2026-12-12T10:00:00.000Z',
    })
  })
  it('historial: id determinístico por importación + producto (un reintento no duplica)', () => {
    const a = idHistorialCosto('imp-1', 'p-1')
    expect(idHistorialCosto('imp-1', 'p-1')).toBe(a)
    expect(idHistorialCosto('imp-2', 'p-1')).not.toBe(a)
    expect(idHistorialCosto('imp-1', 'p-2')).not.toBe(a)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(
      filaHistorialCosto({ importacionId: 'imp-1', productoId: 'p-1', proveedorId: 'v-1', costoAnterior: 412000, costoNuevo: 415000, porcentaje: 0.73, usuario: 'u@x', ahora: 'T' }),
    ).toEqual({
      id: a, producto_id: 'p-1', proveedor_id: 'v-1', costo_anterior: 412000, costo_nuevo: 415000, porcentaje: 0.73,
      importacion_id: 'imp-1', origen: 'importador', usuario: 'u@x', created_at: 'T',
    })
  })
})

describe('«Aplicar igual este costo» en las decisiones', () => {
  it('viaja desde la pantalla, se valida y cambia la huella de decisiones solo cuando está', async () => {
    const { decisionesDeUI } = await import('@/lib/compras-import/pantalla')
    const { validarDecisiones } = await import('@/lib/compras-import/confirmacion')
    const { huellaDecisiones } = await import('@/lib/compras-import/escritura')
    const vacia = { cantidad: '', tildada: false, cruce: null, sugeridoId: null, sku: null, nombre: null, categoria: null }
    const { decisiones } = decisionesDeUI({ 3: { ...vacia, aplicarIgual: true }, 4: { ...vacia, aplicarIgual: false } })
    expect(decisiones).toEqual([expect.objectContaining({ fila: 3, aplicarIgual: true })])
    const v = validarDecisiones(decisiones, 10)
    expect(v).toMatchObject({ ok: true, valor: [expect.objectContaining({ fila: 3, aplicarIgual: true })] })
    expect(validarDecisiones([{ ...decisiones[0], aplicarIgual: 'si' }], 10)).toMatchObject({ ok: false })
    const sin = { fila: 3, cantidad: 1, tildada: false, cruce: null, sku: null, nombre: null, categoria: null }
    expect(huellaDecisiones([sin])).not.toBe(huellaDecisiones([{ ...sin, aplicarIgual: true }]))
    expect(huellaDecisiones([sin])).toBe(huellaDecisiones([{ ...sin, aplicarIgual: false }]))
  })
})
