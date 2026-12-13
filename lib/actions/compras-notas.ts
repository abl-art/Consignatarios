'use server'

// Compras > Notas de pedido (paso 5a): lectura de las notas abiertas para la
// pantalla /compras/notas, en solo lectura. Las notas las arma Confirmar en
// Importar lista (lib/compras-import/nota-escritura.ts). Editar, cerrar,
// exportar y enviar al Gestor son pasos posteriores (5b en adelante).
//
// Permiso: compras > notas (ver), el mismo subitem que protege la ruta.

import { createAdminClient } from '@/lib/supabase/admin'
import { requierePermiso } from '@/lib/permisos-server'
import { leerTodo } from '@/lib/compras-import/leer-todo'

const SIN_PERMISO = 'No tenés permiso para ver las notas de pedido'
const ERROR_LECTURA = 'No se pudieron leer las notas de pedido. Probá de nuevo en un rato.'
/** uuid por .in() (la URL de PostgREST tiene un largo máximo) */
const TANDA_IN = 100

export interface ItemNotaVista {
  id: string
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number
  /** Costo unitario sin IVA, en pesos (copia del momento en que se sumó) */
  precio: number | null
  /** precio × cantidad; null si no hay precio */
  subtotal: number | null
  /** Sin producto en el catálogo (Kit de Seguridad con alta pendiente) */
  esperaAlta: boolean
  /** La importación de la que vino (último aporte); null si no se conoce */
  origen: { archivo: string | null; fecha: string | null } | null
}

export interface NotaVista {
  id: string
  numero: number
  proveedorId: string
  proveedorNombre: string | null
  plataforma: 'gocelular' | 'gomarket'
  estado: string
  createdAt: string
  updatedAt: string
  /** Solo ítems con cantidad > 0, ordenados por nombre */
  items: ItemNotaVista[]
  unidades: number
  /** Suma de los subtotales, sin IVA (los ítems sin precio no suman) */
  total: number
}

interface NotaRow {
  id: string
  numero: number | string
  proveedor_id: string
  plataforma: 'gocelular' | 'gomarket'
  estado: string
  created_at: string
  updated_at: string
}

interface ItemRow {
  id: string
  nota_id: string
  producto_id: string | null
  importacion_id: string | null
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number | string
  precio: number | string | null
}

function tandas<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

/** Lee por .in() en tandas, cada tanda paginada; lanza si falla */
async function leerEn<T>(
  ids: string[],
  consulta: (tanda: string[], desde: number, hasta: number) => PromiseLike<{ data: unknown[] | null; error: { message?: string | null } | null }>,
  tabla: string,
): Promise<T[]> {
  const out: T[] = []
  for (const t of tandas(ids, TANDA_IN)) {
    const r = await leerTodo<T>((a, b) => consulta(t, a, b))
    if (r.error) throw new Error(`${tabla}: ${r.error.message ?? 'error'}`)
    out.push(...r.data)
  }
  return out
}

const ORDEN_PLATAFORMA: Record<string, number> = { gocelular: 0, gomarket: 1 }

/** Notas abiertas con sus ítems, subtotales y totales (sin IVA), por proveedor y plataforma. */
export async function getNotasAbiertas(): Promise<{ notas: NotaVista[] } | { error: string }> {
  try {
    await requierePermiso('compras', 'notas', 'ver')
  } catch {
    return { error: SIN_PERMISO }
  }
  const supabase = createAdminClient()
  try {
    const notas = await leerTodo<NotaRow>((a, b) =>
      supabase.from('compras_notas').select('id, numero, proveedor_id, plataforma, estado, created_at, updated_at').eq('estado', 'abierta').order('id').range(a, b),
    )
    if (notas.error) throw new Error(`compras_notas: ${notas.error.message ?? 'error'}`)
    if (!notas.data.length) return { notas: [] }

    const notaIds = notas.data.map(n => n.id)
    const provIds = [...new Set(notas.data.map(n => n.proveedor_id))]
    const [items, proveedores] = await Promise.all([
      leerEn<ItemRow>(
        notaIds,
        (t, a, b) =>
          supabase
            .from('compras_nota_items')
            .select('id, nota_id, producto_id, importacion_id, codigo, nombre, color, cantidad, precio')
            .in('nota_id', t)
            .order('id')
            .range(a, b),
        'compras_nota_items',
      ),
      leerEn<{ id: string; nombre: string | null }>(
        provIds,
        (t, a, b) => supabase.from('compras_proveedores').select('id, nombre').in('id', t).order('id').range(a, b),
        'compras_proveedores',
      ),
    ])
    const conCantidad = items.filter(i => Number(i.cantidad) > 0)
    const impIds = [...new Set(conCantidad.map(i => i.importacion_id).filter((x): x is string => !!x))]
    const importaciones = await leerEn<{ id: string; archivo_nombre: string | null; created_at: string | null; aplicada_at: string | null }>(
      impIds,
      (t, a, b) => supabase.from('compras_importaciones').select('id, archivo_nombre, created_at, aplicada_at').in('id', t).order('id').range(a, b),
      'compras_importaciones',
    )

    const nombreProv = new Map(proveedores.map(p => [p.id, p.nombre]))
    const origenDe = new Map(importaciones.map(i => [i.id, { archivo: i.archivo_nombre, fecha: i.aplicada_at ?? i.created_at }]))
    const itemsDe = new Map<string, ItemNotaVista[]>()
    for (const i of conCantidad) {
      const cantidad = Number(i.cantidad)
      const precio = i.precio === null || i.precio === undefined ? null : Number(i.precio)
      const vista: ItemNotaVista = {
        id: i.id,
        codigo: i.codigo,
        nombre: i.nombre,
        color: i.color,
        cantidad,
        precio,
        subtotal: precio === null ? null : precio * cantidad,
        esperaAlta: !i.producto_id,
        origen: (i.importacion_id && origenDe.get(i.importacion_id)) || null,
      }
      itemsDe.set(i.nota_id, [...(itemsDe.get(i.nota_id) ?? []), vista])
    }

    const out: NotaVista[] = notas.data.map(n => {
      const its = (itemsDe.get(n.id) ?? []).sort(
        (a, b) => (a.nombre ?? '').localeCompare(b.nombre ?? '', 'es') || (a.codigo ?? '').localeCompare(b.codigo ?? '') || a.id.localeCompare(b.id),
      )
      return {
        id: n.id,
        numero: Number(n.numero),
        proveedorId: n.proveedor_id,
        proveedorNombre: nombreProv.get(n.proveedor_id) ?? null,
        plataforma: n.plataforma,
        estado: n.estado,
        createdAt: n.created_at,
        updatedAt: n.updated_at,
        items: its,
        unidades: its.reduce((s, i) => s + i.cantidad, 0),
        total: its.reduce((s, i) => s + (i.subtotal ?? 0), 0),
      }
    })
    out.sort(
      (a, b) =>
        (a.proveedorNombre ?? '').localeCompare(b.proveedorNombre ?? '', 'es') ||
        a.proveedorId.localeCompare(b.proveedorId) ||
        (ORDEN_PLATAFORMA[a.plataforma] ?? 9) - (ORDEN_PLATAFORMA[b.plataforma] ?? 9),
    )
    return { notas: out }
  } catch (err) {
    console.error('[compras-notas] notas abiertas:', err instanceof Error ? err.message : 'error')
    return { error: ERROR_LECTURA }
  }
}
