// Aplicación de los comprobantes de un pedido: lectura → decisión → escritura en
// pedido_comprobantes y flujo_egresos. Sin 'use server' para recibir el cliente
// de Supabase por parámetro (los wrappers viven en lib/actions/comprobantes.ts).
//
// Lo peor que puede pasar acá es duplicar un egreso o cargar un monto mal en el
// flujo real. La idempotencia no depende de un "ya existe" leído antes (dos
// subidas simultáneas lo pasan las dos): el comprobante se escribe con upsert
// por factura_path (UNIQUE) y los egresos chocan contra el índice único
// (comprobante_id, tramo); ese choque (23505) significa "ya los cargó la otra".
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Pedido } from '@/lib/actions/compras'
import { sumarDias } from '@/lib/dias-habiles'
import { hoyArgentina } from '@/lib/fecha-ar'
import { CUITS_EXTRA } from './cuits'
import {
  decidir,
  normalizarCuit,
  normalizarNumero,
  DIAS_DUPLICADO_MANUAL,
  type ComprobantePrevio,
  type EgresoManual,
  type Lectura,
  type TipoComprobante,
} from './decision'
import { fechasDePago, repartir } from './fechas-pago'
import { leerComprobante } from './lectura'
import { condicionDePedido, type CondicionPago } from './plazos'
import { MOTIVO_SIN_EGRESO_MANUAL, type ComprobanteVista, type EstadoComprobante } from './tipos'

type Sb = SupabaseClient

export const BUCKET_FACTURAS = 'facturas-pedidos'
export const MOTIVO_ERROR_LECTURA = 'No se pudo leer el archivo'
export const MOTIVO_EGRESO_SIN_CERRAR = 'El egreso se cargó pero no se terminó de guardar el comprobante: revisalo'
const MOTIVO_SIN_FECHA_TOTAL = 'No se pudo leer la fecha o el importe del comprobante'
const MOTIVO_SIN_PLAZO = 'El proveedor no tiene el plazo de pago cargado'
const TIPOS: TipoComprobante[] = ['factura', 'proforma', 'nota_credito', 'otro']
const PAGINA = 1000

const MIME_POR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
}

/** Mime del blob; si viene vacío o genérico, por la extensión del path. */
export function mimeDeArchivo(tipoBlob: string | null | undefined, path: string): string {
  const t = (tipoBlob ?? '').split(';')[0].trim().toLowerCase()
  if (t && t !== 'application/octet-stream' && t !== 'binary/octet-stream') return t
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return MIME_POR_EXTENSION[ext] ?? t
}

/** YYYY-MM-DD de una fecha que existe (la columna es date: una fecha imposible rompería el upsert). */
export function fechaValida(iso: string | null | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const d = new Date(iso + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso
}

const esDuplicada = (e: { code?: string } | null) => e?.code === '23505'
const ahora = () => new Date().toISOString()

function falla(contexto: string, e: { message: string } | null): never {
  throw new Error(`${contexto}: ${e?.message ?? 'sin respuesta'}`)
}

// ─── Lecturas de apoyo ─────────────────────────────────────────────────────

async function leerPedido(sb: Sb, pedidoId: string): Promise<Pedido | null> {
  const { data, error } = await sb.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).maybeSingle()
  if (error) falla('Leyendo el pedido', error)
  return data ? (JSON.parse((data as { value: string }).value) as Pedido) : null
}

async function leerProveedor(sb: Sb, proveedorId: string): Promise<{ cuit: string | null; plazo_dias: number[] | null } | null> {
  const { data, error } = await sb.from('compras_proveedores').select('cuit, plazo_dias').eq('id', proveedorId).maybeSingle()
  if (error) falla('Leyendo el proveedor', error)
  return (data as { cuit: string | null; plazo_dias: number[] | null } | null) ?? null
}

function cuitsDe(cuit: string | null | undefined): string[] {
  if (!cuit) return []
  const extra = CUITS_EXTRA[cuit] ?? CUITS_EXTRA[normalizarCuit(cuit)] ?? []
  return [cuit, ...extra]
}

const plataformaDe = (p: Pick<Pedido, 'plataforma'> | null): 'gocelular' | 'gomarket' =>
  p?.plataforma === 'gomarket' ? 'gomarket' : 'gocelular'

