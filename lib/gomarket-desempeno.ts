// Desempeño de la tienda GOmarket (lógica pura, testeada). GOmarket no
// registra visitas ni de dónde viene el cliente: todo sale de los pedidos
// (commerce_orders). Un pedido cuenta en el día argentino en que se inició.

export interface DiaGomarket {
  fecha: string
  iniciados: number
  /** Con pago aprobado (paid_at), sigan vigentes o no */
  pagados: number
  /** Pagados que después se anularon (arrepentimiento, operador) */
  anulados: number
  entregados: number
  /** Pagados en las horas de espera antes del despacho */
  enEspera: number
  /** En preparación o en viaje */
  enCurso: number
  /** Pagados que el sistema de GOmarket marcó para revisar */
  atencion: number
  /** Suma del total de los pagados no anulados, en pesos */
  facturacion: number
}

export interface ProductoGomarket {
  sku: string
  nombre: string
  unidades: number
  monto: number
}

export interface DesempenoGomarket {
  dias: DiaGomarket[]
  productos: ProductoGomarket[]
  totales: {
    iniciados: number
    /** Clientes distintos (DNI) que iniciaron un pedido */
    clientes: number
    clientesPagaron: number
    pagados: number
    anulados: number
    /** Pagados menos anulados: las ventas que siguen en pie */
    vigentes: number
    entregados: number
    enEspera: number
    enCurso: number
    atencion: number
    facturacion: number
    ticket: number
    convIniciadoPagado: number
    convClientePago: number
    pctEntregados: number
  }
}

const pct = (a: number, b: number): number => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0)

export function armarDesempenoGomarket(
  dias: DiaGomarket[],
  clientes: { clientes: number; clientesPagaron: number },
  productos: ProductoGomarket[],
): DesempenoGomarket {
  const suma = (k: Exclude<keyof DiaGomarket, 'fecha'>) => dias.reduce((s, d) => s + d[k], 0)
  const pagados = suma('pagados')
  const anulados = suma('anulados')
  const vigentes = Math.max(0, pagados - anulados)
  const iniciados = suma('iniciados')
  const entregados = suma('entregados')
  const facturacion = suma('facturacion')
  return {
    dias: [...dias].sort((a, b) => b.fecha.localeCompare(a.fecha)),
    productos,
    totales: {
      iniciados,
      clientes: clientes.clientes,
      clientesPagaron: clientes.clientesPagaron,
      pagados,
      anulados,
      vigentes,
      entregados,
      enEspera: suma('enEspera'),
      enCurso: suma('enCurso'),
      atencion: suma('atencion'),
      facturacion,
      ticket: vigentes > 0 ? Math.round(facturacion / vigentes) : 0,
      convIniciadoPagado: pct(pagados, iniciados),
      convClientePago: pct(clientes.clientesPagaron, clientes.clientes),
      pctEntregados: pct(entregados, vigentes),
    },
  }
}

export const DESEMPENO_GOMARKET_VACIO: DesempenoGomarket = armarDesempenoGomarket([], { clientes: 0, clientesPagaron: 0 }, [])

const ISO = /^\d{4}-\d{2}-\d{2}$/
const esFecha = (s: unknown): s is string => {
  if (typeof s !== 'string' || !ISO.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Rango de fechas ISO, en orden y de hasta 366 días (corta consultas enormes). */
export function rangoValido(desde: string, hasta: string): boolean {
  if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) return false
  return (Date.parse(hasta) - Date.parse(desde)) / 86400000 <= 366
}
