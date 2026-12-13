// Paso 3a: lógica pura de la pantalla para Confirmar (cantidad, tilde,
// decisiones que viajan al servidor y el resumen antes de confirmar).
import { describe, it, expect } from 'vitest'
import { bloqueosDeFila, decisionesDeUI, leerCantidad, lineaNotaResumen, lineaNotaTocada, lineasResultadoNota, lineasResumen, type DecisionUI } from '@/lib/compras-import/pantalla'
import type { PlanConfirmacion } from '@/lib/compras-import/confirmacion'

const ui = (p: Partial<DecisionUI> = {}): DecisionUI => ({ cantidad: '', tildada: false, cruce: null, sugeridoId: null, sku: null, nombre: null, categoria: null, ...p })

describe('leerCantidad', () => {
  it('vacío = sin cargar; entero >= 0; acepta separador de miles; lo demás es inválido', () => {
    expect(leerCantidad('')).toBeNull()
    expect(leerCantidad('  ')).toBeNull()
    expect(leerCantidad('0')).toBe(0)
    expect(leerCantidad('12')).toBe(12)
    expect(leerCantidad('1.200')).toBe(1200)
    expect(leerCantidad('-1')).toBe('invalida')
    expect(leerCantidad('1,5')).toBe('invalida')
    expect(leerCantidad('abc')).toBe('invalida')
    expect(leerCantidad('99999999')).toBe('invalida')
  })
})

describe('decisionesDeUI', () => {
  it('manda solo las filas con algo decidido; cantidad inválida es un error de la fila', () => {
    const r = decisionesDeUI({ 2: ui({ cantidad: '3' }), 3: ui(), 4: ui({ tildada: true, sku: 'X-1' }), 5: ui({ cantidad: 'x' }), 6: ui({ cruce: 'confirmar', sugeridoId: 'p-9' }), 7: ui({ sugeridoId: 'p-viejo' }) })
    expect(r.decisiones).toEqual([
      { fila: 2, cantidad: 3, tildada: false, cruce: null, sugeridoId: null, sku: null, nombre: null, categoria: null },
      { fila: 4, cantidad: null, tildada: true, cruce: null, sugeridoId: null, sku: 'X-1', nombre: null, categoria: null },
      { fila: 6, cantidad: null, tildada: false, cruce: 'confirmar', sugeridoId: 'p-9', sku: null, nombre: null, categoria: null },
    ])
    expect(r.errores).toEqual(['Fila 5: la cantidad tiene que ser un número entero, sin decimales.'])
  })
})

describe('bloqueosDeFila', () => {
  it('separa los bloqueos de cada fila de los generales', () => {
    const b = bloqueosDeFila(['Fila 2: tiene un error', 'Casi toda la lista varía', 'Filas 3 y 4: parecen el mismo modelo', 'Fila 22: x'])
    expect(b.porFila.get(2)).toEqual(['tiene un error'])
    expect(b.porFila.get(22)).toEqual(['x'])
    expect(b.generales).toEqual(['Casi toda la lista varía', 'Filas 3 y 4: parecen el mismo modelo'])
  })
})

describe('lineasResumen', () => {
  const plan = (p: Partial<PlanConfirmacion['resumen']>): Pick<PlanConfirmacion, 'resumen'> => ({
    resumen: { filas: 70, elegidas: 10, unidades: 86, productosNuevos: 3, productosGomarket: 0, altasPendientes: 2, altasYaPendientes: 1, equivalencias: 4, existentes: 5, noElegidas: 60, ...p },
  })
  it('dice qué se registra, qué se crea, qué queda pendiente y qué se saltea; los costos no cambian', () => {
    expect(lineasResumen(plan({}))).toEqual([
      'Registrar las 70 filas de la lista: la próxima lista de este proveedor se compara contra esta.',
      'Dar de alta 3 productos nuevos en el catálogo (GoCelular).',
      'Dejar 2 altas pendientes de Kits de Seguridad: se crean en el catálogo cuando existan en GoCelular (1 ya estaba pendiente).',
      'Guardar 4 cruces confirmados: la próxima lista los cruza sola.',
      '10 filas elegidas (86 unidades); 5 ya estaban en el catálogo.',
      '60 filas no se compran: solo quedan registradas como lista del proveedor.',
      'Los costos no cambian en este paso.',
    ])
  })
  it('GoMarket (cambio del 12/12/2026): se crean en 360 y quedan pendientes de crear en GoMarket', () => {
    const l = lineasResumen(plan({ productosNuevos: 5, productosGomarket: 2 }))
    expect(l).toContain('Dar de alta 3 productos nuevos en el catálogo (GoCelular).')
    expect(l).toContain('Dar de alta 2 productos de GoMarket en 360 para poder pedirlos: quedan pendientes de crear en GoMarket.')
    const solo = lineasResumen(plan({ productosNuevos: 1, productosGomarket: 1 }))
    expect(solo).toContain('Dar de alta 1 producto de GoMarket en 360 para poder pedirlo: queda pendiente de crear en GoMarket.')
    expect(solo.join(' ')).not.toMatch(/GoCelular\)/)
  })
  it('en singular y sin las líneas en cero', () => {
    expect(lineasResumen(plan({ filas: 1, elegidas: 1, unidades: 1, productosNuevos: 1, altasPendientes: 0, altasYaPendientes: 0, equivalencias: 0, existentes: 0, noElegidas: 0 }))).toEqual([
      'Registrar la fila de la lista: la próxima lista de este proveedor se compara contra esta.',
      'Dar de alta 1 producto nuevo en el catálogo (GoCelular).',
      '1 fila elegida (1 unidad).',
      'Los costos no cambian en este paso.',
    ])
  })
})

