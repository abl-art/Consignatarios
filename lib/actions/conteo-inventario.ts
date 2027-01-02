'use server'

import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { SUBITEM_ROOT } from '@/lib/permisos-catalogo'
import { leerDepositosNotas } from '@/lib/actions/despachos-locales'
import { normalizarScan } from '@/lib/asn-control'
import {
  agruparPorModelo, clasificarLectura, objetivosMuestra, parsearPegadoAndreani, resumirConteo, sugerirExplicaciones,
  type Deposito, type LecturaClasificada, type LineaConteo, type Negocio, type Planilla, type ResumenConteo, type TipoLinea,
} from '@/lib/conteo-inventario'
import {
  buscarSeriales, fetchAVerificar, fetchDatosSku, fetchFoto, fetchLecturaAndreani, fetchTransitoPorSku, fetchVentas30PorModelo,
  type EquipoAVerificar, type LecturaAndreani,
} from '@/lib/conteo-inventario-datos'

// Conteo físico de inventario (Inventario > Conteo). El admin ve la comparación
// completa; las tablets entran por un link con token y cuentan A CIEGAS: las
// acciones públicas nunca devuelven «nosotros» ni «andreani».

type Res<T = object> = ({ ok: true } & T) | { error: string }
type Admin = ReturnType<typeof createAdminClient>
type Fila = Record<string, unknown>

const RUTA = '/inventario/conteo'
const SIN_REPLICA = 'No se pudo leer la base de GOcelular, reintentá'
const PAGINA = 1000
const MAX_LECTURAS = 200

export interface ConteoResumen {
  id: string
  planilla: Planilla
  estado: 'abierto' | 'cerrado'
  fotoAt: string
  cerradoAt: string | null
  filas: number
  filasContadas: number
}

export interface LineaPublica {
  id: string
  deposito: Deposito
  negocio: Negocio
  tipo: TipoLinea
  sku: string
  modelo: string
  nombre: string
  contado: number | null
}

export interface ConteoPublico {
  planilla: Planilla
  estado: 'abierto' | 'cerrado'
  lineas: LineaPublica[]
  objetivos: Record<string, number>
  /** seriales validados por modelo */
  progreso: Record<string, number>
}

export interface SerialLeido {
  codigo: string
  resultado: string
  modelo: string | null
  motivo: string | null
  leidoPor: string | null
  leidoAt: string
}

