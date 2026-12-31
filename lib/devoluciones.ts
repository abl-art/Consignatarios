import crypto from 'crypto'
import type { FilaDevolucion } from '@/lib/actions/devoluciones'

// Seguimiento de envíos Andreani (entrega y devolución) por consulta en vivo a la
// API pública de tracking. El número viaja cifrado en un parámetro `payload`
// (AES-256-CBC con clave e IV públicos del front de Andreani). Replicamos ese
// cifrado server-side para consultar nuestros propios envíos sin navegador.

// El plaintext es un JSON fijo; solo cambia el número.
export function payloadAndreani(numero: string, key: string, iv: string): string {
  const plaintext = JSON.stringify({
    idReceptor: 1,
    idSistema: 1,
    userData: '{"mail":""}',
    numeroAndreani: String(numero),
  })
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'))
  return Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64')
}

// Un evento del seguimiento, ya aplanado y normalizado.
export interface EventoAndreani {
  estado: string
  orden: number
  fecha: string
  texto: string
  sucursal: string | null
}

export interface TimelineAndreani {
  numero: string | null
  estadoActual: string | null
  fechaUltimoEvento: string | null
  eventos: EventoAndreani[]
}

function limpiarHtml(s: unknown): string {
  if (typeof s !== 'string') return ''
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([:.,;])/g, '$1') // quitar espacio antes de puntuación (dejado por los tags)
    .trim()
}

// Shape crudo (parcial) de la respuesta de api/v3/Tracking.
interface AndreaniTraduccionRaw {
  fechaEvento?: unknown
  traduccion?: unknown
  sucursal?: { nombre?: unknown } | null
}
interface AndreaniTimelineRaw {
  titulo?: unknown
  orden?: unknown
  traducciones?: AndreaniTraduccionRaw[]
}
interface AndreaniTrackingRaw {
  numeroAndreani?: unknown
  procesoActual?: { titulo?: unknown; fechaUltimoEvento?: unknown } | null
  timelines?: AndreaniTimelineRaw[]
}

// Normaliza la respuesta cruda de api/v3/Tracking. Aplana las traducciones de cada
// estado en una lista de eventos ordenada por fecha, limpiando el HTML de los textos.
export function parseTimelineAndreani(raw: unknown): TimelineAndreani {
  const vacio: TimelineAndreani = { numero: null, estadoActual: null, fechaUltimoEvento: null, eventos: [] }
  if (!raw || typeof raw !== 'object') return vacio
  const j = raw as AndreaniTrackingRaw

  const eventos: EventoAndreani[] = []
  for (const tl of Array.isArray(j.timelines) ? j.timelines : []) {
    const estado = typeof tl?.titulo === 'string' ? tl.titulo : ''
    const orden = typeof tl?.orden === 'number' ? tl.orden : 0
    for (const tr of Array.isArray(tl?.traducciones) ? tl.traducciones : []) {
      if (!tr?.fechaEvento) continue
      eventos.push({
        estado,
        orden,
        fecha: String(tr.fechaEvento),
        texto: limpiarHtml(tr.traduccion),
        sucursal: typeof tr.sucursal?.nombre === 'string' ? tr.sucursal.nombre : null,
      })
    }
  }
  eventos.sort((a, b) => a.fecha.localeCompare(b.fecha))

  const titulo = j.procesoActual?.titulo
  const fechaUlt = j.procesoActual?.fechaUltimoEvento
  return {
    numero: j.numeroAndreani != null ? String(j.numeroAndreani) : null,
    estadoActual: typeof titulo === 'string' ? titulo : null,
    fechaUltimoEvento: typeof fechaUlt === 'string' ? fechaUlt : null,
    eventos,
  }
}

// Andreani manda las fechas en hora de Argentina (UTC-3) sin marcador de zona.
// Les añadimos el offset para obtener el instante absoluto correcto.
function aMs(fecha: string): number {
  const tieneTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(fecha)
  return new Date(tieneTz ? fecha : `${fecha}-03:00`).getTime()
}

// Cuánto tiempo estuvo el envío en cada estado. Un tramo va desde que entra a un
// estado hasta que entra al siguiente; el último queda "en curso" hasta ahora.
export interface TramoEstado {
  estado: string
  desde: string
  hasta: string | null
  horas: number
  enCurso: boolean
}

