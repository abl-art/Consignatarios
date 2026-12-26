// Portal de despachos para Genesio: lecturas y escrituras. SIN 'use server':
// nada de acá se llama desde el navegador; lo envuelven lib/actions/despacho-portal.ts
// (operador de Genesio) y despacho-etiquetas.ts (Yami), que validan la sesión.
// Toda escritura revalida contra GoMarket EN VIVO. Trae nombres de clientes: no loguear filas.
// Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md

import { createAdminClient } from '@/lib/supabase/admin'
import { getLocalesVivo } from '@/lib/actions/despachos-locales'
import { crearTareaYAvisar } from '@/lib/backlog-server'
import { guardarEtiqueta, obtenerEtiqueta, rutaEtiqueta } from '@/lib/etiqueta-local'
import type { PedidoLocal } from '@/lib/despachos-locales'
import {
  MINUTOS_DESHACER, PROVEEDOR_GENESIO, armarPortal, cambiosDeSincronizacion, candidatosEtiqueta, diaHabilDe, tableroDeposito,
  type CandidatoEtiqueta, type DatosPortal, type FilaPreparacion, type TableroDeposito, claveProducto,
} from '@/lib/despacho-genesio'

type Admin = ReturnType<typeof createAdminClient>
export interface Quien { id: string; nombre: string }
type Resultado = { ok: true } | { error: string }

const PAGINA = 1000
const SIN_GOMARKET = 'No pudimos consultar GoMarket. Probá de nuevo en unos minutos.'
const YA_NO_ESTA = 'Este pedido ya no está para preparar. Actualizá la lista.'
const CLAVE_DESDE = 'despacho_genesio_desde'

const horaAR = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString().slice(11, 16)

async function leerFilas(admin: Admin): Promise<FilaPreparacion[]> {
  const out: FilaPreparacion[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await admin.from('despachos_preparacion').select('*').eq('proveedor', PROVEEDOR_GENESIO).order('group_id').range(desde, desde + PAGINA - 1)
    if (error) throw new Error(`No se pudo leer la preparación de despachos: ${error.message}`)
    out.push(...((data ?? []) as FilaPreparacion[]))
    if ((data ?? []).length < PAGINA) return out
  }
}

async function leerFila(admin: Admin, groupId: string): Promise<FilaPreparacion | null> {
  const { data } = await admin.from('despachos_preparacion').select('*').eq('group_id', groupId).eq('proveedor', PROVEEDOR_GENESIO).maybeSingle()
  return (data as FilaPreparacion | null) ?? null
}

/** Fecha desde la que el portal toma pedidos (flujo_config). null = todavía no arrancó. */
export async function leerDesde(admin: Admin = createAdminClient()): Promise<string | null> {
  const { data } = await admin.from('flujo_config').select('value').eq('key', CLAVE_DESDE).maybeSingle()
  const v = typeof data?.value === 'string' ? data.value.trim() : ''
  return v && !Number.isNaN(new Date(v).getTime()) ? v : null
}

async function evento(admin: Admin, groupId: string, tipo: string, quien: Quien | null, extra: { tracking?: string | null; nota?: string | null } = {}) {
  await admin.from('despachos_preparacion_eventos').insert({ group_id: groupId, tipo, user_id: quien?.id ?? null, nombre: quien?.nombre ?? null, tracking: extra.tracking ?? null, nota: extra.nota ?? null })
}

const abierta = (f: FilaPreparacion) => !f.anulado_at && !f.retirado_at

/** El pedido sigue esperando en Genesio con la misma etiqueta que tenemos cargada. */
function vigente(f: FilaPreparacion | null, pedidos: PedidoLocal[]): f is FilaPreparacion {
  if (!f || !abierta(f) || !f.etiqueta_path) return false
  const p = pedidos.find(x => x.groupId === f.group_id)
  return Boolean(p && p.origen === 'gomarket' && p.deposito === 'genesio' && p.estado === 'preparado' && !p.retirado && p.tracking === f.tracking)
}

