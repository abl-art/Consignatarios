import { categoriaAccesorio, type CategoriaAccesorio } from './categoria-accesorio'

export interface VentaAccesorioFila {
  fecha: string // YYYY-MM-DD
  nombre: string
  cantidad: number
  monto: number
}

/** Ventas de una categoría: serie diaria y unidades por producto en los
 *  últimos 30 días cerrados (sin hoy). `filas` viene ordenado por fecha. */
export function agruparVentasAccesorio(filas: VentaAccesorioFila[], categoria: CategoriaAccesorio, hoy: string) {
  const d = new Date(hoy + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - 30)
  const desde30 = d.toISOString().slice(0, 10)

  const porDia = new Map<string, { fecha: string; cantidad: number; monto: number }>()
  const porNombre = new Map<string, number>()
  for (const f of filas) {
    if (categoriaAccesorio('', f.nombre) !== categoria) continue
    const dia = porDia.get(f.fecha) ?? { fecha: f.fecha, cantidad: 0, monto: 0 }
    dia.cantidad += f.cantidad
    dia.monto += f.monto
    porDia.set(f.fecha, dia)
    if (f.fecha >= desde30 && f.fecha < hoy) porNombre.set(f.nombre, (porNombre.get(f.nombre) ?? 0) + f.cantidad)
  }
  return {
    ventasDiarias: [...porDia.values()],
    ventas30PorVariante: [...porNombre].map(([nombre, cantidad]) => ({ nombre, cantidad })),
  }
}
