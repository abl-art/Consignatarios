// Segmentación de clientes A1–D4 del ecosistema GO (doc "Estructura de Crédito").
//
// FUENTE (desde nov 2026, decisión de Emiliano 14/11): el segmento OFICIAL es
// el segment_code que GOscore publica en go_credit_scores (base GOcuotas
// directa, última evaluación por usuario). Para los clientes sin evaluación
// con segmento (usuarios viejos sin re-score) se usa el CÁLCULO PROPIO como
// respaldo; la columna fuente ('gocuotas' | 'calculado') distingue ambos.
//
// El cálculo propio: Letra = límite general medido en tickets promedio:
// A >4.8 · B 2–4.8 · C 1–2 · D <1. Número = antigüedad desde la activación
// (primera orden BNPL entregada en GO, EXCLUYENDO las órdenes de la plataforma
// GOcelular — regla de Emiliano 21/9: si el celular fue su primera compra del
// ecosistema, es un "4", ahí empieza su historial): 1 = +12 meses · 2 = 4–12 ·
// 3 = <4 · 4 = sin historial previo. OJO: el número oficial de GOscore cuenta
// TODAS las órdenes entregadas (incluida la compra GOcelular) — verificado
// 14/11 con muestra estratificada (92–99% de ajuste por bucket).
// Ticket promedio = $ ventas GOcuotas BNPL últimos 30 días / Q ventas,
// excluyendo las operaciones de GOcelular (clientes propios).
//
// La réplica de GOcelular es solo lectura, así que las tablas derivadas
// (segmentos_clientes + resumen segmentos_mix) viven en el Supabase propio,
// como control_stock_cortes. Las recalcula a diario /api/cron/sync-segmentos
// leyendo el universo de compradores de la réplica y límites/activación de
// Databricks. El filtro por segmento en PD/DPD/Vintage inyecta los user_ids
// del segmento (whitelisted) en las queries de la réplica.

import { getPool, getGocuotasPool, getSupabasePool } from '@/lib/db-pool'
import { databricksQuery, dbNum } from '@/lib/databricks'
import { CLIENT_IDS_PROPIOS, CLIENT_IDS_NUESTROS } from '@/lib/client-ids'
import { unstable_cache } from 'next/cache'
import { fetchUsuariosGomarket, usuariosNuevos } from '@/lib/gomarket-usuarios'
import { sqlDiaAr } from '@/lib/fecha-ar'

const BATCH_DATABRICKS = 5000
const BATCH_UPSERT = 1000
const BATCH_GOCUOTAS = 10000

export const SEGMENTOS = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3', 'D4'] as const

export interface ResultadoSync {
  usuarios: number
  conSegmento: number
  /** Con segment_code oficial de GOscore (go_credit_scores) */
  oficiales: number
  sinLimite: number
  ticketPromedio: number
  segundos: number
}

/**
 * Valida un segment_code oficial de go_credit_scores. GOscore publica los
 * mismos 16 códigos A1–D4 (desde nov 2026); cualquier otra cosa (null, vacío,
 * un código futuro desconocido) se descarta y el cliente cae al cálculo propio.
 */
export function parseSegmentoOficial(code: unknown): { segmento: string; letra: string; numero: number } | null {
  if (typeof code !== 'string') return null
  const c = code.trim().toUpperCase()
  if (!/^[A-D][1-4]$/.test(c)) return null
  return { segmento: c, letra: c[0], numero: Number(c[1]) }
}

