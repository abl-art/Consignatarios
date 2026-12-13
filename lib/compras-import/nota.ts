// Compras > Nota de pedido, paso 5a: lógica pura (diseño 4.4 y 5.7). De
// SERVIDOR (usa uuidDe, que es node:crypto): la pantalla solo importa tipos.
//
// compras_nota_eventos es el libro de aportes: un evento `item_agregado` por
// importación + fila, con id determinístico (idAporte). compras_nota_items es
// su proyección: se recalcula desde los eventos (proyectarItems), así un
// reintento o un doble clic no duplican cantidades.

import { claveSku } from './confirmacion'
import { uuidDe } from './escritura'

export type PlataformaNota = 'gocelular' | 'gomarket'

/**
 * Forma mínima de una fila de compras_importacion_filas (mismos nombres que la
 * tabla y que filasImportacion). fila_original y clasificacion son jsonb: se
 * leen sin suponer el tipo.
 */
export interface FilaParaNota {
  fila_numero: number
  /** Código del proveedor */
  codigo: string | null
  descripcion: string | null
  /** numeric: puede llegar como texto desde la base */
  costo_pesos: number | string | null
  producto_id: string | null
  fila_original: { color?: unknown } | null
  clasificacion: { plataforma?: unknown } | null
}

export interface ProductoParaNota {
  id: string
  codigo: string | null
  nombre: string
  plataforma: string | null
}

export interface AporteNota {
  /** idAporte(importacionId, fila) */
  id: string
  plataforma: PlataformaNota
  clave_item: string
  importacion_id: string
  fila_numero: number
  producto_id: string | null
  /** El nuestro si hay producto; si no, el del proveedor */
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number
  precio: number | null
}

/** Id del evento `item_agregado` de una fila de una importación: la clave primaria es el candado del reintento. */
export function idAporte(importacionId: string, fila: number): string {
  return uuidDe(`nota_aporte|${importacionId}|${fila}`)
}

