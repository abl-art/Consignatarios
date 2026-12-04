'use server'

// Control de ingreso de ASN por LINK UNICO (provisorio): el deposito de
// Andreani usa siempre el mismo link (/share/asn?token=<unico>, token en
// flujo_config 'share_asn_token'). La pagina lista las ASN con celulares
// pendientes de control; dentro de cada una se tildan los IMEIs al escanear.
// La marca del control vive en la pestaña ASN de /compras/envios, y el aviso
// de diferencias a GOcelular es SIEMPRE manual (decisiones de Emiliano 26/11).

import { createHash, randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { getPool } from '@/lib/db-pool'
import { createAdminClient } from '@/lib/supabase/admin'
import { compararLectura, normalizarScan, textoNovedadDiferencias, mergeEscaneos, esImeiPlausible, armarCambios, aplicarCambios, textoAvisoCambio, MAX_ESCANEOS, type ResultadoControl, type CambioAsn } from '@/lib/asn-control'
import { enviarNovedadGocelular } from '@/lib/actions/novedades'
import { enviarMail } from '@/lib/mailer'
import { crearTareaBacklog } from '@/lib/actions/backlog-operaciones'

export interface ControlAsn {
  id: number
  asn_id: string
  asn_transaccion: string
  estado: string
  leidos: string[]
  sobrantes: string[]
  nota: string | null
  finalizado_at: string | null
  novedad_enviada_at: string | null
  /** Canje "equipo cambiado" aplicado (null = sin canje) */
  cambios: CambioAsn[] | null
  /** Cuándo se le avisó a Yami el equipo cambiado (null = sin avisar) */
  aviso_cambio_at: string | null
}

// --- Token unico -----------------------------------------------------------

async function tokenUnico(): Promise<string> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', 'share_asn_token').maybeSingle()
  if (data?.value) return data.value as string
  const token = randomUUID()
  await supabase.from('flujo_config').upsert({ key: 'share_asn_token', value: token })
  return token
}

async function tokenValido(token: string | undefined): Promise<boolean> {
  if (!token || token.length < 20) return false
  return token === (await tokenUnico())
}

/** Link completo para mandarle a Andreani (lo usa el boton Copiar de la pestaña ASN). */
export async function getShareAsnToken(): Promise<string> {
  return tokenUnico()
}

// --- Mail de aviso al cierre de cada control -------------------------------

const RE_MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Destinatarios (separados por coma) del mail que se manda al cerrarse un control. */
export async function getMailsControlAsn(): Promise<string> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', 'asn_control_mails').maybeSingle()
  return (data?.value as string) ?? ''
}

export async function setMailsControlAsn(mails: string): Promise<{ ok?: true; error?: string }> {
  const lista = mails.split(',').map(m => m.trim().toLowerCase()).filter(Boolean)
  if (lista.some(m => !RE_MAIL.test(m))) return { error: 'Hay un mail con formato inválido' }
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('flujo_config')
    .upsert({ key: 'asn_control_mails', value: lista.join(', '), updated_at: new Date().toISOString() })
  if (error) return { error: error.message }
  revalidatePath('/compras/envios')
  return { ok: true }
}

