// Portal de despachos para Genesio: lecturas y escrituras. SIN 'use server':
// nada de acá se llama desde el navegador; lo envuelven lib/actions/despacho-portal.ts
// (operador de Genesio) y despacho-etiquetas.ts (Yami), que validan la sesión.
// Toda escritura revalida contra GoMarket EN VIVO. Trae nombres de clientes: no loguear filas.
// Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md y
// 2026-12-29-genesio-genera-etiquetas-design.md (el operador genera la etiqueta).

import { revalidatePath, revalidateTag } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getLocalesVivo } from '@/lib/actions/despachos-locales'
import { crearTareaYAvisar } from '@/lib/backlog-server'
import { guardarEtiqueta, obtenerEtiqueta, rutaEtiqueta } from '@/lib/etiqueta-local'
import { getEtiquetaLocal, postEtiquetaLocal } from '@/lib/gocelular-webhook'
import type { PedidoLocal } from '@/lib/despachos-locales'
import {
  MINUTOS_DESHACER, MINUTOS_GENERANDO, PROVEEDOR_GENESIO, armarPortal, cambiosDeSincronizacion, candidatosEtiqueta, clasificarGet, clasificarPost,
  diaHabilDe, esperaEtiqueta, etiquetaVigente, tableroDeposito, veGenesio,
  type CandidatoEtiqueta, type DatosPortal, type FilaPreparacion, type OrigenTrabado, type TableroDeposito, claveProducto,
  tituloNoEntregar,
} from '@/lib/despacho-genesio'

type Admin = ReturnType<typeof createAdminClient>
export interface Quien { id: string; nombre: string }
type Resultado = { ok: true } | { error: string }

const PAGINA = 1000
const SIN_GOMARKET = 'No pudimos consultar GoMarket. Probá de nuevo en unos minutos.'
const YA_NO_ESTA = 'Este pedido ya no está para preparar. Actualizá la lista.'
const CLAVE_DESDE = 'despacho_genesio_desde'
const TABLA = 'despachos_preparacion'
// 'pedidos-locales' = TAG_PEDIDOS_LOCALES de lib/gocelular (no se importa para no arrastrar el cliente de la réplica)
const TAG_LOCALES = 'pedidos-locales'
/** Etiquetas que una corrida baja de GOcelular como máximo (cada una es un pedido HTTP) */
const MAX_IMPORTAR = 25
/** Al abrir el portal solo unas pocas, para no demorar la pantalla: el resto lo hace el cron */
const MAX_IMPORTAR_PORTAL = 3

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
function vigente(f: FilaPreparacion | null, pedidos: PedidoLocal[], ahora: Date): f is FilaPreparacion {
  if (!f || !abierta(f)) return false
  return etiquetaVigente(f, pedidos.find(x => x.groupId === f.group_id), ahora.getTime())
}

/**
 * Lee el pedido en vivo y su fila; devuelve el error que hay que mostrarle al operador si no se puede seguir.
 * Con `sinEtiqueta` también vale un pedido listo al que todavía no le generaron la etiqueta.
 */
async function tomar(groupId: string, ahora: Date, sinEtiqueta = false): Promise<{ admin: Admin; fila: FilaPreparacion } | { error: string }> {
  const admin = createAdminClient()
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  const fila = await leerFila(admin, groupId)
  if (vigente(fila, pedidos, ahora)) return { admin, fila }
  if (sinEtiqueta && fila && abierta(fila) && esperaEtiqueta(fila, pedidos.find(x => x.groupId === groupId))) return { admin, fila }
  return { error: YA_NO_ESTA }
}

const FILA_NUEVA = {
  tracking: null, etiqueta_path: null, etiqueta_cargada_at: null, etiqueta_cargada_por: null, etiqueta_impresa_at: null,
  preparado_at: null, preparado_por: null, preparado_nombre: null,
  sin_stock_at: null, sin_stock_por: null, sin_stock_motivo: null,
  anulado_at: null, anulado_motivo: null, aviso_visto_at: null, aviso_visto_por: null,
  retirado_at: null, retirado_sin_marcar: false,
  generando_at: null, trabado_at: null, trabado_motivo: null, trabado_origen: null,
  error_etiqueta_at: null, error_etiqueta_por: null, error_etiqueta_motivo: null,
}

