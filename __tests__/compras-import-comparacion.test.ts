import { describe, it, expect } from 'vitest'
import {
  sinCambios,
  compararFila,
  costosPorModelo,
  avisoMapeo,
  avisoCotizacion,
  TOLERANCIA_DEFAULT,
  MOTIVO_FRENO,
  AVISO_BONO,
  type EntradaComparacion,
} from '@/lib/compras-import/comparacion'
import type { FilaAnterior } from '@/lib/compras-import/tipos'

function anterior(p: Partial<FilaAnterior> = {}): FilaAnterior {
  return {
    clave_comparacion: 'K', producto_id: 'p1', precio_original: 1000, moneda: 'ARS', incluye_iva: false,
    alicuota_iva: 21, cotizacion: null, costo_pesos: 1000, aplicada_at: '2026-12-01T00:00:00Z', ...p,
  }
}

function entrada(p: Partial<EntradaComparacion> = {}): EntradaComparacion {
  return {
    precioNeto: 1000, moneda: 'ARS', incluyeIva: false, costoPesos: 1000, productoId: 'p1',
    anterior: anterior(), costoActual: 1000, costoDejadoPorImportacion: 1000, conBono: false,
    tolerancia: TOLERANCIA_DEFAULT, ...p,
  }
}

describe('tolerancia (decisión 6: menos de $1 o 0,05%, lo que sea mayor)', () => {
  it('pesos', () => {
    expect(sinCambios(1000, 1000, 'ARS')).toBe(true)
    expect(sinCambios(1000, 1000.99, 'ARS')).toBe(true)
    expect(sinCambios(1000, 1001.5, 'ARS')).toBe(false)
    expect(sinCambios(1_000_000, 1_000_400, 'ARS')).toBe(true) // 0,04%
    expect(sinCambios(1_000_000, 1_000_600, 'ARS')).toBe(false) // 0,06%
  })
  it('dólares: unidad mínima 0,01', () => {
    expect(sinCambios(10, 10.004, 'USD')).toBe(true) // mismo centavo (se compara en centavos enteros)
    expect(sinCambios(10, 10.02, 'USD')).toBe(false)
    expect(sinCambios(300, 300.1, 'USD')).toBe(true) // 0,05% de 300 = 0,15
    expect(sinCambios(300, 300.2, 'USD')).toBe(false)
  })
})

