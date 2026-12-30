// Portal de despachos para Genesio: lógica pura (sin red ni Supabase).
// Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md
// Parte de los pedidos que arma lib/despachos-locales.ts y de las filas de
// `despachos_preparacion`: una por pedido desde que queda listo para preparar.
// La etiqueta la genera el operador desde el portal (o se importa si se generó
// por fuera). Diseño: docs/superpowers/specs/2026-12-29-genesio-genera-etiquetas-design.md

import type { PedidoLocal } from '@/lib/despachos-locales'

export const PROVEEDOR_GENESIO = 'genesio'
export const MINUTOS_DESHACER = 30
export const DIAS_DESPACHADOS = 30
/** Margen para que la réplica de GoMarket refleje una etiqueta recién generada */
export const MINUTOS_GRACIA = 15
/** Cuánto vale el candado mientras se le pide la etiqueta a GOcelular */
export const MINUTOS_GENERANDO = 10

const MS_HORA = 3_600_000
const MS_DIA = 24 * MS_HORA
const OFFSET_AR = 3 * MS_HORA   // Argentina = UTC−3, sin horario de verano
const HORA_INICIO = 8
const HORA_FIN = 18

/** `ya_no_corresponde`: sin etiqueta y el pedido dejó de ser de Genesio (pasó a Go, quedó mixto o en conflicto) */
export type MotivoAnulado = 'cancelado' | 'arrepentimiento' | 'etiqueta_regenerada' | 'ya_no_corresponde'
/** Por qué está trabado: GoMarket lo dejó en atención, rechazó la etiqueta, o no se pudo saber si el envío se creó */
export type OrigenTrabado = 'atencion' | 'generar' | 'dudoso'

/** Fila de `despachos_preparacion` */
export interface FilaPreparacion {
  group_id: string; proveedor: string; order_number: string
  /** Tracking de la etiqueta (null = todavía sin etiqueta): si el pedido cambia de tracking, esta etiqueta ya no vale */
  tracking: string | null; productos: string | null
  etiqueta_path: string | null; etiqueta_cargada_at: string | null; etiqueta_impresa_at: string | null
  /** Cuándo quedó listo para preparar (cumplió la espera). En filas viejas, la carga de la etiqueta. */
  listo_at?: string | null
  /** Candado mientras se pide la etiqueta */
  generando_at?: string | null
  trabado_at?: string | null; trabado_motivo?: string | null; trabado_origen?: OrigenTrabado | null
  error_etiqueta_at?: string | null; error_etiqueta_motivo?: string | null
  preparado_at: string | null; preparado_por: string | null; preparado_nombre: string | null
  sin_stock_at: string | null; sin_stock_motivo: string | null
  anulado_at: string | null; anulado_motivo: MotivoAnulado | null; aviso_visto_at: string | null
  retirado_at: string | null; retirado_sin_marcar: boolean
  /** Día hábil de trabajo al que pertenece (YYYY-MM-DD) */
  corte: string
}

/** Lo único que viaja al navegador del operador: sin precios, DNI, teléfono ni domicilio. */
export interface PedidoPortal {
  groupId: string; orderNumber: string
  items: { titulo: string; sku: string | null; cantidad: number }[]
  unidades: number
  cliente: string; entrega: string; tracking: string | null
  /** Bultos del envío (2 en un aire split) y el seguimiento de la segunda caja */
  cajas: number; trackingCaja2: string | null
  etiquetaAt: string | null; impresa: boolean
  /** Cuándo quedó listo para preparar */
  listoAt: string
  conEtiqueta: boolean
  /** Tiene seguimiento pero el PDF todavía no se pudo guardar */
  faltaPdf: boolean
  /** Otro operador (o él mismo) está pidiendo la etiqueta */
  generando: boolean
  /** Por qué no se puede generar la etiqueta (bloque Trabados) */
  trabadoMotivo: string | null; puedeReintentar: boolean
  /** El operador avisó que la etiqueta se generó por error */
  errorMotivo: string | null
  preparadoAt: string | null; preparadoNombre: string | null; puedeDeshacer: boolean
  sinStockMotivo: string | null
  /** Por qué no hay que entregarlo (solo en el bloque NO ENTREGAR) */
  motivo: MotivoAnulado | null
  despachadoAt: string | null
}

