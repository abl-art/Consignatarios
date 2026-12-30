// Despachos locales: junta la réplica de GoMarket, las notas de pedido y el
// historial propio. Lo usan la pestaña Warehouses locales de /compras/envios y
// el corte diario (app/api/cron/despachos-locales). SIN 'use server': nada de
// acá se llama desde el navegador. Trae nombres de clientes: no loguear filas.
// Diseño: docs/superpowers/specs/2026-12-24-warehouses-locales-design.md

import { createAdminClient } from '@/lib/supabase/admin'
import { fetchPedidosLocalesRaw, fetchPedidosLocalesRawVivo } from '@/lib/gocelular'
import { crearTareaYAvisar } from '@/lib/backlog-server'
import { hoyArgentina } from '@/lib/fecha-ar'
import { avisosNoEntregar, type AvisoNoEntregar } from '@/lib/despacho-genesio'
import {
  armarCorte, armarLocales, conPreparacion, skusEnConflicto, skusGenesio, tareaDespachos,
  type DepositoLocal, type ItemLocal, type NotaCompra, type PedidoLocal, type PedidoLocalRaw, type TildeGenesio,
} from '@/lib/despachos-locales'

type Admin = ReturnType<typeof createAdminClient>
type Fijados = Map<string, { deposito: DepositoLocal; primerCorte: string | null }>

const PAGINA = 1000
const LOTE = 500
export const AVISO_SIN_TABLAS = 'Faltan crear las tablas del historial'

/**
 * Depósito de cada SKU según las notas de pedido ya informadas a GoMarket:
 * los de Genesio y los que quedaron informados en los dos depósitos.
 */
export async function leerDepositosNotas(admin: Admin = createAdminClient()): Promise<{ genesio: Set<string>; conflicto: Set<string> }> {
  // Notas de Genesio (por proveedor o por depósito elegido) y cualquiera con depósito elegido a mano
  const { data, error } = await admin.from('flujo_config').select('value').like('key', 'pedido_NP-%')
    .or('value.ilike.%genesio%,value.ilike.%depositoLocal%')
  if (error) throw new Error(`No se pudieron leer las notas de pedido: ${error.message}`)
  const notas = ((data ?? []) as { value: string }[]).flatMap(f => {
    try { return [JSON.parse(f.value) as NotaCompra] } catch { return [] }
  })
  return { genesio: skusGenesio(notas), conflicto: skusEnConflicto(notas) }
}

/** SKU comprados a Genesio según las notas de pedido ya informadas a GoMarket. */
export async function leerSkusGenesio(admin: Admin = createAdminClient()): Promise<Set<string>> {
  return (await leerDepositosNotas(admin)).genesio
}

/**
 * Las órdenes de GOcelular con un arrepentimiento registrado en el 360 (salvo
 * los descartados) no se preparan ni se muestran. Si no se puede leer, falla:
 * es preferible no listar nada a mandar a preparar un arrepentimiento.
 */
async function sinArrepentidos(rows: PedidoLocalRaw[], admin: Admin): Promise<PedidoLocalRaw[]> {
  if (!rows.some(r => r.origen === 'gocelular')) return rows
  const arrepentidos = new Set<string>()
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await admin.from('arrepentimientos').select('order_number').neq('estado', 'descartada').order('order_number').range(desde, desde + PAGINA - 1)
    if (error) throw new Error(`No se pudieron leer los arrepentimientos: ${error.message}`)
    const filas = (data ?? []) as { order_number: string | null }[]
    for (const f of filas) if (f.order_number) arrepentidos.add(f.order_number)
    if (filas.length < PAGINA) break
  }
  return rows.map(r => r.origen === 'gocelular' && arrepentidos.has(r.orderNumber)
    ? { ...r, withdrawalRequestedAt: r.withdrawalRequestedAt ?? r.paidAt, withdrawalClearedAt: null }
    : r)
}