export interface ConteoAdmin {
  id: string
  planilla: Planilla
  estado: 'abierto' | 'cerrado'
  token: string
  fotoAt: string
  lineas: LineaConteo[]
  objetivos: Record<string, number>
  progreso: Record<string, number>
  /** por id de línea */
  sugerencias: Record<string, string[]>
  seriales: SerialLeido[]
  aVerificar: EquipoAVerificar[]
  resumen: ResumenConteo[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────

async function sinPermiso(): Promise<string | null> {
  try {
    await requierePermiso('inventario', SUBITEM_ROOT, 'operar')
    return null
  } catch {
    return 'Sin permiso para esta acción'
  }
}

const aLinea = (r: Fila): LineaConteo => ({
  id: r.id as string,
  deposito: r.deposito as Deposito,
  negocio: r.negocio as Negocio,
  tipo: r.tipo as TipoLinea,
  sku: r.sku as string,
  modelo: r.modelo as string,
  nombre: r.nombre as string,
  nosotros: Number(r.nosotros ?? 0),
  compartido: !!r.compartido,
  andreani: r.andreani === null || r.andreani === undefined ? null : Number(r.andreani),
  andreaniTotal: r.andreani_total === null || r.andreani_total === undefined ? null : Number(r.andreani_total),
  andreaniOrigen: (r.andreani_origen as LineaConteo['andreaniOrigen']) ?? null,
  andreaniLeidoAt: (r.andreani_leido_at as string | null) ?? null,
  contado: r.contado === null || r.contado === undefined ? null : Number(r.contado),
  explicacion: (r.explicacion as string | null) ?? '',
  contadoPor: (r.contado_por as string | null) ?? null,
  contadoAt: (r.contado_at as string | null) ?? null,
  agregadaAMano: !!r.agregada_a_mano,
})

async function leerTodo(sb: Admin, tabla: string, conteoId: string, orden: string): Promise<Fila[]> {
  const out: Fila[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await sb.from(tabla).select('*').eq('conteo_id', conteoId).order(orden).range(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as Fila[]))
    if (!data || data.length < PAGINA) break
  }
  return out
}

function progresoDe(seriales: Fila[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const s of seriales) {
    if (s.resultado !== 'validado' || !s.modelo) continue
    out[s.modelo as string] = (out[s.modelo as string] ?? 0) + 1
  }
  return out
}

/** Conteo abierto del link, o el motivo por el que no se puede escribir. */
async function conteoDelToken(sb: Admin, token: string): Promise<{ id: string; planilla: Planilla } | { error: string }> {
  if (!token) return { error: 'Acceso no autorizado' }
  const { data } = await sb.from('conteos_inventario').select('id, planilla, estado').eq('token', token).maybeSingle()
  if (!data) return { error: 'Acceso no autorizado' }
  if (data.estado !== 'abierto') return { error: 'Este conteo ya se cerró' }
  return { id: data.id as string, planilla: data.planilla as Planilla }
}

const esCantidad = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1_000_000
const nombreDe = (quien: string) => quien.trim().slice(0, 60) || 'Sin nombre'

// ─── Foto ─────────────────────────────────────────────────────────────────

interface Armado {
  lineas: Fila[]
  objetivos: Record<string, number>
  aVerificar: EquipoAVerificar[]
  transito: Record<string, number>
}

/** Fila completa para insertar: todos los campos explícitos, sin depender de los defaults. */
const filaNueva = (conteoId: string, l: Fila): Fila => ({
  compartido: false, andreani: null, andreani_total: null, andreani_origen: null, andreani_leido_at: null,
  contado: null, explicacion: '', contado_por: null, contado_at: null, agregada_a_mano: false,
  ...l, conteo_id: conteoId,
})

function camposLectura(l: LecturaAndreani): Fila {
  return { andreani: l.disponible, andreani_total: l.total, andreani_origen: 'lectura', andreani_leido_at: l.leidoAt }
}

/** Filas de lo que Andreani informa con disponible y no está entre `presentes`. */
async function lineasSoloAndreani(lectura: LecturaAndreani[], presentes: Set<string>): Promise<Fila[] | null> {
  const faltan = lectura.filter(l => l.disponible > 0 && !presentes.has(l.sku))
  if (faltan.length === 0) return []
  const datos = await fetchDatosSku(faltan.map(l => l.sku))
  if (!datos) return null
  return faltan.map(l => {
    const d = datos.get(l.sku)
    return {
      deposito: 'andreani', negocio: d?.negocio ?? 'gocelular', tipo: d?.tipo ?? 'celular',
      sku: l.sku, modelo: d?.modelo ?? l.sku, nombre: d?.nombre ?? l.sku, nosotros: 0, ...camposLectura(l),
    }
  })
}

async function armar(planilla: Planilla, sb: Admin): Promise<Armado | null> {
  const [foto, ventas] = await Promise.all([fetchFoto(planilla), fetchVentas30PorModelo()])
  if (!foto || !ventas) return null

  const lineas: Fila[] = []
  let aVerificar: EquipoAVerificar[] = []
  let transito: Record<string, number> = {}

  if (planilla === 'andreani') {
    const [lectura, verificar, enTransito] = await Promise.all([fetchLecturaAndreani(), fetchAVerificar(), fetchTransitoPorSku()])
    if (!lectura || !verificar || !enTransito) return null
    const lecturaDe = new Map(lectura.map(l => [l.sku, l]))
    for (const f of foto) {
      const l = lecturaDe.get(f.sku)
      lineas.push({
        deposito: 'andreani', negocio: f.negocio, tipo: f.tipo, sku: f.sku, modelo: f.modelo, nombre: f.nombre,
        nosotros: f.nosotros, ...(l ? camposLectura(l) : {}),
      })
    }
    const extra = await lineasSoloAndreani(lectura, new Set(foto.map(f => f.sku)))
    if (!extra) return null
    lineas.push(...extra)
    aVerificar = verificar
    transito = Object.fromEntries(enTransito)
  } else {
    // El stock local de GOmarket es una sola bolsa por SKU: el depósito sale de
    // las notas de pedido. Un SKU informado en los dos va a las dos secciones.
    const { genesio, conflicto } = await leerDepositosNotas(sb)
    for (const f of foto) {
      const base = { negocio: f.negocio, tipo: f.tipo, sku: f.sku, modelo: f.modelo, nombre: f.nombre, nosotros: f.nosotros }
      const clave = f.sku.trim().toUpperCase()
      if (f.tipo !== 'gomarket') lineas.push({ ...base, deposito: 'go' })
      else if (conflicto.has(clave)) lineas.push({ ...base, deposito: 'go', compartido: true }, { ...base, deposito: 'genesio', compartido: true })
      else lineas.push({ ...base, deposito: genesio.has(clave) ? 'genesio' : 'go' })
    }
  }

  const porModelo = new Map<string, number>()
  for (const f of foto) if (f.tipo === 'celular') porModelo.set(f.modelo, (porModelo.get(f.modelo) ?? 0) + f.nosotros)
  const todos = objetivosMuestra([...porModelo].map(([modelo, unidades]) => ({ modelo, unidades, ventas30: ventas.get(modelo) ?? 0 })))
  const objetivos = Object.fromEntries(Object.entries(todos).filter(([, n]) => n > 0))
  return { lineas, objetivos, aVerificar, transito }
}

// ─── Admin ────────────────────────────────────────────────────────────────

export async function crearConteo(planilla: Planilla): Promise<Res<{ id: string }>> {
  const e = await sinPermiso()
  if (e) return { error: e }
  if (planilla !== 'andreani' && planilla !== 'locales') return { error: 'Planilla inválida' }
  const sb = createAdminClient()
  const armado = await armar(planilla, sb)
  if (!armado) return { error: SIN_REPLICA }

  const { data: conteo, error } = await sb.from('conteos_inventario').insert({
    planilla, estado: 'abierto', token: randomUUID().replace(/-/g, ''), foto_at: new Date().toISOString(),
    objetivos: armado.objetivos, a_verificar: armado.aVerificar, transito: armado.transito,
  }).select('id').single()
  if (error || !conteo) return { error: error?.message ?? 'No se pudo crear el conteo' }

  if (armado.lineas.length > 0) {
    const { error: errLineas } = await sb.from('conteos_inventario_lineas').insert(armado.lineas.map(l => filaNueva(conteo.id as string, l)))
    if (errLineas) {
      await sb.from('conteos_inventario').delete().eq('id', conteo.id)
      return { error: errLineas.message }
    }
  }
  revalidatePath(RUTA)
  return { ok: true, id: conteo.id as string }
}

/** Vuelve a leer «Nosotros». Solo mientras nadie haya cargado nada. */
export async function regenerarFoto(conteoId: string): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('id, planilla, estado').eq('id', conteoId).maybeSingle()
  if (!conteo) return { error: 'Conteo inexistente' }
  if (conteo.estado !== 'abierto') return { error: 'Este conteo ya se cerró' }
  const [lineas, seriales] = await Promise.all([
    leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku'),
    sb.from('conteos_inventario_seriales').select('id').eq('conteo_id', conteoId).limit(1),
  ])
  const hayCarga = lineas.some(l => l.contado !== null && l.contado !== undefined) || lineas.some(l => l.andreani_origen === 'manual' || l.andreani_origen === 'pegado')
  if (hayCarga || (seriales.data ?? []).length > 0) return { error: 'Ya hay datos cargados en este conteo: no se puede rehacer la foto' }

