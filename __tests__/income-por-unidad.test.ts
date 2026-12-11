import { describe, it, expect } from 'vitest'
import { repartirIncomePorUnidad } from '@/lib/flujo-canal'

const fila = (cash_date: string, in_en_termino: number) => ({
  cash_date, in_adelantado: 0, in_en_termino, in_atrasado: 0, in_pendiente: 0, in_vencida: 0,
})

describe('repartirIncomePorUnidad', () => {
  it('reparte las filas en propia, gomarket y terceros según la unidad', () => {
    const r = repartirIncomePorUnidad([
      { unidad: 'gocelular', row: fila('2026-12-15', 1) },
      { unidad: 'gomarket', row: fila('2026-12-15', 2) },
      { unidad: 'terceros', row: fila('2026-12-16', 3) },
      { unidad: 'gomarket', row: fila('2026-12-16', 4) },
    ])
    expect(r.propia).toEqual([fila('2026-12-15', 1)])
    expect(r.gomarket).toEqual([fila('2026-12-15', 2), fila('2026-12-16', 4)])
    expect(r.terceros).toEqual([fila('2026-12-16', 3)])
  })

  it('sin filas devuelve las tres listas vacías', () => {
    expect(repartirIncomePorUnidad([])).toEqual({ propia: [], gomarket: [], terceros: [] })
  })

  it('sin filas de GOmarket (universo sin su id) gomarket queda vacío', () => {
    const r = repartirIncomePorUnidad([{ unidad: 'gocelular', row: fila('2026-12-15', 1) }])
    expect(r.gomarket).toEqual([])
  })
})