async function leerFijadosEstricto(admin: Admin): Promise<{ fijados: Fijados; error: string | null }> {
  const fijados: Fijados = new Map()
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await admin.from('despachos_locales').select('group_id, deposito, primer_corte').order('group_id').range(desde, desde + PAGINA - 1)
    if (error) return { fijados: new Map(), error: error.message }
    const filas = (data ?? []) as { group_id: string; deposito: DepositoLocal; primer_corte: string | null }[]
    for (const f of filas) fijados.set(f.group_id, { deposito: f.deposito, primerCorte: f.primer_corte })
    if (filas.length < PAGINA) return { fijados, error: null }
  }
}

/** Depósito y primer corte ya registrados por pedido. Sin las tablas (o si falla) devuelve vacío: la pestaña calcula todo en vivo. */
export async function leerFijados(admin: Admin = createAdminClient()): Promise<Fijados> {
  return (await leerFijadosEstricto(admin)).fijados
}

/**
 * Filas del portal de Genesio y su fecha de arranque. `hay` es false si la
 * tabla todavía no existe (o falla): la pestaña y el corte siguen sin ese dato.
 */
export async function leerTildesGenesio(admin: Admin = createAdminClient()): Promise<{ tildes: TildeGenesio[]; hay: boolean; desde: string | null }> {
  const { data: arranque } = await admin.from('flujo_config').select('value').eq('key', 'despacho_genesio_desde').maybeSingle()
  const desdePortal = typeof arranque?.value === 'string' && arranque.value ? arranque.value : null
  const tildes: TildeGenesio[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await admin.from('despachos_preparacion')
      .select('group_id, tracking, etiqueta_cargada_at, etiqueta_impresa_at, preparado_at, preparado_nombre, sin_stock_at, sin_stock_motivo, anulado_at, aviso_visto_at, trabado_at, trabado_motivo, error_etiqueta_at')
      .order('group_id').range(desde, desde + PAGINA - 1)
    if (error) return { tildes: [], hay: false, desde: null }
    const filas = (data ?? []) as TildeGenesio[]
    tildes.push(...filas)
    if (filas.length < PAGINA) return { tildes, hay: true, desde: desdePortal }
  }
}

/** Paquetes de Genesio ya preparados que quedaron sin efecto, por número de pedido. Nunca lanza: sin datos no muestra nada. */
export async function leerAvisosNoEntregar(admin: Admin = createAdminClient()): Promise<Record<string, AvisoNoEntregar>> {
  const { data: filas, error } = await admin.from('despachos_preparacion')
    .select('group_id, order_number, anulado_at, preparado_at, aviso_visto_at')
    .not('anulado_at', 'is', null).not('preparado_at', 'is', null)
  if (error || !filas?.length) return {}
  const { data: confirmaciones } = await admin.from('despachos_preparacion_eventos')
    .select('group_id, nombre, creado_at').eq('tipo', 'aviso_visto').in('group_id', filas.map(f => f.group_id as string))
  return avisosNoEntregar(filas as Parameters<typeof avisosNoEntregar>[0], (confirmaciones ?? []) as Parameters<typeof avisosNoEntregar>[1])
}

/** Pedidos locales para la pestaña (réplica cacheada 5 min). Nunca lanza: si GoMarket no responde lo dice. */
export async function getLocales(ahora: Date = new Date()): Promise<{ pedidos: PedidoLocal[]; error: string | null }> {
  try {
    const admin = createAdminClient()
    const [rows, dep, fijados, { tildes, desde }] = await Promise.all([fetchPedidosLocalesRaw().then(r => sinArrepentidos(r, admin)), leerDepositosNotas(admin), leerFijados(admin), leerTildesGenesio(admin)])
    return { pedidos: conPreparacion(armarLocales(rows, dep.genesio, fijados, ahora.toISOString(), dep.conflicto), tildes, desde), error: null }
  } catch (e) {
    console.error('[despachos-locales] getLocales:', e instanceof Error ? e.message : 'error')
    return { pedidos: [], error: 'No se pudieron leer los pedidos locales de GoMarket. Probá de nuevo en unos minutos.' }
  }
}

