// Helpers de días hábiles para el flujo de fondos: GOcuotas no paga nada en
// fin de semana, así que los egresos que caen sábado o domingo se imputan al
// día hábil inmediato siguiente. Fechas siempre en ISO yyyy-mm-dd (sin TZ).

function dow(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getUTCDay()
}

export function esFinde(iso: string): boolean {
  const d = dow(iso)
  return d === 0 || d === 6
}

export function sumarDias(iso: string, dias: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Sábado → lunes, domingo → lunes; un día hábil queda igual. */
export function aDiaHabilSiguiente(iso: string): string {
  const d = dow(iso)
  if (d === 6) return sumarDias(iso, 2)
  if (d === 0) return sumarDias(iso, 1)
  return iso
}

const LETRAS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']

/** Primera letra del día de la semana: L M M J V S D. */
export function letraDia(iso: string): string {
  return LETRAS[dow(iso)]
}

// Feriados nacionales de Argentina: los inamovibles (fecha fija), más carnaval
// y Viernes Santo calculados desde Pascua. Los feriados trasladables y los
// puentes turísticos se fijan por decreto cada año y no están incluidos: un día
// sin dato se trata como hábil. Lo usan primerDiaHabil (seguros) y las fechas
// de pago a proveedores.

const FERIADOS_FIJOS = ['01-01', '03-24', '04-02', '05-01', '05-25', '06-20', '07-09', '12-08', '12-25']

/** Domingo de Pascua (algoritmo gregoriano anónimo), en ms UTC. */
function pascua(anio: number): number {
  const a = anio % 19
  const b = Math.floor(anio / 100)
  const c = anio % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return Date.UTC(anio, mes - 1, dia)
}

export function esFeriado(fecha: string): boolean {
  if (FERIADOS_FIJOS.includes(fecha.slice(5))) return true
  const diasDesdePascua = Math.round((Date.parse(`${fecha}T00:00:00Z`) - pascua(Number(fecha.slice(0, 4)))) / 86400000)
  // Lunes y martes de carnaval, Viernes Santo.
  return [-48, -47, -2].includes(diasDesdePascua)
}

/** Primer día hábil del mes 'YYYY-MM'. */
export function primerDiaHabil(mes: string): string {
  for (let dia = 1; ; dia++) {
    const fecha = `${mes}-${String(dia).padStart(2, '0')}`
    if (!esFinde(fecha) && !esFeriado(fecha)) return fecha
  }
}