  const armado = await armar(conteo.planilla as Planilla, sb)
  if (!armado) return { error: SIN_REPLICA }
  const { error: errBorrar } = await sb.from('conteos_inventario_lineas').delete().eq('conteo_id', conteoId)
  if (errBorrar) return { error: errBorrar.message }
  if (armado.lineas.length > 0) {
    const { error } = await sb.from('conteos_inventario_lineas').insert(armado.lineas.map(l => filaNueva(conteoId, l)))
    if (error) return { error: error.message }
  }
  await sb.from('conteos_inventario').update({
    foto_at: new Date().toISOString(), objetivos: armado.objetivos, a_verificar: armado.aVerificar, transito: armado.transito,
  }).eq('id', conteoId)
  revalidatePath(RUTA)
  return { ok: true }
}

/** Trae la última lectura de Andreani. No pisa lo cargado a mano ni lo pegado. */
export async function actualizarDesdeAndreani(conteoId: string): Promise<Res<{ actualizadas: number; sinLectura: number }>> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('planilla, estado').eq('id', conteoId).maybeSingle()
  if (!conteo) return { error: 'Conteo inexistente' }
  if (conteo.planilla !== 'andreani') return { error: 'Esta planilla no tiene columna de Andreani' }
  if (conteo.estado !== 'abierto') return { error: 'Este conteo ya se cerró' }
  const lectura = await fetchLecturaAndreani()
  if (!lectura) return { error: SIN_REPLICA }

  const lineas = await leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku')
  const lecturaDe = new Map(lectura.map(l => [l.sku, l]))
  let actualizadas = 0
  for (const l of lineas) {
    if (l.andreani_origen === 'manual' || l.andreani_origen === 'pegado') continue
    const nueva = lecturaDe.get(l.sku as string)
    if (!nueva) continue
    const igual = l.andreani === nueva.disponible && (l.andreani_total ?? null) === nueva.total
      && !!l.andreani_leido_at && new Date(l.andreani_leido_at as string).getTime() === new Date(nueva.leidoAt).getTime()
    if (igual) continue
    const { error } = await sb.from('conteos_inventario_lineas').update(camposLectura(nueva)).eq('id', l.id).eq('conteo_id', conteoId)
    if (error) return { error: error.message }
    actualizadas++
  }
  const extra = await lineasSoloAndreani(lectura, new Set(lineas.map(l => l.sku as string)))
  if (!extra) return { error: SIN_REPLICA }
  if (extra.length > 0) {
    const { error } = await sb.from('conteos_inventario_lineas').insert(extra.map(l => filaNueva(conteoId, l)))
    if (error) return { error: error.message }
    actualizadas += extra.length
  }
  const sinLectura = lineas.filter(l => (l.andreani === null || l.andreani === undefined) && !lecturaDe.has(l.sku as string)).length
  revalidatePath(RUTA)
  return { ok: true, actualizadas, sinLectura }
}

