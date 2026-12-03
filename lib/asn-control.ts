// Logica pura del control de ingreso de ASN por link (provisorio): comparar
// los identificadores que DEBERIAN entrar (IMEIs/seriales de la ASN segun
// inventory_intake_items) contra lo que el operario de Andreani escaneo.

export interface ResultadoControl {
  /** esperados y escaneados */
  ok: string[]
  /** esperados que nadie escaneo */
  faltantes: string[]
  /** escaneados que no pertenecen a esta ASN */
  sobrantes: string[]
}

/** Normaliza un escaneo: dígitos y letras, sin espacios ni guiones. */
export function normalizarScan(s: string): string {
  return s.trim().toUpperCase().replace(/[^0-9A-Z]/g, '')
}

/** Tope de escaneos por control (sanidad; una ASN real no pasa de cientos). */
export const MAX_ESCANEOS = 5000

/** Unión de escaneos previos (persistidos) y nuevos, normalizada y sin
 *  duplicados — previos primero, para que el avance guardado nunca se pierda
 *  aunque dos dispositivos escaneen el mismo control. */
export function mergeEscaneos(previos: string[], nuevos: string[], cap = MAX_ESCANEOS): string[] {
  const vistos = new Set<string>()
  const out: string[] = []
  for (const s of [...previos, ...nuevos]) {
    const v = normalizarScan(s)
    if (!v || vistos.has(v)) continue
    vistos.add(v)
    out.push(v)
    if (out.length >= cap) break
  }
  return out
}

/** Un escaneo que no matchea la ASN se persiste como sobrante SOLO si parece un
 *  IMEI (14-16 dígitos): un equipo real que vino en lugar de otro (caso Nubia
 *  862130080298518, 2/12/2026). Códigos de caja o series internas se descartan. */
export function esImeiPlausible(s: string): boolean {
  return /^[0-9]{14,16}$/.test(normalizarScan(s))
}

export function compararLectura(esperados: string[], leidos: string[], sobrantesLeidos: string[] = []): ResultadoControl {
  const setEsperados = new Set(esperados.map(normalizarScan))
  const setLeidos = new Set(leidos.map(normalizarScan))
  const ok: string[] = []
  const faltantes: string[] = []
  for (const e of setEsperados) (setLeidos.has(e) ? ok : faltantes).push(e)
  const sobrantes = [...new Set(sobrantesLeidos.map(normalizarScan))].filter(s => !setEsperados.has(s))
  return { ok, faltantes, sobrantes }
}

/** Texto de la novedad para GOcelular cuando el control cerro con faltantes.
 *  Los "sobrantes" (escaneos que no matchean) se IGNORAN en todos los reportes:
 *  suelen ser codigos equivocados del operario, no informacion real
 *  (decision de Emiliano 26/11 — solo importa que esten los que deben estar). */
export function textoNovedadDiferencias(asnTransaccion: string, r: ResultadoControl, nota?: string | null): { titulo: string; detalle: string } {
  const titulo = `Control de ingreso ASN ${asnTransaccion}: ${r.faltantes.length} faltante(s)`
  const partes = [
    `Control de recepcion fisica contra la ASN ${asnTransaccion} (escaneo en deposito Andreani).`,
    `Esperados: ${r.ok.length + r.faltantes.length} · Escaneados OK: ${r.ok.length}.`,
  ]
  if (r.faltantes.length > 0) partes.push(`FALTANTES (no escaneados): ${r.faltantes.join(', ')}`)
  if (nota) partes.push(`Nota del operario: ${nota}`)
  return { titulo, detalle: partes.join('\n') }
}