// Best-effort: el cierre del control nunca falla por el mail (se loguea).
// Lleva adjunto un Excel con todos los IMEIs tomados y, en el cuerpo, el
// resumen por modelo con fecha y hora del cierre (pedido de Emiliano 26/11).
async function mailarCierreControl(asnId: string, transaccion: string, r: ResultadoControl, nota: string | null, cambios: CambioAsn[] | null = null): Promise<void> {
  const para = await getMailsControlAsn()
  if (!para) return

  // Modelo por IMEI (para el resumen por modelo y el Excel)
  const pool = getPool()
  const modeloPor = new Map<string, string>()
  if (pool) {
    const { rows } = await pool.query<{ imei: string; modelo: string }>(
      `SELECT ii.imei, COALESCE(dm.name, ii.resolved_sku, ii.model_code, 'Sin modelo') AS modelo
       FROM inventory_intake_items ii
       LEFT JOIN device_models dm ON dm.model_code = ii.model_code
       WHERE ii.asn_transaction_id = $1`,
      [asnId],
    )
    for (const row of rows) modeloPor.set(normalizarScan(row.imei), row.modelo)
  }
  // Con canje aplicado, el faltante canjeado cuenta como tomado en su modelo
  // (vino otro IMEI en su lugar) y el sobrante hereda el modelo del canjeado.
  const canjeados = new Set((cambios ?? []).map(c => c.faltante))
  for (const c of cambios ?? []) {
    const modelo = modeloPor.get(c.faltante)
    if (modelo) modeloPor.set(c.sobrante, `${modelo} (en lugar de ${c.faltante})`)
  }
  const resumenModelo = new Map<string, { ok: number; total: number }>()
  for (const [imei, modelo] of modeloPor) {
    if ((cambios ?? []).some(c => c.sobrante === imei)) continue // no es esperado: no suma al total
    const e = resumenModelo.get(modelo) ?? { ok: 0, total: 0 }
    e.total += 1
    if (r.ok.includes(imei) || canjeados.has(imei)) e.ok += 1
    resumenModelo.set(modelo, e)
  }

  const total = r.ok.length + r.faltantes.length
  const cierre = new Date().toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Cordoba',
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

  const nCambios = (cambios ?? []).length
  const asunto = r.faltantes.length > 0
    ? `⚠ Control ASN ${transaccion}: ${r.faltantes.length} faltantes de ${total}`
    : nCambios > 0
      ? `✓ Control ASN ${transaccion}: ingresó completa con ${nCambios} equipo(s) cambiado(s) (${total} unidades)`
      : `✓ Control ASN ${transaccion}: ingresó completa (${total} unidades)`

  const lineas = [
    `El depósito de Andreani finalizó el control de ingreso de la ASN ${transaccion} el ${cierre} (hora Argentina).`,
    '',
    `Tomados: ${r.ok.length} de ${total} esperados · Faltantes: ${r.faltantes.length}`,
    '',
    'Resumen por modelo (tomados / esperados):',
    ...[...resumenModelo.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .map(([modelo, e]) => `  • ${modelo}: ${e.ok} / ${e.total}${e.ok < e.total ? ` — faltan ${e.total - e.ok}` : ' ✓'}`),
  ]
  if (nCambios > 0) {
    lineas.push('', 'Equipos cambiados (canje aceptado — no se reclama al proveedor):')
    for (const c of cambios ?? []) {
      lineas.push(`  • ingresó ${c.sobrante} en lugar de ${c.faltante}`)
    }
  }
  if (nota) lineas.push('', `Nota del operario: ${nota}`)
  lineas.push('', 'En el Excel adjunto están todos los IMEIs tomados; el detalle también queda en GOcelular360 → Compras → Envíos → pestaña ASN.')

  // Excel: hoja "Tomados" (solo los esperados que escanearon) + hoja "Faltantes"
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const tomados = [
    ['IMEI', 'Modelo'],
    ...r.ok.map(i => [i, modeloPor.get(i) ?? '']),
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tomados), 'Tomados')
  if (r.faltantes.length > 0) {
    const faltantes = [['IMEI', 'Modelo'], ...r.faltantes.map(i => [i, modeloPor.get(i) ?? ''])]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(faltantes), 'Faltantes')
  }
  if (nCambios > 0) {
    const hoja = [['Ingresó (sobrante)', 'En lugar de (declarado)', 'Modelo declarado'],
      ...(cambios ?? []).map(c => [c.sobrante, c.faltante, (modeloPor.get(c.faltante) ?? '')])]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hoja), 'Cambios')
  }
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer

  const envio = await enviarMail({
    para,
    asunto,
    texto: lineas.join('\n'),
    adjuntos: [{ filename: `control-asn-${transaccion}.xlsx`, content: buffer }],
  })
  if (!envio.ok) console.error(`mail de cierre ASN ${transaccion} falló:`, envio.error)
}

// --- Datos de la replica ---------------------------------------------------

async function imeisDeAsn(asnId: string): Promise<string[]> {
  const pool = getPool()
  if (!pool) return []
  const { rows } = await pool.query<{ imei: string }>(
    `SELECT imei FROM inventory_intake_items WHERE asn_transaction_id = $1 ORDER BY imei`,
    [asnId],
  )
  return rows.map(r => r.imei)
}

