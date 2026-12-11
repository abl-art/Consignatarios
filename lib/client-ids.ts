// ─── Client IDs centralizados ─────────────────────────────────────────────
// REGLA (Emiliano, 11 dic 2026): hay TRES unidades de negocio:
//   - GOcelular (propios): CLIENT_IDS_PROPIOS.
//   - GOmarket: CLIENT_ID_GOMARKET (tienda GM-*, commerce de Pedro, client
//     propio de GOcuotas desde dic 2026).
//   - Terceros: TODO otro client_id (merchants de venta de terceros).
// "Nuestros" = propios + GOmarket. Los terceros se filtran por exclusión
// (NOT IN nuestros), así los merchants nuevos entran solos sin tocar listas.

export const CLIENT_IDS_PROPIOS = ['2026134', '2461631']
export const CLIENT_ID_GOMARKET = '7110111'
export const CLIENT_IDS_GOMARKET = [CLIENT_ID_GOMARKET]
export const CLIENT_IDS_NUESTROS = [...CLIENT_IDS_PROPIOS, ...CLIENT_IDS_GOMARKET]

// Filtro de clientes para queries de finanzas: lista explícita (IN) o
// exclusión (NOT IN). { notIn: [] } = todos, sin filtro.
export type FiltroClientes = string[] | { notIn: string[] }

export const CLIENTES_TERCEROS: FiltroClientes = { notIn: CLIENT_IDS_NUESTROS }
export const CLIENTES_TODOS: FiltroClientes = { notIn: [] }

/**
 * Condición SQL para queries que interpolan (réplica GOcelular). Whitelist
 * /^\d+$/ sobre cada id. Devuelve null si una lista quedó vacía tras sanear
 * (el caller debe devolver vacío); { notIn: [] } devuelve 'TRUE' (sin filtro).
 */
export function sqlCondicionClientes(filtro: FiltroClientes, col: string): string | null {
  const sanear = (ids: string[]) => ids.filter(id => /^\d+$/.test(id))
  if (Array.isArray(filtro)) {
    const seguros = sanear(filtro)
    if (seguros.length === 0) return null
    return `${col} IN (${seguros.map(id => `'${id}'`).join(', ')})`
  }
  const seguros = sanear(filtro.notIn)
  if (seguros.length === 0) return 'TRUE'
  return `${col} NOT IN (${seguros.map(id => `'${id}'`).join(', ')})`
}

/**
 * Variante parametrizada ($n) para la base directa de GOcuotas (client_id
 * numérico). Devuelve la cláusula "AND ..." (o '' si no hay filtro) y los
 * values a pasar a la query; null si una lista quedó sin ids válidos.
 */
export function condicionClientesNum(
  filtro: FiltroClientes,
  col: string,
  startIdx = 1,
): { clause: string; values: number[] } | null {
  const aNums = (ids: string[]) => ids.filter(id => /^\d+$/.test(id)).map(Number)
  const placeholders = (n: number) => Array.from({ length: n }, (_, i) => `$${startIdx + i}`).join(',')
  if (Array.isArray(filtro)) {
    const values = aNums(filtro)
    if (values.length === 0) return null
    return { clause: `AND ${col} IN (${placeholders(values.length)})`, values }
  }
  const values = aNums(filtro.notIn)
  if (values.length === 0) return { clause: '', values: [] }
  return { clause: `AND ${col} NOT IN (${placeholders(values.length)})`, values }
}

export const SQL_IDS_PROPIOS = CLIENT_IDS_PROPIOS.map(id => `'${id}'`).join(', ')
export const SQL_IDS_NUESTROS = CLIENT_IDS_NUESTROS.map(id => `'${id}'`).join(', ')

/**
 * Exclusión de GOmarket para queries de VENTAS sobre la réplica gocuotas_orders:
 * sus ventas salen de commerce_orders, así que sin esto se duplican cuando la
 * réplica sincronice el client. `col` ya viene casteada a text por el caller.
 * IS DISTINCT FROM (no <>): un client_id NULL sigue contando como tercero.
 * NO usar en queries financieras (cuotas, PD/DPD, vintage): esas lo incluyen.
 */
export const SQL_SIN_GOMARKET = (col: string) => `${col} IS DISTINCT FROM '${CLIENT_ID_GOMARKET}'`

export type Unidad = 'gocelular' | 'gomarket' | 'terceros'

export function unidadDeClient(clientId: string | number | null | undefined): Unidad {
  const id = String(clientId ?? '')
  if (CLIENT_IDS_PROPIOS.includes(id)) return 'gocelular'
  if (CLIENT_IDS_GOMARKET.includes(id)) return 'gomarket'
  return 'terceros'
}

export function esTercero(clientId: string | number | null | undefined): boolean {
  return unidadDeClient(clientId) === 'terceros'
}

// ─── Legacy (lista hardcodeada, CONGELADA) ────────────────────────────────
// OJO: esta lista NO suma merchants nuevos. La usan solo upselling,
// getVentasPorModelo (compras) y fetchVentasPropiasDiarias (gocelular) como
// "universo" viejo — migrarlas a la regla por exclusión cuando se decida.
// NO usar para nada nuevo: usar CLIENTES_TERCEROS / CLIENTES_TODOS.

const CLIENT_IDS_TERCEROS_LEGACY = ['1', '5495277', '6033574', '6115009', '6284199', '6277174']
export const SQL_IDS_TODOS = [...CLIENT_IDS_PROPIOS, ...CLIENT_IDS_TERCEROS_LEGACY].map(id => `'${id}'`).join(', ')