/** Todas las filas de una consulta, de a PAGINA (supabase-js corta en 1000). El orden estable lo pone `armar`. */
async function todas<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, contexto: string): Promise<T[]> {
  const out: T[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await armar(desde, desde + PAGINA - 1)
    if (error) falla(contexto, error)
    const filas = (data ?? []) as T[]
    out.push(...filas)
    if (filas.length < PAGINA) return out
  }
}

const COLS_PREVIO = 'id, pedido_id, factura_path, tipo, numero, cuit_emisor, fecha_documento, total, estado'
type FilaPrevio = ComprobantePrevio & { factura_path: string }

// Lo que decision.ts pide en `previos`: TODOS los comprobantes con el mismo
// CUIT+tipo+número (de cualquier pedido) más todos los del mismo pedido. El
// número se compara normalizado ('0003-00012345' = '0003 00012345'), cosa que
// PostgREST no puede filtrar: se traen los del mismo tipo y se filtra acá.
// Se excluye el propio archivo: en una ejecución simultánea la otra ya pudo
// escribirlo y se vería a sí mismo como "ya cargado".
async function leerPrevios(sb: Sb, pedidoId: string, facturaPath: string, lectura: Lectura): Promise<ComprobantePrevio[]> {
  const delPedido = await todas<FilaPrevio>(
    (a, z) => sb.from('pedido_comprobantes').select(COLS_PREVIO).eq('pedido_id', pedidoId).order('id').range(a, z),
    'Leyendo los comprobantes del pedido',
  )
  let mismos: FilaPrevio[] = []
  const numero = normalizarNumero(lectura.numero)
  if (numero !== '' && lectura.tipo) {
    const cuit = normalizarCuit(lectura.cuit_emisor)
    const delTipo = await todas<FilaPrevio>(
      (a, z) => sb.from('pedido_comprobantes').select(COLS_PREVIO).eq('tipo', lectura.tipo as string).order('id').range(a, z),
      'Buscando comprobantes repetidos',
    )
    mismos = delTipo.filter(p => normalizarNumero(p.numero) === numero && normalizarCuit(p.cuit_emisor) === cuit)
  }
  const porId = new Map<string, FilaPrevio>()
  for (const p of [...delPedido, ...mismos]) if (p.factura_path !== facturaPath) porId.set(p.id, p)
  return [...porId.values()].map(p => ({
    id: p.id, pedido_id: p.pedido_id, tipo: p.tipo, numero: p.numero, cuit_emisor: p.cuit_emisor,
    fecha_documento: p.fecha_documento, total: p.total === null ? null : Number(p.total), estado: p.estado,
  }))
}

// Egresos cargados a mano de las columnas de compras. Todos los tramos caen
// después de la fecha del comprobante, así que alcanza con mirar desde
// (fecha − ventana del duplicado).
async function leerEgresosManuales(sb: Sb, lectura: Lectura): Promise<EgresoManual[]> {
  const desde = fechaValida(lectura.fecha_documento) ? sumarDias(lectura.fecha_documento, -DIAS_DUPLICADO_MANUAL) : null
  const filas = await todas<EgresoManual>(
    (a, z) => {
      let q = sb.from('flujo_egresos').select('id, flujo_dia, concepto, monto').eq('origen', 'manual').in('concepto', ['GOcelulares', 'GOmarket'])
      if (desde) q = q.gte('flujo_dia', desde)
      return q.order('id').range(a, z)
    },
    'Leyendo los egresos manuales',
  )
  return filas.map(e => ({ flujo_dia: e.flujo_dia, concepto: e.concepto, monto: Number(e.monto) }))
}

async function descargar(sb: Sb, facturaPath: string): Promise<{ bytes: Buffer; mimeType: string }> {
  const { data, error } = await sb.storage.from(BUCKET_FACTURAS).download(facturaPath)
  if (error || !data) falla('Descargando el archivo', error)
  return { bytes: Buffer.from(await data.arrayBuffer()), mimeType: mimeDeArchivo(data.type, facturaPath) }
}

// ─── Escrituras ────────────────────────────────────────────────────────────

