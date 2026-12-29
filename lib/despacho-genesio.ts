// Portal de despachos para Genesio: lógica pura (sin red ni Supabase).
// Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md
// Parte de los pedidos que arma lib/despachos-locales.ts y de las filas de
// `despachos_preparacion` (una por pedido con etiqueta disponible).

import type { PedidoLocal } from '@/lib/despachos-locales'

export const PROVEEDOR_GENESIO = 'genesio'
export const MINUTOS_DESHACER = 30
export const DIAS_DESPACHADOS = 30

const MS_HORA = 3_600_000
const MS_DIA = 24 * MS_HORA
const OFFSET_AR = 3 * MS_HORA   // Argentina = UTC−3, sin horario de verano
const HORA_INICIO = 8
const HORA_FIN = 18

export type MotivoAnulado = 'cancelado' | 'arrepentimiento' | 'etiqueta_regenerada'

/** Fila de `despachos_preparacion` */
export interface FilaPreparacion {
  group_id: string; proveedor: string; order_number: string
  /** Tracking de la etiqueta cargada: si el pedido cambia de tracking, esta etiqueta ya no vale */
  tracking: string; productos: string | null
  etiqueta_path: string | null; etiqueta_cargada_at: string; etiqueta_impresa_at: string | null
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
  cliente: string; entrega: string; tracking: string
  etiquetaAt: string; impresa: boolean
  preparadoAt: string | null; preparadoNombre: string | null; puedeDeshacer: boolean
  sinStockMotivo: string | null
  /** Por qué no hay que entregarlo (solo en el bloque NO ENTREGAR) */
  motivo: MotivoAnulado | null
  despachadoAt: string | null
}

export interface DatosPortal {
  paraPreparar: PedidoPortal[]; listos: PedidoPortal[]; sinStock: PedidoPortal[]
  noEntregar: PedidoPortal[]; despachados: PedidoPortal[]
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
    etiquetaAt: f.etiqueta_cargada_at, impresa: Boolean(f.etiqueta_impresa_at),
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
  const out: DatosPortal = { paraPreparar: [], listos: [], sinStock: [], noEntregar: [], despachados: [] }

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
    if (!p || !esperaEnGenesio(p) || p.tracking !== f.tracking || !f.etiqueta_path) continue
    const item = aPortal(f, p, quienId, ahora)
    if (f.sin_stock_at) out.sinStock.push(item)
    else if (f.preparado_at) out.listos.push(item)
    else out.paraPreparar.push(item)
  }

  const porEtiqueta = (a: PedidoPortal, b: PedidoPortal) => a.etiquetaAt.localeCompare(b.etiquetaAt)
  out.paraPreparar.sort(porEtiqueta); out.sinStock.sort(porEtiqueta); out.noEntregar.sort(porEtiqueta)
  out.listos.sort((a, b) => (b.preparadoAt ?? '').localeCompare(a.preparadoAt ?? ''))
  out.despachados.sort((a, b) => (b.despachadoAt ?? '').localeCompare(a.despachadoAt ?? ''))
  return out
}

// --- Sincronización ---------------------------------------------------------

export interface CambiosSync {
  anular: { groupId: string; motivo: MotivoAnulado; estabaTildado: boolean }[]
  retirados: { groupId: string; retiradoAt: string | null; sinMarcar: boolean }[]
}

/** Qué filas abiertas hay que anular o cerrar según lo que dice hoy GoMarket. */
export function cambiosDeSincronizacion(pedidos: PedidoLocal[], filas: FilaPreparacion[]): CambiosSync {
  const porGrupo = new Map(pedidos.map(p => [p.groupId, p]))
  const out: CambiosSync = { anular: [], retirados: [] }
  for (const f of filas) {
    if (f.anulado_at || f.retirado_at) continue
    const p = porGrupo.get(f.group_id)
    if (!p) continue   // la réplica no lo trajo: no se decide nada a ciegas
    const motivo: MotivoAnulado | null =
      p.estado === 'cancelado' ? 'cancelado'
      : p.estado === 'no_listo' ? 'arrepentimiento'
      : p.tracking !== f.tracking ? 'etiqueta_regenerada'
      : null
    if (motivo) out.anular.push({ groupId: f.group_id, motivo, estabaTildado: Boolean(f.preparado_at) })
    else if (p.retirado) out.retirados.push({ groupId: f.group_id, retiradoAt: p.despachadoAt, sinMarcar: !f.preparado_at })
  }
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
  /** Mediana de horas hábiles entre la etiqueta disponible y el tilde, esta semana. Dato, sin semáforo. */
  medianaHorasSemana: number | null
}

/** Indicadores del depósito, atados al día hábil de trabajo (`corte`) de cada pedido. */
export function tableroDeposito(filas: FilaPreparacion[], ahoraISO: string): TableroDeposito {
  const vivas = filas.filter(f => !f.anulado_at)
  const dia = diaHabilDe(ahoraISO)
  const ahora = new Date(ahoraISO).getTime()
  const pendiente = (f: FilaPreparacion) => !f.preparado_at && !f.retirado_at && !f.sin_stock_at

  const deHoy = vivas.filter(f => f.corte === dia)
  const lunes = lunesDe(dia)
  const enSemana = (desde: string) => (f: FilaPreparacion) => f.corte >= desde && f.corte < sumarDias(desde, 7)
  const resumen = (fs: FilaPreparacion[]): ResumenEnElDia => {
    const enElDia = fs.filter(f => f.preparado_at && fechaAR(f.preparado_at) <= f.corte).length
    return { total: fs.length, enElDia, pct: fs.length ? Math.round((enElDia / fs.length) * 100) : null }
  }

  const horas = vivas
    .filter(f => f.preparado_at && fechaAR(f.preparado_at) >= lunes)
    .map(f => horasHabilesEntre(f.etiqueta_cargada_at, f.preparado_at!))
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