/** Lee el pedido en vivo y su fila; devuelve el error que hay que mostrarle al operador si no se puede seguir. */
async function tomar(groupId: string, ahora: Date): Promise<{ admin: Admin; fila: FilaPreparacion } | { error: string }> {
  const admin = createAdminClient()
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  const fila = await leerFila(admin, groupId)
  return vigente(fila, pedidos) ? { admin, fila } : { error: YA_NO_ESTA }
}

// --- Sincronización -----------------------------------------------------------

/**
 * Anula lo que se canceló, tuvo arrepentimiento o cambió de etiqueta, y cierra
 * lo que Andreani ya retiró. Cada escritura es condicional (solo si la fila
 * sigue abierta), así dos corridas a la vez no duplican el aviso. Lanza si
 * GoMarket no responde, sin escribir nada.
 */
export async function sincronizarPreparacion(ahora: Date = new Date(), pedidosLeidos?: PedidoLocal[]): Promise<{ anulados: number; noEntregar: number; retirados: number }> {
  const admin = createAdminClient()
  const pedidos = pedidosLeidos ?? await getLocalesVivo(ahora)
  const filas = await leerFilas(admin)
  const cambios = cambiosDeSincronizacion(pedidos, filas)
  const res = { anulados: 0, noEntregar: 0, retirados: 0 }
  const iso = ahora.toISOString()

  for (const a of cambios.anular) {
    const { data } = await admin.from('despachos_preparacion')
      .update({ anulado_at: iso, anulado_motivo: a.motivo, actualizado_at: iso })
      .eq('group_id', a.groupId).is('anulado_at', null).is('retirado_at', null).select('group_id, order_number, productos, tracking, preparado_at')
    const f = (data ?? [])[0] as { order_number: string; productos: string | null; tracking: string; preparado_at: string | null } | undefined
    if (!f) continue
    res.anulados++
    await evento(admin, a.groupId, 'anulado', null, { tracking: f.tracking, nota: a.motivo })
    // Se decide con la fila recién anulada: un tilde pudo entrar después de la lectura
    if (!f.preparado_at) continue
    const porque = a.motivo === 'cancelado' ? 'el pedido se canceló' : a.motivo === 'arrepentimiento' ? 'el cliente se arrepintió' : 'la etiqueta cambió y hay que reimprimirla'
    const aviso = await crearTareaYAvisar(
      `NO ENTREGAR en Genesio: ${f.order_number}`,
      `Genesio ya había marcado como preparado el pedido ${f.order_number} (${f.productos ?? 'sin detalle'}, tracking ${f.tracking}) y ${porque}.\n\nEn el portal de Genesio aparece en rojo como «NO ENTREGAR» hasta que confirmen que lo apartaron. Conviene avisarles también por otro medio para que Andreani no se lo lleve.`,
      'urgente',
    )
    if ('error' in aviso && aviso.error) console.error(`[despacho] no se pudo crear la tarea NO ENTREGAR de ${f.order_number}: ${aviso.error}`)
    else res.noEntregar++
  }
  for (const r of cambios.retirados) {
    const { data } = await admin.from('despachos_preparacion')
      .update({ retirado_at: r.retiradoAt ?? iso, retirado_sin_marcar: r.sinMarcar, actualizado_at: iso })
      .eq('group_id', r.groupId).is('retirado_at', null).is('anulado_at', null).select('group_id')
    if ((data ?? []).length === 0) continue
    res.retirados++
    await evento(admin, r.groupId, 'retirado', null, { nota: r.sinMarcar ? 'sin marcar' : null })
  }
  return res
}

// --- Lecturas -------------------------------------------------------------------

/** Lo que ve el operador. Sincroniza antes de mostrar. Si GoMarket no responde, lo dice: nunca una lista vacía. */
export async function leerPortal(quien: Quien, ahora: Date = new Date()): Promise<{ datos: DatosPortal | null; error: string | null }> {
  try {
    const pedidos = await getLocalesVivo(ahora)
    await sincronizarPreparacion(ahora, pedidos)
    const filas = await leerFilas(createAdminClient())
    return { datos: armarPortal(pedidos, filas, quien.id, ahora.toISOString()), error: null }
  } catch (e) {
    console.error('[despacho] leerPortal:', e instanceof Error ? e.message : 'error')
    return { datos: null, error: SIN_GOMARKET }
  }
}