export function duracionesPorEstado(
  eventos: EventoAndreani[],
  ahora: Date,
  terminales: string[] = [],
): TramoEstado[] {
  if (eventos.length === 0) return []

  // Colapsar sub-eventos consecutivos del mismo estado en un único hito.
  const hitos: { estado: string; desde: string }[] = []
  for (const e of eventos) {
    const prev = hitos[hitos.length - 1]
    if (!prev || prev.estado !== e.estado) hitos.push({ estado: e.estado, desde: e.fecha })
  }

  return hitos.map((h, i) => {
    const sig = hitos[i + 1]
    // El último estado sigue "en curso" solo si no es terminal: un estado terminal
    // (Entregado/Devuelto) es el punto final del circuito, no un intervalo abierto.
    const enCurso = !sig && !terminales.includes(h.estado)
    if (!sig && !enCurso) {
      return { estado: h.estado, desde: h.desde, hasta: h.desde, horas: 0, enCurso: false }
    }
    const finMs = sig ? aMs(sig.desde) : ahora.getTime()
    const horas = Math.max(0, (finMs - aMs(h.desde)) / 3_600_000)
    return { estado: h.estado, desde: h.desde, hasta: sig ? sig.desde : null, horas, enCurso }
  })
}

// Duración punta a punta del circuito. Si el último estado es terminal, mide del
// primer evento al último; si sigue en curso, mide hasta ahora.
export function duracionTotalHoras(eventos: EventoAndreani[], ahora: Date, terminales: string[]): number {
  if (eventos.length === 0) return 0
  const primero = aMs(eventos[0].fecha)
  const ultimo = eventos[eventos.length - 1]
  const finalizado = terminales.includes(ultimo.estado)
  const fin = finalizado ? aMs(ultimo.fecha) : ahora.getTime()
  return Math.max(0, (fin - primero) / 3_600_000)
}

export function formatearDuracion(horas: number): string {
  if (horas < 1) return `${Math.round(horas * 60)} min`
  if (horas < 24) return `${Math.floor(horas)} h`
  const dias = Math.floor(horas / 24)
  const h = Math.floor(horas % 24)
  return h > 0 ? `${dias} d ${h} h` : `${dias} d`
}

// Semántica del circuito de devolución (confirmada con operaciones el 13/11/2026):
// el cliente despacha el paquete en SU sucursal Andreani ("Ingresado") y Andreani
// lo RINDE en nuestra oficina — el "domicilio" de los textos de "En retiro"/
// "Retirado" es el NUESTRO (zona Villa Allende), no el del cliente.
export const SEMANTICA_DEVOLUCION: Record<string, { etiqueta: string; detalle: string }> = {
  'Pendiente de ingreso': {
    etiqueta: 'Solicitada',
    detalle: 'La devolución se generó pero el cliente todavía no entregó el paquete en Andreani.',
  },
  Ingresado: {
    etiqueta: 'Despachada por el cliente',
    detalle: 'El cliente entregó el paquete en su sucursal Andreani cercana.',
  },
  'En retiro': {
    etiqueta: 'En rendición',
    detalle: 'Andreani está por entregar el equipo en nuestra oficina.',
  },
  'No retirado': {
    etiqueta: 'Rendición fallida',
    detalle: 'Andreani no pudo entregar el equipo en nuestra oficina — revisar el motivo (suele ser la dirección de rendición mal cargada).',
  },
  Retirado: {
    etiqueta: 'Rendida en oficina',
    detalle: 'Andreani entregó el equipo en nuestra oficina — ya lo tenemos físicamente.',
  },
  'En devolución': {
    etiqueta: 'En circuito Andreani',
    detalle: 'El paquete sigue dando vueltas en el circuito de Andreani (típico después de un intento de rendición fallido).',
  },
  Devuelto: {
    etiqueta: 'Cerrada por Andreani',
    detalle: 'Andreani dio por terminado el circuito de devolución.',
  },
}

export function etiquetaCircuitoDevolucion(estado: string): string {
  return SEMANTICA_DEVOLUCION[estado]?.etiqueta ?? estado
}

export function detalleCircuitoDevolucion(estado: string): string | null {
  return SEMANTICA_DEVOLUCION[estado]?.detalle ?? null
}

// Sucursal donde el cliente despachó el paquete (primer evento "Ingresado" con
// sucursal). Es la punta del circuito del lado del cliente.
export function sucursalDespacho(eventos: EventoAndreani[]): string | null {
  for (const e of eventos) {
    if (e.estado === 'Ingresado' && e.sucursal) return e.sucursal
  }
  return null
}

export interface RendicionFallida {
  fecha: string
  motivo: string | null
}