export interface DatosPortal {
  paraPreparar: PedidoPortal[]; listos: PedidoPortal[]; sinStock: PedidoPortal[]
  noEntregar: PedidoPortal[]; despachados: PedidoPortal[]
  trabados: PedidoPortal[]; porError: PedidoPortal[]
}

// --- Calendario hábil -------------------------------------------------------

/** La hora de Argentina como si fuera UTC: se lee con getUTC*. */
const enAR = (ms: number) => new Date(ms - OFFSET_AR)
const fechaDe = (d: Date) => d.toISOString().slice(0, 10)
const esHabil = (d: Date) => d.getUTCDay() >= 1 && d.getUTCDay() <= 5

/** Día calendario de Argentina (YYYY-MM-DD). */
export function fechaAR(iso: string): string {
  return fechaDe(enAR(new Date(iso).getTime()))
}

/** Día hábil al que pertenece un momento: desde las 18 hs, sábado o domingo, es el siguiente hábil. */
export function diaHabilDe(iso: string): string {
  let d = enAR(new Date(iso).getTime())
  if (esHabil(d) && d.getUTCHours() < HORA_FIN) return fechaDe(d)
  do { d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)) } while (!esHabil(d))
  return fechaDe(d)
}

/** Horas dentro del horario del depósito (lunes a viernes, 8 a 18) entre dos momentos. */
export function horasHabilesEntre(desdeISO: string, hastaISO: string): number {
  const desde = new Date(desdeISO).getTime() - OFFSET_AR
  const hasta = new Date(hastaISO).getTime() - OFFSET_AR
  if (!(hasta > desde)) return 0
  let total = 0
  const primero = new Date(desde)
  for (let dia = Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth(), primero.getUTCDate()); dia < hasta; dia += MS_DIA) {
    if (!esHabil(new Date(dia))) continue
    const abre = dia + HORA_INICIO * MS_HORA
    const cierra = dia + HORA_FIN * MS_HORA
    total += Math.max(0, Math.min(hasta, cierra) - Math.max(desde, abre))
  }
  return Math.round((total / MS_HORA) * 10) / 10
}

const sumarDias = (fecha: string, n: number) => fechaDe(new Date(new Date(`${fecha}T00:00:00Z`).getTime() + n * MS_DIA))

/** Los últimos `n` días hábiles terminando en `hasta` (incluido), de más viejo a más nuevo. */
function diasHabilesHasta(hasta: string, n: number): string[] {
  const out: string[] = []
  for (let f = hasta; out.length < n; f = sumarDias(f, -1)) {
    if (esHabil(new Date(`${f}T00:00:00Z`))) out.unshift(f)
  }
  return out
}

/** Lunes de la semana de una fecha. */
function lunesDe(fecha: string): string {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay()
  return sumarDias(fecha, -((dia + 6) % 7))
}

// --- Etiquetas --------------------------------------------------------------

export interface CandidatoEtiqueta { groupId: string; orderNumber: string; tracking: string; tieneEtiqueta: boolean }
export interface EtiquetaAsignada { nombre: string; groupId: string; orderNumber: string; tracking: string }

/** Números largos (10 dígitos o más) que aparecen en un texto, sin repetir. */
export function trackingsEnTexto(texto: string): string[] {
  return Array.from(new Set(texto.match(/\d{10,}/g) ?? []))
}

