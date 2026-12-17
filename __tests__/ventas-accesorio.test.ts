import { describe, it, expect } from 'vitest'
import { agruparVentasAccesorio } from '@/lib/ventas-accesorio'

const HOY = '2026-12-17'
const fila = (fecha: string, nombre: string, cantidad: number, monto = 0) => ({ fecha, nombre, cantidad, monto })

describe('agruparVentasAccesorio', () => {
  it('suma todos los productos de la categoría, incluso los nuevos, y ninguno ajeno', () => {
    const filas = [
      fila('2026-12-16', 'Auriculares Redmi Buds 6 Play', 2, 200),
      fila('2026-12-16', 'Auricular IN EAR BT Suono', 3, 30),
      fila('2026-12-16', 'Auriculares JBL Wave Beam 2', 1, 500),
      fila('2026-12-16', 'JBLGO5', 4, 400),
      fila('2026-12-16', 'Smartband Profit 11', 5, 50),
      fila('2026-12-16', 'Cargador portátil POWERBANK', 9, 90),
    ]
    expect(agruparVentasAccesorio(filas, 'auricular', HOY).ventasDiarias).toEqual([{ fecha: '2026-12-16', cantidad: 6, monto: 730 }])
    expect(agruparVentasAccesorio(filas, 'parlante', HOY).ventasDiarias).toEqual([{ fecha: '2026-12-16', cantidad: 4, monto: 400 }])
    expect(agruparVentasAccesorio(filas, 'smartwatch', HOY).ventasDiarias).toEqual([{ fecha: '2026-12-16', cantidad: 5, monto: 50 }])
  })

  it('las ventas por producto cubren 30 días cerrados: ni hoy ni el día 31', () => {
    const n = 'JBLGO5'
    const filas = [fila('2026-11-16', n, 1), fila('2026-11-17', n, 10), fila('2026-12-16', n, 100), fila(HOY, n, 1000)]
    const r = agruparVentasAccesorio(filas, 'parlante', HOY)
    expect(r.ventas30PorVariante).toEqual([{ nombre: n, cantidad: 110 }])
    expect(r.ventasDiarias).toHaveLength(4)
  })
})