describe('compararFila contra la lista anterior (en la moneda del proveedor)', () => {
  it('igual → sin cambios, sin tilde', () => {
    expect(compararFila(entrada())).toMatchObject({ estado: 'sin_cambios', comparadoContra: 'lista_anterior', precioAnterior: 1000, variacionPct: 0, aplicarPorDefecto: false })
  })
  it('dentro de tolerancia → sin cambios', () => {
    expect(compararFila(entrada({ precioNeto: 1000.5, costoPesos: 1000.5 })).estado).toBe('sin_cambios')
  })
  it('cambio normal → precio cambiado, tildado', () => {
    expect(compararFila(entrada({ precioNeto: 1100, costoPesos: 1100 }))).toMatchObject({ estado: 'cambiado', variacionPct: 10, aplicarPorDefecto: true })
  })
  it('cambio mayor al 30% → error con el texto del diseño, destildada', () => {
    const r = compararFila(entrada({ precioNeto: 1320, costoPesos: 1320 }))
    expect(r).toMatchObject({ estado: 'error', motivoError: MOTIVO_FRENO, variacionPct: 32, aplicarPorDefecto: false })
    expect(MOTIVO_FRENO).toBe('El precio cambió más de 30%: confirmá que la moneda es correcta')
    expect(compararFila(entrada({ precioNeto: 690, costoPesos: 690 })).estado).toBe('error')
  })
  it('exactamente 30% no frena', () => {
    expect(compararFila(entrada({ precioNeto: 1300, costoPesos: 1300 })).estado).toBe('cambiado')
  })
  it('dólar: cotización distinta con precio del proveedor igual = sin cambios', () => {
    const r = compararFila(entrada({
      moneda: 'USD', precioNeto: 300, costoPesos: 345000,
      anterior: anterior({ moneda: 'USD', precio_original: 300, cotizacion: 1100, costo_pesos: 330000 }),
      costoActual: 330000, costoDejadoPorImportacion: 330000,
    }))
    expect(r.estado).toBe('sin_cambios')
    expect(r.costoCargadoAMano).toBe(false)
  })
  it('IVA: se compara neto en las dos listas; un cambio de criterio se ve como cambio y se avisa', () => {
    // anterior 1210 con IVA (neto 1000) vs ahora 1210 sin IVA (neto 1210)
    const r = compararFila(entrada({
      precioNeto: 1210, costoPesos: 1210, incluyeIva: false,
      anterior: anterior({ precio_original: 1210, incluye_iva: true }),
    }))
    expect(r.precioAnterior).toBe(1000)
    expect(r.variacionPct).toBe(21)
    expect(r.avisos.join(' ')).toMatch(/criterio de IVA/)
    // mismo criterio con IVA: 1210 vs 1210 → sin cambios
    expect(compararFila(entrada({ precioNeto: 1000, incluyeIva: true, anterior: anterior({ precio_original: 1210, incluye_iva: true }) })).estado).toBe('sin_cambios')
  })
  it('fila vista antes y no comprada (sin producto): Nuevo, pero con anterior → nuevo y %', () => {
    const r = compararFila(entrada({ productoId: null, precioNeto: 1050, costoPesos: 1050, anterior: anterior({ producto_id: null }), costoActual: null, costoDejadoPorImportacion: null }))
    expect(r).toMatchObject({ estado: 'nuevo', precioAnterior: 1000, variacionPct: 5, aplicarPorDefecto: false })
  })
})

describe('primera vez (sin lista anterior): contra el costo en pesos', () => {
  it('compara contra compras_precios con la misma tolerancia', () => {
    expect(compararFila(entrada({ anterior: null, costoActual: 1000, costoPesos: 1000.4, precioNeto: 1000.4 }))).toMatchObject({ estado: 'sin_cambios', comparadoContra: 'costo_pesos' })
    expect(compararFila(entrada({ anterior: null, costoActual: 1000, costoPesos: 1200, precioNeto: 1200 }))).toMatchObject({ estado: 'cambiado', comparadoContra: 'costo_pesos', precioAnterior: 1000, variacionPct: 20 })
    // más de 30% contra el costo en pesos: el freno también aplica en la primera importación
    expect(compararFila(entrada({ anterior: null, costoActual: 1000, costoPesos: 1500, precioNeto: 1500 }))).toMatchObject({ estado: 'error', motivoError: MOTIVO_FRENO, variacionPct: 50 })
  })
  it('producto conocido sin costo de este proveedor → cambiado (primer costo)', () => {
    const r = compararFila(entrada({ anterior: null, costoActual: null }))
    expect(r.estado).toBe('cambiado')
    expect(r.avisos.join(' ')).toMatch(/Primer costo/)
  })
  it('sin producto y sin anterior → nuevo', () => {
    expect(compararFila(entrada({ anterior: null, productoId: null, costoActual: null })).estado).toBe('nuevo')
  })
  it('lista en dólares sin cotización: no se puede comparar en pesos → error', () => {
    expect(compararFila(entrada({ anterior: null, moneda: 'USD', costoPesos: null })).estado).toBe('error')
  })
})

describe('costo cargado a mano entre importaciones', () => {
  it('el costo actual no coincide con el que dejó la importación → aviso', () => {
    const r = compararFila(entrada({ costoActual: 1200, costoDejadoPorImportacion: 1000 }))
    expect(r.costoCargadoAMano).toBe(true)
    expect(r.avisos).toContain('costo cargado a mano')
    expect(r.estado).toBe('sin_cambios') // el proveedor no cambió: no se pisa el costo manual
    expect(r.variacionPesosPct).toBe(-16.67)
  })
})