/** ¿El pedido es de Genesio y tiene una etiqueta generada que todavía no retiró Andreani? */
function esperaEnGenesio(p: PedidoLocal): p is PedidoLocal & { tracking: string } {
  return p.origen === 'gomarket' && p.deposito === 'genesio' && !p.conflictoDeposito && p.estado === 'preparado' && !p.retirado && Boolean(p.tracking)
}

/** ¿Es un pedido que Genesio tiene que ver sin etiqueta? Íntegramente suyo y con la espera cumplida. */
export function veGenesio(p: PedidoLocal): boolean {
  return p.origen === 'gomarket' && p.deposito === 'genesio' && !p.conflictoDeposito && p.estado === 'a_preparar'
}

/** Cuándo quedó listo para preparar. */
export const listoDe = (f: FilaPreparacion): string => f.listo_at ?? f.etiqueta_cargada_at ?? `${f.corte}T12:00:00Z`

/** La etiqueta se generó hace un momento: la réplica todavía puede mostrar el pedido sin seguimiento. */
export function enGracia(f: FilaPreparacion, ahoraMs: number): boolean {
  return Boolean(f.tracking && f.etiqueta_cargada_at) && ahoraMs - new Date(f.etiqueta_cargada_at!).getTime() <= MINUTOS_GRACIA * 60_000
}

/** El candado de «generando» sigue vigente. */
export function generandoAhora(f: FilaPreparacion, ahoraMs: number): boolean {
  return Boolean(f.generando_at) && ahoraMs - new Date(f.generando_at!).getTime() <= MINUTOS_GENERANDO * 60_000
}

/** La fila tiene etiqueta y el pedido sigue esperando en Genesio con esa misma etiqueta. */
export function etiquetaVigente(f: FilaPreparacion, p: PedidoLocal | undefined, ahoraMs: number): boolean {
  if (!f.tracking || !p) return false
  if (esperaEnGenesio(p)) return p.tracking === f.tracking
  return veGenesio(p) && enGracia(f, ahoraMs)
}

/** La fila todavía no tiene etiqueta y el pedido sigue listo para preparar en Genesio. */
export function esperaEtiqueta(f: FilaPreparacion, p: PedidoLocal | undefined): boolean {
  return !f.tracking && Boolean(p && veGenesio(p))
}

// --- Respuestas de GOcelular al generar (contrato de Pedro, 29/12/2026) -------

type FalloLocal = { ok: false; status: number; code: string; mensaje: string }

/** Qué hacer cuando el POST no devolvió 200. `consultar` = no repetirlo: preguntar por el GET. */
export function clasificarPost(r: FalloLocal): 'trabado' | 'reintentar' | 'consultar' | 'error' {
  if (r.status === 409) return 'trabado'
  // Solo el 503 del contrato dice «no llegamos a pedir el envío». Uno de un proxy no dice nada.
  if (r.status === 503 && r.code === 'reintentar') return /requires_attention|cancel/i.test(r.mensaje) ? 'trabado' : 'reintentar'
  // Pedido mal armado o sin permiso: no llegó a procesarse
  if ([400, 401, 403].includes(r.status) || r.code === 'secret_no_configurado') return 'error'
  // Cualquier otra cosa (5xx, corte, tiempo agotado) puede haber creado el envío
  return 'consultar'
}

/** Qué pasó con el envío según el GET, después de un POST sin respuesta clara. */
export function clasificarGet(r: { ok: true } | FalloLocal): 'creada' | 'generando' | 'reintentar' | 'trabado' {
  if (r.ok || r.code === 'etiquetas_separadas') return 'creada'
  if (r.code === 'sin_etiqueta') return /grupo queued, orden (paid_on_hold|fulfilling)/i.test(r.mensaje) ? 'reintentar' : 'trabado'
  if (r.code === 'not_found') return 'trabado'
  return 'generando'
}

/**
 * Pedidos a los que les corresponde una etiqueta en el portal: íntegramente de
 * Genesio, con etiqueta generada desde la fecha de arranque y sin retirar.
 * `tieneEtiqueta` solo si el PDF cargado es el del tracking vigente.
 */