// Última evaluación de GOscore por usuario (go_credit_scores de la base
// GOcuotas directa): el segmento OFICIAL. Tira si la base no está disponible
// (p. ej. la ventana del backup matinal) — mejor abortar el sync y conservar
// la tabla de ayer que degradar 26k clientes al cálculo propio por un día.
async function fetchSegmentosOficiales(userIds: string[]): Promise<Map<string, string>> {
  const pool = getGocuotasPool()
  if (!pool) throw new Error('Falta PG_GOCUOTAS_* para leer go_credit_scores')
  const map = new Map<string, string>()
  for (let i = 0; i < userIds.length; i += BATCH_GOCUOTAS) {
    const batch = userIds.slice(i, i + BATCH_GOCUOTAS)
    const res = await pool.query<{ user_id: string; segment_code: string | null }>(
      `SELECT DISTINCT ON (user_id) user_id::text AS user_id, segment_code
       FROM go_credit_scores
       WHERE user_id = ANY($1::bigint[]) AND segment_code IS NOT NULL
       ORDER BY user_id, updated_at DESC`,
      [batch]
    )
    for (const r of res.rows) {
      const oficial = parseSegmentoOficial(r.segment_code)
      if (oficial) map.set(r.user_id, oficial.segmento)
    }
  }
  return map
}

function calcularLetra(limite: number, ticketPromedio: number): string {
  const tp = limite / ticketPromedio
  if (tp > 4.8) return 'A'
  if (tp >= 2) return 'B'
  if (tp >= 1) return 'C'
  return 'D'
}

export interface CompradorCanal {
  user_id: string
  compro_propia: boolean
  compro_terceros: boolean
  compro_gomarket?: boolean
}

export type CanalMix = 'propia' | 'terceros' | 'gomarket' | 'total'
/** Clientes de un segmento por canal. `total` cuenta a cada cliente una vez. */
export type ConteoCanales = Record<CanalMix, number>

export interface ConteoMix extends ConteoCanales {
  /** De esos clientes, cuántos tienen el segmento tomado de GOcuotas (GOscore);
   *  el resto es nuestro cálculo propio. En S/D nadie tiene segmento: queda en 0. */
  deGocuotas: ConteoCanales
}

const ceros = (): ConteoCanales => ({ propia: 0, terceros: 0, gomarket: 0, total: 0 })

// Agrupa compradores por segmento y canal. Un cliente que compró en más de un
// canal cuenta en cada uno; en total, una sola vez. Sin segmento → 'S/D'.
// `oficiales` = user_ids cuyo segmento viene de GOcuotas (fuente 'gocuotas').
export function armarMixSegmentos(
  compradores: CompradorCanal[],
  segmentoPorUser: Map<string, string | null>,
  oficiales: ReadonlySet<string> = new Set(),
): Map<string, ConteoMix> {
  const mix = new Map<string, ConteoMix>()
  for (const u of compradores) {
    const segmento = segmentoPorUser.get(u.user_id) ?? null
    const seg = segmento ?? 'S/D'
    const m = mix.get(seg) ?? { ...ceros(), deGocuotas: ceros() }
    const oficial = segmento !== null && oficiales.has(u.user_id)
    const sumar = (canal: CanalMix) => {
      m[canal]++
      if (oficial) m.deGocuotas[canal]++
    }
    if (u.compro_propia) sumar('propia')
    if (u.compro_terceros) sumar('terceros')
    if (u.compro_gomarket) sumar('gomarket')
    sumar('total')
    mix.set(seg, m)
  }
  return mix
}

function calcularNumero(primeraOrden: string | null): number {
  if (!primeraOrden) return 4
  const meses = (Date.now() - new Date(primeraOrden).getTime()) / (1000 * 60 * 60 * 24 * 30.44)
  if (meses > 12) return 1
  if (meses >= 4) return 2
  return 3
}

