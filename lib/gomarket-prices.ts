// Publicación de precios en GOmarket (novedad de Pedro del 17/12/2026):
//   POST /api/webhooks/commerce/v1/prices   mode validate (no escribe) | apply
// Misma firma y secret que v1/products y v1/purchases. Idempotency-Key igual a
// batch_reference. El lote es todo o nada: una línea rechazada no escribe nada.
// Cada línea viaja con lo que leímos (expected_*); si cambió del lado de
// GOmarket rebota con price_drift y hay que releer.

import { buildTimestamp, signWebhook } from './gocelular-webhook'
import { formatearPesos } from './gocelular-prices'
import type { FilaGomarket } from './lista-precios-gomarket'

export const MAX_LINEAS_PRECIOS = 100
/** Tope de variación por línea que aplica GOmarket (price_delta_exceeded) */
const MAX_DELTA = 0.5

/** Precio y tachado vigentes de un SKU, como strings tal cual vienen de la base */
export interface ListingVigente {
  price: string
  compareAt: string | null
}

export interface LineaPrecioGm {
  line_reference: string
  sku: string
  expected_price: string
  expected_compare_at_price: string | null
  new_price: string
  new_compare_at_price: string | null
}

export interface FilaDiffGm {
  sku: string
  nombre: string
  actual: number
  nuevo: number
  deltaPct: number
  cuota: number
  /** false = usa el múltiplo general de GOmarket: arranca destildada */
  multiploPropio: boolean
  cambia: boolean
  avisos: string[]
  linea: LineaPrecioGm
}

export interface ExcluidaGm {
  nombre: string
  motivo: string
}

