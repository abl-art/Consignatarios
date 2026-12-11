import { describe, it, expect } from 'vitest'
import { resolverFiltro } from '@/lib/actions/finanzas'
import { CLIENTES_TERCEROS } from '@/lib/client-ids'

describe('resolverFiltro', () => {
  it('terceros con merchantId de GOmarket conserva CLIENTES_TERCEROS', async () => {
    const r = await resolverFiltro({ canal: 'terceros', merchantId: '7110111' })
    expect(r.clientes).toEqual(CLIENTES_TERCEROS)
  })
})