export async function sincronizarSegmentos(): Promise<ResultadoSync> {
  const inicio = Date.now()
  const replica = getPool()
  const propia = getSupabasePool()
  if (!replica) throw new Error('Falta GOCELULAR_DB_URL')
  if (!propia) throw new Error('Falta SUPABASE_DB_URL')

  const db = await propia.connect()
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS segmentos_clientes (
        user_id text PRIMARY KEY,
        segmento text,
        letra text,
        numero int,
        limite numeric,
        limite_en_tickets numeric,
        antiguedad_meses numeric,
        limit_system text,
        ticket_promedio numeric,
        calculado_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await db.query(`CREATE INDEX IF NOT EXISTS segmentos_clientes_segmento_idx ON segmentos_clientes (segmento)`)
    // 'gocuotas' = segment_code oficial de GOscore; 'calculado' = respaldo propio
    await db.query(`ALTER TABLE segmentos_clientes ADD COLUMN IF NOT EXISTS fuente text`)
    await db.query(`
      CREATE TABLE IF NOT EXISTS segmentos_mix (
        segmento text PRIMARY KEY,
        propia int NOT NULL,
        terceros int NOT NULL,
        total int NOT NULL,
        actualizado_at timestamptz NOT NULL DEFAULT now()
      )
    `)

    // Universo + canal por comprador, desde la réplica (solo lectura)
    const propiosSql = CLIENT_IDS_PROPIOS.map(id => `'${id}'`).join(',')
    const nuestrosSql = CLIENT_IDS_NUESTROS.map(id => `'${id}'`).join(',')
    const resUsuarios = await replica.query<{ user_id: string; compro_propia: boolean; compro_terceros: boolean }>(`
      SELECT user_id::text AS user_id,
        BOOL_OR(client_id::text IN (${propiosSql})) AS compro_propia,
        BOOL_OR(client_id::text NOT IN (${nuestrosSql})) AS compro_terceros
      FROM gocuotas_orders
      WHERE user_id IS NOT NULL AND order_delivered_at IS NOT NULL AND order_discarded_at IS NULL
      GROUP BY 1
    `)
    const usuarios = resUsuarios.rows.filter(r => /^\d+$/.test(r.user_id))
    // Compradores de GOmarket: la réplica no trae su user_id (commerce_orders),
    // sale de la base de GOcuotas. Se les calcula segmento igual que al resto,
    // pero NO entran al mix propia/terceros de más abajo (sigue con `usuarios`).
    const paresGomarket = await fetchUsuariosGomarket()
    const userIds = [...usuarios.map(r => r.user_id), ...usuariosNuevos(paresGomarket, usuarios.map(r => r.user_id))]

    // Segmento OFICIAL de GOscore donde exista (go_credit_scores). Se consulta
    // antes de escribir nada: si la base de GOcuotas no responde, el sync
    // aborta entero y queda la tabla de ayer.
    const oficiales = await fetchSegmentosOficiales(userIds)

    // Órdenes de la plataforma GOcelular por usuario: se excluyen al calcular
    // la activación, así la antigüedad mide solo el historial BNPL previo/ajeno
    const resOrdenes = await replica.query<{ user_id: string; order_id: string }>(
      `SELECT user_id::text AS user_id, order_id::text AS order_id FROM gocuotas_orders WHERE user_id IS NOT NULL`
    )
    const ordenesPlataforma = new Map<string, string[]>()
    for (const r of resOrdenes.rows) {
      if (!/^\d+$/.test(r.order_id)) continue
      const arr = ordenesPlataforma.get(r.user_id) ?? []
      arr.push(r.order_id)
      ordenesPlataforma.set(r.user_id, arr)
    }
    // Las compras en GOmarket también son nuestras: tampoco cuentan como antigüedad
    for (const p of paresGomarket) {
      const arr = ordenesPlataforma.get(p.user_id) ?? []
      arr.push(p.order_id)
      ordenesPlataforma.set(p.user_id, arr)
    }

    // Ticket promedio global (30 días, BNPL, sin operaciones GOcelular)
    const tpRows = await databricksQuery(`
      SELECT SUM(go_cuotas_order_amount) / COUNT(*) AS tp
      FROM prd.gold_dw.fact_go_cuotas_orders
      WHERE delivered_at >= DATEADD(DAY, -30, CURRENT_DATE())
        AND discarded_at IS NULL
        AND user_commerce_id NOT IN (${propiosSql})
    `)
    const ticketPromedio = dbNum(tpRows[0]?.tp)
    if (ticketPromedio <= 0) throw new Error('Ticket promedio inválido')

    const segmentoPorUser = new Map<string, string | null>()
    const escritos = new Set<string>()
    let conSegmento = 0
    let sinLimite = 0

    for (let i = 0; i < userIds.length; i += BATCH_DATABRICKS) {
      const batch = userIds.slice(i, i + BATCH_DATABRICKS)
      const inList = batch.join(',')
      const ordenesExcluidas = batch.flatMap(id => ordenesPlataforma.get(id) ?? [])
      const notInOrdenes = ordenesExcluidas.length > 0
        ? `AND go_cuotas_order_id NOT IN (${ordenesExcluidas.map(o => `'${o}'`).join(',')})`
        : ''
      const rows = await databricksQuery(`
        WITH camp AS (
          SELECT user_customer_id,
                 go_cuotas_provider_campaign_max_loan_amount AS limite,
                 go_cuotas_provider_campaign_limit_system AS sistema,
                 ROW_NUMBER() OVER (PARTITION BY user_customer_id ORDER BY valid_at DESC) AS rn
          FROM prd.gold_dw.fact_go_cuotas_provider_campaigns
          WHERE user_customer_id IN (${inList})
        ),
        act AS (
          SELECT user_customer_id, MIN(delivered_at) AS primera_orden
          FROM prd.gold_dw.fact_go_cuotas_orders
          WHERE user_customer_id IN (${inList})
            AND delivered_at IS NOT NULL AND discarded_at IS NULL
            ${notInOrdenes}
          GROUP BY user_customer_id
        )
        SELECT COALESCE(c.user_customer_id, a.user_customer_id) AS user_id,
               c.limite, c.sistema, a.primera_orden
        FROM (SELECT * FROM camp WHERE rn = 1) c
        FULL OUTER JOIN act a ON a.user_customer_id = c.user_customer_id
      `)

      const valores: (string | number | null)[][] = []
      for (const r of rows) {
        const userId = r.user_id
        if (!userId) continue
        escritos.add(userId)
        const antiguedad = r.primera_orden
          ? Math.round(((Date.now() - new Date(r.primera_orden).getTime()) / (1000 * 60 * 60 * 24 * 30.44)) * 10) / 10
          : null
        const limite = r.limite == null ? null : dbNum(r.limite)
        const limiteEnTickets = limite == null ? null : Math.round((limite / ticketPromedio) * 100) / 100

        // Segmento oficial de GOscore si existe; si no, el cálculo propio
        // (regla 21/9: la antigüedad excluye las compras GOcelular).
        const oficial = oficiales.get(userId) ?? null
        if (oficial) {
          conSegmento++
          segmentoPorUser.set(userId, oficial)
          valores.push([userId, oficial, oficial[0], Number(oficial[1]), limite == null ? null : Math.round(limite), limiteEnTickets, antiguedad, r.sistema, ticketPromedio, 'gocuotas'])
        } else if (limite == null) {
          sinLimite++
          segmentoPorUser.set(userId, null)
          valores.push([userId, null, null, calcularNumero(r.primera_orden), null, null, antiguedad, r.sistema, ticketPromedio, 'calculado'])
        } else {
          const numero = calcularNumero(r.primera_orden)
          const letra = calcularLetra(limite, ticketPromedio)
          const segmento = `${letra}${numero}`
          conSegmento++
          segmentoPorUser.set(userId, segmento)
          valores.push([
            userId,
            segmento,
            letra,
            numero,
            Math.round(limite),
            limiteEnTickets,
            antiguedad,
            r.sistema,
            ticketPromedio,
            'calculado',
          ])
        }
      }

      for (let j = 0; j < valores.length; j += BATCH_UPSERT) {
        const chunk = valores.slice(j, j + BATCH_UPSERT)
        const params: (string | number | null)[] = []
        const placeholders = chunk
          .map((v, k) => {
            params.push(...v)
            const base = k * 10
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, now())`
          })
          .join(',')
        await db.query(
          `INSERT INTO segmentos_clientes
             (user_id, segmento, letra, numero, limite, limite_en_tickets, antiguedad_meses, limit_system, ticket_promedio, fuente, calculado_at)
           VALUES ${placeholders}
           ON CONFLICT (user_id) DO UPDATE SET
             segmento = EXCLUDED.segmento,
             letra = EXCLUDED.letra,
             numero = EXCLUDED.numero,
             limite = EXCLUDED.limite,
             limite_en_tickets = EXCLUDED.limite_en_tickets,
             antiguedad_meses = EXCLUDED.antiguedad_meses,
             limit_system = EXCLUDED.limit_system,
             ticket_promedio = EXCLUDED.ticket_promedio,
             fuente = EXCLUDED.fuente,
             calculado_at = now()`,
          params
        )
      }
    }

    // Compradores con segmento oficial que Databricks no devolvió (sin campaña
    // ni órdenes visibles ahí): igual se guardan, con el segmento de GOscore.
    const soloOficiales = userIds.filter(id => !escritos.has(id) && oficiales.has(id))
    for (let j = 0; j < soloOficiales.length; j += BATCH_UPSERT) {
      const chunk = soloOficiales.slice(j, j + BATCH_UPSERT)
      const params: (string | number | null)[] = []
      const placeholders = chunk
        .map((id, k) => {
          const seg = oficiales.get(id)!
          conSegmento++
          segmentoPorUser.set(id, seg)
          params.push(id, seg, seg[0], Number(seg[1]), ticketPromedio)
          const base = k * 5
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, 'gocuotas', now())`
        })
        .join(',')
      await db.query(
        `INSERT INTO segmentos_clientes (user_id, segmento, letra, numero, ticket_promedio, fuente, calculado_at)
         VALUES ${placeholders}
         ON CONFLICT (user_id) DO UPDATE SET
           segmento = EXCLUDED.segmento,
           letra = EXCLUDED.letra,
           numero = EXCLUDED.numero,
           ticket_promedio = EXCLUDED.ticket_promedio,
           fuente = EXCLUDED.fuente,
           calculado_at = now()`,
        params
      )
    }

    // Resumen por segmento y canal. El Dashboard360 ya no lo lee (calcula el
    // mix al vuelo, con GOmarket y la fuente); queda como foto diaria.
    const mix = armarMixSegmentos(usuarios, segmentoPorUser)
    await db.query('BEGIN')
    try {
      await db.query('DELETE FROM segmentos_mix')
      for (const [seg, m] of mix) {
        await db.query(
          `INSERT INTO segmentos_mix (segmento, propia, terceros, total, actualizado_at) VALUES ($1, $2, $3, $4, now())`,
          [seg, m.propia, m.terceros, m.total]
        )
      }
      await db.query('COMMIT')
    } catch (e) {
      await db.query('ROLLBACK')
      throw e
    }

    return {
      usuarios: userIds.length,
      conSegmento,
      oficiales: oficiales.size,
      sinLimite,
      ticketPromedio: Math.round(ticketPromedio),
      segundos: Math.round((Date.now() - inicio) / 1000),
    }
  } finally {
    db.release()
  }
}

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