const positivo = (s: string | null | undefined): number | null => {
  const n = Number(s)
  return s != null && s !== '' && Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Cruza la lista de precios con lo publicado en GOmarket. Lo que no se puede
 * mandar queda en `excluidas` con el motivo, en vez de voltear el lote entero.
 */
export function armarDiffGomarket(
  filas: FilaGomarket[],
  vigentes: Record<string, ListingVigente>,
): { diff: FilaDiffGm[]; excluidas: ExcluidaGm[] } {
  const diff: FilaDiffGm[] = []
  const excluidas: ExcluidaGm[] = []

  // Un mismo código cargado dos veces en el gestor (caso real: Bicimoto): vale
  // la fila con costo; si las dos tienen costo y dan precios distintos no se
  // adivina cuál publicar.
  const porSku = new Map<string, FilaGomarket[]>()
  for (const f of filas) if (f.codigo) porSku.set(f.codigo, [...(porSku.get(f.codigo) ?? []), f])
  const elegidas: FilaGomarket[] = []
  const vistos = new Set<string>()
  for (const f of filas) {
    if (!f.codigo) { elegidas.push(f); continue }
    if (vistos.has(f.codigo)) continue
    vistos.add(f.codigo)
    const grupo = porSku.get(f.codigo) as FilaGomarket[]
    const conPvp = grupo.filter(g => g.pvp !== null)
    if (new Set(conPvp.map(g => g.pvp)).size > 1) {
      excluidas.push({ nombre: f.nombre, motivo: 'código repetido en la lista con precios distintos' })
      continue
    }
    elegidas.push(conPvp[0] ?? f)
  }

  for (const f of elegidas) {
    const sku = f.codigo
    const vigente = sku ? vigentes[sku] : undefined
    const actual = positivo(vigente?.price)
    if (f.pvp === null || f.cuota === null) {
      excluidas.push({ nombre: f.nombre, motivo: 'sin costo cargado' })
      continue
    }
    if (!sku || !vigente || actual === null) {
      excluidas.push({ nombre: f.nombre, motivo: 'sin publicación en GOmarket' })
      continue
    }
    const nuevo = f.pvp
    if (Math.abs(nuevo - actual) / actual > MAX_DELTA) {
      excluidas.push({ nombre: f.nombre, motivo: 'cambia más de 50%: GOmarket no lo acepta, se carga desde su admin' })
      continue
    }

    const tachado = positivo(vigente.compareAt)
    const conservaTachado = tachado !== null && tachado > nuevo
    const avisos = tachado !== null && !conservaTachado ? ['el precio tachado deja de mostrarse'] : []
    const linea: LineaPrecioGm = {
      line_reference: String(diff.length + 1),
      sku,
      expected_price: formatearPesos(actual),
      expected_compare_at_price: tachado !== null ? formatearPesos(tachado) : null,
      new_price: formatearPesos(nuevo),
      new_compare_at_price: conservaTachado ? formatearPesos(tachado) : null,
    }
    diff.push({
      sku,
      nombre: f.nombre,
      actual,
      nuevo,
      deltaPct: Math.round(((nuevo - actual) / actual) * 1000) / 10,
      cuota: f.cuota,
      multiploPropio: f.multiploPropio,
      cambia: linea.expected_price !== linea.new_price || linea.expected_compare_at_price !== linea.new_compare_at_price,
      avisos,
      linea,
    })
  }
  return { diff, excluidas }
}

export interface RespuestaPreciosGm {
  result?: string
  code?: string
  request_id?: string
  retryable?: boolean
  lines?: { line_reference?: string; sku?: string; status?: string; [k: string]: unknown }[]
  errors?: { path?: string; code?: string; message?: string; sku?: string; line_reference?: string; [k: string]: unknown }[]
}

const ESTADO: Record<string, string> = {
  would_update: 'Va a cambiar',
  unchanged: 'Sin cambio',
  updated: 'Publicado',
}

const POR_LINEA: Record<string, string> = {
  price_drift: 'Alguien cambió este precio en GOmarket después de leerlo',
  price_delta_exceeded: 'Cambia más de 50%: GOmarket no lo acepta',
  unknown_sku: 'GOmarket no reconoce este código',
  sku_not_listed: 'No está publicado en GOmarket',
  compare_at_price_not_above: 'El precio tachado tiene que ser mayor al precio',
  alias_incomplete: 'Hay que cambiar todos los colores de este producto juntos y al mismo precio',
}

const GENERAL: Record<string, string> = {
  secret_no_configurado: 'Falta configurar la clave de GOmarket en 360.',
  unauthorized: 'GOmarket rechazó la firma del envío.',
  endpoint_disabled: 'GOmarket todavía no habilitó la publicación. La prueba sí funciona.',
  integration_disabled: 'GOmarket todavía no habilitó la publicación. La prueba sí funciona.',
  price_drift: 'Algún precio cambió en GOmarket desde que se leyó. Volvé a probar.',
  price_delta_exceeded: 'Algún precio cambia más de 50%. Destildalo y volvé a probar.',
  batch_conflict: 'Esa referencia ya se usó con otros precios. Volvé a probar para generar una nueva.',
  idempotency_conflict: 'Esa referencia ya se usó con otros precios. Volvé a probar para generar una nueva.',
}

/**
 * Pasa la respuesta de GOmarket a textos para la pantalla. `lineas` son las
 * enviadas, en orden: un error se ubica por sku, por line_reference o por la
 * posición de su path (`lines[3].new_price`).
 */
export function traducirRespuestaPrecios(
  lineas: Pick<LineaPrecioGm, 'sku' | 'line_reference'>[],
  ok: boolean,
  status: number,
  body: RespuestaPreciosGm | null,
): { mensaje: string; porSku: Record<string, { ok: boolean; texto: string }> } {
  const skus = new Set(lineas.map(l => l.sku))
  const porRef = new Map(lineas.map(l => [l.line_reference, l.sku]))
  const ubicar = (x: { sku?: unknown; line_reference?: unknown; path?: unknown }): string | undefined => {
    if (typeof x.sku === 'string' && skus.has(x.sku)) return x.sku
    const ref = x.line_reference != null ? porRef.get(String(x.line_reference)) : undefined
    if (ref) return ref
    const i = typeof x.path === 'string' ? /^lines[[.](\d+)/.exec(x.path)?.[1] : undefined
    return i !== undefined ? lineas[Number(i)]?.sku : undefined
  }
  const porSku: Record<string, { ok: boolean; texto: string }> = {}

  if (ok) {
    for (const l of body?.lines ?? []) {
      const sku = ubicar(l)
      const estado = typeof l.status === 'string' ? l.status : ''
      // Un 200 puede traer líneas observadas: un estado que suena a rechazo no se da por bueno
      if (sku) porSku[sku] = { ok: !/error|invalid|reject|fail|drift|exceed/i.test(estado), texto: ESTADO[estado] ?? (estado || 'Aceptado') }
    }
    return { mensaje: '', porSku }
  }

  const sueltos: string[] = []
  for (const e of body?.errors ?? []) {
    let texto = POR_LINEA[e.code ?? ''] ?? e.message ?? e.code ?? 'dato no aceptado'
    // En price_drift GOmarket informa a cuánto está hoy el producto
    const actual = e.code === 'price_drift' ? Number(e.current_price) : NaN
    if (Number.isFinite(actual) && actual > 0) texto += `: ahora está a $${Math.round(actual).toLocaleString('es-AR')}`
    const sku = ubicar(e)
    if (sku) porSku[sku] = { ok: false, texto: porSku[sku] ? `${porSku[sku].texto}; ${texto}` : texto }
    else sueltos.push(texto)
  }
  const code = body?.code ?? ''
  const n = Object.keys(porSku).length
  const base = GENERAL[code]
    ?? (!code && (status === 0 || status >= 500) ? 'GOmarket no respondió. Probá de nuevo en un momento.'
      : n ? `GOmarket no aceptó ${n === 1 ? '1 producto' : `${n} productos`}. No se cambió ningún precio.`
        : `GOmarket rechazó el envío (${code || `HTTP ${status}`}).`)
  return { mensaje: [base, ...new Set(sueltos)].join(' '), porSku }
}

const URL_PRECIOS = 'https://gocelular.gocuotas.com/api/webhooks/commerce/v1/prices'

export interface ResultadoEnvioPrecios {
  ok: boolean
  status: number
  body: RespuestaPreciosGm | null
}

/** Entre todos los intentos no se pasa de acá: la página corta a los 120 s */
const PRESUPUESTO_MS = 90_000

/**
 * true = no se sabe si el envío llegó a aplicarse (sin respuesta, error del
 * servidor o respuesta ilegible). En un apply NO es un rechazo: pudo publicarse.
 */
export const resultadoDudoso = (r: ResultadoEnvioPrecios): boolean =>
  !r.ok && r.body?.code !== 'secret_no_configurado' && (r.status === 0 || r.status >= 500 || (r.status >= 200 && r.status < 300))

/**
 * Envía el lote. Reintenta solo red caída y 5xx (2 s y 4 s), siempre con el
 * mismo body y la misma referencia: si el primero llegó, el segundo es un
 * replay. Un rechazo (4xx) vuelve tal cual.
 */
export async function enviarPreciosGomarket(
  mode: 'validate' | 'apply',
  batchReference: string,
  lines: LineaPrecioGm[],
): Promise<ResultadoEnvioPrecios> {
  const secret = process.env.GOMARKET_WEBHOOK_SECRET
  if (!secret) return { ok: false, status: 0, body: { code: 'secret_no_configurado' } }

  // Se serializa una sola vez: lo firmado es lo que viaja, byte a byte
  const rawBody = JSON.stringify({ mode, storefront: 'go-market', batch_reference: batchReference, lines })
  const inicio = Date.now()
  let ultimo: ResultadoEnvioPrecios = { ok: false, status: 0, body: null }
  for (let intento = 0; intento < 3; intento++) {
    const queda = PRESUPUESTO_MS - (Date.now() - inicio)
    if (queda < 5_000) break
    const ts = buildTimestamp()
    try {
      const res = await fetch(process.env.GOMARKET_PRICES_URL || URL_PRECIOS, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Commerce-Signature': signWebhook(secret, ts, rawBody),
          'X-Commerce-Timestamp': ts,
          'Idempotency-Key': batchReference,
        },
        body: rawBody,
        signal: AbortSignal.timeout(Math.min(30_000, queda)),
      })
      const body = (await res.json().catch(() => null)) as RespuestaPreciosGm | null
      const aceptado = res.status >= 200 && res.status < 300
      if (aceptado && body) return { ok: true, status: res.status, body }
      ultimo = { ok: false, status: res.status, body }
      // Un 2xx sin cuerpo legible queda dudoso (ver resultadoDudoso), no se repite a ciegas
      if (res.status < 500 || body?.code === 'endpoint_disabled' || body?.code === 'integration_disabled') return ultimo
    } catch (e) {
      console.error(`[precios-gm] intento ${intento + 1} sin respuesta:`, e instanceof Error ? e.name : 'error')
      ultimo = { ok: false, status: 0, body: null }
    }
    if (intento < 2) await new Promise(r => setTimeout(r, 2000 * (intento + 1)))
  }
  return ultimo
}
