import { unidadDeClient } from './client-ids'

// Ventas agrupadas por store (misma forma que VentaDiaria de lib/gocelular.ts,
// sirve tanto para el día como para un acumulado de 30 días)
export interface VentaAgrupada {
  store_name: string
  client_id: string
  ventas: number
  monto: number
}

export interface ConsignatarioPrefix {
  nombre: string
  prefix: string
}

interface Cifras {
  ventas: number
  monto: number
}

export interface ResumenVentasDia {
  hoy: { gocelular: Cifras; terceros: Cifras; gomarket: Cifras; total: Cifras }
  prom30d: { gocelular: Cifras; terceros: Cifras; gomarket: Cifras; general: Cifras }
}

// GOmarket viene de otra fuente (commerce_orders, no gocuotas_orders), así que
// sus cifras ya calculadas se inyectan acá: hoy + total 30d (sin promediar).
export interface VentasGomarketInput {
  hoy: Cifras
  total30d: Cifras
}
const GOMARKET_VACIO: VentasGomarketInput = { hoy: { ventas: 0, monto: 0 }, total30d: { ventas: 0, monto: 0 } }

type Canal = 'gocelular' | 'gomarket' | 'consignatarios' | 'terceros'

/** Canal de una venta: propio (client_id), consignatario (prefijo de store) o tercero. */
export function clasificarCanal(
  v: Pick<VentaAgrupada, 'store_name' | 'client_id'>,
  prefixes: ConsignatarioPrefix[]
): Canal {
  return clasificar(v as VentaAgrupada, prefixes)
}

export type CanalFiltro = 'total' | 'gocelular' | 'gomarket' | 'terceros'

/** ¿La venta entra en la píldora elegida? Total = GOcelular + GOmarket + terceros:
 *  los consignatarios quedan afuera (modelo dado de baja), igual que en el día. */
export function entraEnCanal(
  v: Pick<VentaAgrupada, 'store_name' | 'client_id'>,
  filtro: CanalFiltro,
  prefixes: ConsignatarioPrefix[]
): boolean {
  const canal = clasificarCanal(v, prefixes)
  return filtro === 'total' ? canal !== 'consignatarios' : canal === filtro
}

function clasificar(v: VentaAgrupada, prefixes: ConsignatarioPrefix[]): Canal {
  const unidad = unidadDeClient(v.client_id)
  if (unidad === 'gocelular') return 'gocelular'
  // GOmarket llega por commerce_orders (parámetro `gomarket`), no por la réplica
  if (unidad === 'gomarket') return 'gomarket'
  const lower = v.store_name.toLowerCase()
  if (prefixes.some((p) => lower.startsWith(p.prefix.toLowerCase()))) return 'consignatarios'
  return 'terceros'
}

function sumar(ventas: VentaAgrupada[], canal: Canal, prefixes: ConsignatarioPrefix[]): Cifras {
  return ventas
    .filter((v) => clasificar(v, prefixes) === canal)
    .reduce((acc, v) => ({ ventas: acc.ventas + v.ventas, monto: acc.monto + v.monto }), { ventas: 0, monto: 0 })
}

const DIAS = 30

/**
 * Resume la tarjeta "Ventas del día": cifras de hoy por canal (sin
 * consignatarios, modelo en baja) y promedios diarios sobre los últimos
 * 30 días calendario (se divide siempre por 30, incluyendo días sin ventas).
 */
export function resumenVentasDia(
  ventasHoy: VentaAgrupada[],
  ventasUlt30d: VentaAgrupada[],
  prefixes: ConsignatarioPrefix[],
  gomarket: VentasGomarketInput = GOMARKET_VACIO
): ResumenVentasDia {
  const hoyGo = sumar(ventasHoy, 'gocelular', prefixes)
  const hoyTerceros = sumar(ventasHoy, 'terceros', prefixes)
  const hoyGm = gomarket.hoy

  const promGo = promediar(sumar(ventasUlt30d, 'gocelular', prefixes))
  const promTerceros = promediar(sumar(ventasUlt30d, 'terceros', prefixes))
  const promGm = promediar(gomarket.total30d)

  return {
    hoy: {
      gocelular: hoyGo,
      terceros: hoyTerceros,
      gomarket: hoyGm,
      total: {
        ventas: hoyGo.ventas + hoyTerceros.ventas + hoyGm.ventas,
        monto: hoyGo.monto + hoyTerceros.monto + hoyGm.monto,
      },
    },
    prom30d: {
      gocelular: promGo,
      terceros: promTerceros,
      gomarket: promGm,
      general: {
        ventas: promGo.ventas + promTerceros.ventas + promGm.ventas,
        monto: promGo.monto + promTerceros.monto + promGm.monto,
      },
    },
  }
}

function promediar(total: Cifras): Cifras {
  return { ventas: total.ventas / DIAS, monto: total.monto / DIAS }
}