export interface MixSegmento extends ConteoMix {
  segmento: string // 'A1'..'D4' o 'S/D' (sin límite conocido)
}

export interface MixSegmentos {
  filas: MixSegmento[]
  totalPropia: number
  totalTerceros: number
  totalGomarket: number
  totalClientes: number
  actualizadoAt: string | null
  /** false si no se pudo leer la base de GOcuotas: GOmarket sale en cero */
  gomarketDisponible: boolean
}

export const MIX_VACIO: MixSegmentos = {
  filas: [], totalPropia: 0, totalTerceros: 0, totalGomarket: 0, totalClientes: 0, actualizadoAt: null, gomarketDisponible: true,
}

// Ordena las filas del mix alfabéticamente con S/D al final
export function ordenarFilasMix<T extends { segmento: string }>(filas: T[]): T[] {
  return [...filas].sort((a, b) => (a.segmento === 'S/D' ? 1 : b.segmento === 'S/D' ? -1 : a.segmento.localeCompare(b.segmento)))
}

export interface FiltroMixSegmentos {
  desde?: string // YYYY-MM-DD, viene junto con hasta
  hasta?: string
  clientId?: string // client_id de un merchant tercero
  storeId?: string // gocuotas store_id (orders.store_id en la réplica)
}

/**
 * Cláusulas WHERE extra + params posicionales para el universo de compradores
 * del mix filtrado (fechas de compra, merchant tercero y/o store). Devuelve
 * null si no hay ningún filtro o si alguno viene inválido: fechas malformadas
 * o incoherentes, ids no numéricos, o un clientId propio (el filtro por
 * merchant es solo para terceros).
 */
