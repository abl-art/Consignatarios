import { describe, it, expect, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))

import { ordenesDeUsuarios, usuariosNuevos } from '@/lib/gomarket-usuarios'
import { sqlFiltrosIndicadores } from '@/lib/bloqueo'

const pares = [
  { order_id: '10', user_id: '1' },
  { order_id: '11', user_id: '1' },
  { order_id: '12', user_id: '2' },
  { order_id: '13', user_id: '3' },
]

describe('usuario de las órdenes de GOmarket', () => {
  it('ordenesDeUsuarios devuelve las órdenes de los compradores del segmento', () => {
    expect(ordenesDeUsuarios(pares, ['1', '3', '99'])).toEqual(['10', '11', '13'])
    expect(ordenesDeUsuarios(pares, [])).toEqual([])
  })

  it('usuariosNuevos da los compradores que faltan en el universo, sin repetir', () => {
    expect(usuariosNuevos(pares, ['2'])).toEqual(['1', '3'])
    expect(usuariosNuevos(pares, ['1', '2', '3'])).toEqual([])
  })
})

describe('sqlFiltrosIndicadores: segmento con órdenes de GOmarket', () => {
  it('sin órdenes de GOmarket filtra solo por usuario, como antes', () => {
    expect(sqlFiltrosIndicadores({ segmentoUserIds: ['1', '2'] }).where).toBe(`AND o.user_id::text IN ('1', '2')`)
  })

  it('con órdenes de GOmarket entra el usuario O la orden', () => {
    expect(sqlFiltrosIndicadores({ segmentoUserIds: ['1'], segmentoOrderIds: ['10', '11'] }).where).toBe(
      `AND (o.user_id::text IN ('1') OR o.order_id::text IN ('10', '11'))`,
    )
  })

  it('segmento sin clientes ni órdenes no matchea nada', () => {
    expect(sqlFiltrosIndicadores({ segmentoUserIds: [], segmentoOrderIds: [] }).where).toBe('AND FALSE')
  })

  it('descarta ids no numéricos y no mira las órdenes si no hay filtro de segmento', () => {
    expect(sqlFiltrosIndicadores({ segmentoUserIds: ['1'], segmentoOrderIds: ["1'; DROP"] }).where).toBe(`AND o.user_id::text IN ('1')`)
    expect(sqlFiltrosIndicadores({ segmentoOrderIds: ['10'] }).where).toBe('')
  })
})
