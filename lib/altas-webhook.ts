import { buildTimestamp, signWebhook } from '@/lib/gocelular-webhook'

// Altas de catálogo hacia Pedro (novedades del 17/12/2026):
//   GoMarket  → POST /api/webhooks/commerce/v1/products       (validate | apply)
//   GoCelular → POST /api/webhooks/gocelular/catalog/skus     (preview  | apply)
// Misma firma que las compras de cada familia. Idempotency-Key obligatorio e
// igual a batch_reference, también en la prueba (que no consume la referencia).
// Los bodies son estrictos: un campo fuera del contrato da 400 invalid_payload.

export type PlataformaAlta = 'gomarket' | 'gocelular'
export type ModoAlta = 'probar' | 'aplicar'

export interface RespuestaAltas {
  result?: string
  request_id?: string
  code?: string
  error?: string
  retryable?: boolean
  lines?: { line_reference?: string; sku?: string; status?: string; ean?: string | null; product_id?: string | null; andreani_article_status?: string | null; [k: string]: unknown }[]
  errors?: { path?: string; code?: string; message?: string; product_id?: string; [k: string]: unknown }[]
}

export interface ResultadoEnvioAltas {
  ok: boolean
  status: number
  body: RespuestaAltas | null
}

const BASE = 'https://gocelular.gocuotas.com'
const DESTINO = {
  gomarket: { url: `${BASE}/api/webhooks/commerce/v1/products`, secret: 'GOMARKET_WEBHOOK_SECRET', header: 'X-Commerce', prueba: 'validate' },
  gocelular: { url: `${BASE}/api/webhooks/gocelular/catalog/skus`, secret: 'GOCELULAR_WEBHOOK_SECRET', header: 'X-Gocelular', prueba: 'preview' },
} as const

/** La pantalla corta a los 120 s: entre todos los intentos no se pasa de acá. Medido el 17/12/2026: 46 s en frío, 9 s después */
const PRESUPUESTO_MS = 100_000

export async function enviarAltas(
  plataforma: PlataformaAlta,
  modo: ModoAlta,
  batchReference: string,
  lines: object[],
): Promise<ResultadoEnvioAltas> {
  const d = DESTINO[plataforma]
  const secret = process.env[d.secret]
  if (!secret) return { ok: false, status: 0, body: { code: 'secret_no_configurado' } }

  // Se serializa una sola vez: lo firmado es lo que viaja, byte a byte
  const rawBody = JSON.stringify({
    mode: modo === 'probar' ? d.prueba : 'apply',
    ...(plataforma === 'gomarket' ? { storefront: 'go-market' } : {}),
    batch_reference: batchReference,
    lines,
  })
  const inicio = Date.now()
  let ultimo: ResultadoEnvioAltas = { ok: false, status: 0, body: null }
  for (let intento = 0; intento < 3; intento++) {
    const queda = PRESUPUESTO_MS - (Date.now() - inicio)
    if (queda < 5_000) break
    const ts = buildTimestamp()
    try {
      const res = await fetch(d.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [`${d.header}-Signature`]: signWebhook(secret, ts, rawBody),
          [`${d.header}-Timestamp`]: ts,
          'Idempotency-Key': batchReference,
        },
        body: rawBody,
        signal: AbortSignal.timeout(queda),
      })
      const body = (await res.json().catch(() => null)) as RespuestaAltas | null
      // Un 200 sin cuerpo legible no prueba nada: queda como resultado dudoso
      if (res.status === 200 && body) return { ok: true, status: 200, body }
      ultimo = { ok: false, status: res.status, body }
      if (res.status < 500 || esApagado(body?.code)) return ultimo
    } catch (e) {
      console.error(`[altas] intento ${intento + 1} sin respuesta:`, e instanceof Error ? e.name : 'error')
      ultimo = { ok: false, status: 0, body: null }
    }
    if (intento < 2) await new Promise(r => setTimeout(r, 2000 * (intento + 1)))
  }
  return ultimo
}

/** Pedro todavía no prendió el apply de ese catálogo */
export const esApagado = (code: string | undefined): boolean => code === 'endpoint_disabled' || code === 'integration_disabled'