// Versión batcheada para getControlesAsn: una sola query por todos los ASN
// (la variante por-id en un loop secuencial costaba ~8,5 s de render de
// /compras/envios con ~30 controles finalizados).
async function imeisDeAsns(asnIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  const pool = getPool()
  if (!pool || asnIds.length === 0) return map
  const { rows } = await pool.query<{ asn_transaction_id: string; imei: string }>(
    `SELECT asn_transaction_id, imei FROM inventory_intake_items
     WHERE asn_transaction_id = ANY($1) ORDER BY imei`,
    [asnIds],
  )
  for (const r of rows) {
    const lista = map.get(r.asn_transaction_id)
    if (lista) lista.push(r.imei)
    else map.set(r.asn_transaction_id, [r.imei])
  }
  return map
}

// --- Lado publico (operario del deposito, link unico) ----------------------

export interface AsnPendiente {
  asnId: string
  transaccion: string
  fecha: string
  imeis: number
  /** Escaneos ya guardados de un control en curso (0 = todavía no se empezó) */
  escaneados: number
}

/** ASNs con celulares (IMEIs) de los ultimos 60 dias que aun no tienen
 *  control finalizado — es lo unico que ve el deposito en el link. */
export async function getAsnsPendientesPublico(token: string): Promise<AsnPendiente[] | null> {
  if (!(await tokenValido(token))) return null
  const pool = getPool()
  if (!pool) return []
  const { rows } = await pool.query<{ id: string; id_transaccion: string; created_at: string; imeis: string }>(
    `SELECT t.id, t.id_transaccion, t.created_at, d.total AS imeis
     FROM andreani_wh_transactions t
     JOIN LATERAL (
       SELECT count(*) AS total FROM inventory_intake_items ii WHERE ii.asn_transaction_id = t.id
     ) d ON true
     WHERE t.tipo = 'abastecimiento' AND t.superseded_at IS NULL
       AND t.created_at >= now() - interval '60 days'
       AND d.total > 0
     ORDER BY t.created_at DESC`,
  )
  const supabase = createAdminClient()
  const { data: controles } = await supabase
    .from('asn_controles')
    .select('asn_id, estado, leidos')
    .in('asn_id', rows.map(r => r.id))
  const ya = new Set((controles ?? []).filter(c => c.estado === 'finalizado').map(c => c.asn_id))
  const enCurso = new Map((controles ?? []).filter(c => c.estado === 'pendiente').map(c => [c.asn_id, (c.leidos ?? []).length]))
  return rows
    .filter(r => !ya.has(r.id))
    .map(r => ({
      asnId: r.id,
      transaccion: r.id_transaccion,
      fecha: r.created_at,
      imeis: Number(r.imeis),
      escaneados: enCurso.get(r.id) ?? 0,
    }))
}

export interface ChecklistAsn {
  asnId: string
  transaccion: string
  /** Unidades esperadas POR MODELO — el operario nunca ve los IMEIs */
  modelos: { modelo: string; total: number }[]
  /** sha256(token + imei normalizado) → modelo: el cliente valida cada escaneo
   *  contra esto sin conocer la lista (anti-trampa, pedido de Emiliano 26/11) */
  hashes: Record<string, string>
  totalEsperados: number
  finalizado: boolean
  /** solo CANTIDADES para el operario (los IMEIs del detalle los ve Emiliano en la pestaña ASN) */
  resumenFinal: { ok: number; faltantes: number } | null
  /** Avance guardado de un escaneo SIN finalizar (control pendiente): el
   *  operario retoma donde quedó aunque haya cerrado la pestaña */
  avancePrevio: { leidos: string[]; sobrantes: string[] } | null
  /** Cuándo se avisó a GOCUOTAS un "equipo cambiado" desde esta pantalla */
  avisoCambioAt: string | null
}

function hashImei(token: string, imei: string): string {
  return createHash('sha256').update(`${token}:${normalizarScan(imei)}`).digest('hex')
}