/** Campos leídos, listos para la tabla (la fecha solo si existe: la columna es date). */
function camposLeidos(l: Lectura) {
  return {
    tipo: l.tipo,
    numero: l.numero,
    cuit_emisor: l.cuit_emisor,
    fecha_documento: fechaValida(l.fecha_documento) ? l.fecha_documento : null,
    total: l.total,
    moneda: l.moneda,
    confianza: l.confianza,
  }
}

async function actualizarComprobante(sb: Sb, id: string, cambios: Record<string, unknown>): Promise<void> {
  const { error } = await sb.from('pedido_comprobantes').update({ ...cambios, updated_at: ahora() }).eq('id', id)
  if (error) falla('Actualizando el comprobante', error)
}

async function borrarEgresosDe(sb: Sb, comprobanteId: string): Promise<void> {
  const { error } = await sb.from('flujo_egresos').delete().eq('comprobante_id', comprobanteId)
  if (error) falla('Borrando los egresos del comprobante', error)
}

async function insertarEgresos(
  sb: Sb,
  comprobanteId: string,
  egresos: { flujo_dia: string; concepto: string; monto: number; tramo: number }[],
): Promise<void> {
  const filas = egresos.map(e => ({
    flujo_dia: e.flujo_dia,
    concepto: e.concepto,
    monto: e.monto,
    medio_de_pago: 'Transferencia',
    cuotas: 1,
    origen: 'comprobante',
    comprobante_id: comprobanteId,
    tramo: e.tramo,
    editado_manual: false,
  }))
  // Una sola sentencia: todo o nada. Si choca con el índice único es que otra
  // ejecución del mismo archivo ya los cargó: no se duplica ni es error.
  const { error } = await sb.from('flujo_egresos').insert(filas)
  if (error && !esDuplicada(error)) falla('Cargando los egresos', error)
}

// La factura hereda el egreso de su proforma: el mismo egreso (misma fecha)
// pasa a colgar de la factura y toma su total, salvo que alguien lo haya
// editado a mano. Orden pensado para que reintentar sea seguro: primero se
// mueven los egresos, después se ajustan los montos de los que ya son de la
// factura, y al final la proforma queda reemplazada.
async function atar(sb: Sb, facturaId: string, proformaId: string, total: number): Promise<void> {
  const { error: errMover } = await sb.from('flujo_egresos').update({ comprobante_id: facturaId }).eq('comprobante_id', proformaId)
  if (errMover) falla('Pasando el egreso de la proforma a la factura', errMover)

  const { data, error } = await sb
    .from('flujo_egresos')
    .select('id, tramo, editado_manual')
    .eq('comprobante_id', facturaId)
    .order('tramo')
  if (error) falla('Leyendo los egresos heredados', error)
  const heredados = ((data ?? []) as { id: string; tramo: number | null; editado_manual: boolean | null }[])
    .sort((a, b) => (a.tramo ?? 0) - (b.tramo ?? 0))
  if (heredados.length > 0) {
    // Una proforma de contado tiene un solo tramo; si tuviera más, se reparte igual que al generar.
    const montos = repartir(total, heredados.map(() => ({ fecha: '', proporcion: 1 / heredados.length })))
    for (const [i, e] of heredados.entries()) {
      if (e.editado_manual) continue
      const { error: errMonto } = await sb.from('flujo_egresos').update({ monto: montos[i] }).eq('id', e.id).eq('editado_manual', false)
      if (errMonto) falla('Actualizando el monto del egreso', errMonto)
    }
  }
  await actualizarComprobante(sb, proformaId, { estado: 'reemplazada' })
}

// ─── Procesar ──────────────────────────────────────────────────────────────

// Fila de resguardo: antes de leer queda el comprobante en error_lectura. Si la
// función muere a mitad (tiempo máximo de Vercel, caída), la factura no queda
// sin comprobante ni aviso, y reprocesar la recupera. ignoreDuplicates: nunca
// pisa una fila que ya exista (por ejemplo una ya con_egreso).
export async function asegurarResguardo(sb: Sb, pedidoId: string, facturaPath: string): Promise<void> {
  const { error } = await sb.from('pedido_comprobantes').upsert(
    { pedido_id: pedidoId, factura_path: facturaPath, estado: 'error_lectura', motivo_revision: MOTIVO_ERROR_LECTURA, updated_at: ahora() },
    { onConflict: 'factura_path', ignoreDuplicates: true },
  )
  if (error) falla('Guardando el resguardo del comprobante', error)
}

