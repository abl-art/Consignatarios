import { describe, it, expect } from 'vitest'
import { clientesDeCanal, type CanalId } from '@/lib/canal-clientes'

describe('clientesDeCanal', () => {
  it('cada canal resuelve a su filtro de clientes', () => {
    expect(clientesDeCanal('gomarket')).toEqual(['7110111'])
    expect(clientesDeCanal('propia')).toEqual(['2026134', '2461631'])
    expect(clientesDeCanal('terceros')).toEqual({ notIn: ['2026134', '2461631', '7110111'] })
    expect(clientesDeCanal('total')).toEqual({ notIn: [] })
  })

  it('un canal inválido lanza error (no devuelve undefined)', () => {
    expect(() => clientesDeCanal('x' as CanalId)).toThrow('Canal inválido')
  })
})