export function condicionesMixSegmentos(f: FiltroMixSegmentos): { where: string; params: string[] } | null {
  const condiciones: string[] = []
  const params: string[] = []
  if (f.desde || f.hasta) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.desde ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(f.hasta ?? '') || f.desde! > f.hasta!) return null
    params.push(f.desde!, f.hasta!)
    condiciones.push(`${sqlDiaAr('order_delivered_at')} BETWEEN $1::date AND $2::date`)
  }
  if (f.clientId) {
    if (!/^\d+$/.test(f.clientId) || (CLIENT_IDS_NUESTROS as readonly string[]).includes(f.clientId)) return null
    params.push(f.clientId)
    condiciones.push(`client_id::text = $${params.length}`)
  }
  if (f.storeId) {
    if (!/^\d+$/.test(f.storeId)) return null
    params.push(f.storeId)
    condiciones.push(`store_id::text = $${params.length}`)
  }
  if (condiciones.length === 0) return null
  return { where: condiciones.join(' AND '), params }
}

/** Une los compradores de la réplica (GOcelular y terceros) con los de GOmarket. */
export function unirCompradores(replica: CompradorCanal[], usuariosGomarket: Iterable<string>): CompradorCanal[] {
  const porUser = new Map(replica.map(u => [u.user_id, { ...u, compro_gomarket: false }]))
  for (const id of usuariosGomarket) {
    const u = porUser.get(id)
    if (u) u.compro_gomarket = true
    else porUser.set(id, { user_id: id, compro_propia: false, compro_terceros: false, compro_gomarket: true })
  }
  return [...porUser.values()]
}

