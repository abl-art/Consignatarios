// Día calendario en hora argentina. Única fuente para cortar ventas por día:
// el Postgres de GOcelular y Vercel corren en UTC, donde el día cambia a las
// 21:00 de Argentina (CURRENT_DATE, ::date y toISOString() dan el día equivocado).

const TZ_AR = 'America/Argentina/Buenos_Aires'
// En SQL va el desfasaje fijo: da lo mismo (Argentina no cambia la hora desde
// 2009) y es ~2x más rápido que el nombre de zona, que en Finanzas se evalúa
// varias veces por cuota. Si vuelve el horario de verano, usar `'${TZ_AR}'`.
const TZ_SQL = `INTERVAL '-03:00'`

/** Fecha de hoy en Argentina (YYYY-MM-DD). */
export function hoyArgentina(ahora: Date = new Date()): string {
  return ahora.toLocaleDateString('en-CA', { timeZone: TZ_AR })
}

/** Fecha de hace n días en Argentina (YYYY-MM-DD). */
export function haceDiasArgentina(n: number, ahora: Date = new Date()): string {
  const d = new Date(hoyArgentina(ahora) + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** SQL: día argentino de una columna timestamptz. `col` es código, nunca input. */
export const sqlDiaAr = (col: string) => `(${col} AT TIME ZONE ${TZ_SQL})::date`

/** SQL: hoy en Argentina (reemplaza a CURRENT_DATE). */
export const SQL_HOY_AR = `(now() AT TIME ZONE ${TZ_SQL})::date`

/** SQL: mes argentino 'YYYY-MM' de una columna timestamptz. */
export const sqlMesAr = (col: string) => `to_char(${col} AT TIME ZONE ${TZ_SQL}, 'YYYY-MM')`

/** SQL: timestamp SIN zona de la base directa de GOcuotas (guarda UTC) → timestamptz. */
export const sqlDesdeUtc = (col: string) => `(${col} AT TIME ZONE 'UTC')`

/** SQL: instante (timestamptz) en que empezó el mes argentino, n meses atrás. */
export const sqlInicioMesAr = (mesesAtras: number) =>
  `((date_trunc('month', now() AT TIME ZONE ${TZ_SQL}) - INTERVAL '${Math.trunc(mesesAtras)} months') AT TIME ZONE ${TZ_SQL})`

/** Ahora como Date cuyo día calendario es el argentino (mediodía UTC), para
 *  aritmética de fechas con getDate/getMonth en un servidor que corre en UTC. */
export function mediodiaArgentina(ahora: Date = new Date()): Date {
  return new Date(hoyArgentina(ahora) + 'T12:00:00Z')
}