/** Valor de Andreani cargado a mano mirando su sistema. null lo borra. */
export async function guardarAndreaniManual(lineaId: string, valor: number | null): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  if (valor !== null && !esCantidad(valor)) return { error: 'La cantidad tiene que ser un número entero, cero o mayor' }
  const sb = createAdminClient()
  const cambio = valor === null
    ? { andreani: null, andreani_total: null, andreani_origen: null, andreani_leido_at: null }
    : { andreani: valor, andreani_total: null, andreani_origen: 'manual', andreani_leido_at: new Date().toISOString() }
  const { data, error } = await sb.from('conteos_inventario_lineas').update(cambio).eq('id', lineaId).select('id')
  if (error) return { error: error.message }
  if (!data || data.length === 0) return { error: 'Fila inexistente' }
  revalidatePath(RUTA)
  return { ok: true }
}

/** Dos columnas (SKU, cantidad) pegadas desde el export del portal de Andreani. */
export async function pegarAndreani(conteoId: string, texto: string): Promise<Res<{ cargadas: number; agregadas: number; ignoradas: string[] }>> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('planilla, estado').eq('id', conteoId).maybeSingle()
  if (!conteo) return { error: 'Conteo inexistente' }
  if (conteo.planilla !== 'andreani') return { error: 'Esta planilla no tiene columna de Andreani' }
  if (conteo.estado !== 'abierto') return { error: 'Este conteo ya se cerró' }
  const { filas, ignoradas } = parsearPegadoAndreani(texto)
  if (filas.length === 0) return { error: 'No encontré filas con SKU y cantidad. Pegá dos columnas: SKU y cantidad.' }

  const lineas = await leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku')
  const porSku = new Map(lineas.map(l => [(l.sku as string).trim().toUpperCase(), l]))
  const ahora = new Date().toISOString()
  const nuevas = filas.filter(f => !porSku.has(f.sku.trim().toUpperCase()))
  const datos = await fetchDatosSku(nuevas.map(f => f.sku))
  if (!datos) return { error: SIN_REPLICA }

  let cargadas = 0
  for (const f of filas) {
    const l = porSku.get(f.sku.trim().toUpperCase())
    if (!l) continue
    const { error } = await sb.from('conteos_inventario_lineas')
      .update({ andreani: f.cantidad, andreani_total: null, andreani_origen: 'pegado', andreani_leido_at: ahora })
      .eq('id', l.id).eq('conteo_id', conteoId)
    if (error) return { error: error.message }
    cargadas++
  }
  if (nuevas.length > 0) {
    const { error } = await sb.from('conteos_inventario_lineas').insert(nuevas.map(f => {
      const d = datos.get(f.sku)
      return filaNueva(conteoId, {
        deposito: 'andreani', negocio: d?.negocio ?? 'gocelular', tipo: d?.tipo ?? 'celular',
        sku: f.sku, modelo: d?.modelo ?? f.sku, nombre: d?.nombre ?? f.sku, nosotros: 0,
        andreani: f.cantidad, andreani_origen: 'pegado', andreani_leido_at: ahora,
      })
    }))
    if (error) return { error: error.message }
  }
  revalidatePath(RUTA)
  return { ok: true, cargadas: cargadas + nuevas.length, agregadas: nuevas.length, ignoradas }
}

