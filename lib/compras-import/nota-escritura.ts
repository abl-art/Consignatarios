// Compras > Nota de pedido, paso 5a: suma una importación confirmada a la nota
// abierta del proveedor (diseño 4.4 y 5.7). De SERVIDOR: la llaman
// confirmarImportacion (paso 7c) y su camino «repetida".
//
// Sin transacciones (PostgREST no las da entre tablas). Idempotencia:
//   - compras_nota_eventos es el libro: un `item_agregado` por importación +
//     fila con id determinístico (idAporte); se inserta con ignoreDuplicates,
//     así un reintento o un doble clic no lo duplican. Un aporte ya registrado
//     queda en la nota donde entró (aunque esa nota se haya cerrado).
//   - compras_nota_items es la proyección: después de insertar, se recalculan
//     desde TODOS los eventos de la nota los ítems que tocó esta importación,
//     y solo se escriben los que difieren. Un corte entre el evento y el ítem
//     se arregla solo en el reintento.
//   - Una nota abierta por proveedor + plataforma (compras_notas_abierta_uidx):
//     si el insert choca (23505), otra petición la creó y se relee.
//   - Dos importaciones a la vez sobre el mismo ítem: la que proyectó con
//     eventos viejos podría pisar a la otra. Después de escribir se releen los
//     ids de eventos de la nota; si aparecieron otros, se vuelve a proyectar.