// Intento de rendición fallido SIN un "Retirado" posterior que lo resuelva:
// Andreani no pudo entregarnos el equipo y el caso sigue abierto. El motivo
// sale del texto del evento ("Motivo : Direccion Incorrecta No Existe Numero",
// "Rehusado Se Niega A Firmar", etc.).
export function rendicionFallida(eventos: EventoAndreani[]): RendicionFallida | null {
  const esFallo = (e: EventoAndreani) =>
    e.estado === 'No retirado' ||
    (e.estado === 'En retiro' && /no logramos/i.test(e.texto))
  const fallos = eventos.filter(esFallo)
  if (fallos.length === 0) return null
  const ultimoFallo = fallos[fallos.length - 1]
  const resuelto = eventos.some(e => e.estado === 'Retirado' && e.fecha > ultimoFallo.fecha)
  if (resuelto) return null
  // El motivo puede venir en el evento gemelo de "En retiro" y no en el de
  // "No retirado" — se toma el más reciente que lo traiga.
  for (let i = fallos.length - 1; i >= 0; i--) {
    const m = fallos[i].texto.match(/motivo\s*:?\s*(.+?)\.?\s*$/i)
    if (m) return { fecha: ultimoFallo.fecha, motivo: m[1].trim() }
  }
  return { fecha: ultimoFallo.fecha, motivo: null }
}

// Señales de inconsistencia entre el estado de la devolución y el del equipo/orden.
export interface DatosBanderas {
  entregaEstado: string | null
  inventarioStatus: string | null
  trustonicObservado: string | null
  ordenAnulada: boolean
  devolucionEventos: number
  /** Hay un intento de rendición en nuestra oficina fallido y sin resolver */
  rendicionFallida?: boolean
}

// Estado terminal del circuito de devolución: el equipo llegó de vuelta al origen.
export const ESTADOS_DEVOLUCION_FINAL = ['Devuelto']

// Una devolución está "finalizada" (caso cerrado, se puede ocultar) solo si el
// equipo ya volvió Y no arrastra ninguna alerta. Cualquier cosa en viaje, trabada,
// sin movimiento o con banderas sigue siendo gestión pendiente y queda visible.
export function esDevolucionFinalizada(estadoDevolucion: string | null, banderas: string[]): boolean {
  if (banderas.length > 0) return false
  return estadoDevolucion !== null && ESTADOS_DEVOLUCION_FINAL.includes(estadoDevolucion)
}

// Separa las filas de la pestaña Devoluciones en pendientes/resueltas según el
// tilde manual resueltoAt — NUNCA según el estado de Andreani. Una devolución
// puede estar "Devuelto" en Andreani y seguir pendiente si nadie la cerró a
// mano (nada se archiva solo); reemplaza el split que antes hacía
// esDevolucionFinalizada.
export function separarResueltos(
  filas: FilaDevolucion[],
): { pendientes: FilaDevolucion[]; resueltas: FilaDevolucion[] } {
  const pendientes: FilaDevolucion[] = []
  const resueltas: FilaDevolucion[] = []
  for (const fila of filas) {
    if (fila.resueltoAt != null) resueltas.push(fila)
    else pendientes.push(fila)
  }
  return { pendientes, resueltas }
}

export function banderasDevolucion(d: DatosBanderas): string[] {
  const banderas: string[] = []
  if (d.entregaEstado === 'Entregado' && d.inventarioStatus === 'available') {
    banderas.push('stock_sin_retorno')
  }
  if (d.ordenAnulada && d.trustonicObservado === 'active') {
    banderas.push('trustonic_activo_anulada')
  }
  if (d.devolucionEventos === 0) {
    banderas.push('devolucion_sin_movimiento')
  }
  if (d.rendicionFallida) {
    banderas.push('rendicion_fallida')
  }
  return banderas
}

// --- Cache de seguimientos (devoluciones_cache en Supabase) ---
// La pestaña ya no consulta Andreani en vivo: un cron diario guarda los EVENTOS
// crudos del timeline por tracking y acá se recomponen tramos/duraciones con el
// "ahora" del render (así "en curso hasta ahora" no queda congelado).

// Estados terminales de los circuitos: 'Entregado' cierra el outbound y
// 'Retirado'/'Devuelto' la devolución — "Retirado" es la RENDICIÓN en nuestra
// oficina (el equipo ya está en nuestro poder), no un retiro al cliente.
export const ESTADOS_TERMINALES_SEGUIMIENTO = ['Devuelto', 'Entregado', 'Retirado']

export function esSeguimientoTerminal(estadoActual: string | null): boolean {
  return estadoActual !== null && ESTADOS_TERMINALES_SEGUIMIENTO.includes(estadoActual)
}

/** Un tracking se (re)consulta a Andreani solo si no está en cache o sigue vivo. */
export function necesitaConsultaAndreani(row: { estadoActual: string | null } | undefined): boolean {
  return !row || !esSeguimientoTerminal(row.estadoActual)
}