/**
 * Mix de segmentos de los compradores con al menos una orden entregada (no
 * descartada). `filtro` null = todos; si no, los que cumplan rango de fechas
 * de compra (día argentino), merchant tercero y/o store. El segmento es el
 * ACTUAL de segmentos_clientes (el sync diario lo recalcula), no el del
 * momento de la compra; quien compró después del último sync cae en S/D.
 * GOmarket: sus compradores salen de la base de GOcuotas (copia nocturna, sin
 * las compras de hoy) y no entran con filtro de merchant/store, que es de terceros.
 */
async function calcularMixSegmentos(filtro: FiltroMixSegmentos | null): Promise<MixSegmentos> {
  const extra = filtro ? condicionesMixSegmentos(filtro) : null
  if (filtro && !extra) return MIX_VACIO
  const replica = getPool()
  const propia = getSupabasePool()
  if (!replica || !propia) return MIX_VACIO

  const propiosSql = CLIENT_IDS_PROPIOS.map(id => `'${id}'`).join(',')
  const nuestrosSql = CLIENT_IDS_NUESTROS.map(id => `'${id}'`).join(',')
  const resUsuarios = await replica.query<{ user_id: string; compro_propia: boolean; compro_terceros: boolean }>(
    `SELECT user_id::text AS user_id,
       BOOL_OR(client_id::text IN (${propiosSql})) AS compro_propia,
       BOOL_OR(client_id::text NOT IN (${nuestrosSql})) AS compro_terceros
     FROM gocuotas_orders
     WHERE user_id IS NOT NULL AND order_delivered_at IS NOT NULL AND order_discarded_at IS NULL
       ${extra ? `AND ${extra.where}` : ''}
     GROUP BY 1`,
    extra?.params ?? []
  )

  let usuariosGomarket: string[] = []
  let gomarketDisponible = true
  if (!filtro?.clientId && !filtro?.storeId) {
    try {
      const pares = await fetchUsuariosGomarket()
      const enRango = filtro?.desde ? pares.filter(p => p.dia >= filtro.desde! && p.dia <= filtro.hasta!) : pares
      usuariosGomarket = enRango.map(p => p.user_id)
    } catch (e) {
      console.error('mix segmentos, GOmarket:', e instanceof Error ? e.message : e)
      gomarketDisponible = false
    }
  }

  const usuarios = unirCompradores(resUsuarios.rows.filter(r => /^\d+$/.test(r.user_id)), usuariosGomarket)
  if (usuarios.length === 0) return { ...MIX_VACIO, gomarketDisponible }

  const resSeg = await propia.query<{ user_id: string; segmento: string | null; fuente: string | null; calculado_at: string }>(
    `SELECT user_id, segmento, fuente, calculado_at::text AS calculado_at FROM segmentos_clientes
     ${filtro ? 'WHERE user_id = ANY($1::text[])' : ''}`,
    filtro ? [usuarios.map(u => u.user_id)] : []
  )
  const segmentoPorUser = new Map(resSeg.rows.map(r => [r.user_id, r.segmento]))
  const oficiales = new Set(resSeg.rows.filter(r => r.fuente === 'gocuotas').map(r => r.user_id))
  const actualizadoAt = resSeg.rows.reduce<string | null>((max, r) => (max === null || r.calculado_at > max ? r.calculado_at : max), null)

  const mix = armarMixSegmentos(usuarios, segmentoPorUser, oficiales)
  const filas = ordenarFilasMix([...mix.entries()].map(([segmento, m]) => ({ segmento, ...m })))
  const total = (canal: CanalMix) => filas.reduce((s, f) => s + f[canal], 0)
  return {
    filas,
    totalPropia: total('propia'),
    totalTerceros: total('terceros'),
    totalGomarket: total('gomarket'),
    totalClientes: total('total'),
    actualizadoAt,
    gomarketDisponible,
  }
}

