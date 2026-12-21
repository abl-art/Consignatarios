// Objetivos del equipo por trimestre: reglas sin base ni pantalla.

export const TRIMESTRES = [1, 2, 3, 4] as const
export type Trimestre = (typeof TRIMESTRES)[number]

export interface TareaObjetivo {
  id: string
  trimestre: Trimestre
  titulo: string
  /** Porcentaje del objetivo que representa la tarea. */
  peso: number
  realizada: boolean
}

export interface ObjetivosAnio {
  anio: number
  enunciados: Partial<Record<Trimestre, string>>
  tareas: TareaObjetivo[]
}

export const MAX_TITULO = 300
export const MAX_ENUNCIADO = 1000

export const esAnio = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 2020 && (x as number) <= 2100
export const esTrimestre = (x: unknown): x is Trimestre => TRIMESTRES.includes(x as Trimestre)
/** Hasta dos decimales, mayor que 0 y hasta 100. */
export const esPeso = (x: unknown): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= 100 && Math.round(x * 100) === x * 100

const redondear = (x: number) => Math.round(x * 100) / 100

/** Suma de los pesos cargados en el trimestre. */
export function pesoAsignado(tareas: TareaObjetivo[], trimestre: Trimestre): number {
  return redondear(tareas.filter(t => t.trimestre === trimestre).reduce((s, t) => s + t.peso, 0))
}

/** Avance del trimestre en %: lo que pesan las tareas tildadas. Lo que falta asignar cuenta como no hecho. */
export function avanceTrimestre(tareas: TareaObjetivo[], trimestre: Trimestre): number {
  const hecho = tareas.filter(t => t.trimestre === trimestre && t.realizada).reduce((s, t) => s + t.peso, 0)
  return Math.min(100, redondear(hecho))
}

/** Avance del año en %: cada trimestre vale un cuarto. */
export function avanceAnio(tareas: TareaObjetivo[]): number {
  return redondear(TRIMESTRES.reduce((s, q) => s + avanceTrimestre(tareas, q), 0) / TRIMESTRES.length)
}

/** Año y trimestre de una fecha 'AAAA-MM-DD'. */
export function periodoDe(fecha: string): { anio: number; trimestre: Trimestre } {
  const [anio, mes] = fecha.split('-').map(Number)
  return { anio, trimestre: (Math.floor((mes - 1) / 3) + 1) as Trimestre }
}

/** 12,5 en vez de 12.5, sin decimales de más. */
export const pct = (x: number) => `${String(redondear(x)).replace('.', ',')}%`