export interface SeguimientoAndreani {
  tracking: string | null
  estadoActual: string | null
  tramos: TramoEstado[]
  totalHoras: number
  consultado: boolean // false si el tracking todavía no está en cache (o Andreani nunca respondió)
  /** Sucursal donde el cliente despachó el paquete (evento Ingresado) — solo tiene sentido en devoluciones */
  sucursalDespacho: string | null
  /** Intento de rendición en nuestra oficina fallido y sin resolver, con su motivo */
  rendicionFallida: RendicionFallida | null
  /** Cuándo se consultó Andreani por última vez (null = nunca) */
  consultadoAt: string | null
}

export interface SeguimientoCacheRow {
  tracking: string
  estadoActual: string | null
  eventos: EventoAndreani[]
  consultadoAt: string
}

const SEGUIMIENTO_VACIO: Omit<SeguimientoAndreani, 'tracking'> = {
  estadoActual: null,
  tramos: [],
  totalHoras: 0,
  consultado: false,
  sucursalDespacho: null,
  rendicionFallida: null,
  consultadoAt: null,
}

/** Recompone un SeguimientoAndreani desde la fila de cache, con duraciones al "ahora" del render. */
export function armarSeguimientoCacheado(
  tracking: string | null,
  row: SeguimientoCacheRow | undefined,
  ahora: Date,
): SeguimientoAndreani {
  if (!tracking) return { tracking: null, ...SEGUIMIENTO_VACIO }
  if (!row) return { tracking, ...SEGUIMIENTO_VACIO }
  return {
    tracking,
    estadoActual: row.estadoActual,
    tramos: duracionesPorEstado(row.eventos, ahora, ESTADOS_TERMINALES_SEGUIMIENTO),
    totalHoras: duracionTotalHoras(row.eventos, ahora, ESTADOS_TERMINALES_SEGUIMIENTO),
    consultado: true,
    sucursalDespacho: sucursalDespacho(row.eventos),
    rendicionFallida: rendicionFallida(row.eventos),
    consultadoAt: row.consultadoAt,
  }
}

export interface DevolucionPedidaRef {
  orderNumber: string
  tracking: string | null
}

/**
 * Devoluciones pedidas por el webhook (devoluciones_pedidas) que todavía no
 * tienen su shipment type='return' en la réplica → se muestran como fila
 * sintética "devolución pedida" hasta que el envío inverso aparece. Cubierta =
 * ya existe un return para esa orden o para ese tracking.
 */
export function devolucionesPedidasSinShipment<T extends DevolucionPedidaRef>(
  pedidas: T[],
  returns: { orderNumber: string; tracking: string | null }[],
): T[] {
  const ordenes = new Set(returns.map(r => r.orderNumber))
  const trackings = new Set(returns.map(r => r.tracking).filter((t): t is string => t !== null))
  return pedidas.filter(p => !ordenes.has(p.orderNumber) && !(p.tracking !== null && trackings.has(p.tracking)))
}

// --- Cierre con motivo -------------------------------------------------------
// «✓ Resolver» sin motivo = el equipo volvió o el caso quedó cerrado. Con
// motivo «retiro no realizado» Andreani fue y no se lo llevó: el cliente se
// queda con el equipo; no toca stock, orden ni el tilde de recibido.
export const MOTIVOS_CIERRE = ['retiro_no_realizado'] as const
export type MotivoCierre = (typeof MOTIVOS_CIERRE)[number]
export const ETIQUETA_MOTIVO_CIERRE: Record<MotivoCierre, string> = { retiro_no_realizado: 'Gestionada: retiro no realizado' }

export function esMotivoCierre(v: unknown): v is MotivoCierre {
  return typeof v === 'string' && (MOTIVOS_CIERRE as readonly string[]).includes(v)
}

/** Promedio punta a punta de las devoluciones cerradas en las que el equipo volvió. */
export function promedioHorasDevolucion(resueltas: FilaDevolucion[]): number {
  const conTotal = resueltas.filter(d => !d.resueltoMotivo && d.devolucion.totalHoras > 0)
  return conTotal.length > 0 ? conTotal.reduce((a, d) => a + d.devolucion.totalHoras, 0) / conTotal.length : 0
}

// --- Devoluciones de GOmarket (commerce_return_shipments de la réplica) ------

/** Cómo vuelve el paquete: retiro de Andreani en el domicilio o el cliente lo lleva a una sucursal. */
export interface RetiroDevolucion {
  modalidad: string | null
  /** pickup_status de GOmarket (p. ej. «scheduled») */
  estado: string | null
  desde: string | null
  hasta: string | null
  error: string | null
}