export async function procesar(sb: Sb, pedidoId: string, facturaPath: string): Promise<{ estado: EstadoComprobante }> {
  try {
    const { data: existente, error: errExistente } = await sb
      .from('pedido_comprobantes')
      .select('id, estado')
      .eq('factura_path', facturaPath)
      .maybeSingle()
    if (errExistente) falla('Buscando el comprobante', errExistente)
    const previo = existente as { id: string; estado: EstadoComprobante } | null
    // Ya procesado: no se relee ni se toca (re-subir no duplica)
    if (previo && previo.estado !== 'error_lectura') return { estado: previo.estado }

    await asegurarResguardo(sb, pedidoId, facturaPath)
    const { data: fila, error: errFila } = await sb.from('pedido_comprobantes').select('id').eq('factura_path', facturaPath).single()
    if (errFila || !fila) falla('Leyendo el resguardo del comprobante', errFila)
    const id = (fila as { id: string }).id

    const pedido = await leerPedido(sb, pedidoId)
    if (!pedido) throw new Error(`Pedido ${pedidoId} no encontrado`)
    const proveedor = await leerProveedor(sb, pedido.proveedorId)

    const lectura = await leerComprobante(await descargar(sb, facturaPath))
    const [previos, egresosManuales] = await Promise.all([
      leerPrevios(sb, pedidoId, facturaPath, lectura),
      leerEgresosManuales(sb, lectura),
    ])

    const decision = decidir({
      lectura,
      condicion: condicionDePedido(pedido),
      plataforma: plataformaDe(pedido),
      cuitsProveedor: cuitsDe(proveedor?.cuit),
      plazoDias: proveedor?.plazo_dias ?? null,
      previos,
      pedidoId,
      egresosManuales,
      hoy: hoyArgentina(),
    })

    const base = { ...camposLeidos(lectura), lectura, reemplaza_a: null, motivo_revision: null }
    switch (decision.accion) {
      case 'generar':
        // Datos leídos → egresos → estado. Si el insert falla, la fila sigue en
        // error_lectura (y no "con egreso" sin egresos). Si falla el último paso,
        // el catch la pasa a para_revisar y ya tiene número y CUIT, así otra
        // subida de la misma factura la detecta como repetida.
        await actualizarComprobante(sb, id, base)
        await insertarEgresos(sb, id, decision.egresos)
        await actualizarComprobante(sb, id, { estado: 'con_egreso' })
        return { estado: 'con_egreso' }
      case 'atar':
        // Al revés: primero la factura queda con_egreso y después hereda. Si algo
        // falla a mitad, el egreso sigue (de la proforma o ya de la factura) y la
        // factura no queda en error_lectura, así que re-subirla no genera otro.
        await actualizarComprobante(sb, id, { ...base, estado: 'con_egreso', reemplaza_a: decision.proformaId })
        await atar(sb, id, decision.proformaId, lectura.total as number)
        return { estado: 'con_egreso' }
      case 'sin_egreso':
        await actualizarComprobante(sb, id, { ...base, estado: 'sin_egreso' })
        return { estado: 'sin_egreso' }
      case 'revisar':
        await actualizarComprobante(sb, id, { ...base, estado: 'para_revisar', motivo_revision: decision.motivo })
        return { estado: 'para_revisar' }
    }
  } catch (e) {
    // Nunca tira: la subida de la factura no puede fallar por la lectura.
    // No degrada nada: si la fila ya pasó a otro estado (otra ejecución
    // simultánea terminó, o un atar quedó a mitad) se deja como está. Solo se
    // asegura que exista el resguardo en error_lectura.
    console.error('[comprobantes] procesando', facturaPath, e instanceof Error ? e.message : e)
    try {
      await asegurarResguardo(sb, pedidoId, facturaPath)
      const { data, error } = await sb.from('pedido_comprobantes').select('id, estado').eq('factura_path', facturaPath).maybeSingle()
      if (error) falla('Leyendo el comprobante', error)
      const fila = data as { id: string; estado: EstadoComprobante } | null
      if (!fila) return { estado: 'error_lectura' }
      if (fila.estado !== 'error_lectura') return { estado: fila.estado }
      // error_lectura con egresos (se cargaron y falló el guardado final): no puede
      // quedar así, porque decidir() ignora los error_lectura y otra subida de la
      // misma factura duplicaría el egreso. Pasa a para_revisar, condicionado a
      // que siga en error_lectura.
      const { data: conEgreso, error: errEg } = await sb.from('flujo_egresos').select('id').eq('comprobante_id', fila.id).limit(1)
      if (errEg) falla('Buscando los egresos del comprobante', errEg)
      if ((conEgreso ?? []).length > 0) {
        const { error: errUpd } = await sb
          .from('pedido_comprobantes')
          .update({ estado: 'para_revisar', motivo_revision: MOTIVO_EGRESO_SIN_CERRAR, updated_at: ahora() })
          .eq('id', fila.id)
          .eq('estado', 'error_lectura')
        if (errUpd) falla('Marcando el comprobante para revisar', errUpd)
        return { estado: 'para_revisar' }
      }
      return { estado: 'error_lectura' }
    } catch (e2) {
      console.error('[comprobantes] no se pudo marcar error_lectura', facturaPath, e2 instanceof Error ? e2.message : e2)
    }
    return { estado: 'error_lectura' }
  }
}

