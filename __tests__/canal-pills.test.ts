import { describe, it, expect } from 'vitest'
import { LABEL_CANAL, CANALES_DEFAULT } from '@/app/(admin)/finanzas/CanalPills'

describe('CanalPills', () => {
  it('usa los nombres visibles de cada canal', () => {
    expect(LABEL_CANAL).toEqual({ total: 'Total', propia: 'GOcelular', gomarket: 'GOmarket', terceros: 'GOcelular3ros' })
  })

  it('por defecto ofrece tres píldoras, sin GOmarket', () => {
    expect(CANALES_DEFAULT).toEqual(['total', 'propia', 'terceros'])
  })
})