export async function guardarObjetivo(conteoId: string, modelo: string, objetivo: number): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  if (!esCantidad(objetivo)) return { error: 'El objetivo tiene que ser un número entero, cero o mayor' }
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('objetivos').eq('id', conteoId).maybeSingle()
  if (!conteo) return { error: 'Conteo inexistente' }
  const objetivos = { ...((conteo.objetivos as Record<string, number> | null) ?? {}) }
  if (objetivo === 0) delete objetivos[modelo]
  else objetivos[modelo] = objetivo
  const { error } = await sb.from('conteos_inventario').update({ objetivos }).eq('id', conteoId)
  if (error) return { error: error.message }
  revalidatePath(RUTA)
  return { ok: true }
}

export async function guardarExplicacion(lineaId: string, texto: string): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const { error } = await sb.from('conteos_inventario_lineas').update({ explicacion: texto.trim().slice(0, 500) }).eq('id', lineaId)
  if (error) return { error: error.message }
  revalidatePath(RUTA)
  return { ok: true }
}

export async function cerrarConteo(conteoId: string, forzar: boolean): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const lineas = await leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku')
  const sinContar = lineas.filter(l => l.contado === null || l.contado === undefined).length
  if (sinContar > 0 && !forzar) return { error: `Quedan ${sinContar} filas sin contar` }
  const usuario = await getUsuarioActual()
  const { error } = await sb.from('conteos_inventario')
    .update({ estado: 'cerrado', cerrado_por: usuario?.email ?? null, cerrado_at: new Date().toISOString() })
    .eq('id', conteoId)
  if (error) return { error: error.message }
  revalidatePath(RUTA)
  return { ok: true }
}

/** Borra un conteo abierto (pruebas o uno creado por error). Uno cerrado no se borra. */
export async function eliminarConteo(conteoId: string): Promise<Res> {
  const e = await sinPermiso()
  if (e) return { error: e }
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('estado').eq('id', conteoId).maybeSingle()
  if (!conteo) return { error: 'Conteo inexistente' }
  if (conteo.estado !== 'abierto') return { error: 'Un conteo cerrado no se puede borrar' }
  const { error } = await sb.from('conteos_inventario').delete().eq('id', conteoId)
  if (error) return { error: error.message }
  revalidatePath(RUTA)
  return { ok: true }
}