// ─── Quitar ────────────────────────────────────────────────────────────────

export async function quitar(sb: Sb, facturaPath: string): Promise<void> {
  const { data, error } = await sb.from('pedido_comprobantes').select('id, estado, reemplaza_a').eq('factura_path', facturaPath).maybeSingle()
  if (error) falla('Buscando el comprobante', error)
  const c = data as { id: string; estado: EstadoComprobante; reemplaza_a: string | null } | null
  if (!c) return

  // Factura que heredó el egreso de su proforma: el pago sigue siendo real, así que
  // antes de borrarla se le devuelven los egresos a la proforma y esta vuelve a con_egreso.
  // Si la proforma ya no existe, el egreso se va con la factura (como cualquier factura).
  let devuelto = false
  if (c.reemplaza_a) {
    const { data: pf, error: errPf } = await sb.from('pedido_comprobantes').select('id, estado').eq('id', c.reemplaza_a).maybeSingle()
    if (errPf) falla('Buscando la proforma reemplazada', errPf)
    const proforma = pf as { id: string; estado: EstadoComprobante } | null
    if (proforma && proforma.estado === 'reemplazada') {
      const { error: errMover } = await sb.from('flujo_egresos').update({ comprobante_id: proforma.id }).eq('comprobante_id', c.id)
      if (errMover) falla('Devolviendo el egreso a la proforma', errMover)
      await actualizarComprobante(sb, proforma.id, { estado: 'con_egreso' })
      devuelto = true
    }
  }
  // Proforma reemplazada: sus egresos ya son de la factura, se borra sola.
  // Si no, los egresos se borran explícitamente además de la cascada de la FK.
  if (c.estado !== 'reemplazada' && !devuelto) await borrarEgresosDe(sb, c.id)
  const { error: errBorrar } = await sb.from('pedido_comprobantes').delete().eq('id', c.id)
  if (errBorrar) falla('Borrando el comprobante', errBorrar)
}

// ─── Resolver (persona en Finanzas) ────────────────────────────────────────

export interface Correccion {
  tipo?: TipoComprobante
  fecha_documento?: string
  total?: number
}

export type Resolucion = { accion: 'generar' | 'atar' | 'sin_egreso'; proformaId?: string; correccion?: Correccion }

function validarCorreccion(c: Correccion | undefined): string | null {
  if (!c) return null
  if (c.tipo !== undefined && !TIPOS.includes(c.tipo)) return 'El tipo de comprobante no es válido'
  if (c.fecha_documento !== undefined && !fechaValida(c.fecha_documento)) return 'La fecha del comprobante no es válida'
  if (c.total !== undefined && (typeof c.total !== 'number' || !Number.isFinite(c.total) || c.total <= 0)) {
    return 'El importe tiene que ser un número mayor a cero'
  }
  return null
}

interface FilaComprobante {
  id: string
  pedido_id: string
  tipo: TipoComprobante | null
  fecha_documento: string | null
  total: number | null
  estado: EstadoComprobante
}