/** Pedidos locales leídos EN VIVO (sin caché). Lanza si GoMarket no responde: lo usa el portal de Genesio antes de escribir. */
export async function getLocalesVivo(ahora: Date = new Date()): Promise<PedidoLocal[]> {
  const admin = createAdminClient()
  const rows = await sinArrepentidos(await fetchPedidosLocalesRawVivo(), admin)
  const [dep, fijados] = await Promise.all([leerDepositosNotas(admin), leerFijados(admin)])
  return armarLocales(rows, dep.genesio, fijados, ahora.toISOString(), dep.conflicto)
}

export interface ResultadoCorte {
  fecha: string
  aPreparar: number
  conteo: Record<string, number>
  sincronizados: number
  tareaId: string | null
  tareaCreada: boolean
  yaExistia: boolean
  cerradas: number
  mailError: string | null
  simulado: boolean
  /** Texto de la tarea (null si no hay nada a preparar) */
  detalle: string | null
}

const recorrido = (p: PedidoLocal) => ({
  liberado_at: p.liberadoAt,
  tracking: p.tracking,
  tracking_at: p.trackingAt,
  despachado_at: p.despachadoAt,
  entregado_at: p.entregadoAt,
  cancelado_at: p.canceladoAt,
  estado: p.estado,
  actualizado_at: new Date().toISOString(),
})

/**
 * Corte diario de las 0 hs: registra el recorrido de cada pedido local y le
 * carga a Yami la tarea con lo que hay que preparar. Si GoMarket no responde
 * LANZA sin escribir nada (no confundir con «nada para preparar»). Una sola
 * tarea por fecha: una segunda corrida solo vuelve a sincronizar.
 */