export async function leerTablero(ahora: Date = new Date()): Promise<{ datos: TableroDeposito | null; error: string | null }> {
  try {
    return { datos: tableroDeposito(await leerFilas(createAdminClient()), ahora.toISOString()), error: null }
  } catch (e) {
    console.error('[despacho] leerTablero:', e instanceof Error ? e.message : 'error')
    return { datos: null, error: 'No pudimos cargar el tablero.' }
  }
}

/** Para el panel de carga de Yami: qué pedidos de Genesio esperan etiqueta y cuáles ya la tienen. */
export async function leerCandidatos(ahora: Date = new Date()): Promise<{ candidatos: CandidatoEtiqueta[]; desde: string | null; error: string | null }> {
  try {
    const admin = createAdminClient()
    const desde = await leerDesde(admin)
    if (!desde) return { candidatos: [], desde: null, error: null }
    const [pedidos, filas] = await Promise.all([getLocalesVivo(ahora), leerFilas(admin)])
    return { candidatos: candidatosEtiqueta(pedidos, filas, desde), desde, error: null }
  } catch (e) {
    console.error('[despacho] leerCandidatos:', e instanceof Error ? e.message : 'error')
    return { candidatos: [], desde: null, error: SIN_GOMARKET }
  }
}

// --- Etiquetas ------------------------------------------------------------------

/** Guarda los PDF ya asignados a su pedido. Rechaza lo que no sea un pedido de Genesio esperando etiqueta. */
export async function registrarEtiquetas(
  items: { groupId: string; pdf: Buffer }[], quien: Quien, ahora: Date = new Date(),
): Promise<{ ok: true; guardadas: number; rechazadas: string[]; sinApartar: string[] } | { error: string }> {
  const admin = createAdminClient()
  const desde = await leerDesde(admin)
  if (!desde) return { error: 'Falta definir la fecha de arranque del portal de Genesio.' }
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  const filas = await leerFilas(admin)
  const candidatos = new Map(candidatosEtiqueta(pedidos, filas, desde).map(c => [c.groupId, c]))
  // Paquetes ya preparados con la etiqueta vieja que Genesio todavía no confirmó haber apartado
  const sinConfirmar = new Set(filas.filter(f => f.anulado_at && f.preparado_at && !f.aviso_visto_at).map(f => f.group_id))
  const iso = ahora.toISOString()
  const rechazadas: string[] = []
  const sinApartar: string[] = []
  let guardadas = 0

  for (const item of items) {
    const c = candidatos.get(item.groupId)
    if (!c) { rechazadas.push(item.groupId); continue }
    // Publicar la etiqueta nueva borraría el «NO ENTREGAR»: primero tienen que apartar el paquete viejo
    if (sinConfirmar.has(c.groupId)) { sinApartar.push(c.orderNumber); continue }
    const path = rutaEtiqueta(PROVEEDOR_GENESIO, c.groupId, c.tracking)
    const subida = await guardarEtiqueta(path, item.pdf)
    if (!subida.ok) { rechazadas.push(item.groupId); continue }
    const p = pedidos.find(x => x.groupId === c.groupId)!
    if (c.tieneEtiqueta) {
      // Mismo tracking: solo se reemplaza el archivo, el avance del pedido no se toca
      await admin.from('despachos_preparacion').update({ etiqueta_path: path, actualizado_at: iso }).eq('group_id', c.groupId)
    } else {
      // Pedido nuevo en el portal, o etiqueta nueva tras un cambio de tracking: arranca de cero
      const { error } = await admin.from('despachos_preparacion').upsert({
        group_id: c.groupId, proveedor: PROVEEDOR_GENESIO, order_number: c.orderNumber, tracking: c.tracking, productos: p.productos,
        etiqueta_path: path, etiqueta_cargada_at: iso, etiqueta_cargada_por: quien.id, etiqueta_impresa_at: null,
        preparado_at: null, preparado_por: null, preparado_nombre: null,
        sin_stock_at: null, sin_stock_por: null, sin_stock_motivo: null,
        anulado_at: null, anulado_motivo: null, aviso_visto_at: null, aviso_visto_por: null,
        retirado_at: null, retirado_sin_marcar: false, corte: diaHabilDe(iso), actualizado_at: iso,
      }, { onConflict: 'group_id' })
      if (error) { rechazadas.push(item.groupId); continue }
    }
    await evento(admin, c.groupId, 'etiqueta_cargada', quien, { tracking: c.tracking })
    guardadas++
  }
  return { ok: true, guardadas, rechazadas, sinApartar }
}