export function candidatosEtiqueta(pedidos: PedidoLocal[], filas: FilaPreparacion[], desdeISO: string): CandidatoEtiqueta[] {
  const porGrupo = new Map(filas.map(f => [f.group_id, f]))
  const desde = new Date(desdeISO).getTime()
  return pedidos
    .filter(esperaEnGenesio)
    .filter(p => new Date(p.trackingAt ?? p.estadoDesde).getTime() >= desde)
    .map(p => {
      const f = porGrupo.get(p.groupId)
      return { groupId: p.groupId, orderNumber: p.orderNumber, tracking: p.tracking, tieneEtiqueta: Boolean(f && !f.anulado_at && f.etiqueta_path && f.tracking === p.tracking) }
    })
}

/**
 * Reparte los PDF subidos entre los pedidos: primero por el tracking que trae
 * el texto del PDF, después por el nombre del archivo (tracking o número de
 * pedido). Si coincide con ninguno o con más de uno, queda sin reconocer.
 */
export function asignarEtiquetas(archivos: { nombre: string; texto: string }[], candidatos: CandidatoEtiqueta[]): {
  asignadas: EtiquetaAsignada[]; noReconocidas: string[]; repetidas: EtiquetaAsignada[]; sinPdf: CandidatoEtiqueta[]
} {
  const asignadas: EtiquetaAsignada[] = []
  const repetidas: EtiquetaAsignada[] = []
  const noReconocidas: string[] = []
  const usados = new Set<string>()

  const buscar = (numeros: string[], nombre: string) => {
    const porTracking = candidatos.filter(c => numeros.includes(c.tracking))
    if (porTracking.length > 0) return porTracking
    const n = nombre.toLowerCase()
    return candidatos.filter(c => n.includes(c.orderNumber.toLowerCase()))
  }

  for (const a of archivos) {
    let hallados = buscar(trackingsEnTexto(a.texto), '')
    if (hallados.length === 0) hallados = buscar(trackingsEnTexto(a.nombre), a.nombre)
    if (hallados.length !== 1) { noReconocidas.push(a.nombre); continue }
    const c = hallados[0]
    const item = { nombre: a.nombre, groupId: c.groupId, orderNumber: c.orderNumber, tracking: c.tracking }
    if (c.tieneEtiqueta || usados.has(c.groupId)) repetidas.push(item)
    else { asignadas.push(item); usados.add(c.groupId) }
  }
  return { asignadas, noReconocidas, repetidas, sinPdf: candidatos.filter(c => !c.tieneEtiqueta && !usados.has(c.groupId)) }
}

// --- Portal -----------------------------------------------------------------

