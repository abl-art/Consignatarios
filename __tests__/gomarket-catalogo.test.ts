import { describe, it, expect } from 'vitest'
import { planSyncGomarket, nombreSkuGomarket, type SkuGomarket, type ProductoGestorGomarket } from '@/lib/gomarket-catalogo'

const sku = (s: string, nombre: string, categoria: string | null = 'Electro', activo = true): SkuGomarket => ({
  sku: s,
  nombre,
  categoria,
  activo,
})

const prod = (id: string, codigo: string, nombre: string, categoria = 'Electro', oculto = false): ProductoGestorGomarket => ({
  id,
  codigo,
  nombre,
  categoria,
  oculto,
})

describe('planSyncGomarket', () => {
  it('crea los SKUs activos nuevos con su categoría y plataforma gomarket', () => {
    const plan = planSyncGomarket([sku('HEL-01', 'Heladera Gafa 300L')], [])
    expect(plan.nuevos).toEqual([{ codigo: 'HEL-01', nombre: 'Heladera Gafa 300L', categoria: 'Electro', plataforma: 'gomarket' }])
    expect(plan.actualizar).toEqual([])
    expect(plan.ocultar).toEqual([])
  })

  it('SKU sin categoría cae en la default GOmarket', () => {
    const plan = planSyncGomarket([sku('X', 'Producto', null)], [])
    expect(plan.nuevos[0].categoria).toBe('GOmarket')
  })

  it('actualiza nombre/categoría cambiados y reactiva ocultos que volvieron', () => {
    const plan = planSyncGomarket(
      [sku('A', 'Nombre nuevo'), sku('B', 'Igual'), sku('C', 'Volvió')],
      [prod('1', 'A', 'Nombre viejo'), prod('2', 'B', 'Igual'), prod('3', 'C', 'Volvió', 'Electro', true)],
    )
    expect(plan.actualizar).toEqual([
      { id: '1', nombre: 'Nombre nuevo', categoria: 'Electro', oculto: false },
      { id: '3', nombre: 'Volvió', categoria: 'Electro', oculto: false },
    ])
    expect(plan.nuevos).toEqual([])
  })

  it('oculta los que ya no están o quedaron inactivos en GOmarket (una sola vez)', () => {
    const plan = planSyncGomarket(
      [sku('INACTIVO', 'Baja', 'Electro', false)],
      [prod('1', 'INACTIVO', 'Baja'), prod('2', 'MANUAL-99', 'Alta manual sin SKU en GOmarket'), prod('3', 'YA-OCULTO', 'Viejo', 'Electro', true)],
    )
    expect(plan.ocultar).toEqual(['1', '2'])
    expect(plan.nuevos).toEqual([])
    expect(plan.actualizar).toEqual([])
  })
})

describe('nombreSkuGomarket', () => {
  it('agrega la variante cuando el nombre no la incluye', () => {
    expect(nombreSkuGomarket('Heladera Gafa', '300L Blanca')).toBe('Heladera Gafa 300L Blanca')
  })

  it('no duplica la variante si ya está en el nombre, ni agrega vacíos', () => {
    expect(nombreSkuGomarket('Heladera Gafa 300L', '300l')).toBe('Heladera Gafa 300L')
    expect(nombreSkuGomarket('Heladera Gafa', null)).toBe('Heladera Gafa')
    expect(nombreSkuGomarket('Heladera Gafa', '  ')).toBe('Heladera Gafa')
  })
})

describe('planSyncGomarket con altas pendientes de GoMarket (cambio del 12/12/2026)', () => {
  it('no oculta un producto creado desde Importar mientras su alta está pendiente; sí uno sin alta', () => {
    const plan = planSyncGomarket(
      [sku('OTRO', 'Otro')],
      [prod('1', 'PH-HL300', 'Heladera Philco 300L', 'Línea blanca'), prod('2', 'MANUAL-99', 'Sin alta pendiente')],
      new Set(['PH-HL300']),
    )
    expect(plan.ocultar).toEqual(['2'])
    expect(plan.nuevos).toEqual([{ codigo: 'OTRO', nombre: 'Otro', categoria: 'Electro', plataforma: 'gomarket' }])
  })

  it('cuando el SKU aparece activo en GoMarket: actualiza el mismo producto (no lo duplica)', () => {
    const plan = planSyncGomarket(
      [sku('PH-HL300', 'Heladera Philco 300 L', 'Línea blanca')],
      [prod('1', 'PH-HL300', 'Heladera Philco 300L', 'Línea blanca')],
      new Set(['PH-HL300']),
    )
    expect(plan.nuevos).toEqual([])
    expect(plan.actualizar).toEqual([{ id: '1', nombre: 'Heladera Philco 300 L', categoria: 'Línea blanca', oculto: false }])
    expect(plan.ocultar).toEqual([])
  })

  // Caso real del 12/12/2026: un deploy anterior (sin esta protección) siguió
  // atendiendo un pedido y ocultó los 4 TV BGH recién importados.
  it('vuelve a mostrar un producto con alta pendiente que quedó oculto; no toca un oculto sin alta', () => {
    const plan = planSyncGomarket(
      [sku('OTRO', 'Otro')],
      [prod('1', 'PNE040288', 'TV 32 BGH', 'TV, sonido y electrónicos', true), prod('2', 'BAJA-1', 'Dado de baja', 'Electro', true), prod('3', 'OTRO', 'Otro')],
      new Set(['PNE040288']),
    )
    expect(plan.reactivar).toEqual(['1'])
    expect(plan.ocultar).toEqual([])
    expect(plan.actualizar).toEqual([])
  })

  it('sin protegidos no reactiva nada', () => {
    const plan = planSyncGomarket([sku('OTRO', 'Otro')], [prod('1', 'X', 'X', 'Electro', true), prod('3', 'OTRO', 'Otro')])
    expect(plan.reactivar).toEqual([])
  })
})