export async function listarConteos(): Promise<ConteoResumen[]> {
  if (await sinPermiso()) return []
  const sb = createAdminClient()
  const { data } = await sb.from('conteos_inventario').select('id, planilla, estado, foto_at, cerrado_at').order('created_at', { ascending: false })
  const out: ConteoResumen[] = []
  for (const c of (data ?? []) as Fila[]) {
    const lineas = await leerTodo(sb, 'conteos_inventario_lineas', c.id as string, 'sku')
    out.push({
      id: c.id as string, planilla: c.planilla as Planilla, estado: c.estado as 'abierto' | 'cerrado',
      fotoAt: c.foto_at as string, cerradoAt: (c.cerrado_at as string | null) ?? null,
      filas: lineas.length, filasContadas: lineas.filter(l => l.contado !== null && l.contado !== undefined).length,
    })
  }
  return out
}

export async function getConteoAdmin(conteoId: string): Promise<ConteoAdmin | null> {
  if (await sinPermiso()) return null
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('*').eq('id', conteoId).maybeSingle()
  if (!conteo) return null
  const [filas, seriales, { data: ajustes }] = await Promise.all([
    leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku'),
    leerTodo(sb, 'conteos_inventario_seriales', conteoId, 'leido_at'),
    sb.from('control_stock_ajustes').select('sku, unidades').eq('vigente', true),
  ])
  const lineas = filas.map(aLinea)
  const fantasmasPorSku = new Map<string, number>()
  for (const a of (ajustes ?? []) as { sku: string; unidades: number }[]) {
    fantasmasPorSku.set(a.sku, (fantasmasPorSku.get(a.sku) ?? 0) + Number(a.unidades))
  }
  const transitoPorSku = new Map(Object.entries((conteo.transito as Record<string, number> | null) ?? {}))
  const sugerencias: Record<string, string[]> = {}
  for (const g of agruparPorModelo(lineas)) {
    for (const [id, s] of sugerirExplicaciones(g, { fantasmasPorSku, transitoPorSku })) sugerencias[id] = s
  }
  return {
    id: conteo.id as string,
    planilla: conteo.planilla as Planilla,
    estado: conteo.estado as 'abierto' | 'cerrado',
    token: conteo.token as string,
    fotoAt: conteo.foto_at as string,
    lineas,
    objetivos: (conteo.objetivos as Record<string, number> | null) ?? {},
    progreso: progresoDe(seriales),
    sugerencias,
    seriales: seriales.map(s => ({
      codigo: s.codigo as string, resultado: s.resultado as string, modelo: (s.modelo as string | null) ?? null,
      motivo: (s.motivo as string | null) ?? null, leidoPor: (s.leido_por as string | null) ?? null, leidoAt: s.leido_at as string,
    })),
    aVerificar: (conteo.a_verificar as EquipoAVerificar[] | null) ?? [],
    resumen: resumirConteo(lineas),
  }
}

// ─── Link público (token) ─────────────────────────────────────────────────

export async function getConteoPublico(token: string): Promise<ConteoPublico | null> {
  if (!token) return null
  const sb = createAdminClient()
  const { data: conteo } = await sb.from('conteos_inventario').select('id, planilla, estado, objetivos').eq('token', token).maybeSingle()
  if (!conteo) return null
  const [filas, seriales] = await Promise.all([
    leerTodo(sb, 'conteos_inventario_lineas', conteo.id as string, 'sku'),
    leerTodo(sb, 'conteos_inventario_seriales', conteo.id as string, 'leido_at'),
  ])
  return {
    planilla: conteo.planilla as Planilla,
    estado: conteo.estado as 'abierto' | 'cerrado',
    // A ciegas: solo lo necesario para contar
    lineas: filas.map(r => ({
      id: r.id as string, deposito: r.deposito as Deposito, negocio: r.negocio as Negocio, tipo: r.tipo as TipoLinea,
      sku: r.sku as string, modelo: r.modelo as string, nombre: r.nombre as string,
      contado: r.contado === null || r.contado === undefined ? null : Number(r.contado),
    })),
    objetivos: (conteo.objetivos as Record<string, number> | null) ?? {},
    progreso: progresoDe(seriales),
  }
}