/** El PDF para el operador. La primera descarga habilita el tilde de «preparado». */
export async function descargarEtiqueta(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<{ pdf: Buffer; orderNumber: string } | { error: string }> {
  const t = await tomar(groupId, ahora)
  if ('error' in t) return t
  const r = await obtenerEtiqueta(t.fila.etiqueta_path)
  if (!r.ok) return { error: 'No encontramos la etiqueta de este pedido. Avisanos.' }
  if (!t.fila.etiqueta_impresa_at) {
    await t.admin.from('despachos_preparacion').update({ etiqueta_impresa_at: ahora.toISOString() }).eq('group_id', groupId).is('etiqueta_impresa_at', null)
  }
  await evento(t.admin, groupId, 'etiqueta_descargada', quien, { tracking: t.fila.tracking })
  return { pdf: r.pdf, orderNumber: t.fila.order_number }
}

/** Las etiquetas de todo lo que está para preparar, con una sola lectura de GoMarket. Las marca como impresas. */
export async function descargarPendientes(quien: Quien, ahora: Date = new Date(), sku?: string): Promise<{ etiquetas: { orderNumber: string; tracking: string; pdf: Buffer }[] } | { error: string }> {
  const admin = createAdminClient()
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  // Con `sku`, solo los pedidos que llevan ese producto
  const clave = sku?.trim().toUpperCase()
  const lleva = (groupId: string) => !clave || Boolean(pedidos.find(p => p.groupId === groupId)?.items.some(i => claveProducto(i) === clave))
  const pendientes = (await leerFilas(admin)).filter(f => vigente(f, pedidos) && !f.preparado_at && !f.sin_stock_at && lleva(f.group_id))
  const etiquetas: { orderNumber: string; tracking: string; pdf: Buffer }[] = []
  for (const f of pendientes) {
    const r = await obtenerEtiqueta(f.etiqueta_path)
    if (!r.ok) continue
    etiquetas.push({ orderNumber: f.order_number, tracking: f.tracking, pdf: r.pdf })
    if (!f.etiqueta_impresa_at) await admin.from('despachos_preparacion').update({ etiqueta_impresa_at: ahora.toISOString() }).eq('group_id', f.group_id).is('etiqueta_impresa_at', null)
    await evento(admin, f.group_id, 'etiqueta_descargada', quien, { tracking: f.tracking, nota: 'todas' })
  }
  return etiquetas.length > 0 ? { etiquetas } : { error: 'No hay etiquetas para descargar.' }
}

// --- Acciones del operador --------------------------------------------------------

export async function marcarPreparado(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const t = await tomar(groupId, ahora)
  if ('error' in t) return t
  if (t.fila.sin_stock_at) return { error: 'Este pedido está avisado como sin stock. Primero tocá «Ya lo tengo».' }
  if (!t.fila.etiqueta_impresa_at) return { error: 'Primero imprimí la etiqueta de este pedido.' }
  const iso = ahora.toISOString()
  const { data } = await t.admin.from('despachos_preparacion')
    .update({ preparado_at: iso, preparado_por: quien.id, preparado_nombre: quien.nombre, actualizado_at: iso })
    .eq('group_id', groupId).is('preparado_at', null).is('anulado_at', null).is('retirado_at', null).is('sin_stock_at', null).select('group_id')
  if ((data ?? []).length === 0) {
    const f = await leerFila(t.admin, groupId)
    return { error: f?.preparado_at ? `Ya lo marcó ${f.preparado_nombre ?? 'otra persona'} a las ${horaAR(f.preparado_at)}.` : YA_NO_ESTA }
  }
  await evento(t.admin, groupId, 'preparado', quien, { tracking: t.fila.tracking })
  return { ok: true }
}

export async function deshacerPreparado(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const admin = createAdminClient()
  const f = await leerFila(admin, groupId)
  if (!f || !f.preparado_at || !abierta(f)) return { error: YA_NO_ESTA }
  if (f.preparado_por !== quien.id) return { error: `Solo ${f.preparado_nombre ?? 'quien lo marcó'} puede deshacerlo.` }
  if (ahora.getTime() - new Date(f.preparado_at).getTime() > MINUTOS_DESHACER * 60_000) return { error: `Pasaron más de ${MINUTOS_DESHACER} minutos: pedinos que lo corrijamos.` }
  const { data } = await admin.from('despachos_preparacion')
    .update({ preparado_at: null, preparado_por: null, preparado_nombre: null, actualizado_at: ahora.toISOString() })
    .eq('group_id', groupId).eq('preparado_por', quien.id).is('retirado_at', null).is('anulado_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  await evento(admin, groupId, 'deshecho', quien)
  return { ok: true }
}

export async function marcarSinStock(groupId: string, motivo: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const nota = motivo.trim().slice(0, 300)
  if (!nota) return { error: 'Contanos en una línea qué pasó con el producto.' }
  const t = await tomar(groupId, ahora)
  if ('error' in t) return t
  const iso = ahora.toISOString()
  const { data } = await t.admin.from('despachos_preparacion')
    .update({ sin_stock_at: iso, sin_stock_por: quien.id, sin_stock_motivo: nota, actualizado_at: iso })
    .eq('group_id', groupId).is('sin_stock_at', null).is('preparado_at', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  const aviso = await crearTareaYAvisar(
    `Genesio no tiene el producto: ${t.fila.order_number}`,
    `${quien.nombre} (Genesio) avisó que no puede preparar el pedido ${t.fila.order_number} (${t.fila.productos ?? 'sin detalle'}, tracking ${t.fila.tracking}).\n\nMotivo: ${nota}\n\nEl pedido salió de su lista «para preparar». Si consiguen el producto pueden tocar «Ya lo tengo» y vuelve solo.`,
    'urgente',
  )
  if ('error' in aviso && aviso.error) {
    // Sin aviso nadie se entera: se deshace la marca para que lo vuelva a intentar
    await t.admin.from('despachos_preparacion')
      .update({ sin_stock_at: null, sin_stock_por: null, sin_stock_motivo: null, actualizado_at: iso })
      .eq('group_id', groupId).eq('sin_stock_por', quien.id).is('anulado_at', null).is('retirado_at', null)
    console.error(`[despacho] no se pudo crear la tarea de «no lo tengo» de ${t.fila.order_number}: ${aviso.error}`)
    return { error: 'No pudimos avisar a GOcelular. Probá de nuevo en un momento.' }
  }
  await evento(t.admin, groupId, 'sin_stock', quien, { nota })
  return { ok: true }
}

export async function revertirSinStock(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const admin = createAdminClient()
  const { data } = await admin.from('despachos_preparacion')
    .update({ sin_stock_at: null, sin_stock_por: null, sin_stock_motivo: null, actualizado_at: ahora.toISOString() })
    .eq('group_id', groupId).eq('proveedor', PROVEEDOR_GENESIO).not('sin_stock_at', 'is', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  await evento(admin, groupId, 'sin_stock_revertido', quien)
  return { ok: true }
}

export async function marcarAvisoVisto(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const admin = createAdminClient()
  const { data } = await admin.from('despachos_preparacion')
    .update({ aviso_visto_at: ahora.toISOString(), aviso_visto_por: quien.id })
    .eq('group_id', groupId).eq('proveedor', PROVEEDOR_GENESIO).not('anulado_at', 'is', null).is('aviso_visto_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  await evento(admin, groupId, 'aviso_visto', quien)
  return { ok: true }
}
