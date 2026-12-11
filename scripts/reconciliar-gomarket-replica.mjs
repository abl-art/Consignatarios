// Reconciliación GOmarket: réplica de GOcelular vs base DIRECTA de GOcuotas.
//
// Compara, para el client de GOmarket (7110111), las órdenes vigentes y la
// cantidad y el monto de sus cuotas entre los dos lados. Imprime ambos lados,
// las diferencias y un veredicto OK / DIFERENCIAS.
//
// Correr con (desde la raíz del repo):
//   node --env-file=.env.local scripts/reconciliar-gomarket-replica.mjs
// Exit code: 0 = OK (diferencias 0); 1 = DIFERENCIAS, error o falta config.
// Si hay diferencias chicas puede ser el desfasaje del sync: reintentar a la hora.
//
// SOLO LECTURA: únicamente SELECT, cada lado dentro de una transacción
// READ ONLY (la base rechaza cualquier escritura). No imprime credenciales,
// connection strings ni datos de clientes: solo conteos y montos agregados.
// Ante un error se muestra solo el código de pg (los mensajes pueden traer
// host o usuario).
//
// Conexiones (solo variables de entorno, igual que lib/db-pool.ts):
//   - Réplica GOcelular: GOCELULAR_DB_URL
//   - GOcuotas directa:  PG_GOCUOTAS_HOST, PG_GOCUOTAS_USER, PG_GOCUOTAS_PASS,
//                        PG_GOCUOTAS_DB (puerto 5432, ssl sin verificar cert)
//
// Definición de "orden vigente" y de sus cuotas en cada lado:
//   - Directa (espejo de fetchIncomePorCanalFromGocuotas en lib/actions/finanzas.ts):
//     orders o JOIN installments i ON i.order_id = o.id, con
//     o.delivered_at IS NOT NULL AND o.discarded_at IS NULL; monto =
//     SUM(i.amount_in_cents). La base directa es TODA la plataforma: cada
//     query filtra por el client explícito (o.client_id = 7110111).
//   - Réplica (espejo de las queries de cuotas de lib/gocelular.ts y
//     lib/actions/finanzas.ts): gocuotas_orders o JOIN gocuotas_installments i
//     ON o.order_id::text = i.order_id::text, con o.order_delivered_at IS NOT NULL
//     AND o.order_discarded_at IS NULL y o.client_id::text = '7110111';
//     monto = SUM(i.installment_amount).
//   - En ambos lados se cuentan TODAS las cuotas de las órdenes vigentes, sin
//     filtrar cuotas descartadas (la query de income tampoco las filtra en su base).
//
// Asimetrías que el código no permite confirmar:
//   - Unidad del monto: amount_in_cents de la directa está en centavos (la
//     query de income divide por 100). installment_amount de la réplica se
//     asume en PESOS (PD/DPD/Vintage lo suman como pesos y no le aplican la
//     regla de centavos de total_order_amount). Si la réplica trajera
//     centavos, el monto daría ×100 y el veredicto lo marcaría.
//   - Que gocuotas_orders.order_delivered_at / order_discarded_at sean copia
//     fiel de orders.delivered_at / discarded_at se asume por el nombre; no hay
//     código del sync en este repo que lo muestre.

import pg from 'pg'

const CLIENT_ID_GOMARKET = '7110111'
const TIMEOUT_MS = 55_000

function faltantes(nombres) {
  return nombres.filter((n) => !process.env[n])
}

function configReplica() {
  return {
    connectionString: process.env.GOCELULAR_DB_URL,
    connectionTimeoutMillis: 10_000,
  }
}

function configDirecta() {
  return {
    host: process.env.PG_GOCUOTAS_HOST,
    port: 5432,
    user: process.env.PG_GOCUOTAS_USER,
    password: process.env.PG_GOCUOTAS_PASS,
    database: process.env.PG_GOCUOTAS_DB,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: TIMEOUT_MS,
  }
}

