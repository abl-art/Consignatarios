// Compras > Nota de pedido, paso 5a: lógica pura (diseño 4.4 y 5.7). De
// SERVIDOR (usa uuidDe, que es node:crypto): la pantalla solo importa tipos.
//
// compras_nota_eventos es el libro de aportes y compras_nota_items su
// proyección (proyectarItems). Desde la revisión del 13/12: un aporte es «una
// fila de una LISTA dentro de una NOTA» (idAporte = nota + proveedor + huella
// de la lista + fila) y su evento `item_agregado` se REEMPLAZA con la última
// confirmación de esa lista: reconfirmar la misma lista (otra importación,
// otras decisiones, el flag de costos) deja la última cantidad, no la suma.
// Listas distintas del mismo producto sí suman en el ítem.
//
// Límites conocidos (revisión, sin resolver en 5a): M2, M3 y M6 del informe
// del revisor quedan para 5b.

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

/** Lo que aporta una fila con cantidad. El id del evento sale de la nota donde entra (idAporte). */
export interface AporteNota {
  plataforma: PlataformaNota
  clave_item: string
  /** compras_importaciones.archivo_huella: igual para todas las importaciones de una misma lista */
  huella_lista: string
  /** La importación que confirmó este aporte por última vez */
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

/** Id del evento de una fila de una lista dentro de una nota: la clave primaria hace que se reemplace, no se sume. */
export function idAporte(notaId: string, proveedorId: string, huellaLista: string, fila: number): string {
  return uuidDe(`nota_aporte|${notaId}|${proveedorId}|${huellaLista}|${fila}`)
}

function colorNormalizado(color: string | null | undefined): string | null {
  const c = (color ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return c || null
}

/**
 * Clave del ítem dentro de la nota (compras_nota_items.clave_item): mismo
 * producto + mismo color = mismo ítem (se suma). Con producto: su SKU (o el
 * id si no tiene código); sin producto: `prov:` + código del proveedor; sin
 * código, la fila de ESA lista (M1: la fila 7 de dos listas no es lo mismo).
 */
export function claveItem(x: {
  productoCodigo: string | null
  productoId: string | null
  codigoProveedor: string | null
  fila: number
  color: string | null
  huellaLista: string
}): string {
  let base: string
  if (x.productoId) base = claveSku(x.productoCodigo ?? x.productoId)
  else {
    const prov = x.codigoProveedor ? claveSku(x.codigoProveedor.trim()) : ''
    base = prov ? `prov:${prov}` : `prov:${x.huellaLista.slice(0, 12)}:fila-${x.fila}`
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
  huellaLista: string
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
    out.push({
      plataforma: plataformaDe(p?.plataforma) ?? plataformaDe(f.clasificacion?.plataforma) ?? 'gocelular',
      clave_item: claveItem({ productoCodigo: p?.codigo ?? null, productoId: p?.id ?? null, codigoProveedor: f.codigo, fila: f.fila_numero, color, huellaLista: x.huellaLista }),
      huella_lista: x.huellaLista,
      importacion_id: x.importacionId,
      fila_numero: f.fila_numero,
      producto_id: p?.id ?? null,
      codigo: p ? p.codigo : f.codigo,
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
    huella_lista: a.huella_lista,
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
 * Ítems de una nota desde TODOS sus eventos. Cada `item_agregado` es el aporte
 * vigente de una fila de una lista: la cantidad del ítem es su suma más los
 * `delta` de los `item_modificado` (paso 5b), nunca menor a 0. Código, nombre,
 * color, precio, importación y fila: los del último aporte con cantidad (orden
 * created_at y después id); un aporte en 0 solo los define si no hay otro. El
 * aviso de precio compara aportes de listas distintas. Un evento repetido en
 * la entrada (mismo id) cuenta una vez. Otros tipos no tocan ítems.
 */
export function proyectarItems(eventos: EventoNota[]): { items: ItemProyectado[]; avisos: string[]; avisosDetalle: AvisoPrecio[] } {
  const unicos = new Map<string, EventoNota>()
  for (const e of eventos) if (!unicos.has(e.id)) unicos.set(e.id, e)
  const orden = [...unicos.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))

  const items = new Map<string, ItemProyectado & { conCantidad: boolean; huella: string | null }>()
  const avisosDetalle: AvisoPrecio[] = []
  for (const e of orden) {
    const det = e.detalle ?? {}
    const clave = texto(det.clave_item)
    if (!clave) continue
    const previo = items.get(clave)
    if (e.tipo === 'item_agregado') {
      const cantidad = Math.max(0, numeroONull(det.cantidad) ?? 0)
      // Sin recortar acá: el piso en 0 se aplica una sola vez, al final (el orden no cambia el total)
      const total = (previo?.cantidad ?? 0) + cantidad
      // Un aporte en 0 no define los datos del ítem si ya hay uno con cantidad
      if (previo && previo.conCantidad && cantidad === 0) {
        items.set(clave, { ...previo, cantidad: total })
        continue
      }
      const precio = numeroONull(det.precio)
      const nombre = texto(det.nombre)
      const huella = texto(det.huella_lista)
      if (cantidad > 0 && previo?.conCantidad && previo.huella !== huella && previo.precio !== null && precio !== null && previo.precio !== precio) {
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
        cantidad: total,
        // Un aporte sin precio no borra el que había
        precio: precio ?? previo?.precio ?? null,
        conCantidad: cantidad > 0 || !!previo?.conCantidad,
        huella,
      })
    } else if (e.tipo === 'item_modificado') {
      const base = previo ?? {
        clave_item: clave, producto_id: null, importacion_id: null, fila_numero: null, codigo: null, nombre: null, color: null, cantidad: 0, precio: null,
        conCantidad: false, huella: null,
      }
      items.set(clave, { ...base, cantidad: base.cantidad + (numeroONull(det.delta) ?? 0) })
    }
  }
  return {
    items: [...items.values()].map(({ conCantidad: _c, huella: _h, ...i }) => ({ ...i, cantidad: Math.max(0, i.cantidad) })),
    avisos: avisosDetalle.map(a => a.aviso),
    avisosDetalle,
  }
}