function aPortal(f: FilaPreparacion, p: PedidoLocal | undefined, quienId: string, ahora: number): PedidoPortal {
  const items = (p?.items ?? []).map(i => ({ titulo: i.titulo, sku: i.sku, cantidad: i.cantidad }))
  return {
    groupId: f.group_id, orderNumber: f.order_number,
    items: items.length > 0 ? items : [{ titulo: f.productos ?? '—', sku: null, cantidad: 1 }],
    unidades: items.reduce((a, i) => a + i.cantidad, 0) || 1,
    cliente: p?.cliente ?? '—', entrega: p?.entrega ?? '—', tracking: f.tracking,
    cajas: p?.cajas ?? 1, trackingCaja2: f.tracking && p?.tracking === f.tracking ? p.trackingCaja2 : null,
    etiquetaAt: f.tracking ? f.etiqueta_cargada_at : null, impresa: Boolean(f.etiqueta_impresa_at),
    listoAt: listoDe(f), conEtiqueta: Boolean(f.tracking), faltaPdf: Boolean(f.tracking) && !f.etiqueta_path,
    generando: !f.tracking && generandoAhora(f, ahora),
    // Al operador va un texto fijo: el motivo real es texto libre de otro sistema y queda para nosotros
    trabadoMotivo: f.tracking ? null
      : p?.requiereAtencion ? 'GOcelular está revisando este pedido.'
      : !f.trabado_at ? null
      : f.trabado_origen === 'dudoso' ? 'No pudimos confirmar si la etiqueta se generó. Lo estamos revisando: no hace falta que la pidas de nuevo.'
      : 'GOcelular no pudo generar la etiqueta. Lo estamos resolviendo.',
    puedeReintentar: !f.tracking && Boolean(f.trabado_at) && f.trabado_origen === 'generar' && !p?.requiereAtencion,
    errorMotivo: f.error_etiqueta_at ? f.error_etiqueta_motivo ?? '' : null,
    preparadoAt: f.preparado_at, preparadoNombre: f.preparado_nombre,
    puedeDeshacer: Boolean(f.preparado_at) && f.preparado_por === quienId
      && ahora - new Date(f.preparado_at!).getTime() <= MINUTOS_DESHACER * 60_000,
    sinStockMotivo: f.sin_stock_at ? f.sin_stock_motivo ?? '' : null,
    motivo: f.anulado_motivo,
    despachadoAt: f.retirado_at ?? p?.despachadoAt ?? null,
  }
}

/** Reparte los pedidos de Genesio en los bloques de la pantalla del operador; lo más viejo arriba. */
export function armarPortal(pedidos: PedidoLocal[], filas: FilaPreparacion[], quienId: string, ahoraISO: string): DatosPortal {
  const porGrupo = new Map(pedidos.map(p => [p.groupId, p]))
  const ahora = new Date(ahoraISO).getTime()
  const out: DatosPortal = { paraPreparar: [], listos: [], sinStock: [], noEntregar: [], despachados: [], trabados: [], porError: [] }

  for (const f of filas) {
    if (f.proveedor !== PROVEEDOR_GENESIO) continue
    const p = porGrupo.get(f.group_id)
    if (f.anulado_at) {
      // Solo molesta si ya lo habían preparado y nadie confirmó que lo apartó
      if (f.preparado_at && !f.aviso_visto_at) out.noEntregar.push(aPortal(f, p, quienId, ahora))
      continue
    }
    if (f.retirado_at || p?.retirado) {
      const item = aPortal(f, p, quienId, ahora)
      if (item.despachadoAt && ahora - new Date(item.despachadoAt).getTime() <= DIAS_DESPACHADOS * MS_DIA) out.despachados.push(item)
      continue
    }
    // Dejó de ser válido y la sincronización todavía no lo anuló: no se muestra
    if (!etiquetaVigente(f, p, ahora) && !esperaEtiqueta(f, p)) continue
    const item = aPortal(f, p, quienId, ahora)
    if (f.sin_stock_at) out.sinStock.push(item)
    else if (item.trabadoMotivo !== null) out.trabados.push(item)
    else if (f.error_etiqueta_at) out.porError.push(item)
    else if (f.preparado_at) out.listos.push(item)
    else out.paraPreparar.push(item)
  }

  const porListo = (a: PedidoPortal, b: PedidoPortal) => a.listoAt.localeCompare(b.listoAt)
  out.paraPreparar.sort(porListo); out.sinStock.sort(porListo); out.noEntregar.sort(porListo); out.trabados.sort(porListo); out.porError.sort(porListo)
  out.listos.sort((a, b) => (b.preparadoAt ?? '').localeCompare(a.preparadoAt ?? ''))
  out.despachados.sort((a, b) => (b.despachadoAt ?? '').localeCompare(a.despachadoAt ?? ''))
  return out
}

// --- Sincronización ---------------------------------------------------------