export async function getChecklistAsn(token: string, asnId: string): Promise<ChecklistAsn | null> {
  if (!(await tokenValido(token))) return null
  const pool = getPool()
  if (!pool) return null
  const { rows } = await pool.query<{ id: string; id_transaccion: string }>(
    `SELECT id, id_transaccion FROM andreani_wh_transactions WHERE id = $1 AND tipo = 'abastecimiento'`,
    [asnId],
  )
  const asn = rows[0]
  if (!asn) return null

  // IMEIs esperados con su modelo (nombre GOcelular; fallback al alias de la linea)
  const { rows: items } = await pool.query<{ imei: string; modelo: string }>(
    `SELECT ii.imei, COALESCE(dm.name, ii.resolved_sku, ii.model_code, 'Sin modelo') AS modelo
     FROM inventory_intake_items ii
     LEFT JOIN device_models dm ON dm.model_code = ii.model_code
     WHERE ii.asn_transaction_id = $1`,
    [asn.id],
  )
  const porModelo = new Map<string, number>()
  const hashes: Record<string, string> = {}
  for (const it of items) {
    porModelo.set(it.modelo, (porModelo.get(it.modelo) ?? 0) + 1)
    hashes[hashImei(token, it.imei)] = it.modelo
  }

  const supabase = createAdminClient()
  const { data: c } = await supabase.from('asn_controles').select('*').eq('asn_id', asn.id).maybeSingle()
  const finalizado = c?.estado === 'finalizado'
  let resumenFinal: ChecklistAsn['resumenFinal'] = null
  if (finalizado) {
    const r = aplicarCambios(
      compararLectura(items.map(i => i.imei), c?.leidos ?? [], c?.sobrantes ?? []),
      c?.cambios ?? null,
    )
    resumenFinal = { ok: r.ok.length, faltantes: r.faltantes.length }
  }
  return {
    asnId: asn.id,
    transaccion: asn.id_transaccion,
    modelos: [...porModelo.entries()].map(([modelo, total]) => ({ modelo, total })).sort((a, b) => b.total - a.total),
    hashes,
    totalEsperados: items.length,
    finalizado,
    resumenFinal,
    avancePrevio:
      c && c.estado === 'pendiente'
        ? { leidos: c.leidos ?? [], sobrantes: c.sobrantes ?? [] }
        : null,
    avisoCambioAt: c?.aviso_cambio_at ?? null,
  }
}

// Núcleo del aviso a Yami por "equipo cambiado": valida que los números
// cuadren, crea la tarea de Backlog (mail automático) y estampa el aviso en el
// control para que no se duplique. Lo comparten la pantalla del operador y la
// pestaña ASN del admin.
async function avisarYamiNucleo(control: {
  id: number
  asn_id: string
  asn_transaccion: string
  leidos: string[] | null
  sobrantes: string[] | null
  cambios: CambioAsn[] | null
  aviso_cambio_at: string | null
}): Promise<{ ok?: true; error?: string }> {
  if ((control.cambios ?? []).length > 0) return { error: 'El canje ya fue aplicado — la ASN está cerrada' }
  if (control.aviso_cambio_at) return { error: 'Ya se avisó este cambio' }
  const esperados = await imeisDeAsn(control.asn_id)
  const r = compararLectura(esperados, control.leidos ?? [], control.sobrantes ?? [])
  const pares = armarCambios(r.faltantes, r.sobrantes)
  if (!pares) {
    return { error: `Los números no cuadran: ${r.faltantes.length} faltante(s) vs ${r.sobrantes.length} sobrante(s)` }
  }
  const { titulo, detalle } = textoAvisoCambio(control.asn_transaccion, pares)
  const tarea = await crearTareaBacklog(titulo, detalle, 'durante_dia')
  if (tarea.error) return { error: tarea.error }
  const supabase = createAdminClient()
  await supabase.from('asn_controles').update({ aviso_cambio_at: new Date().toISOString() }).eq('id', control.id)
  revalidatePath('/compras/envios')
  return { ok: true }
}

/** Aviso del OPERADOR desde el link de escaneo (valida el token del link). */
export async function avisarCambioAsnOperario(token: string, asnId: string): Promise<{ ok?: true; error?: string }> {
  if (!(await tokenValido(token))) return { error: 'Link invalido' }
  const supabase = createAdminClient()
  const { data: c } = await supabase.from('asn_controles').select('*').eq('asn_id', asnId).maybeSingle()
  if (!c) return { error: 'Todavia no hay escaneos guardados de esta ASN' }
  if (c.estado === 'finalizado') return { error: 'Este control ya fue finalizado' }
  return avisarYamiNucleo(c)
}

/** Aviso desde la pestaña ASN del admin, por id de control. */
export async function avisarYamiCambio(controlId: number): Promise<{ ok?: true; error?: string }> {
  const supabase = createAdminClient()
  const { data: c } = await supabase.from('asn_controles').select('*').eq('id', controlId).maybeSingle()
  if (!c) return { error: 'Control inexistente' }
  return avisarYamiNucleo(c)
}