// Corre las queries de un lado dentro de una transacción READ ONLY.
// `previas` son SET LOCAL de configuración (no escriben datos).
async function leer(config, previas, queries) {
  const client = new pg.Client(config)
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    await client.query(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`)
    for (const sql of previas) await client.query(sql)
    const resultados = []
    for (const { sql, params } of queries) {
      const { rows } = await client.query(sql, params)
      resultados.push(rows[0])
    }
    await client.query('ROLLBACK')
    return resultados
  } finally {
    await client.end().catch(() => {})
  }
}

async function leerReplica() {
  const [ordenes, cuotas] = await leer(configReplica(), [], [
    {
      sql: `SELECT COUNT(*)::text AS n
            FROM gocuotas_orders o
            WHERE o.client_id::text = $1
              AND o.order_delivered_at IS NOT NULL
              AND o.order_discarded_at IS NULL`,
      params: [CLIENT_ID_GOMARKET],
    },
    {
      sql: `SELECT COUNT(*)::text AS n,
                   ROUND(COALESCE(SUM(i.installment_amount), 0) * 100)::bigint::text AS centavos
            FROM gocuotas_installments i
            JOIN gocuotas_orders o ON o.order_id::text = i.order_id::text
            WHERE o.client_id::text = $1
              AND o.order_delivered_at IS NOT NULL
              AND o.order_discarded_at IS NULL`,
      params: [CLIENT_ID_GOMARKET],
    },
  ])
  return { ordenes: BigInt(ordenes.n), cuotas: BigInt(cuotas.n), centavos: BigInt(cuotas.centavos) }
}

async function leerDirecta() {
  const id = Number(CLIENT_ID_GOMARKET)
  // Mismo truco que la query de income: sin esto el planner puede elegir seq
  // scan de installments (toda la plataforma) en vez del índice por order_id.
  const [ordenes, cuotas] = await leer(configDirecta(), ['SET LOCAL enable_seqscan = off'], [
    {
      sql: `SELECT COUNT(*)::text AS n
            FROM orders o
            WHERE o.client_id = $1
              AND o.delivered_at IS NOT NULL
              AND o.discarded_at IS NULL`,
      params: [id],
    },
    {
      sql: `SELECT COUNT(*)::text AS n,
                   COALESCE(SUM(i.amount_in_cents), 0)::bigint::text AS centavos
            FROM installments i
            JOIN orders o ON o.id = i.order_id
            WHERE o.client_id = $1
              AND o.delivered_at IS NOT NULL
              AND o.discarded_at IS NULL`,
      params: [id],
    },
  ])
  return { ordenes: BigInt(ordenes.n), cuotas: BigInt(cuotas.n), centavos: BigInt(cuotas.centavos) }
}

const fmtN = (n) => Number(n).toLocaleString('es-AR')
const fmtPesos = (centavos) =>
  '$' + (Number(centavos) / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDif = (n, fmt) => (n > 0n ? '+' : n < 0n ? '-' : '') + fmt(n < 0n ? -n : n)

async function main() {
  const faltan = faltantes(['GOCELULAR_DB_URL', 'PG_GOCUOTAS_HOST', 'PG_GOCUOTAS_USER', 'PG_GOCUOTAS_PASS', 'PG_GOCUOTAS_DB'])
  if (faltan.length > 0) {
    console.error(`Faltan variables de entorno: ${faltan.join(', ')}`)
    console.error('Correr con: node --env-file=.env.local scripts/reconciliar-gomarket-replica.mjs')
    process.exit(1)
  }

  console.log(`Reconciliación GOmarket (client ${CLIENT_ID_GOMARKET}) — ${new Date().toISOString()}`)

  let replica, directa
  try {
    ;[replica, directa] = await Promise.all([
      leerReplica().catch((e) => { e.lado = 'réplica'; throw e }),
      leerDirecta().catch((e) => { e.lado = 'GOcuotas directa'; throw e }),
    ])
  } catch (e) {
    console.error(`ERROR leyendo ${e.lado ?? 'una de las bases'} (código pg: ${e.code ?? 'sin código'})`)
    process.exit(1)
  }

  const filas = [
    ['Órdenes vigentes', replica.ordenes, directa.ordenes, fmtN],
    ['Cuotas', replica.cuotas, directa.cuotas, fmtN],
    ['Monto cuotas', replica.centavos, directa.centavos, fmtPesos],
  ]

  console.log('')
  console.log(['Concepto'.padEnd(18), 'Réplica'.padStart(20), 'GOcuotas directa'.padStart(20), 'Diferencia'.padStart(20)].join(''))
  let hayDiferencias = false
  for (const [concepto, r, d, fmt] of filas) {
    const dif = r - d
    if (dif !== 0n) hayDiferencias = true
    console.log([concepto.padEnd(18), fmt(r).padStart(20), fmt(d).padStart(20), fmtDif(dif, fmt).padStart(20)].join(''))
  }
  console.log('(diferencia = réplica − directa)')
  console.log('')

  if (hayDiferencias) {
    console.log('Veredicto: DIFERENCIAS')
    process.exit(1)
  }
  console.log('Veredicto: OK')
  process.exit(0)
}

main()
