import { describe, it, expect } from 'vitest'
import { SQL_CUOTAS_CON_ORDEN, SQL_ORDENES_FIN_O } from '@/lib/cuotas-fin'
import { CLIENT_ID_GOMARKET } from '@/lib/client-ids'

describe('cuotas-fin: órdenes y cuotas unificadas (gocuotas_* + commerce_*)', () => {
  it('las cuotas salen de las dos tablas de la réplica', () => {
    expect(SQL_CUOTAS_CON_ORDEN).toContain('FROM gocuotas_installments gi')
    expect(SQL_CUOTAS_CON_ORDEN).toContain('FROM commerce_installments ci')
  })

  it('la cuota se une a su orden por id Y por fuente (sin duplicar si GOmarket aparece en las dos)', () => {
    expect(SQL_CUOTAS_CON_ORDEN).toContain('o.order_id = i.order_id AND o.fuente = i.fuente')
    expect(SQL_ORDENES_FIN_O).toContain(`g.client_id::text IS DISTINCT FROM '${CLIENT_ID_GOMARKET}'`)
  })

  it('GOmarket: entrega = paid_at, client y store del storefront, solo órdenes con orden de GOcuotas', () => {
    expect(SQL_ORDENES_FIN_O).toContain('co.paid_at')
    expect(SQL_ORDENES_FIN_O).toContain('sf.gocuotas_client_id::text')
    expect(SQL_ORDENES_FIN_O).toContain('co.gocuotas_order_id IS NOT NULL')
  })

  it('las ramas no llevan anti-joins (frenan el filtro por orden: 10 s en vez de 0,1 s)', () => {
    expect(SQL_CUOTAS_CON_ORDEN).not.toMatch(/NOT EXISTS/i)
  })

  it('expone los alias i (cuota) y o (orden) que usan las queries', () => {
    expect(SQL_ORDENES_FIN_O.trimEnd().endsWith(') o')).toBe(true)
    expect(SQL_CUOTAS_CON_ORDEN).toMatch(/\) i\s+JOIN \(/)
  })
})