/** Da de alta el pedido en el portal, todavía sin etiqueta. Una fila anulada vuelve a empezar de cero. */
async function darDeAlta(admin: Admin, a: { groupId: string; orderNumber: string; productos: string; listoAt: string }, reusa: boolean, iso: string): Promise<boolean> {
  const fila = { ...FILA_NUEVA, group_id: a.groupId, proveedor: PROVEEDOR_GENESIO, order_number: a.orderNumber, productos: a.productos, listo_at: a.listoAt, corte: diaHabilDe(a.listoAt), actualizado_at: iso }
  if (reusa) {
    const { data } = await admin.from(TABLA).update(fila).eq('group_id', a.groupId).not('anulado_at', 'is', null).select('group_id')
    if ((data ?? []).length === 0) return false
  } else {
    // Si otra corrida la creó recién, no se pisa
    const { error } = await admin.from(TABLA).upsert(fila, { onConflict: 'group_id', ignoreDuplicates: true })
    if (error) return false
  }
  await evento(admin, a.groupId, 'listo', null)
  return true
}

/** Baja el PDF de GOcelular y lo deja guardado para el pedido. Sin PDF devuelve el código de por qué. */
async function bajarPdf(admin: Admin, groupId: string, tracking: string, iso: string): Promise<{ pdf: Buffer } | { pdf: null; code: string }> {
  const r = await getEtiquetaLocal(groupId)
  if (!r.ok) return { pdf: null, code: r.code }
  const path = rutaEtiqueta(PROVEEDOR_GENESIO, groupId, tracking)
  if (!(await guardarEtiqueta(path, r.pdf)).ok) return { pdf: null, code: 'no_se_guardo' }
  await admin.from(TABLA).update({ etiqueta_path: path, actualizado_at: iso }).eq('group_id', groupId).eq('tracking', tracking)
  return { pdf: r.pdf }
}

