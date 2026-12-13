// Compras > Notas de pedido (paso 5a): lógica pura de la pantalla de solo
// lectura (agrupar por proveedor y formatear). Sin JSX ni servidor.

import type { NotaVista } from '@/lib/actions/compras-notas'
import { nombrePlataformaNota } from '@/lib/compras-import/pantalla'

export interface GrupoProveedor {
  proveedorId: string
  proveedorNombre: string
  notas: NotaVista[]
}

/**
 * Agrupa las notas por proveedor respetando el orden en que llegan
 * (getNotasAbiertas ya las ordena por proveedor y GoCelular antes que GoMarket).
 */
export function agruparPorProveedor(notas: NotaVista[]): GrupoProveedor[] {
  const grupos: GrupoProveedor[] = []
  const indice = new Map<string, GrupoProveedor>()
  for (const n of notas) {
    let g = indice.get(n.proveedorId)
    if (!g) {
      g = { proveedorId: n.proveedorId, proveedorNombre: n.proveedorNombre?.trim() || 'Proveedor sin nombre', notas: [] }
      indice.set(n.proveedorId, g)
      grupos.push(g)
    }
    g.notas.push(n)
  }
  return grupos
}

/** "Nota N° 3 · GoCelular · Abierta" */
export function tituloNota(n: Pick<NotaVista, 'numero' | 'plataforma' | 'estado'>): string {
  const estado = n.estado === 'abierta' ? 'Abierta' : n.estado.charAt(0).toUpperCase() + n.estado.slice(1)
  return `Nota N° ${n.numero} · ${nombrePlataformaNota(n.plataforma)} · ${estado}`
}

/** Pesos sin decimales de más: "$ 1.234,5"; "—" si no hay monto. */
export function pesos(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—'
  return `$ ${x.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
}

/** Fecha corta de Argentina (dd/m/aa); '' si no hay o no se entiende. */
export function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
}

/** Columna Origen: "lista.xlsx · 12/12/26"; "—" si no se conoce. */
export function textoOrigen(origen: { archivo: string | null; fecha: string | null } | null): string {
  if (!origen) return '—'
  const partes = [origen.archivo?.trim() || null, fechaCorta(origen.fecha) || null].filter((x): x is string => !!x)
  return partes.length ? partes.join(' · ') : '—'
}