describe('modelo con bono ([Cambio del 12/12/2026 a pedido de Emiliano]: se aplica y se avisa)', () => {
  it('viene tildado como cualquier precio cambiado, y avisa', () => {
    const r = compararFila(entrada({ precioNeto: 1100, costoPesos: 1100, conBono: true }))
    expect(r.estado).toBe('cambiado')
    expect(r.aplicarPorDefecto).toBe(true)
    expect(r.avisos).toContain(AVISO_BONO)
    expect(AVISO_BONO).toBe('Este modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.')
  })
  it('costosPorModelo: modelo con bono se aplica igual que el resto (y queda marcado para el aviso)', () => {
    const m = costosPorModelo({
      filas: [{ productoId: 'p1', clave: 'K', estado: 'cambiado', costoPesos: 1100, fila: 2, aplicar: true }],
      anterior: new Map([['K', anterior()]]),
      costosActuales: new Map([['p1', 1000]]),
      productosConBono: new Set(['p1']),
      recalcularPorCotizacion: false,
    })
    expect(m[0]).toMatchObject({ cambia: true, costoNuevo: 1100, conBono: true })
  })
})

describe('colores con precios distintos (decisión 5: el más alto)', () => {
  const ant = (clave: string, precio: number): FilaAnterior => anterior({ clave_comparacion: clave, producto_id: 'a36', precio_original: precio, costo_pesos: precio })

  it('reimportado dos veces converge: un solo cambio por modelo y después nada', () => {
    // 1ª importación: Negro 412.000 y Lavanda 415.000; antes todo en 412.000
    const antes = new Map([['NEGRO', ant('NEGRO', 412000)], ['LAV', ant('LAV', 412000)]])
    const negro = compararFila(entrada({ productoId: 'a36', precioNeto: 412000, costoPesos: 412000, anterior: antes.get('NEGRO')!, costoActual: 412000, costoDejadoPorImportacion: 412000 }))
    const lav = compararFila(entrada({ productoId: 'a36', precioNeto: 415000, costoPesos: 415000, anterior: antes.get('LAV')!, costoActual: 412000, costoDejadoPorImportacion: 412000 }))
    expect(negro.estado).toBe('sin_cambios')
    expect(lav.estado).toBe('cambiado')
    expect(lav.variacionPct).toBe(0.73)
    const m1 = costosPorModelo({
      filas: [
        { fila: 2, productoId: 'a36', clave: 'NEGRO', estado: negro.estado, costoPesos: 412000, aplicar: negro.aplicarPorDefecto },
        { fila: 3, productoId: 'a36', clave: 'LAV', estado: lav.estado, costoPesos: 415000, aplicar: lav.aplicarPorDefecto },
      ],
      anterior: antes, costosActuales: new Map([['a36', 412000]]), productosConBono: new Set(), recalcularPorCotizacion: false,
    })
    expect(m1).toHaveLength(1)
    expect(m1[0]).toMatchObject({ productoId: 'a36', costoActual: 412000, costoNuevo: 415000, cambia: true, coloresConPrecioDistinto: 1 })

    // 2ª importación, misma lista: la lista anterior ya es la 1ª
    const despues = new Map([['NEGRO', ant('NEGRO', 412000)], ['LAV', ant('LAV', 415000)]])
    const negro2 = compararFila(entrada({ productoId: 'a36', precioNeto: 412000, costoPesos: 412000, anterior: despues.get('NEGRO')!, costoActual: 415000, costoDejadoPorImportacion: 415000 }))
    const lav2 = compararFila(entrada({ productoId: 'a36', precioNeto: 415000, costoPesos: 415000, anterior: despues.get('LAV')!, costoActual: 415000, costoDejadoPorImportacion: 415000 }))
    expect([negro2.estado, lav2.estado]).toEqual(['sin_cambios', 'sin_cambios'])
    const m2 = costosPorModelo({
      filas: [
        { fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios', costoPesos: 412000, aplicar: false },
        { fila: 3, productoId: 'a36', clave: 'LAV', estado: 'sin_cambios', costoPesos: 415000, aplicar: false },
      ],
      anterior: despues, costosActuales: new Map([['a36', 415000]]), productosConBono: new Set(), recalcularPorCotizacion: false,
    })
    expect(m2[0]).toMatchObject({ costoNuevo: 415000, cambia: false })
  })

  it('incluye los colores de la lista anterior que esta lista no menciona', () => {
    const antes = new Map([['NEGRO', ant('NEGRO', 412000)], ['ROSA', ant('ROSA', 420000)]])
    const m = costosPorModelo({
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'cambiado', costoPesos: 415000, aplicar: true }],
      anterior: antes, costosActuales: new Map([['a36', 420000]]), productosConBono: new Set(), recalcularPorCotizacion: false,
    })
    expect(m[0]).toMatchObject({ costoNuevo: 420000, cambia: false })
  })

  it('interruptor de cotización apagado: filas sin cambios conservan su costo en pesos anterior', () => {
    const antes = new Map([['NEGRO', anterior({ clave_comparacion: 'NEGRO', producto_id: 'a36', moneda: 'USD', precio_original: 300, cotizacion: 1100, costo_pesos: 330000 })]])
    const fila = { fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios' as const, costoPesos: 345000, aplicar: false }
    const apagado = costosPorModelo({ filas: [fila], anterior: antes, costosActuales: new Map([['a36', 330000]]), productosConBono: new Set(), recalcularPorCotizacion: false })
    expect(apagado[0]).toMatchObject({ costoNuevo: 330000, cambia: false })
    const prendido = costosPorModelo({ filas: [fila], anterior: antes, costosActuales: new Map([['a36', 330000]]), productosConBono: new Set(), recalcularPorCotizacion: true })
    expect(prendido[0]).toMatchObject({ costoNuevo: 345000, cambia: true, porCotizacion: true })
  })

  // Revisión C1 / I1 / I3 del paso 3b
  const base = { productosConBono: new Set<string>(), recalcularPorCotizacion: false }
  it('C1: una fila «Con error» aporta su último costo sin error, nunca el frenado', () => {
    const antes = new Map([['NEGRO', ant('NEGRO', 100000)], ['AZUL', ant('AZUL', 100000)]])
    const m = costosPorModelo({
      ...base,
      filas: [
        { fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'cambiado', costoPesos: 101000, aplicar: true },
        { fila: 3, productoId: 'a36', clave: 'AZUL', estado: 'error', costoPesos: 150000, aplicar: false },
      ],
      anterior: antes, costosActuales: new Map([['a36', 100000]]),
    })
    expect(m[0]).toMatchObject({ costoNuevo: 101000, cambia: true, frenado: false, colores: [{ fila: 2, costo: 101000 }, { fila: 3, costo: 100000 }] })
  })
  it('I1: sin costo de este proveedor, el primer costo se escribe aunque la fila salga «sin cambios»', () => {
    const m = costosPorModelo({
      ...base,
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios', costoPesos: 100000, aplicar: false }],
      anterior: new Map([['NEGRO', ant('NEGRO', 100000)]]), costosActuales: new Map(),
    })
    expect(m[0]).toMatchObject({ costoActual: null, costoNuevo: 100000, cambia: true, frenado: false, porCotizacion: false })
  })
  it('transición: si la lista anterior no aplicó costos, se compara el costo de esta lista contra el actual', () => {
    const antes = new Map([['NEGRO', { ...ant('NEGRO', 110000), aplico_costos: false }]])
    const fila = { fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios' as const, costoPesos: 110000, aplicar: false }
    expect(costosPorModelo({ ...base, filas: [fila], anterior: antes, costosActuales: new Map([['a36', 100000]]) })[0])
      .toMatchObject({ costoNuevo: 110000, cambia: true, frenado: false })
    expect(costosPorModelo({ ...base, filas: [fila], anterior: antes, costosActuales: new Map([['a36', 110000]]) })[0]).toMatchObject({ cambia: false })
    // Desfasado más de 30%: se frena (no se escribe sin tilde)
    expect(costosPorModelo({ ...base, filas: [fila], anterior: antes, costosActuales: new Map([['a36', 50000]]) })[0])
      .toMatchObject({ cambia: true, frenado: true, variacionPct: 120 })
  })
  it('I3: con lista anterior, un costo que se aleja más de 30% del actual (cargado a mano) se frena', () => {
    const m = costosPorModelo({
      ...base,
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'cambiado', costoPesos: 105000, aplicar: true }],
      anterior: new Map([['NEGRO', ant('NEGRO', 100000)]]), costosActuales: new Map([['a36', 50000]]),
    })
    expect(m[0]).toMatchObject({ cambia: true, frenado: true, variacionPct: 110 })
  })
  it('I3: un salto que es solo por cotización (interruptor prendido) no se frena; con un costo a mano, sí', () => {
    const e = (actual: number) => costosPorModelo({
      productosConBono: new Set(), recalcularPorCotizacion: true,
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios', costoPesos: 140000, aplicar: false }],
      anterior: new Map([['NEGRO', anterior({ clave_comparacion: 'NEGRO', producto_id: 'a36', moneda: 'USD', precio_original: 100, cotizacion: 1000, costo_pesos: 100000 })]]),
      costosActuales: new Map([['a36', actual]]),
    })[0]
    expect(e(100000)).toMatchObject({ cambia: true, porCotizacion: true, frenado: false, variacionPct: 40 })
    expect(e(50000)).toMatchObject({ cambia: true, porCotizacion: true, frenado: true })
  })

  it('un costo cargado a mano no se pisa si ninguna fila del modelo se aplica', () => {
    const antes = new Map([['NEGRO', ant('NEGRO', 412000)]])
    const m = costosPorModelo({
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'sin_cambios', costoPesos: 412000, aplicar: false }],
      anterior: antes, costosActuales: new Map([['a36', 450000]]), productosConBono: new Set(), recalcularPorCotizacion: false,
    })
    expect(m[0].cambia).toBe(false)
  })
})