function colorNormalizado(color: string | null | undefined): string | null {
  const c = (color ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return c || null
}

/**
 * Clave del ítem dentro de la nota (compras_nota_items.clave_item): mismo
 * producto + mismo color = mismo ítem (se suma). Con producto: su SKU (o el
 * id si no tiene código); sin producto: `prov:` + código del proveedor, o la
 * fila si no hay código.
 */
export function claveItem(x: {
  productoCodigo: string | null
  productoId: string | null
  codigoProveedor: string | null
  fila: number
  color: string | null
}): string {
  let base: string
  if (x.productoId) base = claveSku(x.productoCodigo ?? x.productoId)
  else {
    const prov = x.codigoProveedor ? claveSku(x.codigoProveedor.trim()) : ''
    base = prov ? `prov:${prov}` : `prov:fila-${x.fila}`
  }
  const color = colorNormalizado(x.color)
  return color ? `${base}|${color}` : base
}

function plataformaDe(p: unknown): PlataformaNota | null {
  return p === 'gocelular' || p === 'gomarket' ? p : null
}

function numeroONull(n: unknown): number | null {
  if (n === null || n === undefined || n === '') return null
  const v = Number(n)
  return Number.isFinite(v) ? v : null
}

/**
 * Lo que una importación aporta a la nota: una fila con cantidad > 0 = un
 * aporte. Un producto_id que ya no está en el catálogo se trata como "sin
 * producto" (si no, el ítem rompería la clave foránea a compras_productos).
 */
export function aportesDeImportacion(x: {
  importacionId: string
  filas: FilaParaNota[]
  decisiones: { fila: number; cantidad: number | null }[]
  productos: ProductoParaNota[]
}): AporteNota[] {
  const porFila = new Map(x.filas.map(f => [f.fila_numero, f]))
  const productos = new Map(x.productos.map(p => [p.id, p]))
  const out: AporteNota[] = []
  for (const d of [...x.decisiones].sort((a, b) => a.fila - b.fila)) {
    if (!d.cantidad || d.cantidad <= 0) continue
    const f = porFila.get(d.fila)
    if (!f) continue
    const p = f.producto_id ? productos.get(f.producto_id) : undefined
    const crudo = f.fila_original?.color
    const color = typeof crudo === 'string' ? crudo.trim() || null : null
    const codigo = p ? p.codigo : f.codigo
    out.push({
      id: idAporte(x.importacionId, f.fila_numero),
      plataforma: plataformaDe(p?.plataforma) ?? plataformaDe(f.clasificacion?.plataforma) ?? 'gocelular',
      clave_item: claveItem({ productoCodigo: p?.codigo ?? null, productoId: p?.id ?? null, codigoProveedor: f.codigo, fila: f.fila_numero, color }),
      importacion_id: x.importacionId,
      fila_numero: f.fila_numero,
      producto_id: p?.id ?? null,
      codigo,
      nombre: p ? p.nombre : f.descripcion,
      color,
      cantidad: d.cantidad,
      precio: numeroONull(f.costo_pesos),
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Libro de eventos → ítems
// ---------------------------------------------------------------------------

/** Evento del libro (compras_nota_eventos) */
export interface EventoNota {
  id: string
  tipo: string
  detalle: Record<string, unknown>
  created_at: string
}

export interface ItemProyectado {
  clave_item: string
  producto_id: string | null
  importacion_id: string | null
  fila_numero: number | null
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number
  precio: number | null
}

export interface AvisoPrecio {
  clave_item: string
  /** El evento que trajo el precio nuevo */
  eventoId: string
  aviso: string
}

/** detalle del evento `item_agregado` (compras_nota_eventos.detalle) */
export function detalleDeAporte(a: AporteNota): Record<string, unknown> {
  return {
    clave_item: a.clave_item,
    plataforma: a.plataforma,
    importacion_id: a.importacion_id,
    fila_numero: a.fila_numero,
    producto_id: a.producto_id,
    codigo: a.codigo,
    nombre: a.nombre,
    color: a.color,
    cantidad: a.cantidad,
    precio: a.precio,
  }
}

const texto = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const pesos = (n: number) => `$${n.toLocaleString('es-AR')}`

/**
 * Ítems de una nota desde TODOS sus eventos. Orden: created_at y después id
 * (estable). Cantidad = suma de los `item_agregado` + los `delta` de los
 * `item_modificado` (paso 5b), nunca menor a 0. Código, nombre, color,
 * precio, importación y fila: los del último `item_agregado`. Un evento
 * repetido en la entrada (mismo id) cuenta una vez. Otros tipos (estado, …)
 * no tocan ítems.
 */
export function proyectarItems(eventos: EventoNota[]): { items: ItemProyectado[]; avisos: string[]; avisosDetalle: AvisoPrecio[] } {
  const unicos = new Map<string, EventoNota>()
  for (const e of eventos) if (!unicos.has(e.id)) unicos.set(e.id, e)
  const orden = [...unicos.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))

  const items = new Map<string, ItemProyectado>()
  const avisosDetalle: AvisoPrecio[] = []
  for (const e of orden) {
    const det = e.detalle ?? {}
    const clave = texto(det.clave_item)
    if (!clave) continue
    if (e.tipo === 'item_agregado') {
      const precio = numeroONull(det.precio)
      const previo = items.get(clave)
      const nombre = texto(det.nombre)
      if (previo && previo.precio !== null && precio !== null && previo.precio !== precio) {
        avisosDetalle.push({ clave_item: clave, eventoId: e.id, aviso: `${nombre ?? texto(det.codigo) ?? clave}: precio actualizado de ${pesos(previo.precio)} a ${pesos(precio)}` })
      }
      items.set(clave, {
        clave_item: clave,
        producto_id: texto(det.producto_id),
        importacion_id: texto(det.importacion_id),
        fila_numero: numeroONull(det.fila_numero),
        codigo: texto(det.codigo),
        nombre,
        color: texto(det.color),
        cantidad: Math.max(0, (previo?.cantidad ?? 0) + (numeroONull(det.cantidad) ?? 0)),
        // Un aporte sin precio no borra el que había
        precio: precio ?? previo?.precio ?? null,
      })
    } else if (e.tipo === 'item_modificado') {
      const previo = items.get(clave) ?? {
        clave_item: clave, producto_id: null, importacion_id: null, fila_numero: null, codigo: null, nombre: null, color: null, cantidad: 0, precio: null,
      }
      items.set(clave, { ...previo, cantidad: Math.max(0, previo.cantidad + (numeroONull(det.delta) ?? 0)) })
    }
  }
  return { items: [...items.values()], avisos: avisosDetalle.map(a => a.aviso), avisosDetalle }
}