describe('nota de pedido (paso 5a): «Vas a:»', () => {
  const pf = (fila: number, cantidad: number | null, elegida = true) => ({ fila, elegida, cantidad, accion: 'existente' as const, productoId: null, sku: null })
  const resumen = { filas: 5, elegidas: 3, unidades: 13, productosNuevos: 0, productosGomarket: 0, altasPendientes: 0, altasYaPendientes: 0, equivalencias: 0, existentes: 3, noElegidas: 2 }

  it('con filas con cantidad: agrega la línea de la nota después de las filas elegidas (las tildadas sin cantidad no cuentan)', () => {
    const l = lineasResumen({ resumen, filas: [pf(2, 10), pf(3, 3), pf(4, null), pf(5, 0, false)] })
    const i = l.indexOf('3 filas elegidas (13 unidades); 3 ya estaban en el catálogo.')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(l[i + 1]).toBe('Agregar 2 ítems (13 unidades) a la nota abierta del proveedor.')
  })
  it('sin cantidades (o sin las filas del plan): no hay línea de nota', () => {
    expect(lineasResumen({ resumen: { ...resumen, unidades: 0 }, filas: [pf(4, null)] }).join(' ')).not.toMatch(/nota/)
    expect(lineasResumen({ resumen }).join(' ')).not.toMatch(/nota/)
  })
  it('lineaNotaResumen: singular y miles', () => {
    expect(lineaNotaResumen([pf(2, 1)])).toBe('Agregar 1 ítem (1 unidad) a la nota abierta del proveedor.')
    expect(lineaNotaResumen([pf(2, 1000), pf(3, 200)])).toBe('Agregar 2 ítems (1.200 unidades) a la nota abierta del proveedor.')
    expect(lineaNotaResumen([pf(2, null), pf(3, 0)])).toBeNull()
  })
})

describe('nota de pedido (paso 5a): resultado de Confirmar', () => {
  const nota = (p: Partial<{ numero: number; plataforma: 'gocelular' | 'gomarket'; items: number; unidades: number }> = {}) => ({
    notaId: 'n-1', numero: 1, plataforma: 'gomarket' as const, items: 4, unidades: 190, ...p,
  })
  it('una línea por nota tocada, con la plataforma', () => {
    expect(lineaNotaTocada(nota())).toBe('Se sumaron 4 ítems (190 u.) a la nota N° 1 de GoMarket.')
    expect(lineaNotaTocada(nota({ numero: 12, plataforma: 'gocelular', items: 1, unidades: 3 }))).toBe('Se sumó 1 ítem (3 u.) a la nota N° 12 de GoCelular.')
    expect(lineaNotaTocada(nota({ unidades: 1500 }))).toBe('Se sumaron 4 ítems (1.500 u.) a la nota N° 1 de GoMarket.')
  })
  it('lineasResultadoNota: todas las notas; sin nota, nada', () => {
    expect(lineasResultadoNota({ notas: [nota({ plataforma: 'gocelular', numero: 2, items: 2, unidades: 13 }), nota()], avisos: [] })).toEqual([
      'Se sumaron 2 ítems (13 u.) a la nota N° 2 de GoCelular.',
      'Se sumaron 4 ítems (190 u.) a la nota N° 1 de GoMarket.',
    ])
    expect(lineasResultadoNota(null)).toEqual([])
  })
})
