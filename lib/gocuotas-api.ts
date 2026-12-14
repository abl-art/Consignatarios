// Cliente server-only de la API Redirect V1 de GOcuotas (la del checkout de
// la tienda): autenticación por email/password del comercio y reembolso TOTAL
// de órdenes. Docs: gocuotas-api.stoplight.io (API Redirect V1).
// Credenciales en env: GOCUOTAS_API_EMAIL / GOCUOTAS_API_PASSWORD, base
// opcional GOCUOTAS_API_BASE (default producción; sandbox.gocuotas.com para pruebas).
//
// Cada comercio de GOcuotas tiene sus propias credenciales y solo ve sus
// órdenes: con las de la tienda GOcelular las órdenes de GOmarket dan 404
// (verificado 14/12/2026). GOmarket usa GOCUOTAS_GOMARKET_API_EMAIL /
// GOCUOTAS_GOMARKET_API_PASSWORD; mientras no estén cargadas, sus botones
// quedan deshabilitados (credencialesGocuotasConfiguradas).

const BASE = () => (process.env.GOCUOTAS_API_BASE || 'https://www.gocuotas.com').replace(/\/$/, '')

export interface OrdenGocuotasApi {
  id: number
  amount_in_cents: number
  status: string
  delivered_at: string | null
  discarded_at: string | null
}

/** Comercio de GOcuotas contra el que se opera. */
export type CuentaGocuotas = 'gocelular' | 'gomarket'

const ENV_CUENTA: Record<CuentaGocuotas, { email: string; password: string }> = {
  gocelular: { email: 'GOCUOTAS_API_EMAIL', password: 'GOCUOTAS_API_PASSWORD' },
  gomarket: { email: 'GOCUOTAS_GOMARKET_API_EMAIL', password: 'GOCUOTAS_GOMARKET_API_PASSWORD' },
}

// Los valores bajados con `vercel env pull` pueden traer un \n literal al final
const leerEnv = (nombre: string) => (process.env[nombre] ?? '').replace(/\\n$/, '').trim()

/** true si están cargadas las dos variables de entorno de esa cuenta. */
export function credencialesGocuotasConfiguradas(cuenta: CuentaGocuotas): boolean {
  const env = ENV_CUENTA[cuenta]
  return Boolean(leerEnv(env.email) && leerEnv(env.password))
}

async function getToken(cuenta: CuentaGocuotas): Promise<string> {
  const env = ENV_CUENTA[cuenta]
  const email = leerEnv(env.email)
  const password = leerEnv(env.password)
  if (!email || !password) {
    throw new Error(`Credenciales de la API GOcuotas no configuradas (${env.email} / ${env.password})`)
  }
  const url = `${BASE()}/api_redirect/v1/authentication?email=${encodeURIComponent(email)}&password=${encodeURIComponent(password)}`
  const res = await fetch(url, { method: 'POST', headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!res.ok) throw new Error(`Autenticación GOcuotas falló (${res.status})`)
  const json = await res.json()
  if (!json?.token) throw new Error('Autenticación GOcuotas sin token en la respuesta')
  return json.token as string
}

/**
 * Reembolso TOTAL de una orden (sin amount_in_cents). La API no permite
 * reembolsar dos veces: un segundo intento devuelve error, no duplica plata.
 */
export async function reembolsarOrdenGocuotas(orderId: string | number, cuenta: CuentaGocuotas = 'gocelular'): Promise<{ ok: true; detalle: string } | { ok: false; error: string }> {
  try {
    const token = await getToken(cuenta)
    const res = await fetch(`${BASE()}/api_redirect/v1/orders/${orderId}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      cache: 'no-store',
    })
    const cuerpo = await res.text()
    if (!res.ok) return { ok: false, error: `Refund rechazado (${res.status}): ${cuerpo.slice(0, 300)}` }
    return { ok: true, detalle: cuerpo.slice(0, 500) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Error inesperado' }
  }
}

/** Estado actual de una orden, para verificar el refund recién hecho. */
export async function getOrdenGocuotas(orderId: string | number, cuenta: CuentaGocuotas = 'gocelular'): Promise<OrdenGocuotasApi | null> {
  try {
    const token = await getToken(cuenta)
    const res = await fetch(`${BASE()}/api_redirect/v1/orders/${orderId}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
    if (!res.ok) return null
    return (await res.json()) as OrdenGocuotasApi
  } catch {
    return null
  }
}