export interface CambiosSync {
  /** `confirmar`: la réplica muestra el pedido sin etiqueta; antes de anular hay que preguntarle a GOcelular si el envío existe */
  anular: { groupId: string; motivo: MotivoAnulado; estabaTildado: boolean; confirmar?: boolean }[]
  retirados: { groupId: string; retiradoAt: string | null; sinMarcar: boolean }[]
  /** Pedidos que quedaron listos (o etiquetados por fuera) y todavía no tienen fila */
  altas: { groupId: string; orderNumber: string; productos: string; listoAt: string }[]
  /** Etiquetas que ya existen en GoMarket y hay que bajar al portal */
  importar: { groupId: string; tracking: string; etiquetaAt: string | null }[]
  /** GoMarket los dejó en «requiere atención»: avisar una vez */
  trabar: { groupId: string; motivo: string }[]
  destrabar: string[]
  /** Candados de «generando» colgados: hay que preguntarle a GOcelular qué pasó */
  revisarGenerando: string[]
}

/** Qué hay que escribir en el portal según lo que dice hoy GoMarket. `desdeISO` = arranque del portal. */
export function cambiosDeSincronizacion(pedidos: PedidoLocal[], filas: FilaPreparacion[], ahoraISO: string, desdeISO: string | null): CambiosSync {
  const porGrupo = new Map(pedidos.map(p => [p.groupId, p]))
  const filaDe = new Map(filas.map(f => [f.group_id, f]))
  const ahora = new Date(ahoraISO).getTime()
  const desde = desdeISO ? new Date(desdeISO).getTime() : null
  const out: CambiosSync = { anular: [], retirados: [], altas: [], importar: [], trabar: [], destrabar: [], revisarGenerando: [] }

  for (const f of filas) {
    if (f.anulado_at || f.retirado_at) continue
    const p = porGrupo.get(f.group_id)
    if (!p) continue   // la réplica no lo trajo: no se decide nada a ciegas
    // Recién etiquetado la réplica puede mostrar estados intermedios: solo una cancelación lo anula
    const gracia = enGracia(f, ahora) && !p.tracking
    const motivo: MotivoAnulado | null =
      p.estado === 'cancelado' ? 'cancelado'
      : gracia ? null
      : p.estado === 'no_listo' ? 'arrepentimiento'
      : f.tracking && p.tracking !== f.tracking ? 'etiqueta_regenerada'
      // Sin etiqueta y ya no es un pedido que Genesio tenga que ver
      : !f.tracking && !veGenesio(p) && !esperaEnGenesio(p) && !p.retirado ? 'ya_no_corresponde'
      : null
    if (motivo) out.anular.push({ groupId: f.group_id, motivo, estabaTildado: Boolean(f.preparado_at), ...(motivo === 'etiqueta_regenerada' && !p.tracking && { confirmar: true }) })
    else if (p.retirado) out.retirados.push({ groupId: f.group_id, retiradoAt: p.despachadoAt, sinMarcar: !f.preparado_at })
  }

  // Sin fecha de arranque el portal no toma pedidos nuevos
  if (desde === null) return out

  for (const p of pedidos) {
    const f = filaDe.get(p.groupId)
    const abierta = f && !f.anulado_at && !f.retirado_at ? f : null
    // Sin fila, o con una anulada que ya no tiene un NO ENTREGAR pendiente de confirmar
    const libre = !f || Boolean(f.anulado_at && !(f.preparado_at && !f.aviso_visto_at))
    const alta = () => out.altas.push({ groupId: p.groupId, orderNumber: p.orderNumber, productos: p.productos, listoAt: p.liberadoAt ?? p.trackingAt ?? p.estadoDesde })

    if (veGenesio(p)) {
      if (libre) { alta(); if (p.requiereAtencion) out.trabar.push({ groupId: p.groupId, motivo: p.requiereAtencion }) }
      else if (abierta && !abierta.tracking) {
        if (p.requiereAtencion && !abierta.trabado_at) out.trabar.push({ groupId: p.groupId, motivo: p.requiereAtencion })
        if (!p.requiereAtencion && abierta.trabado_at && abierta.trabado_origen === 'atencion') out.destrabar.push(p.groupId)
        if (abierta.generando_at && !generandoAhora(abierta, ahora)) out.revisarGenerando.push(p.groupId)
      }
    } else if (esperaEnGenesio(p) && new Date(p.trackingAt ?? p.estadoDesde).getTime() >= desde) {
      const importar = () => out.importar.push({ groupId: p.groupId, tracking: p.tracking, etiquetaAt: p.trackingAt })
      if (libre) { alta(); importar() }
      else if (abierta && (!abierta.tracking || (abierta.tracking === p.tracking && !abierta.etiqueta_path))) importar()
    }
  }
  // Primero lo que todavía no tiene seguimiento; lo que solo espera el PDF va al final
  const conSeguimiento = new Set(filas.filter(f => f.tracking).map(f => f.group_id))
  out.importar.sort((a, b) => Number(conSeguimiento.has(a.groupId)) - Number(conSeguimiento.has(b.groupId)))
  return out
}