/** Mix sin filtros (tarjeta del Dashboard 360), cache 1 h: los segmentos cambian una vez por día. */
export const fetchMixSegmentos = unstable_cache(() => calcularMixSegmentos(null), ['segmentos', 'mix-v2'], { revalidate: 3600 })

export async function fetchMixSegmentosFiltrado(filtro: FiltroMixSegmentos): Promise<MixSegmentos> {
  return calcularMixSegmentos(filtro)
}

/**
 * User ids (whitelisted /^\d+$/) que matchean letra y/o número de segmento,
 * para inyectar en las queries de la réplica. Se puede filtrar solo por letra
 * ("todos los A"), solo por número ("todos los 1") o por ambos (A1).
 * Sin filtros válidos o tabla vacía → [].
 */
export async function fetchSegmentoUserIds(letra?: string, numero?: string): Promise<string[]> {
  const letraOk = letra && /^[A-D]$/.test(letra) ? letra : undefined
  const numeroOk = numero && /^[1-4]$/.test(numero) ? Number(numero) : undefined
  if (!letraOk && numeroOk === undefined) return []
  const pool = getSupabasePool()
  if (!pool) return []

  const condiciones: string[] = []
  const params: (string | number)[] = []
  if (letraOk) {
    params.push(letraOk)
    condiciones.push(`letra = $${params.length}`)
  }
  if (numeroOk !== undefined) {
    params.push(numeroOk)
    condiciones.push(`numero = $${params.length}`)
  }
  const res = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM segmentos_clientes WHERE ${condiciones.join(' AND ')}`,
    params
  )
  return res.rows.map(r => r.user_id).filter(id => /^\d+$/.test(id))
}