export async function ejecutarCorte(opts: { simular?: boolean; ahora?: Date } = {}): Promise<ResultadoCorte> {
  const ahora = opts.ahora ?? new Date()
  const fecha = hoyArgentina(ahora)
  const admin = createAdminClient()

  const rows = await sinArrepentidos(await fetchPedidosLocalesRawVivo(), admin)
  const dep = await leerDepositosNotas(admin)
  const { fijados, error: errorFijados } = await leerFijadosEstricto(admin)
  if (errorFijados && !opts.simular) throw new Error(`${AVISO_SIN_TABLAS} (${errorFijados}): no se crea la tarea`)

  const { tildes, hay: hayPortal, desde } = await leerTildesGenesio(admin)
  const pedidos = conPreparacion(armarLocales(rows, dep.genesio, fijados, ahora.toISOString(), dep.conflicto), tildes, desde)
  const corte = armarCorte(pedidos, fecha)
  // Sábado y domingo se registra el historial pero no se le manda tarea a Yami:
  // la del viernes sigue abierta y el lunes sale la lista completa.
  const finDeSemana = [0, 6].includes(new Date(`${fecha}T12:00:00Z`).getUTCDay())
  const tarea = finDeSemana ? null : tareaDespachos(corte)
  const base: ResultadoCorte = {
    fecha, aPreparar: corte.aPreparar, conteo: corte.conteo, sincronizados: 0,
    tareaId: null, tareaCreada: false, yaExistia: false, cerradas: 0, mailError: null,
    simulado: Boolean(opts.simular), detalle: tarea?.detalle ?? null,
  }
  if (opts.simular) return base

  // Historial. Una fila nueva lleva depósito e ítems; una existente solo
  // actualiza el recorrido: `deposito` y `primer_corte` no se pisan.
  const filas = pedidos.map(p => {
    const previo = fijados.get(p.groupId)
    const primerCorte = previo?.primerCorte ?? (p.estado === 'a_preparar' ? fecha : null)
    // La columna del tilde de Genesio solo se escribe si el portal ya está instalado (misma migración)
    const comun = { group_id: p.groupId, order_number: p.orderNumber, deposito: p.deposito, primer_corte: primerCorte, ...recorrido(p), ...(hayPortal && { preparado_genesio_at: p.preparadoGenesioAt }) }
    return previo ? comun : { ...comun, items: p.items as ItemLocal[], cliente: p.cliente, entrega: p.entrega, pagado_at: p.pagadoAt }
  })
  // Lotes separados: en un mismo upsert todas las filas deben traer las mismas columnas
  for (const grupo of [filas.filter(f => 'items' in f), filas.filter(f => !('items' in f))]) {
    for (let i = 0; i < grupo.length; i += LOTE) {
      const { error } = await admin.from('despachos_locales').upsert(grupo.slice(i, i + LOTE), { onConflict: 'group_id' })
      if (error) throw new Error(`No se pudo guardar el historial de despachos: ${error.message}`)
    }
  }
  base.sincronizados = filas.length

  const { data: previo, error: errorCorte } = await admin.from('despachos_locales_cortes').select('tarea_id, mail_error, detalle').eq('fecha', fecha).maybeSingle()
  if (errorCorte) throw new Error(`No se pudo leer el corte del día: ${errorCorte.message}`)
  const conteo = { ...corte.conteo, a_preparar: corte.aPreparar }

  if (previo?.tarea_id) {
    base.yaExistia = true
    base.tareaId = previo.tarea_id as string
    base.mailError = (previo.mail_error as string | null) ?? null
  } else if (previo?.detalle) {
    // Otra corrida tomó el día y no llegó a anotar la tarea (sigue en curso, o
    // la creó y falló al guardar). Recrearla le mandaría a Yami un segundo mail.
    console.error(`[despachos-locales] corte ${fecha}: tiene la lista guardada y no la tarea; revisar el Backlog de Operaciones`)
    base.yaExistia = true
  } else if (!tarea) {
    if (!previo) {
      const { error } = await admin.from('despachos_locales_cortes').insert({ fecha, conteo, detalle: null, tarea_id: null, mail_error: null })
      if (error && error.code !== '23505') throw new Error(`No se pudo guardar el corte: ${error.message}`)
    }
  } else {
    // Reservar el día ANTES de crear la tarea: la fila con la lista es la marca
    // de «hoy ya se está mandando». Dos corridas a la vez no pasan las dos.
    const reserva = previo
      ? await admin.from('despachos_locales_cortes').update({ conteo, detalle: tarea.detalle }).eq('fecha', fecha).is('detalle', null).select('fecha')
      : await admin.from('despachos_locales_cortes').insert({ fecha, conteo, detalle: tarea.detalle, tarea_id: null, mail_error: null }).select('fecha')
    if (reserva.error && reserva.error.code !== '23505') throw new Error(`No se pudo reservar el corte del día: ${reserva.error.message}`)
    if (reserva.error || (reserva.data ?? []).length === 0) return { ...base, yaExistia: true }

    const r = await crearTareaYAvisar(tarea.titulo, tarea.detalle, tarea.prioridad)
    if (r.error || !r.id) {
      // No se creó nada: se libera la reserva para que el reintento la cree
      await admin.from('despachos_locales_cortes').update({ detalle: null }).eq('fecha', fecha)
      throw new Error(`No se pudo crear la tarea de despachos: ${r.error ?? 'sin id'}`)
    }
    base.tareaId = r.id
    base.tareaCreada = true
    base.mailError = r.mailError ?? null
    const { error: errorGuardar } = await admin.from('despachos_locales_cortes').update({ tarea_id: r.id, mail_error: base.mailError }).eq('fecha', fecha)
    if (errorGuardar) throw new Error(`La tarea ${r.id} quedó creada pero no se pudo anotar en el corte: ${errorGuardar.message}`)
  }

  if (finDeSemana) return base

  // Recién ahora, con la lista nueva resuelta: las tareas de cortes anteriores
  // tienen la lista vieja y se cierran solas. Actualización directa a
  // propósito: no genera el ToDo «Yami completó».
  const viejos = await admin.from('despachos_locales_cortes').select('tarea_id').lt('fecha', fecha).not('tarea_id', 'is', null).order('fecha', { ascending: false }).limit(30)
  if (viejos.error) console.error('[despachos-locales] no se pudieron leer los cortes anteriores:', viejos.error.message)
  const idsViejos = ((viejos.data ?? []) as { tarea_id: string }[]).map(v => v.tarea_id)
  if (idsViejos.length > 0) {
    const cerradas = await admin.from('backlog_operaciones').update({ realizado_at: new Date().toISOString() }).in('id', idsViejos).is('realizado_at', null).select('id')
    if (cerradas.error) console.error('[despachos-locales] no se pudieron cerrar las tareas anteriores:', cerradas.error.message)
    base.cerradas = (cerradas.data ?? []).length
  }
  return base
}