export async function resolver(sb: Sb, id: string, x: Resolucion): Promise<{ ok: true } | { error: string }> {
  if (!x || !['generar', 'atar', 'sin_egreso'].includes(x.accion)) return { error: 'Acción no válida' }
  const invalida = validarCorreccion(x.correccion)
  if (invalida) return { error: invalida }

  const { data, error } = await sb
    .from('pedido_comprobantes')
    .select('id, pedido_id, tipo, fecha_documento, total, estado')
    .eq('id', id)
    .maybeSingle()
  if (error) return { error: `No se pudo leer el comprobante: ${error.message}` }
  const c = data as FilaComprobante | null
  if (!c) return { error: 'Comprobante no encontrado' }
  if (c.estado === 'reemplazada') return { error: 'Esta proforma ya fue reemplazada por su factura' }
  // Solo lo pendiente se resuelve a mano: otro estado ya lo resolvió alguien (o el sistema)
  if (c.estado !== 'para_revisar' && c.estado !== 'error_lectura') return { error: 'El comprobante ya fue resuelto' }

  const corr = x.correccion ?? {}
  const tipo = corr.tipo ?? c.tipo
  const fecha = corr.fecha_documento ?? c.fecha_documento
  const total = corr.total ?? (c.total === null ? null : Number(c.total))
  const corregidos = { tipo, fecha_documento: fecha, total }

  try {
    if (x.accion === 'sin_egreso') {
      await borrarEgresosDe(sb, id)
      await actualizarComprobante(sb, id, { ...corregidos, estado: 'sin_egreso', motivo_revision: MOTIVO_SIN_EGRESO_MANUAL, reemplaza_a: null })
      return { ok: true }
    }

    if (x.accion === 'atar') {
      if (!x.proformaId) return { error: 'Elegí la proforma a la que reemplaza' }
      if (x.proformaId === id) return { error: 'Un comprobante no puede reemplazarse a sí mismo' }
      const { data: pf, error: errPf } = await sb
        .from('pedido_comprobantes')
        .select('id, pedido_id, tipo, estado')
        .eq('id', x.proformaId)
        .maybeSingle()
      if (errPf) return { error: `No se pudo leer la proforma: ${errPf.message}` }
      const proforma = pf as { id: string; pedido_id: string; tipo: string | null; estado: string } | null
      if (!proforma || proforma.pedido_id !== c.pedido_id || proforma.tipo !== 'proforma' || proforma.estado !== 'con_egreso') {
        return { error: 'La proforma tiene que ser del mismo pedido y tener el egreso cargado' }
      }
      if (tipo !== 'factura') return { error: 'Solo una factura puede reemplazar a una proforma' }
      if (total === null || !Number.isFinite(total)) return { error: MOTIVO_SIN_FECHA_TOTAL }
      // Si tenía egresos propios se descartan: hereda los de la proforma (si no, chocarían los tramos)
      await borrarEgresosDe(sb, id)
      await actualizarComprobante(sb, id, { ...corregidos, estado: 'con_egreso', motivo_revision: null, reemplaza_a: proforma.id })
      await atar(sb, id, proforma.id, total)
      return { ok: true }
    }

    // generar: la persona ya decidió, se saltean los controles de decidir().
    if (!fechaValida(fecha) || total === null || !Number.isFinite(total) || total <= 0) return { error: MOTIVO_SIN_FECHA_TOTAL }
    const pedido = await leerPedido(sb, c.pedido_id)
    if (!pedido) return { error: 'No se encontró el pedido del comprobante' }
    const proveedor = await leerProveedor(sb, pedido.proveedorId)
    const condicion: CondicionPago = condicionDePedido(pedido)
    const tramos = fechasDePago({ condicion, fechaDocumento: fecha, plazoDias: proveedor?.plazo_dias ?? null, hoy: hoyArgentina() })
    if (!tramos) return { error: MOTIVO_SIN_PLAZO }
    const concepto = plataformaDe(pedido) === 'gomarket' ? 'GOmarket' : 'GOcelulares'
    const montos = repartir(total, tramos)

    // Reemplaza los suyos (si ya tenía): nunca duplica
    await borrarEgresosDe(sb, id)
    await actualizarComprobante(sb, id, { ...corregidos, estado: 'con_egreso', motivo_revision: null, reemplaza_a: null })
    await insertarEgresos(sb, id, tramos.map((t, i) => ({ flujo_dia: t.fecha, concepto, monto: montos[i], tramo: i + 1 })))
    return { ok: true }
  } catch (e) {
    console.error('[comprobantes] resolviendo', id, e instanceof Error ? e.message : e)
    return { error: 'No se pudo guardar la resolución del comprobante. Probá de nuevo.' }
  }
}