import type { createAdminClient } from '@/lib/supabase/admin'
import { leerTodo, type ErrorDb } from './leer-todo'
import {
  aportesDeImportacion,
  detalleDeAporte,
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
  /** Ítems (claves distintas) que aportó ESTA importación a la nota */
  items: number
  /** Unidades que aportó ESTA importación a la nota */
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
/** Vueltas de reproyección si otra petición agrega eventos a la misma nota mientras tanto */
const MAX_VUELTAS = 3

function tandas<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

const falla = (paso: string, e: ErrorDb | { message?: string | null }) => ({ data: null, error: { message: `${paso}: ${e?.message ?? 'error desconocido'}` } })

async function leerProductos(supabase: SupabaseAdmin, ids: string[]): Promise<Resultado<ProductoParaNota[]>> {
  const out: ProductoParaNota[] = []
  for (const t of tandas(ids, TANDA_IN)) {
    const r = await supabase.from('compras_productos').select('id, codigo, nombre, plataforma').in('id', t)
    if (r.error) return falla('compras_productos', r.error)
    out.push(...((r.data ?? []) as ProductoParaNota[]))
  }
  return { data: out, error: null }
}

/** id del evento → nota donde está */
async function notaDeEventos(supabase: SupabaseAdmin, ids: string[]): Promise<Resultado<Map<string, string>>> {
  const out = new Map<string, string>()
  for (const t of tandas(ids, TANDA_IN)) {
    const r = await supabase.from('compras_nota_eventos').select('id, nota_id').in('id', t)
    if (r.error) return falla('compras_nota_eventos', r.error)
    for (const e of (r.data ?? []) as { id: string; nota_id: string }[]) out.set(e.id, e.nota_id)
  }
  return { data: out, error: null }
}

/** La nota abierta del proveedor en la plataforma; si no hay, la crea. */
async function notaAbierta(
  supabase: SupabaseAdmin,
  x: { proveedorId: string; plataforma: PlataformaNota; usuario: string | null; ahora: string },
): Promise<Resultado<string>> {
  const leer = () =>
    supabase.from('compras_notas').select('id').eq('proveedor_id', x.proveedorId).eq('plataforma', x.plataforma).eq('estado', 'abierta').maybeSingle()
  const r = await leer()
  if (r.error) return falla('compras_notas', r.error)
  if (r.data) return { data: (r.data as { id: string }).id, error: null }
  const ins = await supabase
    .from('compras_notas')
    .insert({ proveedor_id: x.proveedorId, plataforma: x.plataforma, estado: 'abierta', created_by: x.usuario, created_at: x.ahora, updated_at: x.ahora })
    .select('id')
    .single()
  if (!ins.error) return { data: (ins.data as { id: string }).id, error: null }
  if (ins.error.code !== '23505') return falla('compras_notas', ins.error)
  // Otra petición la creó entre la lectura y el insert
  const otra = await leer()
  if (otra.error || !otra.data) return falla('compras_notas', otra.error ?? { message: 'la nota abierta no aparece después del choque' })
  return { data: (otra.data as { id: string }).id, error: null }
}

interface ItemGuardado {
  clave_item: string
  producto_id: string | null
  importacion_id: string | null
  fila_numero: number | null
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number
  precio: number | string | null
}

const num = (n: number | string | null) => (n === null || n === undefined ? null : Number(n))

function igual(a: ItemProyectado, b: ItemGuardado | undefined): boolean {
  return (
    !!b && a.producto_id === b.producto_id && a.importacion_id === b.importacion_id && a.fila_numero === b.fila_numero && a.codigo === b.codigo &&
    a.nombre === b.nombre && a.color === b.color && a.cantidad === Number(b.cantidad) && a.precio === num(b.precio)
  )
}

async function idsDeEventos(supabase: SupabaseAdmin, notaId: string): Promise<Resultado<string[]>> {
  const r = await leerTodo<{ id: string }>((a, b) => supabase.from('compras_nota_eventos').select('id').eq('nota_id', notaId).order('id').range(a, b))
  if (r.error) return falla('compras_nota_eventos', r.error)
  return { data: r.data.map(e => e.id), error: null }
}

/**
 * Recalcula desde los eventos los ítems de `claves` en la nota y escribe los
 * que difieren. Devuelve los avisos de precio de los eventos de `aportesIds`.
 */
async function proyectarNota(
  supabase: SupabaseAdmin,
  notaId: string,
  claves: Set<string>,
  aportesIds: Set<string>,
  ahora: string,
): Promise<Resultado<string[]>> {
  let avisos: string[] = []
  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const ev = await leerTodo<EventoNota>((a, b) =>
      supabase.from('compras_nota_eventos').select('id, tipo, detalle, created_at').eq('nota_id', notaId).order('created_at').order('id').range(a, b),
    )
    if (ev.error) return falla('compras_nota_eventos', ev.error)
    const proy = proyectarItems(ev.data)
    avisos = proy.avisosDetalle.filter(x => aportesIds.has(x.eventoId) && claves.has(x.clave_item)).map(x => x.aviso)
    const objetivo = proy.items.filter(i => claves.has(i.clave_item))

    const actuales = new Map<string, ItemGuardado>()
    for (const t of tandas([...claves], TANDA_CLAVES)) {
      const r = await supabase
        .from('compras_nota_items')
        .select('clave_item, producto_id, importacion_id, fila_numero, codigo, nombre, color, cantidad, precio')
        .eq('nota_id', notaId)
        .in('clave_item', t)
      if (r.error) return falla('compras_nota_items', r.error)
      for (const i of (r.data ?? []) as ItemGuardado[]) actuales.set(i.clave_item, i)
    }
    const cambios = objetivo.filter(i => !igual(i, actuales.get(i.clave_item)))
    if (!cambios.length) return { data: avisos, error: null }

    for (const lote of tandas(cambios, LOTE)) {
      const r = await supabase
        .from('compras_nota_items')
        .upsert(lote.map(i => ({ nota_id: notaId, ...i, updated_at: ahora })), { onConflict: 'nota_id,clave_item' })
      if (r.error) return falla('compras_nota_items', r.error)
    }
    const upd = await supabase.from('compras_notas').update({ updated_at: ahora }).eq('id', notaId)
    if (upd.error) return falla('compras_notas', upd.error)

    // ¿Otra petición agregó eventos a esta nota mientras proyectábamos?
    const despues = await idsDeEventos(supabase, notaId)
    if (despues.error) return despues
    const vistos = new Set(ev.data.map(e => e.id))
    if (despues.data.length === vistos.size && despues.data.every(id => vistos.has(id))) return { data: avisos, error: null }
  }
  return { data: avisos, error: null }
}

/**
 * Suma a la nota abierta del proveedor (una por plataforma) las filas con
 * cantidad > 0 de una importación. data null = no hay filas con cantidad.
 * Llamarla de nuevo con lo mismo no cambia nada (ni escribe).
 */
