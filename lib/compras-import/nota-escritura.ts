// Compras > Nota de pedido, paso 5a: suma una importación aplicada a la nota
// abierta del proveedor (diseño 4.4 y 5.7). De SERVIDOR: la llaman
// confirmarImportacion (paso 9, después de aplicar) y su camino «repetida».
//
// Sin transacciones (PostgREST no las da entre tablas). Reglas (revisión 13/12):
//   - Siempre contra la nota ABIERTA del proveedor + plataforma (una sola, por
//     compras_notas_abierta_uidx; si el insert choca con 23505, otra petición
//     la creó y se relee). Nunca se escribe ni se proyecta en una nota
//     cerrada o enviada.
//   - compras_nota_eventos es el libro: un `item_agregado` por fila de una
//     LISTA dentro de la nota (idAporte = nota + proveedor + huella de la lista
//     + fila), con upsert que PISA: queda la última cantidad, precio e
//     importación confirmados para esa fila de esa lista. Reconfirmar la misma
//     lista no suma; listas distintas del mismo producto sí. Las filas de esa
//     lista que ya no tienen cantidad pasan a 0.
//   - compras_nota_items es la proyección: se recalculan desde TODOS los
//     eventos de la nota las claves tocadas y se escriben solo las que
//     difieren (sin cambios = sin escrituras). Un corte entre el evento y el
//     ítem se arregla en el reintento.
//   - Otra petición puede escribir la misma nota en el medio: después de
//     escribir se releen los eventos; si cambiaron, se vuelve a proyectar
//     (hasta MAX_VUELTAS; si se agotan, error).

import type { createAdminClient } from '@/lib/supabase/admin'
import { leerTodo, type ErrorDb } from './leer-todo'
import {
  aportesDeImportacion,
  detalleDeAporte,
  idAporte,
  proyectarItems,
  type AporteNota,
  type EventoNota,
  type FilaParaNota,
  type ItemProyectado,
  type PlataformaNota,
  type ProductoParaNota,
} from './nota'

type SupabaseAdmin = ReturnType<typeof createAdminClient>

export interface NotaTocada {
  notaId: string
  numero: number
  plataforma: PlataformaNota
  /** Ítems (claves distintas) que aporta ESTA importación a la nota */
  items: number
  /** Unidades que aporta ESTA importación a la nota */
  unidades: number
}

export interface ResultadoNota {
  notas: NotaTocada[]
  /** "precio actualizado de $X a $Y" de los ítems que cambió esta importación */
  avisos: string[]
}

type Resultado<T> = { data: T; error: null } | { data: null; error: { message?: string } }

/** uuid por .in() (la URL de PostgREST tiene un largo máximo); igual que Importar lista */
const TANDA_IN = 100
/** clave_item: SKU + color, puede ser más larga que un uuid */
const TANDA_CLAVES = 100
const LOTE = 500
/** Vueltas de reproyección si otra petición escribe eventos en la misma nota mientras tanto */
const MAX_VUELTAS = 3

function tandas<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

const falla = (paso: string, e: ErrorDb | { message?: string | null }) => ({ data: null, error: { message: `${paso}: ${e?.message ?? 'error desconocido'}` } })

