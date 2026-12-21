// Objetivos del equipo por trimestre: reglas sin base ni pantalla.
// El año es el de GO, que empieza en abril: Q1 abril-junio, Q2 julio-septiembre,
// Q3 octubre-diciembre y Q4 enero-marzo del año calendario siguiente. Un año se
// identifica por el año en que arranca (2026 = abril 2026 a marzo 2027).

export const TRIMESTRES = [1, 2, 3, 4] as const
export type Trimestre = (typeof TRIMESTRES)[number]

export interface TareaObjetivo {
  id: string
  trimestre: Trimestre
  titulo: string
  /** Porcentaje del objetivo que representa la tarea. */
  peso: number
  realizada: boolean
  /** Nombre de la persona del equipo; null = sin asignar. */
  responsable: string | null
}

export interface ObjetivosAnio {
  anio: number
  enunciados: Partial<Record<Trimestre, string>>
  tareas: TareaObjetivo[]
  /** Personas a las que se les puede asignar una tarea. */
  equipo: string[]
}

export const MAX_TITULO = 300
export const MAX_ENUNCIADO = 1000
export const MAX_NOMBRE = 60
export const MESES_TRIMESTRE: Record<Trimestre, string> = {
  1: 'abril a junio', 2: 'julio a septiembre', 3: 'octubre a diciembre', 4: 'enero a marzo',
}

/** "2026/27": el año de GO que arranca en abril de `anio`. */
export const etiquetaAnio = (anio: number) => `${anio}/${String((anio + 1) % 100).padStart(2, '0')}`

/** El nombre limpio, o null si está vacío o es demasiado largo. */
export function limpiarNombre(x: unknown): string | null {
  const n = typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : ''
  return n && n.length <= MAX_NOMBRE ? n : null
}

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

/** Año y trimestre de GO de una fecha 'AAAA-MM-DD'. Enero a marzo es el Q4 del año que arrancó en abril anterior. */
export function periodoDe(fecha: string): { anio: number; trimestre: Trimestre } {
  const [anio, mes] = fecha.split('-').map(Number)
  return mes >= 4 ? { anio, trimestre: (Math.floor((mes - 4) / 3) + 1) as Trimestre } : { anio: anio - 1, trimestre: 4 }
}

/** 12,5 en vez de 12.5, sin decimales de más. */
export const pct = (x: number) => `${String(redondear(x)).replace('.', ',')}%`