export async function sumarImportacionANota(
  supabase: SupabaseAdmin,
  x: {
    importacionId: string
    proveedorId: string
    usuario: string | null
    ahora: string
    filas: FilaParaNota[]
    decisiones: { fila: number; cantidad: number | null }[]
  },
): Promise<{ data: ResultadoNota | null; error: { message?: string } | null }> {
  const conCantidad = new Set(x.decisiones.filter(d => (d.cantidad ?? 0) > 0).map(d => d.fila))
  if (!conCantidad.size) return { data: null, error: null }

  // 1. Productos de las filas con cantidad y aportes
  const pids = [...new Set(x.filas.filter(f => conCantidad.has(f.fila_numero) && f.producto_id).map(f => f.producto_id as string))]
  const productos = await leerProductos(supabase, pids)
  if (productos.error) return productos
  const aportes = aportesDeImportacion({ importacionId: x.importacionId, filas: x.filas, decisiones: x.decisiones, productos: productos.data })
  if (!aportes.length) return { data: null, error: null }

  // 2. Los que ya están registrados (en la nota donde entraron)
  const dueno = await notaDeEventos(supabase, aportes.map(a => a.id))
  if (dueno.error) return dueno
  const faltan = aportes.filter(a => !dueno.data.has(a.id))

  // 3 y 4. Los que faltan, a la nota abierta de su plataforma
  for (const plataforma of [...new Set(faltan.map(a => a.plataforma))]) {
    const nota = await notaAbierta(supabase, { proveedorId: x.proveedorId, plataforma, usuario: x.usuario, ahora: x.ahora })
    if (nota.error) return nota
    const eventos = faltan
      .filter(a => a.plataforma === plataforma)
      .map(a => ({ id: a.id, nota_id: nota.data, tipo: 'item_agregado', detalle: detalleDeAporte(a), usuario: x.usuario, created_at: x.ahora }))
    for (const lote of tandas(eventos, LOTE)) {
      // ignoreDuplicates + select: devuelve solo los que insertó ESTA petición
      const r = await supabase.from('compras_nota_eventos').upsert(lote, { onConflict: 'id', ignoreDuplicates: true }).select('id, nota_id')
      if (r.error) return falla('compras_nota_eventos', r.error)
      for (const e of (r.data ?? []) as { id: string; nota_id: string }[]) dueno.data.set(e.id, e.nota_id)
    }
  }

  // 5. Los que ganó otra petición en el medio: se relee a qué nota fueron
  const sinDueno = aportes.filter(a => !dueno.data.has(a.id)).map(a => a.id)
  if (sinDueno.length) {
    const r = await notaDeEventos(supabase, sinDueno)
    if (r.error) return r
    for (const [id, nota] of r.data) dueno.data.set(id, nota)
    if (aportes.some(a => !dueno.data.has(a.id))) return falla('compras_nota_eventos', { message: 'un aporte no quedó registrado' })
  }

  const porNota = new Map<string, AporteNota[]>()
  for (const a of aportes) {
    const n = dueno.data.get(a.id) as string
    porNota.set(n, [...(porNota.get(n) ?? []), a])
  }

  const avisos: string[] = []
  for (const [notaId, suyos] of porNota) {
    const r = await proyectarNota(supabase, notaId, new Set(suyos.map(a => a.clave_item)), new Set(suyos.map(a => a.id)), x.ahora)
    if (r.error) return r
    avisos.push(...r.data)
  }

  // 6. Qué aportó esta importación a cada nota
  const ids = [...porNota.keys()]
  const notas = await supabase.from('compras_notas').select('id, numero, plataforma, created_at').in('id', ids)
  if (notas.error) return falla('compras_notas', notas.error)
  const filasNota = ((notas.data ?? []) as { id: string; numero: number; plataforma: PlataformaNota; created_at: string }[]).sort(
    (a, b) => Number(a.numero) - Number(b.numero),
  )
  return {
    data: {
      notas: filasNota.map(n => {
        const suyos = porNota.get(n.id) ?? []
        return { notaId: n.id, numero: Number(n.numero), plataforma: n.plataforma, items: new Set(suyos.map(a => a.clave_item)).size, unidades: suyos.reduce((s, a) => s + a.cantidad, 0) }
      }),
      avisos,
    },
    error: null,
  }
}