export interface ReturnGomarketRaw {
  retTracking: string | null
  retTrackingCaja2: string | null
  retCreado: string
  modalidad: string | null
  retiroEstado: string | null
  retiroDesde: string | null
  retiroHasta: string | null
  error: string | null
  orderNumber: string
  gocuotasOrderId: string | null
  cliente: string
  dni: string | null
  orderStatus: string | null
  outTracking: string | null
  items: { titulo: string; cantidad: number }[]
}

export interface TildesDevolucion { recibidoWhGo: boolean; resueltoAt: string | null; resueltoMotivo: MotivoCierre | null }

/** Fila de la pestaña para una devolución de GOmarket: sin IMEI, stock ni estado de Pedro (no aplican). */
export function filaDevolucionGomarket(
  r: ReturnGomarketRaw,
  tildes: TildesDevolucion | undefined,
  entrega: SeguimientoAndreani,
  devolucion: SeguimientoAndreani,
): FilaDevolucion {
  const ordenAnulada = r.orderStatus === 'cancelled'
  return {
    origen: 'gomarket',
    orderNumber: r.orderNumber,
    gocuotasOrderId: r.gocuotasOrderId,
    cliente: r.cliente,
    dni: r.dni,
    producto: r.items.map(i => `${i.cantidad}× ${i.titulo}`).join(' · ') || '—',
    imei: null,
    ciudad: null,
    provincia: null,
    returnCreadoAt: r.retCreado,
    ordenAnulada,
    gocuotasStatus: null,
    inventarioStatus: null,
    trustonicObservado: null,
    entrega,
    devolucion,
    trackingCaja2: r.retTrackingCaja2,
    retiro: { modalidad: r.modalidad, estado: r.retiroEstado, desde: r.retiroDesde, hasta: r.retiroHasta, error: r.error },
    recibidoWhGo: tildes?.recibidoWhGo ?? false,
    resueltoAt: tildes?.resueltoAt ?? null,
    resueltoMotivo: tildes?.resueltoMotivo ?? null,
    pedroEstado: null,
    banderaPedro: null,
    pedidaWebhook: null,
    trackingManual: false,
    origenManual: false,
    banderas: banderasDevolucion({
      entregaEstado: entrega.estadoActual,
      inventarioStatus: null,
      trustonicObservado: null,
      ordenAnulada,
      devolucionEventos: devolucion.tramos.length,
      rendicionFallida: !!devolucion.rendicionFallida,
    }),
  }
}

export interface DevolucionDePedido { tracking: string | null; pedidaAt: string; retiro: RetiroDevolucion | null }

/** La devolución vigente (la más reciente) de cada pedido de GOmarket, para mostrarla en Arrepentimientos. */
export function devolucionesGomarketPorPedido(filas: FilaDevolucion[]): Record<string, DevolucionDePedido> {
  const out: Record<string, DevolucionDePedido> = {}
  for (const f of filas) {
    if (f.origen !== 'gomarket') continue
    const previa = out[f.orderNumber]
    if (previa && new Date(previa.pedidaAt).getTime() >= new Date(f.returnCreadoAt).getTime()) continue
    out[f.orderNumber] = { tracking: f.devolucion.tracking, pedidaAt: f.returnCreadoAt, retiro: f.retiro ?? null }
  }
  return out
}

const AR = 'America/Argentina/Buenos_Aires'
const diaAr = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', timeZone: AR })
const horaAr = (iso: string) => String(Number(new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', hour12: false, timeZone: AR }).slice(0, 2)))

/** «Retiro a domicilio 31/12 de 9 a 18 h», en hora argentina. */
export function textoRetiro(r: RetiroDevolucion): string {
  if (r.modalidad === 'branch') return 'El cliente la lleva a una sucursal'
  if (!r.desde) return 'Retiro a domicilio sin fecha'
  return `Retiro a domicilio ${diaAr(r.desde)}${r.hasta ? ` de ${horaAr(r.desde)} a ${horaAr(r.hasta)} h` : ''}`
}

/** Qué tipo de pedido escribió el operador en «Cargar devolución». */
export function tipoPedidoDevolucion(pedido: string): 'so' | 'gm' | 'gocuotas' | null {
  const p = pedido.trim().toUpperCase()
  return /^SO-[A-Z0-9]+$/.test(p) ? 'so' : /^GM-[A-Z0-9]+$/.test(p) ? 'gm' : /^\d+$/.test(p) ? 'gocuotas' : null
}
