import { describe, it, expect } from 'vitest'
import { fechasDePago, repartir } from '@/lib/comprobantes/fechas-pago'
import { esFeriado, sumarDias } from '@/lib/dias-habiles'

// Referencia: 2026-12-28 es lunes; 2026-12-29 y 2027-01-05 son martes.

describe('fechasDePago contado (martes de pago)', () => {
  const contado = (fechaDocumento: string, hoy: string) =>
    fechasDePago({ condicion: 'contado', fechaDocumento, plazoDias: null, hoy })

  it('doc lunes → martes siguiente', () => {
    expect(contado('2026-12-28', '2026-12-28')).toEqual([{ fecha: '2026-12-29', proporcion: 1 }])
  })
  it('doc martes → martes de la semana siguiente (estrictamente posterior)', () => {
    expect(contado('2026-12-29', '2026-12-29')).toEqual([{ fecha: '2027-01-05', proporcion: 1 }])
  })
  it('martes ya pasado → primer martes posterior a hoy', () => {
    expect(contado('2026-12-02', '2026-12-28')).toEqual([{ fecha: '2026-12-29', proporcion: 1 }])
  })
  it('si hoy es martes no se imputa a hoy sino al siguiente', () => {
    expect(contado('2026-12-02', '2026-12-29')).toEqual([{ fecha: '2027-01-05', proporcion: 1 }])
  })
  it('martes feriado (carnaval) → día hábil siguiente', () => {
    expect(contado('2027-02-03', '2027-02-03')).toEqual([{ fecha: '2027-02-10', proporcion: 1 }])
  })
})

describe('fechasDePago a plazo', () => {
  const plazo = (fechaDocumento: string, plazoDias: number[] | null) =>
    fechasDePago({ condicion: 'plazo_proveedor', fechaDocumento, plazoDias, hoy: '2026-12-28' })

  it('30 y 60 días con proporciones iguales', () => {
    expect(plazo('2026-12-28', [30, 60])).toEqual([
      { fecha: '2027-01-27', proporcion: 0.5 },
      { fecha: '2027-02-26', proporcion: 0.5 },
    ])
  })
  it('domingo pasa al lunes', () => {
    expect(plazo('2026-12-04', [30])).toEqual([{ fecha: '2027-01-04', proporcion: 1 }])
  })
  it('sin plazo cargado → null', () => {
    expect(plazo('2026-12-28', null)).toBeNull()
    expect(plazo('2026-12-28', [])).toBeNull()
  })
})

describe('repartir', () => {
  it('la diferencia de redondeo va al último', () => {
    expect(repartir(1000.01, [{ fecha: 'a', proporcion: 0.5 }, { fecha: 'b', proporcion: 0.5 }])).toEqual([500, 500.01])
  })
  it('tres tercios suman exacto', () => {
    const t = { fecha: 'a', proporcion: 1 / 3 }
    const r = repartir(100, [t, t, t])
    expect(Math.round(r.reduce((a, b) => a + b, 0) * 100)).toBe(10000)
  })
})

describe('feriados nacionales inamovibles', () => {
  it.each(['2026-03-24', '2026-05-25', '2026-06-20', '2026-07-09', '2026-12-08', '2026-12-25'])('%s', (f) => {
    expect(esFeriado(f)).toBe(true)
  })
  it('sumarDias', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01')
  })
})