/** Guarda lo contado en UNA fila. null = volver a «sin contar». */
export async function guardarContado(token: string, lineaId: string, contado: number | null, quien: string): Promise<Res> {
  if (contado !== null && !esCantidad(contado)) return { error: 'La cantidad tiene que ser un número entero, cero o mayor' }
  const sb = createAdminClient()
  const conteo = await conteoDelToken(sb, token)
  if ('error' in conteo) return conteo
  const { data, error } = await sb.from('conteos_inventario_lineas')
    .update({ contado, contado_por: contado === null ? null : nombreDe(quien), contado_at: contado === null ? null : new Date().toISOString() })
    .eq('id', lineaId).eq('conteo_id', conteo.id).select('id')
  if (error) return { error: error.message }
  if (!data || data.length === 0) return { error: 'Esa fila no es de este conteo' }
  return { ok: true }
}

/** Algo que está en el depósito y no figura en la planilla. */
export async function agregarFilaPublico(
  token: string,
  fila: { deposito: Deposito; sku: string; nombre: string; contado: number },
  quien: string,
): Promise<Res> {
  const sku = fila.sku.trim().slice(0, 80)
  const nombre = fila.nombre.trim().slice(0, 200) || sku
  if (!sku) return { error: 'Falta el código o SKU' }
  if (!esCantidad(fila.contado)) return { error: 'La cantidad tiene que ser un número entero, cero o mayor' }
  const sb = createAdminClient()
  const conteo = await conteoDelToken(sb, token)
  if ('error' in conteo) return conteo
  const depositos: Deposito[] = conteo.planilla === 'andreani' ? ['andreani'] : ['go', 'genesio']
  if (!depositos.includes(fila.deposito)) return { error: 'Depósito inválido' }
  const { error } = await sb.from('conteos_inventario_lineas').insert(filaNueva(conteo.id, {
    deposito: fila.deposito, negocio: 'gocelular', tipo: 'accesorio',
    sku, modelo: nombre, nombre, nosotros: 0, contado: fila.contado,
    contado_por: nombreDe(quien), contado_at: new Date().toISOString(), agregada_a_mano: true,
  }))
  if (error) return { error: error.code === '23505' ? 'Ese código ya está en la planilla: buscalo y cargá la cantidad ahí' : error.message }
  return { ok: true }
}

/**
 * Lecturas del lector. Si la base de GOcelular no responde no se guarda nada:
 * una lectura sin verificar no puede quedar como «no reconocido».
 */
export async function registrarLecturas(
  token: string,
  codigos: string[],
  quien: string,
): Promise<Res<{ resultados: LecturaClasificada[]; progreso: Record<string, number> }>> {
  const sb = createAdminClient()
  const conteo = await conteoDelToken(sb, token)
  if ('error' in conteo) return conteo
  const lote = codigos.slice(0, MAX_LECTURAS)
  const items = await buscarSeriales([...new Set(lote.map(normalizarScan).filter(Boolean))])
  if (!items) return { error: 'No se pudo verificar la lectura, reintentá' }

  const previos = await leerTodo(sb, 'conteos_inventario_seriales', conteo.id, 'leido_at')
  const yaLeidos = new Set(previos.map(s => s.codigo as string))
  const resultados: LecturaClasificada[] = []
  const nuevos: Fila[] = []
  for (const codigo of lote) {
    const r = clasificarLectura(codigo, items.get(normalizarScan(codigo)), conteo.planilla, yaLeidos)
    resultados.push(r)
    if (r.resultado === 'descartado' || r.resultado === 'repetido') continue
    yaLeidos.add(r.codigo)
    nuevos.push({ conteo_id: conteo.id, codigo: r.codigo, resultado: r.resultado, sku: r.sku, modelo: r.modelo, motivo: r.motivo, leido_por: nombreDe(quien) })
  }
  if (nuevos.length > 0) {
    // Otra tablet pudo leer el mismo serial en el medio: la clave única lo deja una sola vez
    const { error } = await sb.from('conteos_inventario_seriales').upsert(nuevos, { onConflict: 'conteo_id,codigo', ignoreDuplicates: true })
    if (error) return { error: error.message }
  }
  const todos = await leerTodo(sb, 'conteos_inventario_seriales', conteo.id, 'leido_at')
  return { ok: true, resultados, progreso: progresoDe(todos) }
}
