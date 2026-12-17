// Día calendario en hora argentina. Única fuente para cortar ventas por día:
// el Postgres de GOcelular y Vercel corren en UTC, donde el día cambia a las
// 21:00 de Argentina (CURRENT_DATE, ::date y toISOString() dan el día equivocado).

const TZ_AR = 'America/Argentina/Buenos_Aires'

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
export const sqlDiaAr = (col: string) => `(${col} AT TIME ZONE '${TZ_AR}')::date`

/** SQL: hoy en Argentina (reemplaza a CURRENT_DATE). */
export const SQL_HOY_AR = `(now() AT TIME ZONE '${TZ_AR}')::date`