/**
 * Guarda el AVANCE de un escaneo sin finalizar (control 'pendiente'): el
 * cliente lo llama con debounce después de cada lectura, así los escaneos
 * persisten aunque se cierre la pestaña (bug reportado por el depósito
 * 3/12/2026: 159 Nubia Air escaneados y perdidos por no finalizar). El merge
 * es unión con lo ya guardado — nunca se pierde avance, ni con dos
 * dispositivos escaneando a la vez.
 */
export async function guardarAvanceControlAsn(
  token: string,
  asnId: string,
  leidos: string[],
  sobrantes: string[],
): Promise<{ ok?: true; guardados?: number; error?: string }> {
  if (!(await tokenValido(token))) return { error: 'Link invalido' }
  if (leidos.length > MAX_ESCANEOS || sobrantes.length > MAX_ESCANEOS) return { error: 'Demasiados escaneos' }
  const pool = getPool()
  if (!pool) return { error: 'Base no disponible' }
  const { rows } = await pool.query<{ id_transaccion: string }>(
    `SELECT id_transaccion FROM andreani_wh_transactions WHERE id = $1 AND tipo = 'abastecimiento'`,
    [asnId],
  )
  if (!rows[0]) return { error: 'ASN inexistente' }
  const supabase = createAdminClient()
  const { data: previo } = await supabase
    .from('asn_controles')
    .select('estado, leidos, sobrantes')
    .eq('asn_id', asnId)
    .maybeSingle()
  if (previo?.estado === 'finalizado') return { error: 'Este control ya fue finalizado' }
  const leidosMerge = mergeEscaneos(previo?.leidos ?? [], leidos)
  const sobrantesMerge = mergeEscaneos(previo?.sobrantes ?? [], sobrantes).filter(esImeiPlausible)
  const { error } = await supabase.from('asn_controles').upsert(
    {
      asn_id: asnId,
      asn_transaccion: rows[0].id_transaccion,
      estado: 'pendiente',
      leidos: leidosMerge,
      sobrantes: sobrantesMerge,
    },
    { onConflict: 'asn_id' },
  )
  if (error) return { error: error.message }
  return { ok: true, guardados: leidosMerge.length }
}

export async function finalizarControlAsn(
  token: string,
  asnId: string,
  leidos: string[],
  sobrantes: string[],
  nota: string,
): Promise<{ ok?: true; error?: string }> {
  if (!(await tokenValido(token))) return { error: 'Link invalido' }
  if (leidos.length > 5000 || sobrantes.length > 5000) return { error: 'Demasiados escaneos' }
  const pool = getPool()
  if (!pool) return { error: 'Base no disponible' }
  const { rows } = await pool.query<{ id_transaccion: string }>(
    `SELECT id_transaccion FROM andreani_wh_transactions WHERE id = $1 AND tipo = 'abastecimiento'`,
    [asnId],
  )
  if (!rows[0]) return { error: 'ASN inexistente' }
  const supabase = createAdminClient()
  const { data: previo } = await supabase.from('asn_controles').select('estado, leidos, sobrantes').eq('asn_id', asnId).maybeSingle()
  if (previo?.estado === 'finalizado') return { error: 'Este control ya fue finalizado' }
  // Unión con el avance persistido: finalizar nunca pierde escaneos guardados
  const leidosNorm = mergeEscaneos(previo?.leidos ?? [], leidos)
  const sobrantesNorm = mergeEscaneos(previo?.sobrantes ?? [], sobrantes).filter(esImeiPlausible)
  const notaLimpia = nota.trim().slice(0, 500) || null
  const { error } = await supabase.from('asn_controles').upsert(
    {
      asn_id: asnId,
      asn_transaccion: rows[0].id_transaccion,
      estado: 'finalizado',
      leidos: leidosNorm,
      sobrantes: sobrantesNorm,
      nota: notaLimpia,
      finalizado_at: new Date().toISOString(),
    },
    { onConflict: 'asn_id' },
  )
  if (error) return { error: error.message }

  // Mail de aviso a los destinatarios configurados (best-effort, no bloquea)
  const esperados = await imeisDeAsn(asnId)
  await mailarCierreControl(asnId, rows[0].id_transaccion, compararLectura(esperados, leidosNorm, sobrantesNorm), notaLimpia)

  revalidatePath('/compras/envios')
  return { ok: true }
}

