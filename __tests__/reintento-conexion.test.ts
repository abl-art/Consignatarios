import { describe, it, expect, vi } from 'vitest'
import { conReintento, esErrorDeConexion } from '@/lib/reintento-conexion'

const caida = () => new Error('falló la consulta', { cause: new Error('Connection terminated unexpectedly') })

describe('esErrorDeConexion', () => {
  it('reconoce la conexión cortada aunque venga envuelta en cause', () => {
    expect(esErrorDeConexion(new Error('Connection terminated unexpectedly'))).toBe(true)
    expect(esErrorDeConexion(caida())).toBe(true)
    expect(esErrorDeConexion(Object.assign(new Error('read'), { code: 'ECONNRESET' }))).toBe(true)
  })
  it('un error de SQL no es de conexión', () => {
    expect(esErrorDeConexion(new Error('column "x" does not exist'))).toBe(false)
    expect(esErrorDeConexion(null)).toBe(false)
  })
})

describe('conReintento', () => {
  it('repite la lectura cuando la conexión estaba muerta', async () => {
    const fn = vi.fn().mockRejectedValueOnce(caida()).mockRejectedValueOnce(caida()).mockResolvedValue(55)
    expect(await conReintento(fn)('a')).toBe(55)
    expect(fn).toHaveBeenCalledTimes(3)
    expect(fn).toHaveBeenLastCalledWith('a')
  })
  it('no repite un error que no es de conexión', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('syntax error'))
    await expect(conReintento(fn)()).rejects.toThrow('syntax error')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('se rinde después de los intentos y deja ver el error', async () => {
    const fn = vi.fn().mockRejectedValue(caida())
    await expect(conReintento(fn, 3)()).rejects.toThrow('falló la consulta')
    expect(fn).toHaveBeenCalledTimes(3)
  })
})