// --- Tablero ----------------------------------------------------------------

export interface ResumenEnElDia { total: number; enElDia: number; pct: number | null }
export interface TableroDeposito {
  hoy: { dia: string; recibidos: number; preparados: number; pendientes: number; anteriores: number }
  serie: { dia: string; recibidos: number; preparados: number }[]
  enElDia: { semana: ResumenEnElDia; anterior: ResumenEnElDia }
  retiradosSinMarcar: number
  sinStockMes: number
  /** Mediana de horas hábiles entre que el pedido quedó listo y el tilde, esta semana. Dato, sin semáforo. */
  medianaHorasSemana: number | null
  /** Etiquetas que el operador avisó como generadas por error, este mes */
  erroresMes: number
}

/** Indicadores del depósito, atados al día hábil de trabajo (`corte`) de cada pedido. */
export function tableroDeposito(filas: FilaPreparacion[], ahoraISO: string): TableroDeposito {
  const vivas = filas.filter(f => !f.anulado_at)
  const dia = diaHabilDe(ahoraISO)
  const ahora = new Date(ahoraISO).getTime()
  // Lo trabado y lo avisado por error no depende del depósito: no cuenta como pendiente suyo
  const pendiente = (f: FilaPreparacion) => !f.preparado_at && !f.retirado_at && !f.sin_stock_at && !f.trabado_at && !f.error_etiqueta_at

  const deHoy = vivas.filter(f => f.corte === dia)
  const lunes = lunesDe(dia)
  const enSemana = (desde: string) => (f: FilaPreparacion) => f.corte >= desde && f.corte < sumarDias(desde, 7)
  const resumen = (fs: FilaPreparacion[]): ResumenEnElDia => {
    const enElDia = fs.filter(f => f.preparado_at && fechaAR(f.preparado_at) <= f.corte).length
    return { total: fs.length, enElDia, pct: fs.length ? Math.round((enElDia / fs.length) * 100) : null }
  }

  const horas = vivas
    .filter(f => f.preparado_at && fechaAR(f.preparado_at) >= lunes)
    .map(f => horasHabilesEntre(listoDe(f), f.preparado_at!))
    .sort((a, b) => a - b)
  const mediana = horas.length === 0 ? null
    : horas.length % 2 ? horas[(horas.length - 1) / 2]
    : Math.round(((horas[horas.length / 2 - 1] + horas[horas.length / 2]) / 2) * 10) / 10

  const mes = fechaAR(ahoraISO).slice(0, 7)
  return {
    hoy: {
      dia, recibidos: deHoy.length,
      // Lo tildado hoy, sea la etiqueta de hoy o de un día anterior: es lo que el operador ve avanzar
      preparados: vivas.filter(f => f.preparado_at && fechaAR(f.preparado_at) === fechaAR(ahoraISO)).length,
      pendientes: deHoy.filter(pendiente).length,
      anteriores: vivas.filter(f => f.corte < dia && pendiente(f)).length,
    },
    serie: diasHabilesHasta(dia, 14).map(d => ({
      dia: d,
      recibidos: vivas.filter(f => f.corte === d).length,
      preparados: vivas.filter(f => f.preparado_at && fechaAR(f.preparado_at) === d).length,
    })),
    enElDia: { semana: resumen(vivas.filter(enSemana(lunes))), anterior: resumen(vivas.filter(enSemana(sumarDias(lunes, -7)))) },
    retiradosSinMarcar: vivas.filter(f => f.retirado_sin_marcar && f.retirado_at && ahora - new Date(f.retirado_at).getTime() <= DIAS_DESPACHADOS * MS_DIA).length,
    sinStockMes: filas.filter(f => f.sin_stock_at && fechaAR(f.sin_stock_at).startsWith(mes)).length,
    medianaHorasSemana: mediana,
    erroresMes: filas.filter(f => f.error_etiqueta_at && fechaAR(f.error_etiqueta_at).startsWith(mes)).length,
  }
}