export interface CorteHistorial { fecha: string; conteo: Record<string, number>; tareaId: string | null; mailError: string | null }
export interface PedidoHistorial {
  groupId: string; orderNumber: string; deposito: DepositoLocal; estado: string
  productos: string; cliente: string | null
  primerCorte: string | null; pagadoAt: string | null; trackingAt: string | null; despachadoAt: string | null; entregadoAt: string | null
  tracking: string | null
}

/** Historial para la pestaña: últimos 60 cortes y hasta 100 pedidos (por número si se busca, si no los últimos actualizados). */
export async function getHistorialLocales(q?: string): Promise<{ cortes: CorteHistorial[]; pedidos: PedidoHistorial[]; aviso: string | null }> {
  const admin = createAdminClient()
  const cortes = await admin.from('despachos_locales_cortes').select('fecha, conteo, tarea_id, mail_error').order('fecha', { ascending: false }).limit(60)
  let consulta = admin.from('despachos_locales').select('group_id, order_number, deposito, estado, items, cliente, primer_corte, pagado_at, tracking, tracking_at, despachado_at, entregado_at')
  const texto = (q ?? '').trim().replace(/[%_,]/g, '')
  if (texto) consulta = consulta.ilike('order_number', `%${texto}%`)
  const pedidos = await consulta.order('actualizado_at', { ascending: false }).limit(100)
  if (cortes.error || pedidos.error) return { cortes: [], pedidos: [], aviso: AVISO_SIN_TABLAS }

  type FilaCorte = { fecha: string; conteo: Record<string, number> | null; tarea_id: string | null; mail_error: string | null }
  type FilaPedido = {
    group_id: string; order_number: string; deposito: DepositoLocal; estado: string; items: ItemLocal[] | null; cliente: string | null
    primer_corte: string | null; pagado_at: string | null; tracking: string | null; tracking_at: string | null; despachado_at: string | null; entregado_at: string | null
  }
  return {
    aviso: null,
    cortes: ((cortes.data ?? []) as FilaCorte[]).map(c => ({ fecha: c.fecha, conteo: c.conteo ?? {}, tareaId: c.tarea_id, mailError: c.mail_error })),
    pedidos: ((pedidos.data ?? []) as FilaPedido[]).map(p => ({
      groupId: p.group_id, orderNumber: p.order_number, deposito: p.deposito, estado: p.estado,
      productos: (p.items ?? []).map(i => `${i.cantidad}× ${i.titulo}${i.sku ? ` (${i.sku})` : ''}`).join(' · '),
      cliente: p.cliente, primerCorte: p.primer_corte, pagadoAt: p.pagado_at,
      trackingAt: p.tracking_at, despachadoAt: p.despachado_at, entregadoAt: p.entregado_at, tracking: p.tracking,
    })),
  }
}