/** Deja el pedido en «Trabados» y avisa una sola vez. */
async function trabar(admin: Admin, f: { group_id: string; order_number: string; productos: string | null }, motivo: string, origen: OrigenTrabado, quien: Quien | null, iso: string): Promise<boolean> {
  const nota = motivo.trim().slice(0, 300) || 'GOcelular no informó el motivo'
  const { data } = await admin.from(TABLA)
    .update({ trabado_at: iso, trabado_motivo: nota, trabado_origen: origen, generando_at: null, actualizado_at: iso })
    .eq('group_id', f.group_id).is('trabado_at', null).is('tracking', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((data ?? []).length === 0) {
    // Ya estaba trabado: se actualiza el motivo, sin avisar de nuevo
    await admin.from(TABLA).update({ trabado_motivo: nota, trabado_origen: origen, generando_at: null, actualizado_at: iso }).eq('group_id', f.group_id).is('tracking', null).not('trabado_at', 'is', null)
    return false
  }
  await evento(admin, f.group_id, 'trabado', quien, { nota })
  const aviso = await crearTareaYAvisar(
    `Genesio no puede generar la etiqueta: ${f.order_number}`,
    `${origen === 'atencion' ? 'GoMarket dejó en «Requiere atención» el pedido' : `${quien?.nombre ?? 'Un operador'} (Genesio) quiso generar la etiqueta del pedido`} ${f.order_number} (${f.productos ?? 'sin detalle'}) y no se puede etiquetar.\n\nMotivo: ${nota}\n\nEn el portal de Genesio aparece en «Trabados». ${origen === 'dudoso' ? 'No se pudo confirmar si el envío de Andreani llegó a crearse: hay que mirar la orden en el admin de GoMarket antes de hacer nada. Si la etiqueta existe, el portal la toma solo; si no, avisanos para destrabarlo. Genesio NO puede reintentar, para no duplicar el envío.' : 'Hay que resolverlo en el admin de GoMarket (peso y medidas del producto, o la atención de la orden). Cuando quede resuelto, Genesio genera la etiqueta desde su portal.'}`,
    'urgente',
  )
  if ('error' in aviso && aviso.error) console.error(`[despacho] no se pudo crear la tarea de trabado de ${f.order_number}: ${aviso.error}`)
  return true
}

// --- Sincronización -----------------------------------------------------------

/**
 * Anula lo que se canceló, tuvo arrepentimiento o cambió de etiqueta, y cierra
 * lo que Andreani ya retiró. Cada escritura es condicional (solo si la fila
 * sigue abierta), así dos corridas a la vez no duplican el aviso. Lanza si
 * GoMarket no responde, sin escribir nada.
 */
export async function sincronizarPreparacion(ahora: Date = new Date(), pedidosLeidos?: PedidoLocal[], maxImportar: number = MAX_IMPORTAR, revisarCandados = true): Promise<{ anulados: number; noEntregar: number; retirados: number; altas: number; importadas: number; trabados: number }> {
  const admin = createAdminClient()
  const pedidos = pedidosLeidos ?? await getLocalesVivo(ahora)
  const filas = await leerFilas(admin)
  const iso = ahora.toISOString()
  const cambios = cambiosDeSincronizacion(pedidos, filas, iso, await leerDesde(admin))
  const res = { anulados: 0, noEntregar: 0, retirados: 0, altas: 0, importadas: 0, trabados: 0 }

  for (const a of cambios.anular) {
    // La réplica muestra el pedido sin etiqueta: si GOcelular dice que el envío existe, es la réplica la que está atrasada
    if (a.confirmar && ['creada', 'generando'].includes(clasificarGet(await getEtiquetaLocal(a.groupId)))) continue
    const { data } = await admin.from('despachos_preparacion')
      .update({ anulado_at: iso, anulado_motivo: a.motivo, actualizado_at: iso })
      .eq('group_id', a.groupId).is('anulado_at', null).is('retirado_at', null).select('group_id, order_number, productos, tracking, preparado_at')
    const f = (data ?? [])[0] as { order_number: string; productos: string | null; tracking: string | null; preparado_at: string | null } | undefined
    if (!f) continue
    res.anulados++
    await evento(admin, a.groupId, 'anulado', null, { tracking: f.tracking, nota: a.motivo })
    // Se decide con la fila recién anulada: un tilde pudo entrar después de la lectura
    if (!f.preparado_at) continue
    const porque = a.motivo === 'cancelado' ? 'el pedido se canceló' : a.motivo === 'arrepentimiento' ? 'el cliente se arrepintió' : a.motivo === 'ya_no_corresponde' ? 'el pedido dejó de salir del depósito de Genesio' : 'la etiqueta cambió y hay que reimprimirla'
    const aviso = await crearTareaYAvisar(
      tituloNoEntregar(f.order_number),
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

  // Pedidos que quedaron listos: entran al portal sin etiqueta
  const existentes = new Set(filas.map(f => f.group_id))
  for (const a of cambios.altas) if (await darDeAlta(admin, a, existentes.has(a.groupId), iso)) res.altas++

  const datos = new Map(pedidos.map(p => [p.groupId, p]))
  const paraAviso = (groupId: string) => { const p = datos.get(groupId); return { group_id: groupId, order_number: p?.orderNumber ?? groupId, productos: p?.productos ?? null } }
  for (const t of cambios.trabar) if (await trabar(admin, paraAviso(t.groupId), t.motivo, 'atencion', null, iso)) res.trabados++
  for (const groupId of cambios.destrabar) {
    const { data } = await admin.from(TABLA).update({ trabado_at: null, trabado_motivo: null, trabado_origen: null, actualizado_at: iso })
      .eq('group_id', groupId).eq('trabado_origen', 'atencion').is('tracking', null).select('group_id')
    if ((data ?? []).length > 0) await evento(admin, groupId, 'destrabado', null)
  }

  // Etiquetas que ya existen en GoMarket (generadas por fuera, o cuya respuesta no nos llegó)
  for (const i of cambios.importar.slice(0, maxImportar)) {
    const { data } = await admin.from(TABLA)
      .update({ tracking: i.tracking, etiqueta_cargada_at: i.etiquetaAt ?? iso, generando_at: null, trabado_at: null, trabado_motivo: null, trabado_origen: null, actualizado_at: iso })
      .eq('group_id', i.groupId).is('tracking', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
    if ((data ?? []).length > 0) await evento(admin, i.groupId, 'etiqueta_importada', null, { tracking: i.tracking })
    if ((await bajarPdf(admin, i.groupId, i.tracking, iso)).pdf) res.importadas++
  }

  // Candados colgados: se le pregunta a GOcelular qué pasó con el envío
  for (const groupId of revisarCandados ? cambios.revisarGenerando.slice(0, MAX_IMPORTAR) : []) {
    const g = await getEtiquetaLocal(groupId)
    const que = clasificarGet(g)
    if (que === 'reintentar') await admin.from(TABLA).update({ generando_at: null, actualizado_at: iso }).eq('group_id', groupId).is('tracking', null)
    else if (que === 'trabado' && await trabar(admin, paraAviso(groupId), (!g.ok && g.mensaje) || 'GOcelular no informó qué pasó con el envío.', 'dudoso', null, iso)) res.trabados++
  }
  if (res.altas + res.importadas > 0) revalidateTag(TAG_LOCALES)
  return res
}

// --- Lecturas -------------------------------------------------------------------

/** Lo que ve el operador. Sincroniza antes de mostrar. Si GoMarket no responde, lo dice: nunca una lista vacía. */
export async function leerPortal(quien: Quien, ahora: Date = new Date()): Promise<{ datos: DatosPortal | null; error: string | null }> {
  try {
    const pedidos = await getLocalesVivo(ahora)
    // Liviano: los candados colgados los revisa el cron, no la carga de la pantalla
    await sincronizarPreparacion(ahora, pedidos, MAX_IMPORTAR_PORTAL, false)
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
      // Si ya estaba en el portal esperando etiqueta, conserva cuándo quedó listo
      const previa = filas.find(f => f.group_id === c.groupId && !f.anulado_at)
      const listo = previa?.listo_at ?? iso
      const { error } = await admin.from('despachos_preparacion').upsert({
        ...FILA_NUEVA,
        group_id: c.groupId, proveedor: PROVEEDOR_GENESIO, order_number: c.orderNumber, tracking: c.tracking, productos: p.productos,
        etiqueta_path: path, etiqueta_cargada_at: iso, etiqueta_cargada_por: quien.id,
        listo_at: listo, corte: diaHabilDe(listo), actualizado_at: iso,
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
  let pdf: Buffer | null = null
  if (t.fila.etiqueta_path) {
    const r = await obtenerEtiqueta(t.fila.etiqueta_path)
    if (!r.ok) return { error: 'No encontramos la etiqueta de este pedido. Avisanos.' }
    pdf = r.pdf
  } else {
    // Tiene seguimiento pero el PDF no se pudo guardar al generarla: se vuelve a pedir
    pdf = (await bajarPdf(t.admin, groupId, t.fila.tracking!, ahora.toISOString())).pdf
    if (!pdf) return { error: 'La etiqueta todavía no está disponible. Probá de nuevo en un minuto.' }
  }
  if (!t.fila.etiqueta_impresa_at) {
    await t.admin.from('despachos_preparacion').update({ etiqueta_impresa_at: ahora.toISOString() }).eq('group_id', groupId).is('etiqueta_impresa_at', null)
  }
  await evento(t.admin, groupId, 'etiqueta_descargada', quien, { tracking: t.fila.tracking })
  return { pdf, orderNumber: t.fila.order_number }
}

/** Las etiquetas de todo lo que está para preparar, con una sola lectura de GoMarket. Las marca como impresas. */
export async function descargarPendientes(quien: Quien, ahora: Date = new Date(), sku?: string): Promise<{ etiquetas: { orderNumber: string; tracking: string; pdf: Buffer }[] } | { error: string }> {
  const admin = createAdminClient()
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  // Con `sku`, solo los pedidos que llevan ese producto
  const clave = sku?.trim().toUpperCase()
  const lleva = (groupId: string) => !clave || Boolean(pedidos.find(p => p.groupId === groupId)?.items.some(i => claveProducto(i) === clave))
  const pendientes = (await leerFilas(admin)).filter(f => vigente(f, pedidos, ahora) && f.etiqueta_path && !f.preparado_at && !f.sin_stock_at && !f.error_etiqueta_at && lleva(f.group_id))
  const etiquetas: { orderNumber: string; tracking: string; pdf: Buffer }[] = []
  for (const f of pendientes) {
    const r = await obtenerEtiqueta(f.etiqueta_path)
    if (!r.ok) continue
    etiquetas.push({ orderNumber: f.order_number, tracking: f.tracking ?? '', pdf: r.pdf })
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
  if (t.fila.error_etiqueta_at) return { error: 'Avisaste que esta etiqueta se generó por error. Si era correcta, tocá «Era correcta, la preparo».' }
  if (!t.fila.etiqueta_impresa_at) return { error: 'Primero imprimí la etiqueta de este pedido.' }
  const iso = ahora.toISOString()
  const { data } = await t.admin.from('despachos_preparacion')
    .update({ preparado_at: iso, preparado_por: quien.id, preparado_nombre: quien.nombre, actualizado_at: iso })
    .eq('group_id', groupId).is('preparado_at', null).is('anulado_at', null).is('retirado_at', null).is('sin_stock_at', null).is('error_etiqueta_at', null).select('group_id')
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
  // Vale también antes de generar la etiqueta: así no se libera la factura de algo que no está
  const t = await tomar(groupId, ahora, true)
  if ('error' in t) return t
  const iso = ahora.toISOString()
  const { data } = await t.admin.from('despachos_preparacion')
    .update({ sin_stock_at: iso, sin_stock_por: quien.id, sin_stock_motivo: nota, actualizado_at: iso })
    .eq('group_id', groupId).is('sin_stock_at', null).is('preparado_at', null).is('anulado_at', null).is('retirado_at', null).is('generando_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: t.fila.generando_at ? 'Se está generando la etiqueta de este pedido. Esperá un momento y actualizá la lista.' : YA_NO_ESTA }
  const aviso = await crearTareaYAvisar(
    `Genesio no tiene el producto: ${t.fila.order_number}`,
    `${quien.nombre} (Genesio) avisó que no puede preparar el pedido ${t.fila.order_number} (${t.fila.productos ?? 'sin detalle'}, ${t.fila.tracking ? `tracking ${t.fila.tracking}` : 'todavía sin etiqueta'}).\n\nMotivo: ${nota}\n\nEl pedido salió de su lista «para preparar». Si consiguen el producto pueden tocar «Ya lo tengo» y vuelve solo.`,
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
    .eq('group_id', groupId).eq('proveedor', PROVEEDOR_GENESIO).not('anulado_at', 'is', null).is('aviso_visto_at', null).select('group_id, order_number')
  const fila = (data ?? [])[0] as { order_number: string } | undefined
  if (!fila) return { error: YA_NO_ESTA }
  await evento(admin, groupId, 'aviso_visto', quien)
  // El paquete ya está apartado: la tarea que lo pedía no tiene nada más para hacer
  const { error } = await admin.from('backlog_operaciones').update({ realizado_at: ahora.toISOString() }).eq('titulo', tituloNoEntregar(fila.order_number)).is('realizado_at', null)
  if (error) console.error(`[despacho] no se pudo cerrar la tarea NO ENTREGAR de ${fila.order_number}: ${error.message}`)
  else revalidatePath('/notas')
  return { ok: true }
}

// --- Generar la etiqueta ---------------------------------------------------------

const GENERANDO = 'La etiqueta se está generando. Va a aparecer en unos minutos: no la pidas de nuevo.'
const OTRO_GENERA = 'Otra persona ya está generando esta etiqueta. Esperá un momento y actualizá la lista.'
const NO_SE_SABE = 'No pudimos confirmar si la etiqueta se generó. Ya avisamos a GOcelular: no la pidas de nuevo.'

/**
 * El operador pide la etiqueta de Andreani. Para GoMarket eso significa «paquete
 * preparado» y libera la factura. Un candado evita dos pedidos a la vez, y ante
 * una respuesta dudosa NO se repite el POST: se consulta qué pasó con el envío.
 */
export async function generarEtiqueta(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<{ ok: true; aviso?: string } | { error: string }> {
  const admin = createAdminClient()
  let pedidos: PedidoLocal[]
  try { pedidos = await getLocalesVivo(ahora) } catch { return { error: SIN_GOMARKET } }
  const p = pedidos.find(x => x.groupId === groupId)
  let f = await leerFila(admin, groupId)
  if (f?.tracking && abierta(f)) return { error: 'Este pedido ya tiene etiqueta. Actualizá la lista.' }
  if (!p || !veGenesio(p)) return { error: YA_NO_ESTA }
  if (p.requiereAtencion) return { error: 'GOcelular está revisando este pedido: todavía no se puede generar la etiqueta.' }
  const iso = ahora.toISOString()
  // Quedó listo recién y la sincronización todavía no lo dio de alta
  const reusable = Boolean(f?.anulado_at && !(f.preparado_at && !f.aviso_visto_at))
  if (!f || reusable) {
    await darDeAlta(admin, { groupId, orderNumber: p.orderNumber, productos: p.productos, listoAt: p.liberadoAt ?? p.estadoDesde }, Boolean(f), iso)
    f = await leerFila(admin, groupId)
  }
  if (!f || !abierta(f)) return { error: YA_NO_ESTA }
  if (f.sin_stock_at) return { error: 'Este pedido está avisado como sin stock. Primero tocá «Ya lo tengo».' }

  if (f.trabado_at && f.trabado_origen === 'dudoso') return { error: 'No pudimos confirmar si la etiqueta de este pedido se generó. Lo estamos revisando: no la pidas de nuevo.' }

  // Un candado anterior: vigente es de otra persona; vencido solo se suelta si GOcelular confirma que no hay envío
  if (f.generando_at) {
    if (ahora.getTime() - new Date(f.generando_at).getTime() <= MINUTOS_GENERANDO * 60_000) return { error: OTRO_GENERA }
    const previo = await getEtiquetaLocal(groupId)
    const estado = clasificarGet(previo)
    if (estado === 'creada' || estado === 'generando') return { ok: true, aviso: GENERANDO }
    if (estado === 'trabado') {
      await trabar(admin, f, (!previo.ok && previo.mensaje) || 'GOcelular no informó qué pasó con el envío.', 'dudoso', quien, iso)
      return { error: NO_SE_SABE }
    }
    await admin.from(TABLA).update({ generando_at: null }).eq('group_id', groupId).eq('generando_at', f.generando_at).is('tracking', null)
  }
  const candado = await admin.from(TABLA).update({ generando_at: iso, actualizado_at: iso })
    .eq('group_id', groupId).is('tracking', null).is('generando_at', null).is('sin_stock_at', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((candado.data ?? []).length === 0) return { error: OTRO_GENERA }
  const soltar = () => admin.from(TABLA).update({ generando_at: null, actualizado_at: iso }).eq('group_id', groupId).eq('generando_at', iso)

  const r = await postEtiquetaLocal(groupId)
  if (r.ok) {
    const tracking = r.trackings[0]
    const guardado = await admin.from(TABLA)
      .update({ tracking, etiqueta_cargada_at: iso, etiqueta_cargada_por: quien.id, generando_at: null, trabado_at: null, trabado_motivo: null, trabado_origen: null, actualizado_at: iso })
      .eq('group_id', groupId).is('tracking', null).select('group_id')
    // El envío existe pero no lo pudimos anotar: el candado queda y la sincronización lo trae de GoMarket
    if (guardado.error || (guardado.data ?? []).length === 0) {
      console.error(`[despacho] etiqueta de ${p.orderNumber} generada sin poder guardar el seguimiento`)
      return { ok: true, aviso: GENERANDO }
    }
    await evento(admin, groupId, 'etiqueta_generada', quien, { tracking, nota: r.trackings.length > 1 ? `caja 2: ${r.trackings.slice(1).join(', ')}` : null })
    revalidateTag(TAG_LOCALES)
    const bajada = await bajarPdf(admin, groupId, tracking, iso)
    if (bajada.pdf) return { ok: true }
    if (bajada.code === 'etiquetas_separadas') {
      // Dos cajas sin agrupador: GOcelular no las entrega en un solo PDF y el portal no las puede unir
      const aviso = await crearTareaYAvisar(
        `Genesio necesita las dos etiquetas de ${f.order_number}`,
        `${quien.nombre} (Genesio) generó la etiqueta del pedido ${f.order_number} (${f.productos ?? 'sin detalle'}), que sale en dos cajas (trackings ${r.trackings.join(' y ')}). GOcelular las entrega por separado y el portal no las puede mostrar.\n\nHay que bajar las dos del admin de GoMarket y pasárselas a Genesio.`,
        'urgente',
      )
      if ('error' in aviso && aviso.error) console.error(`[despacho] no se pudo crear la tarea de dos etiquetas de ${f.order_number}: ${aviso.error}`)
      return { ok: true, aviso: 'Etiqueta generada. Este pedido lleva dos cajas y sus etiquetas te las mandamos nosotros: ya avisamos a GOcelular.' }
    }
    return { ok: true, aviso: 'Etiqueta generada. El PDF todavía no está disponible: tocá «Imprimir etiqueta» en un minuto.' }
  }

  let que = clasificarPost(r)
  let motivo = r.mensaje
  let origen: OrigenTrabado = 'generar'
  // Sin respuesta clara, o «no generable» (puede ser que el envío ya exista): se pregunta por el envío
  if (que === 'consultar' || r.code === 'no_generable') {
    const g = await getEtiquetaLocal(groupId)
    const estado = clasificarGet(g)
    if (estado === 'creada' || estado === 'generando') return { ok: true, aviso: GENERANDO }   // el candado queda: lo completa la sincronización
    if (que === 'consultar' && estado === 'reintentar') {
      // Sin respuesta, el pedido puede seguir en curso del otro lado: no se suelta ahora, lo decide la sincronización a los 10 minutos
      if (r.status === 0) return { ok: true, aviso: GENERANDO }
      que = 'reintentar'
    } else if (que === 'consultar') { que = 'trabado'; origen = 'dudoso'; if (!g.ok && g.mensaje) motivo = g.mensaje }
    else que = 'trabado'
  }
  if (que === 'reintentar') { await soltar(); return { error: 'GOcelular no pudo generar la etiqueta en este momento. Probá de nuevo en un minuto.' } }
  if (que === 'error') {
    await soltar()
    console.error(`[despacho] generar etiqueta de ${p.orderNumber}: ${r.status} ${r.code}`)
    return { error: 'No pudimos generar la etiqueta. Avisanos.' }
  }
  await trabar(admin, f, motivo, origen, quien, iso)
  return { error: origen === 'dudoso' ? NO_SE_SABE : 'GOcelular no pudo generar la etiqueta de este pedido. Ya les avisamos: va a aparecer en «Trabados» hasta que lo resuelvan.' }
}

/** El operador avisa que generó la etiqueta por error: sale de «para preparar» y nos llega una tarea urgente. */
export async function marcarErrorEtiqueta(groupId: string, motivo: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const nota = motivo.trim().slice(0, 300)
  if (!nota) return { error: 'Contanos en una línea qué pasó.' }
  const t = await tomar(groupId, ahora)
  if ('error' in t) return t
  if (t.fila.preparado_at) return { error: 'Este pedido ya está marcado como preparado.' }
  const iso = ahora.toISOString()
  const { data } = await t.admin.from(TABLA)
    .update({ error_etiqueta_at: iso, error_etiqueta_por: quien.id, error_etiqueta_motivo: nota, actualizado_at: iso })
    .eq('group_id', groupId).is('error_etiqueta_at', null).is('preparado_at', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  const aviso = await crearTareaYAvisar(
    `Genesio generó una etiqueta por error: ${t.fila.order_number}`,
    `${quien.nombre} (Genesio) avisó que generó por error la etiqueta del pedido ${t.fila.order_number} (${t.fila.productos ?? 'sin detalle'}, tracking ${t.fila.tracking}).\n\nMotivo: ${nota}\n\nAl generarse la etiqueta GoMarket dio el paquete por preparado y liberó la factura: hay que resolverlo con GoMarket (anular el envío o dejarlo como está).\n\nEl pedido salió de su lista «para preparar». Si la etiqueta era correcta pueden tocar «Era correcta, la preparo» y vuelve solo.`,
    'urgente',
  )
  if ('error' in aviso && aviso.error) {
    // Sin aviso nadie se entera: se deshace la marca para que lo vuelva a intentar
    await t.admin.from(TABLA).update({ error_etiqueta_at: null, error_etiqueta_por: null, error_etiqueta_motivo: null, actualizado_at: iso })
      .eq('group_id', groupId).eq('error_etiqueta_por', quien.id).is('anulado_at', null).is('retirado_at', null)
    console.error(`[despacho] no se pudo crear la tarea de etiqueta por error de ${t.fila.order_number}: ${aviso.error}`)
    return { error: 'No pudimos avisar a GOcelular. Probá de nuevo en un momento.' }
  }
  await evento(t.admin, groupId, 'etiqueta_error', quien, { tracking: t.fila.tracking, nota })
  return { ok: true }
}

export async function revertirErrorEtiqueta(groupId: string, quien: Quien, ahora: Date = new Date()): Promise<Resultado> {
  const admin = createAdminClient()
  const { data } = await admin.from(TABLA)
    .update({ error_etiqueta_at: null, error_etiqueta_por: null, error_etiqueta_motivo: null, actualizado_at: ahora.toISOString() })
    .eq('group_id', groupId).eq('proveedor', PROVEEDOR_GENESIO).not('error_etiqueta_at', 'is', null).is('anulado_at', null).is('retirado_at', null).select('group_id')
  if ((data ?? []).length === 0) return { error: YA_NO_ESTA }
  await evento(admin, groupId, 'etiqueta_error_revertido', quien)
  return { ok: true }
}