describe('aviso global de mapeo', () => {
  it('lista entera ×1,21 → aviso que bloquea Confirmar', () => {
    const a = avisoMapeo(Array(10).fill(21))
    expect(a).toMatchObject({ tipo: 'mapeo_sospechoso', bloqueaConfirmar: true })
    expect(a?.mensaje).toBe('Casi toda la lista varía cerca de 21% (o más de 30%): ¿cambió el IVA, la moneda o la columna de precio?')
  })
  it('lista entera +35% → aviso', () => {
    expect(avisoMapeo(Array(8).fill(35))).not.toBeNull()
  })
  it('lista entera ÷1,21 (−17,36%) → aviso', () => {
    expect(avisoMapeo(Array(6).fill(-17.36))).not.toBeNull()
  })
  it('menos de 5 filas o no es la mayoría → sin aviso', () => {
    expect(avisoMapeo(Array(4).fill(21))).toBeNull()
    expect(avisoMapeo([...Array(5).fill(21), ...Array(5).fill(0)])).toBeNull() // 5 de 10 no es más de la mitad
    expect(avisoMapeo([...Array(6).fill(21), ...Array(5).fill(0)])).not.toBeNull()
  })
  it('en direcciones opuestas no suma', () => {
    expect(avisoMapeo([...Array(4).fill(35), ...Array(4).fill(-35)])).toBeNull()
  })
  it('cambios normales → sin aviso', () => {
    expect(avisoMapeo(Array(20).fill(5))).toBeNull()
  })
})

