import { describe, it, expect } from 'vitest'
import { hoyArgentina, haceDiasArgentina, mediodiaArgentina, sqlDiaAr } from '@/lib/fecha-ar'

describe('día argentino', () => {
  it('después de las 21 sigue siendo el mismo día aunque en UTC ya sea mañana', () => {
    expect(hoyArgentina(new Date('2026-12-17T02:30:00Z'))).toBe('2026-12-16')
    expect(hoyArgentina(new Date('2026-12-17T03:00:00Z'))).toBe('2026-12-17')
  })

  it('resta días desde el día argentino, cruzando mes y año', () => {
    expect(haceDiasArgentina(1, new Date('2026-12-17T02:30:00Z'))).toBe('2026-12-15')
    expect(haceDiasArgentina(1, new Date('2027-01-01T12:00:00Z'))).toBe('2026-12-31')
    expect(haceDiasArgentina(0, new Date('2026-12-17T12:00:00Z'))).toBe('2026-12-17')
  })

  it('convierte la columna a hora argentina antes de cortar el día', () => {
    expect(sqlDiaAr('o.paid_at')).toBe("(o.paid_at AT TIME ZONE INTERVAL '-03:00')::date")
  })

  it('mediodiaArgentina conserva el día argentino en la noche del último del mes', () => {
    expect(mediodiaArgentina(new Date('2027-01-01T01:00:00Z')).toISOString()).toBe('2026-12-31T12:00:00.000Z')
  })
})
