import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ColaGuardado, esPasajero, type EstadoGuardado, type ResultadoGuardado } from '@/lib/cola-guardado'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function armar(respuestas: (() => Promise<ResultadoGuardado>)[] = []) {
  const enviados: string[] = []
  const estados: EstadoGuardado[] = []
  const cola = new ColaGuardado<string>({
    guardar: async (_, valor) => {
      enviados.push(valor)
      return (respuestas.shift() ?? (async () => ({ ok: true as const })))()
    },
    alCambiar: (_, e) => estados.push(e),
  })
  return { cola, enviados, estados }
}
const corte = async () => { throw new TypeError('Failed to fetch') }
const error = (e: string) => async () => ({ ok: false as const, error: e })

describe('ColaGuardado', () => {
  it('espera un segundo desde la última tecla y manda solo lo último', async () => {
    const { cola, enviados } = armar()
    cola.editar('a', '1')
    await vi.advanceTimersByTimeAsync(900)
    cola.editar('a', '12')
    await vi.advanceTimersByTimeAsync(900)
    expect(enviados).toEqual([])
    await vi.advanceTimersByTimeAsync(100)
    expect(enviados).toEqual(['12'])
    expect(cola.sucio('a')).toBe(false)
  })

  it('lo escrito durante un guardado sale después, sin superponerse', async () => {
    let soltar = (_: ResultadoGuardado) => {}
    const { cola, enviados } = armar([() => new Promise(r => { soltar = r })])
    cola.editar('a', '1')
    const fin = cola.enviar('a')
    cola.editar('a', '2')
    await vi.advanceTimersByTimeAsync(2000)
    expect(enviados).toEqual(['1'])
    soltar({ ok: true })
    expect(await fin).toBe(true)
    expect(enviados).toEqual(['1', '2'])
  })

  it('un corte de red se reintenta hasta que vuelve', async () => {
    const { cola, enviados, estados } = armar([corte, corte, corte, corte, corte])
    cola.editar('a', '1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(estados.at(-1)).toMatchObject({ tipo: 'error' })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(enviados).toHaveLength(6)
    expect(estados.at(-1)).toEqual({ tipo: 'guardado' })
  })

  it('sin permiso no reintenta; una falla pasajera, tres veces', async () => {
    const a = armar(Array(9).fill(error('Sin permiso para esta acción')))
    a.cola.editar('a', '1')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(a.enviados).toHaveLength(1)
    expect(a.cola.sucio('a')).toBe(true)

    const b = armar(Array(9).fill(error('No se pudo completar la operación. Probá de nuevo.')))
    b.cola.editar('a', '1')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(b.enviados).toHaveLength(4)
  })

  it('descartar cancela lo pendiente y espera al que ya salió', async () => {
    let soltar = (_: ResultadoGuardado) => {}
    const { cola, enviados } = armar([() => new Promise(r => { soltar = r })])
    cola.editar('a', '1')
    void cola.enviar('a')
    cola.editar('a', '2')
    let listo = false
    const fin = cola.descartar('a').then(() => { listo = true })
    await vi.advanceTimersByTimeAsync(5000)
    expect(listo).toBe(false)
    soltar({ ok: true })
    await fin
    await vi.advanceTimersByTimeAsync(5000)
    expect(enviados).toEqual(['1'])
  })

  it('distingue las fallas pasajeras', () => {
    expect(esPasajero('No se pudo verificar tu permiso. Probá de nuevo.')).toBe(true)
    expect(esPasajero('Sin permiso para esta acción')).toBe(false)
  })
})