describe('aviso de cotización', () => {
  it('distinta de la anterior: aviso informativo con el texto del diseño', () => {
    expect(avisoCotizacion(1150, 1100, 7)).toEqual({
      tipo: 'cotizacion_distinta',
      mensaje: 'La cotización que cargaste (1.150) es 4,5% distinta de la de la lista anterior (1.100). Los costos en pesos de 7 productos se recalcularían.',
      bloqueaConfirmar: false,
    })
  })
  it('más de 10% de diferencia: pide confirmar', () => {
    const a = avisoCotizacion(1000, 1120, 3)
    expect(a).toMatchObject({ tipo: 'cotizacion_muy_distinta', bloqueaConfirmar: true })
    expect(a?.mensaje).toMatch(/^¿1\.000 y no 1\.120\?/)
  })
  it('igual o sin anterior: nada', () => {
    expect(avisoCotizacion(1100, 1100, 3)).toBeNull()
    expect(avisoCotizacion(1100, null, 3)).toBeNull()
  })
})

describe('correcciones de la revisión', () => {
  it('1: sin lista anterior, el freno ±30% también aplica contra el costo en pesos', () => {
    // lista en dólares cargada como pesos: 350 contra un costo de 412.000
    const r = compararFila(entrada({ anterior: null, costoActual: 412000, costoPesos: 350, precioNeto: 350 }))
    expect(r).toMatchObject({ estado: 'error', motivoError: MOTIVO_FRENO, comparadoContra: 'costo_pesos', variacionPct: -99.92, aplicarPorDefecto: false })
    // IVA mal marcado: +21% no frena por sí solo (queda para el aviso global)
    expect(compararFila(entrada({ anterior: null, costoActual: 1000, costoPesos: 1210, precioNeto: 1210 })).estado).toBe('cambiado')
  })
  it('9: USD 10,00 → 10,01 es un cambio (se compara en centavos enteros)', () => {
    expect(sinCambios(10, 10.01, 'USD')).toBe(false)
    expect(sinCambios(1000, 1001, 'ARS')).toBe(false)
    expect(sinCambios(10, 10, 'USD')).toBe(true)
  })
  it('10: costo actual 0 → sin porcentaje (nunca Infinity)', () => {
    const r = compararFila(entrada({ anterior: null, costoActual: 0, costoPesos: 1000 }))
    expect(r.variacionPct).toBeNull()
    expect(Number.isFinite(r.variacionPct ?? 0)).toBe(true)
    const r2 = compararFila(entrada({ anterior: anterior({ precio_original: 0 }) }))
    expect(r2.variacionPct).toBeNull()
  })
  it('2: modelo con bono también se recalcula por cotización ([Cambio del 12/12/2026 a pedido de Emiliano])', () => {
    const m = costosPorModelo({
      filas: [{ fila: 2, productoId: 'p1', clave: 'K', estado: 'sin_cambios', costoPesos: 1100, aplicar: false }],
      anterior: new Map([['K', anterior({ moneda: 'USD', precio_original: 1, cotizacion: 1000, costo_pesos: 1000 })]]),
      costosActuales: new Map([['p1', 1000]]),
      productosConBono: new Set(['p1']),
      recalcularPorCotizacion: true,
    })
    expect(m[0]).toMatchObject({ cambia: true, porCotizacion: true, conBono: true, costoNuevo: 1100 })
  })
  it('12: los colores que no vienen se toman solo de la ÚLTIMA importación aplicada', () => {
    const viejo = '2026-11-01T00:00:00Z'
    const ultimo = '2026-12-01T00:00:00Z'
    const antes = new Map([
      ['NEGRO', anterior({ clave_comparacion: 'NEGRO', producto_id: 'a36', costo_pesos: 412000, aplicada_at: ultimo })],
      // ROSA dejó de venir en la última importación: no arrastra su 420.000
      ['ROSA', anterior({ clave_comparacion: 'ROSA', producto_id: 'a36', costo_pesos: 420000, aplicada_at: viejo })],
      ['AZUL', anterior({ clave_comparacion: 'AZUL', producto_id: 'a36', costo_pesos: 416000, aplicada_at: ultimo })],
    ])
    const m = costosPorModelo({
      filas: [{ fila: 2, productoId: 'a36', clave: 'NEGRO', estado: 'cambiado', costoPesos: 415000, aplicar: true }],
      anterior: antes, costosActuales: new Map([['a36', 420000]]), productosConBono: new Set(), recalcularPorCotizacion: false,
    })
    expect(m[0]).toMatchObject({ costoNuevo: 416000, cambia: true })
  })
})