/** JSON con las claves ordenadas: jsonb devuelve las claves en otro orden que el que se mandó */
function estable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null)
  if (Array.isArray(v)) return `[${v.map(estable).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${estable(o[k])}`).join(',')}}`
}

const firmaEventos = (evs: EventoNota[]) =>
  evs.map(e => `${e.id}|${e.tipo}|${estable(e.detalle)}`).sort().join('\n')

async function leerProductos(supabase: SupabaseAdmin, ids: string[]): Promise<Resultado<ProductoParaNota[]>> {
  const out: ProductoParaNota[] = []
  for (const t of tandas(ids, TANDA_IN)) {
    const r = await supabase.from('compras_productos').select('id, codigo, nombre, plataforma').in('id', t)
    if (r.error) return falla('compras_productos', r.error)
    out.push(...((r.data ?? []) as ProductoParaNota[]))
  }
  return { data: out, error: null }
}

interface NotaRow {
  id: string
  numero: number | string
  plataforma: PlataformaNota
}

const COLUMNAS_NOTA = 'id, numero, plataforma'

async function notasAbiertas(supabase: SupabaseAdmin, proveedorId: string): Promise<Resultado<NotaRow[]>> {
  const r = await supabase.from('compras_notas').select(COLUMNAS_NOTA).eq('proveedor_id', proveedorId).eq('estado', 'abierta')
  if (r.error) return falla('compras_notas', r.error)
  return { data: (r.data ?? []) as NotaRow[], error: null }
}

/** Crea la nota abierta del proveedor en la plataforma; si otra petición la creó en el medio (23505), la relee. */
async function crearNotaAbierta(
  supabase: SupabaseAdmin,
  x: { proveedorId: string; plataforma: PlataformaNota; usuario: string | null; ahora: string },
): Promise<Resultado<NotaRow>> {
  const ins = await supabase
    .from('compras_notas')
    .insert({ proveedor_id: x.proveedorId, plataforma: x.plataforma, estado: 'abierta', created_by: x.usuario, created_at: x.ahora, updated_at: x.ahora })
    .select(COLUMNAS_NOTA)
    .single()
  if (!ins.error) return { data: ins.data as NotaRow, error: null }
  if (ins.error.code !== '23505') return falla('compras_notas', ins.error)
  const otra = await supabase
    .from('compras_notas')
    .select(COLUMNAS_NOTA)
    .eq('proveedor_id', x.proveedorId)
    .eq('plataforma', x.plataforma)
    .eq('estado', 'abierta')
    .maybeSingle()
  if (otra.error || !otra.data) return falla('compras_notas', otra.error ?? { message: 'la nota abierta no aparece después del choque' })
  return { data: otra.data as NotaRow, error: null }
}

interface ItemGuardado {
  clave_item: string
  producto_id: string | null
  importacion_id: string | null
  fila_numero: number | null
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number | string
  precio: number | string | null
}

const num = (n: number | string | null) => (n === null || n === undefined ? null : Number(n))

function igual(a: ItemProyectado, b: ItemGuardado | undefined): boolean {
  return (
    !!b && a.producto_id === b.producto_id && a.importacion_id === b.importacion_id && a.fila_numero === b.fila_numero && a.codigo === b.codigo &&
    a.nombre === b.nombre && a.color === b.color && a.cantidad === Number(b.cantidad) && a.precio === num(b.precio)
  )
}

async function leerEventos(supabase: SupabaseAdmin, notaId: string): Promise<Resultado<EventoNota[]>> {
  const r = await leerTodo<EventoNota>((a, b) =>
    supabase.from('compras_nota_eventos').select('id, tipo, detalle, created_at').eq('nota_id', notaId).order('created_at').order('id').range(a, b),
  )
  if (r.error) return falla('compras_nota_eventos', r.error)
  return { data: r.data.map(e => ({ ...e, detalle: (e.detalle ?? {}) as Record<string, unknown> })), error: null }
}

/**
 * Deja en la nota (abierta) los aportes de esta lista: escribe los eventos
 * que cambian, pone en 0 los de la lista que ya no vienen, y proyecta los
 * ítems de las claves tocadas. Devuelve los avisos de precio de sus aportes.
 */
async function aplicarEnNota(
  supabase: SupabaseAdmin,
  nota: NotaRow,
  suyos: AporteNota[],
  x: { importacionId: string; proveedorId: string; huellaLista: string; usuario: string | null; ahora: string },
): Promise<Resultado<{ avisos: string[]; quitadas: number }>> {
  const nuevos = suyos.map(a => ({ id: idAporte(nota.id, x.proveedorId, x.huellaLista, a.fila_numero), detalle: detalleDeAporte(a) }))
  const idsNuevos = new Set(nuevos.map(n => n.id))
  /** Filas de esta lista que tenían cantidad en la nota y esta confirmación dejó en 0 */
  const quitadas = new Set<string>()

  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const leidos = await leerEventos(supabase, nota.id)
    if (leidos.error) return leidos
    const porId = new Map(leidos.data.map(e => [e.id, e]))
    const claves = new Set<string>()
    const aEscribir: { id: string; nota_id: string; tipo: string; detalle: Record<string, unknown>; usuario: string | null; created_at: string }[] = []

    for (const n of nuevos) {
      claves.add(n.detalle.clave_item as string)
      const ex = porId.get(n.id)
      // Si la fila ahora es otro producto, la clave vieja también se reproyecta
      if (ex && typeof ex.detalle.clave_item === 'string') claves.add(ex.detalle.clave_item)
      if (!ex || ex.tipo !== 'item_agregado' || estable(ex.detalle) !== estable(n.detalle)) {
        // Un aporte que ya existía conserva su fecha: reescribirlo no lo mueve en el orden del libro
        aEscribir.push({ id: n.id, nota_id: nota.id, tipo: 'item_agregado', detalle: n.detalle, usuario: x.usuario, created_at: ex?.created_at ?? x.ahora })
      }
    }
    // Filas de esta misma lista que dejaron de tener cantidad
    for (const ex of leidos.data) {
      if (ex.tipo !== 'item_agregado' || ex.detalle.huella_lista !== x.huellaLista || idsNuevos.has(ex.id)) continue
      if (!(Number(ex.detalle.cantidad) > 0)) continue
      if (typeof ex.detalle.clave_item === 'string') claves.add(ex.detalle.clave_item)
      quitadas.add(ex.id)
      aEscribir.push({ id: ex.id, nota_id: nota.id, tipo: 'item_agregado', detalle: { ...ex.detalle, cantidad: 0, importacion_id: x.importacionId }, usuario: x.usuario, created_at: ex.created_at })
    }

    for (const lote of tandas(aEscribir, LOTE)) {
      const r = await supabase.from('compras_nota_eventos').upsert(lote, { onConflict: 'id' })
      if (r.error) return falla('compras_nota_eventos', r.error)
    }
    // Lo que quedó en la base después de escribir (sin releer: se verifica al final)
    const vigentes = new Map(leidos.data.map(e => [e.id, e]))
    for (const e of aEscribir) vigentes.set(e.id, { id: e.id, tipo: e.tipo, detalle: e.detalle, created_at: e.created_at })
    const eventos = [...vigentes.values()]

    const proy = proyectarItems(eventos)
    const avisos = proy.avisosDetalle.filter(a => idsNuevos.has(a.eventoId)).map(a => a.aviso)
    const objetivo = new Map(proy.items.filter(i => claves.has(i.clave_item)).map(i => [i.clave_item, i]))

    const actuales = new Map<string, ItemGuardado>()
    for (const t of tandas([...claves], TANDA_CLAVES)) {
      const r = await supabase
        .from('compras_nota_items')
        .select('clave_item, producto_id, importacion_id, fila_numero, codigo, nombre, color, cantidad, precio')
        .eq('nota_id', nota.id)
        .in('clave_item', t)
      if (r.error) return falla('compras_nota_items', r.error)
      for (const i of (r.data ?? []) as ItemGuardado[]) actuales.set(i.clave_item, i)
    }
    const cambios: ItemProyectado[] = []
    for (const clave of claves) {
      const obj = objetivo.get(clave)
      const act = actuales.get(clave)
      if (obj) {
        if (!igual(obj, act)) cambios.push(obj)
      } else if (act && Number(act.cantidad) !== 0) {
        // Ningún evento lleva ya esa clave: el ítem queda en 0
        cambios.push({ ...act, cantidad: 0, precio: num(act.precio) })
      }
    }

    if (!aEscribir.length && !cambios.length) return { data: { avisos, quitadas: quitadas.size }, error: null }

    for (const lote of tandas(cambios, LOTE)) {
      const r = await supabase
        .from('compras_nota_items')
        .upsert(lote.map(i => ({ nota_id: nota.id, ...i, updated_at: x.ahora })), { onConflict: 'nota_id,clave_item' })
      if (r.error) return falla('compras_nota_items', r.error)
    }
    const upd = await supabase.from('compras_notas').update({ updated_at: x.ahora }).eq('id', nota.id)
    if (upd.error) return falla('compras_notas', upd.error)

    // ¿Otra petición escribió eventos en esta nota mientras proyectábamos?
    const despues = await leerEventos(supabase, nota.id)
    if (despues.error) return despues
    if (firmaEventos(despues.data) === firmaEventos(eventos)) return { data: { avisos, quitadas: quitadas.size }, error: null }
  }
  return falla('compras_nota_eventos', { message: `los eventos de la nota ${nota.numero} siguen cambiando (otra confirmación en curso); volvé a confirmar` })
}

/**
 * Deja en las notas abiertas del proveedor (una por plataforma) las filas con
 * cantidad > 0 de esta importación como aporte vigente de su lista (huella).
 * data null = no hay filas con cantidad (igual pone en 0 lo que esa lista
 * había dejado en una nota abierta). `quitadas` = cuántas filas de esta
 * lista tenían cantidad en la nota y quedaron en 0. Llamarla de nuevo con lo
 * mismo no cambia nada (ni escribe).
 */
export async function sumarImportacionANota(
  supabase: SupabaseAdmin,
  x: {
    importacionId: string
    proveedorId: string
    /** compras_importaciones.archivo_huella (huellaLista): igual para todas las importaciones de una misma lista */
    huellaLista: string
    usuario: string | null
    ahora: string
    filas: FilaParaNota[]
    decisiones: { fila: number; cantidad: number | null }[]
  },
): Promise<{ data: ResultadoNota | null; error: { message?: string } | null; quitadas?: number }> {
  // 1. Productos de las filas con cantidad y aportes
  const conCantidad = new Set(x.decisiones.filter(d => (d.cantidad ?? 0) > 0).map(d => d.fila))
  let aportes: AporteNota[] = []
  if (conCantidad.size) {
    const pids = [...new Set(x.filas.filter(f => conCantidad.has(f.fila_numero) && f.producto_id).map(f => f.producto_id as string))]
    const productos = await leerProductos(supabase, pids)
    if (productos.error) return productos
    aportes = aportesDeImportacion({ importacionId: x.importacionId, huellaLista: x.huellaLista, filas: x.filas, decisiones: x.decisiones, productos: productos.data })
  }

  // 2. Las notas abiertas del proveedor (todas: una fila pudo cambiar de plataforma)
  const abiertas = await notasAbiertas(supabase, x.proveedorId)
  if (abiertas.error) return abiertas
  const notas = new Map(abiertas.data.map(n => [n.plataforma, n]))
  // 3. La nota abierta de cada plataforma que recibe aportes; si no hay, se crea
  for (const plataforma of new Set(aportes.map(a => a.plataforma))) {
    if (notas.has(plataforma)) continue
    const nueva = await crearNotaAbierta(supabase, { proveedorId: x.proveedorId, plataforma, usuario: x.usuario, ahora: x.ahora })
    if (nueva.error) return nueva
    notas.set(plataforma, nueva.data)
  }

  // 4 y 5. Eventos y proyección, nota por nota (solo abiertas)
  const avisos: string[] = []
  const tocadas: NotaTocada[] = []
  let quitadas = 0
  for (const nota of [...notas.values()].sort((a, b) => Number(a.numero) - Number(b.numero))) {
    const suyos = aportes.filter(a => a.plataforma === nota.plataforma)
    const r = await aplicarEnNota(supabase, nota, suyos, x)
    if (r.error) return r
    avisos.push(...r.data.avisos)
    quitadas += r.data.quitadas
    if (suyos.length) {
      tocadas.push({
        notaId: nota.id, numero: Number(nota.numero), plataforma: nota.plataforma,
        items: new Set(suyos.map(a => a.clave_item)).size, unidades: suyos.reduce((s, a) => s + a.cantidad, 0),
      })
    }
  }
  if (!aportes.length) return { data: null, error: null, ...(quitadas ? { quitadas } : {}) }
  return { data: { notas: tocadas, avisos }, error: null, ...(quitadas ? { quitadas } : {}) }
}