// --- Productos --------------------------------------------------------------

export interface ProductoPortal { clave: string; sku: string | null; titulo: string; pedidos: number; unidades: number; grupos: string[] }

/** Clave de un producto para agruparlo: su SKU o, si no tiene, la descripción. */
export const claveProducto = (i: { sku: string | null; titulo: string }) => (i.sku ?? i.titulo).trim().toUpperCase()

/** Productos de una lista de pedidos, para preparar juntos los del mismo SKU. El de más pedidos primero. */
export function productosPortal(pedidos: { groupId: string; items: { sku: string | null; titulo: string; cantidad: number }[] }[]): ProductoPortal[] {
  const por = new Map<string, ProductoPortal>()
  for (const p of pedidos) {
    for (const i of p.items) {
      const clave = claveProducto(i)
      const x = por.get(clave) ?? { clave, sku: i.sku ? i.sku.trim().toUpperCase() : null, titulo: i.titulo, pedidos: 0, unidades: 0, grupos: [] }
      x.unidades += i.cantidad
      if (!x.grupos.includes(p.groupId)) { x.grupos.push(p.groupId); x.pedidos++ }
      por.set(clave, x)
    }
  }
  return Array.from(por.values()).sort((a, b) => b.pedidos - a.pedidos || a.titulo.localeCompare(b.titulo))
}

/** Título de la tarea que avisa que un paquete ya preparado no debe salir (se usa también para cerrarla). */
export const tituloNoEntregar = (orderNumber: string) => `NO ENTREGAR en Genesio: ${orderNumber}`

/** Qué pasó en Genesio con un paquete preparado que quedó sin efecto: null = todavía no confirmaron que lo apartaron. */
export interface AvisoNoEntregar { apartadoAt: string | null; apartadoPor: string | null }

/** Por número de pedido: los preparados que quedaron sin efecto y si Genesio ya confirmó que los apartó. */
export function avisosNoEntregar(
  filas: { group_id: string; order_number: string; anulado_at: string | null; preparado_at: string | null; aviso_visto_at: string | null }[],
  confirmaciones: { group_id: string; nombre: string | null; creado_at: string }[],
): Record<string, AvisoNoEntregar> {
  const quien = new Map<string, { nombre: string | null; creado_at: string }>()
  for (const c of confirmaciones) {
    const previa = quien.get(c.group_id)
    if (!previa || c.creado_at > previa.creado_at) quien.set(c.group_id, c)
  }
  const out: Record<string, AvisoNoEntregar> = {}
  for (const f of filas) {
    if (!f.anulado_at || !f.preparado_at) continue
    out[f.order_number] = { apartadoAt: f.aviso_visto_at, apartadoPor: f.aviso_visto_at ? quien.get(f.group_id)?.nombre ?? null : null }
  }
  return out
}
