import { describe, it, expect } from 'vitest'
import { aDiaHabilSiguiente, esFinde, letraDia, primerDiaHabil } from '@/lib/dias-habiles'

// Referencia: 2026-09-05 es sábado, 2026-09-06 domingo, 2026-09-07 lunes

describe('aDiaHabilSiguiente', () => {
  it('sábado pasa al lunes', () => {
    expect(aDiaHabilSiguiente('2026-09-05')).toBe('2026-09-07')
  })

  it('domingo pasa al lunes', () => {
    expect(aDiaHabilSiguiente('2026-09-06')).toBe('2026-09-07')
  })

  it('un día hábil queda igual', () => {
    expect(aDiaHabilSiguiente('2026-09-07')).toBe('2026-09-07')
    expect(aDiaHabilSiguiente('2026-09-11')).toBe('2026-09-11') // viernes
  })

  it('cruza el fin de mes sin romperse', () => {
    expect(aDiaHabilSiguiente('2026-10-31')).toBe('2026-11-02') // sábado → lunes
  })
})

describe('esFinde / letraDia', () => {
  it('detecta el finde y devuelve la letra correcta de cada día', () => {
    const semana = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13']
    expect(semana.map(letraDia)).toEqual(['L', 'M', 'M', 'J', 'V', 'S', 'D'])
    expect(semana.map(esFinde)).toEqual([false, false, false, false, false, true, true])
  })
})

describe('primerDiaHabil', () => {
  it.each([
    ['2026-12', '2026-12-01'], // martes
    ['2027-01', '2027-01-04'], // viernes 1 feriado → lunes
    ['2027-05', '2027-05-03'], // sábado 1
    ['2025-05', '2025-05-02'], // jueves 1 feriado
    ['2025-03', '2025-03-05'], // carnaval lunes 3 y martes 4
    ['2026-04', '2026-04-01'],
    ['2029-04', '2029-04-03'], // domingo 1, lunes 2 Malvinas
  ])('%s → %s', (mes, esperado) => {
    expect(primerDiaHabil(mes)).toBe(esperado)
  })
})