// ─── Vistas ────────────────────────────────────────────────────────────────

const COLS_VISTA = 'id, pedido_id, factura_path, tipo, numero, cuit_emisor, fecha_documento, total, estado, motivo_revision, created_at'
type FilaVista = Omit<ComprobanteVista, 'egresos' | 'proveedorNombre' | 'plataforma'>
// Listas para .in(): la URL de PostgREST tiene un largo máximo
const LOTE_IN = 200

function lotes<T>(xs: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += LOTE_IN) out.push(xs.slice(i, i + LOTE_IN))
  return out
}

async function armarVistas(sb: Sb, filas: FilaVista[]): Promise<ComprobanteVista[]> {
  if (filas.length === 0) return []
  const egresosPor = new Map<string, { flujo_dia: string; monto: number; tramo: number | null }[]>()
  for (const ids of lotes(filas.map(f => f.id))) {
    const eg = await todas<{ comprobante_id: string; flujo_dia: string; monto: number; tramo: number | null }>(
      (a, z) => sb.from('flujo_egresos').select('id, comprobante_id, flujo_dia, monto, tramo').in('comprobante_id', ids).order('id').range(a, z),
      'Leyendo los egresos de los comprobantes',
    )
    for (const e of eg) {
      const l = egresosPor.get(e.comprobante_id) ?? []
      l.push({ flujo_dia: e.flujo_dia, monto: Number(e.monto), tramo: e.tramo })
      egresosPor.set(e.comprobante_id, l)
    }
  }
  const pedidos = new Map<string, Pedido>()
  for (const ids of lotes([...new Set(filas.map(f => f.pedido_id))])) {
    const { data, error } = await sb.from('flujo_config').select('key, value').in('key', ids.map(i => `pedido_${i}`))
    if (error) falla('Leyendo los pedidos', error)
    for (const r of (data ?? []) as { key: string; value: string }[]) pedidos.set(r.key.slice('pedido_'.length), JSON.parse(r.value) as Pedido)
  }
  return filas.map(f => {
    const p = pedidos.get(f.pedido_id) ?? null
    const egresos = (egresosPor.get(f.id) ?? [])
      .sort((a, b) => (a.tramo ?? 0) - (b.tramo ?? 0) || a.flujo_dia.localeCompare(b.flujo_dia))
      .map(({ flujo_dia, monto }) => ({ flujo_dia, monto }))
    return {
      id: f.id,
      pedido_id: f.pedido_id,
      factura_path: f.factura_path,
      tipo: f.tipo,
      numero: f.numero,
      cuit_emisor: f.cuit_emisor,
      fecha_documento: f.fecha_documento,
      total: f.total === null ? null : Number(f.total),
      estado: f.estado,
      motivo_revision: f.motivo_revision,
      egresos,
      proveedorNombre: p?.proveedorNombre ?? '',
      plataforma: plataformaDe(p),
    }
  })
}

export async function comprobantesDePedidos(sb: Sb, pedidoIds: string[]): Promise<ComprobanteVista[]> {
  const ids = [...new Set((pedidoIds ?? []).filter(i => typeof i === 'string' && i !== ''))]
  if (ids.length === 0) return []
  const filas: FilaVista[] = []
  for (const lote of lotes(ids)) {
    filas.push(...await todas<FilaVista>(
      (a, z) => sb.from('pedido_comprobantes').select(COLS_VISTA).in('pedido_id', lote).order('created_at').order('id').range(a, z),
      'Leyendo los comprobantes',
    ))
  }
  return armarVistas(sb, filas)
}

export async function comprobantesParaRevisar(sb: Sb): Promise<ComprobanteVista[]> {
  const filas = await todas<FilaVista>(
    (a, z) => sb.from('pedido_comprobantes').select(COLS_VISTA).in('estado', ['para_revisar', 'error_lectura']).order('created_at').order('id').range(a, z),
    'Leyendo los comprobantes para revisar',
  )
  return armarVistas(sb, filas)
}