// --- Lado admin (pestaña ASN de /compras/envios) ---------------------------

export interface ControlConResultado extends ControlAsn {
  resultado: ResultadoControl
}

/** Controles por asn_id (finalizados Y en curso) con su resultado EFECTIVO
 *  (post-canje) — para la marca y las acciones de la pestaña ASN. */
export async function getControlesAsn(): Promise<Record<string, ControlConResultado>> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('asn_controles').select('*')
  const esperadosPorAsn = await imeisDeAsns((data ?? []).map(c => c.asn_id))
  const out: Record<string, ControlConResultado> = {}
  for (const c of data ?? []) {
    const esperados = esperadosPorAsn.get(c.asn_id) ?? []
    const resultado = aplicarCambios(compararLectura(esperados, c.leidos ?? [], c.sobrantes ?? []), c.cambios ?? null)
    out[c.asn_id] = { ...(c as ControlAsn), resultado }
  }
  return out
}

/** Aviso MANUAL de diferencias a GOcelular por el canal de Novedades v2. */
export async function avisarDiferenciasAsn(controlId: number): Promise<{ ok?: true; error?: string }> {
  const supabase = createAdminClient()
  const { data: c } = await supabase.from('asn_controles').select('*').eq('id', controlId).maybeSingle()
  if (!c) return { error: 'Control inexistente' }
  if (c.estado !== 'finalizado') return { error: 'El control todavia no fue finalizado' }
  const esperados = await imeisDeAsn(c.asn_id)
  const r = aplicarCambios(compararLectura(esperados, c.leidos ?? [], c.sobrantes ?? []), c.cambios ?? null)
  if (r.faltantes.length === 0) return { error: 'El control cerro sin faltantes — no hay nada que avisar' }
  const { titulo, detalle } = textoNovedadDiferencias(c.asn_transaccion, r, c.nota)
  const envio = await enviarNovedadGocelular({ titulo, detalle, tipo: 'aviso', referencia: `asn:${c.asn_transaccion}` })
  if (!envio.ok) return { error: envio.error ?? 'No se pudo enviar la novedad' }
  await supabase.from('asn_controles').update({ novedad_enviada_at: new Date().toISOString() }).eq('id', controlId)
  revalidatePath('/compras/envios')
  return { ok: true }
}

/**
 * Canje "equipo cambiado": el proveedor mandó un IMEI en lugar de otro y por
 * pocas unidades no se reclama (regla de Emiliano 3/12/2026). Aparea cada
 * faltante con un sobrante (solo si los números cuadran), deja el control
 * FINALIZADO — al operario se le cierra la ASN en el link — y dispara el mail
 * de cierre con los IMEIs corregidos (hoja "Cambios" en el Excel).
 */
export async function canjearSobrantesAsn(controlId: number): Promise<{ ok?: true; error?: string }> {
  const supabase = createAdminClient()
  const { data: c } = await supabase.from('asn_controles').select('*').eq('id', controlId).maybeSingle()
  if (!c) return { error: 'Control inexistente' }
  if ((c.cambios ?? []).length > 0) return { error: 'Este control ya tiene un canje aplicado' }

  const esperados = await imeisDeAsn(c.asn_id)
  const r = compararLectura(esperados, c.leidos ?? [], c.sobrantes ?? [])
  const cambios = armarCambios(r.faltantes, r.sobrantes)
  if (!cambios) {
    return { error: `Los números no cuadran: ${r.faltantes.length} faltante(s) vs ${r.sobrantes.length} sobrante(s) — el canje tiene que ser 1 a 1` }
  }

  const { error } = await supabase
    .from('asn_controles')
    .update({
      cambios,
      estado: 'finalizado',
      finalizado_at: c.finalizado_at ?? new Date().toISOString(),
    })
    .eq('id', controlId)
  if (error) return { error: error.message }

  // Mail de cierre con los IMEIs corregidos (best-effort, no bloquea el canje)
  const efectivo = aplicarCambios(r, cambios)
  await mailarCierreControl(c.asn_id, c.asn_transaccion, efectivo, c.nota ?? null, cambios)

  revalidatePath('/compras/envios')
  return { ok: true }
}
