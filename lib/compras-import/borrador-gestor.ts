// Compras > Importar lista, paso 5 (decisión de Emiliano, 13/12/2026): las
// filas con cantidad de una lista confirmada van DIRECTO al Gestor de pedidos
// como nota en borrador (flujo_config `pedido_<id>`, la misma forma que arma
// generarNotas en GestorClient). No hay pantalla intermedia: desde ahí se
// edita, se confirma y se envía como siempre. De SERVIDOR.
//
// Reglas:
//   - Un borrador por LISTA (proveedor + huella del archivo) y plataforma. El
//     id lo dice: NP-<ms>-N360-<clave de la lista>[-gm]. Puede haber varios
//     borradores del mismo proveedor (uno por lista, más los armados a mano).
//   - Manda la última confirmación de esa lista: si su borrador existe, se
//     REEMPLAZAN sus ítems (también lo editado a mano en el Gestor) y se avisa.
//     Lo que quedó sin cantidad sale; si no queda nada, el borrador se elimina.
//   - Una nota confirmada o enviada no se toca nunca: se crea un borrador nuevo.
//   - Un ítem del Gestor es un producto: las filas del mismo producto (colores)
//     se suman en un ítem, al precio más alto de sus filas (el costo del modelo).
//   - Las filas sin producto (Kits esperando alta) no pueden ir al Gestor: se avisan.
//   - El nombre y el código son los del catálogo, sin tocar: el Gestor y el
//     informe de compra cruzan por ellos.
//   - Sin transacciones: el borrador se pisa solo si nadie lo cambió desde que
//     se leyó (updated_at); si cambió, se relee una vez.

import type { DestinoNota } from '@/lib/compras-import/destino-nota'
import type { createAdminClient } from '@/lib/supabase/admin'
import type { Pedido } from '@/lib/actions/compras'
import { condicionDePedido } from '@/lib/comprobantes/plazos'
import { uuidDe } from './escritura'

type SupabaseAdmin = ReturnType<typeof createAdminClient>

export type PlataformaNota = 'gocelular' | 'gomarket'

/**
 * Forma mínima de una fila de compras_importacion_filas. clasificacion es
 * jsonb y costo_pesos numeric: se leen sin suponer el tipo.
 */
export interface FilaParaNota {
  fila_numero: number
  /** Código del proveedor */
  codigo: string | null
  descripcion: string | null
  costo_pesos: number | string | null
  producto_id: string | null
  clasificacion: { plataforma?: unknown } | null
}

export interface ProductoParaBorrador {
  id: string
  codigo: string | null
  nombre: string
  plataforma: string | null
  categoria: string | null
}

export interface ItemBorrador {
  productoId: string
  codigo: string
  nombre: string
  categoria: string | null
  cantidad: number
  precio: number
}

export interface FilaFuera {
  fila: number
  codigo: string | null
  nombre: string | null
  cantidad: number
}

export interface BorradorTocado {
  pedidoId: string
  plataforma: PlataformaNota
  /** Productos distintos que quedaron en el borrador */
  items: number
  unidades: number
  accion: 'creado' | 'reemplazado' | 'sin_cambios' | 'eliminado'
}

export interface ResultadoBorradores {
  borradores: BorradorTocado[]
  avisos: string[]
}

const PLATAFORMAS: PlataformaNota[] = ['gocelular', 'gomarket']

function plataformaDe(p: unknown): PlataformaNota | null {
  return p === 'gocelular' || p === 'gomarket' ? p : null
}

function numeroONull(n: unknown): number | null {
  if (n === null || n === undefined || n === '') return null
  const v = Number(n)
  return Number.isFinite(v) ? v : null
}

/** Plazo por defecto: el del perfil y, si no, el del proveedor (notas.plazos, como Modelos y Precios) */
export function plazoPorDefecto(perfil: string | null | undefined, notas: string | null | undefined): string {
  if (perfil) return perfil
  try {
    const p = notas ? (JSON.parse(notas) as { plazos?: unknown })?.plazos : null
    return typeof p === 'string' ? p : ''
  } catch {
    return ''
  }
}

/**
 * Qué va a cada borrador: las filas con cantidad > 0, agrupadas por producto
 * dentro de su plataforma (la del producto). Un producto_id que ya no está en
 * el catálogo cuenta como "sin producto".
 */
export function planBorradores(x: {
  filas: FilaParaNota[]
  decisiones: { fila: number; cantidad: number | null }[]
  productos: ProductoParaBorrador[]
}): { porPlataforma: Record<PlataformaNota, ItemBorrador[]>; sinProducto: FilaFuera[] } {
  const porFila = new Map(x.filas.map(f => [f.fila_numero, f]))
  const productos = new Map(x.productos.map(p => [p.id, p]))
  const items: Record<PlataformaNota, Map<string, ItemBorrador>> = { gocelular: new Map(), gomarket: new Map() }
  const sinProducto: FilaFuera[] = []
  for (const d of [...x.decisiones].sort((a, b) => a.fila - b.fila)) {
    if (!d.cantidad || d.cantidad <= 0) continue
    const f = porFila.get(d.fila)
    if (!f) continue
    const p = f.producto_id ? productos.get(f.producto_id) : undefined
    if (!p) {
      sinProducto.push({ fila: f.fila_numero, codigo: f.codigo, nombre: f.descripcion, cantidad: d.cantidad })
      continue
    }
    const plataforma = plataformaDe(p.plataforma) ?? plataformaDe(f.clasificacion?.plataforma) ?? 'gocelular'
    const precio = numeroONull(f.costo_pesos) ?? 0
    const previo = items[plataforma].get(p.id)
    if (previo) {
      previo.cantidad += d.cantidad
      previo.precio = Math.max(previo.precio, precio)
    } else {
      items[plataforma].set(p.id, { productoId: p.id, codigo: p.codigo ?? '', nombre: p.nombre, categoria: p.categoria, cantidad: d.cantidad, precio })
    }
  }
  return { porPlataforma: { gocelular: [...items.gocelular.values()], gomarket: [...items.gomarket.values()] }, sinProducto }
}

/** Clave corta de la lista dentro del id del pedido (proveedor + huella del archivo) */
export function claveLista(proveedorId: string, huellaLista: string): string {
  return uuidDe(`borrador_gestor|${proveedorId}|${huellaLista}`).replace(/-/g, '').slice(0, 10)
}

const sufijo = (plataforma: PlataformaNota) => (plataforma === 'gomarket' ? '-gm' : '')

/** NP-<ms> adelante, como los del Gestor (getPedidos ordena por ese número); N360 = nació en Importar */
export function idPedidoBorrador(ms: number, clave: string, plataforma: PlataformaNota): string {
  return `NP-${ms}-N360-${clave}${sufijo(plataforma)}`
}

/** D/M/AAAA en hora argentina, como la fecha que guarda el Gestor */
export function fechaGestor(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })
}

export interface ProveedorBorrador {
  id: string
  nombre: string
  whatsapp: string
  email: string
}

/**
 * El pedido en borrador con la forma del Gestor. Con `base` (el borrador que
 * ya existía) conserva su id, fecha, destino y categoría, y cambia los ítems.
 */
export function armarPedido(x: {
  id: string
  fecha: string
  plataforma: PlataformaNota
  proveedor: ProveedorBorrador
  items: ItemBorrador[]
  plazos: Map<string, string | null>
  plazoDefecto: string
  base?: Pedido
  /** Elegido al confirmar; sin elegir se conserva el del borrador */
  destino?: DestinoNota | null
}): Pedido {
  const p = x.proveedor
  const items = x.items.map(i => ({
    productoId: i.productoId, productoNombre: i.nombre, productoCodigo: i.codigo,
    proveedorId: p.id, proveedorNombre: p.nombre, proveedorWhatsapp: p.whatsapp, proveedorEmail: p.email,
    precio: i.precio, plazo: x.plazos.get(i.productoId) || x.plazoDefecto, cantidad: i.cantidad,
  }))
  const pedido: Pedido = {
    id: x.base?.id ?? x.id,
    proveedorId: p.id, proveedorNombre: p.nombre, proveedorWhatsapp: p.whatsapp, proveedorEmail: p.email,
    items,
    estado: 'borrador',
    categoria: x.base?.categoria ?? (x.items.find(i => i.categoria)?.categoria || 'Celulares'),
    fecha: x.base?.fecha ?? x.fecha,
    destino: x.destino ?? x.base?.destino ?? 'andreani_wh',
    plataforma: x.plataforma,
    // La condición que ya eligieron en el Gestor se respeta al reemplazar los ítems;
    // si no, sale del plazo de los ítems (el específico del precio o el por defecto)
    condicionPago: x.base?.condicionPago ?? condicionDePedido({ items }),
  }
  return pedido
}

/** Lo que importa comparar de un pedido para saber si ya está al día */
function firma(p: Pedido): string {
  return JSON.stringify([
    p.proveedorId, p.estado, p.plataforma ?? 'gocelular', p.destino ?? 'andreani_wh',
    p.items.map(i => [i.productoId, i.productoNombre, i.productoCodigo, i.precio, i.plazo, i.cantidad]),
  ])
}

type Resultado<T> = { data: T; error: null } | { data: null; error: { message?: string } }
const falla = (paso: string, e: { message?: string | null } | null) => ({ data: null, error: { message: `${paso}: ${e?.message ?? 'error desconocido'}` } })

const TANDA_IN = 100
function tandas<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

interface FilaConfig {
  key: string
  value: string
  updated_at: string | null
}

interface PedidoLeido {
  key: string
  updated_at: string | null
  pedido: Pedido
  ms: number
}

/** Los pedidos del Gestor que nacieron de esta lista en esta plataforma (cualquier estado) */
async function pedidosDeLista(supabase: SupabaseAdmin, clave: string, plataforma: PlataformaNota): Promise<Resultado<PedidoLeido[]>> {
  const r = await supabase.from('flujo_config').select('key, value, updated_at').like('key', `pedido_NP-%-N360-${clave}${sufijo(plataforma)}`)
  if (r.error) return falla('flujo_config', r.error)
  const out: PedidoLeido[] = []
  for (const f of (r.data ?? []) as FilaConfig[]) {
    try {
      const pedido = JSON.parse(f.value) as Pedido
      if (!pedido || typeof pedido.id !== 'string' || !Array.isArray(pedido.items)) continue
      out.push({ key: f.key, updated_at: f.updated_at, pedido, ms: Number(pedido.id.match(/^NP-(\d+)/)?.[1] ?? 0) })
    } catch {
      // Un valor que no es un pedido no se toca
    }
  }
  return { data: out.sort((a, b) => b.ms - a.ms), error: null }
}

/** Filtro "nadie lo cambió desde que lo leí" */
function sinCambios<T extends { eq: (c: string, v: unknown) => T; is: (c: string, v: null) => T }>(q: T, leido: PedidoLeido): T {
  return leido.updated_at === null ? q.is('updated_at', null) : q.eq('updated_at', leido.updated_at)
}

const unidadesDe = (items: { cantidad: number }[]) => items.reduce((s, i) => s + i.cantidad, 0)

/**
 * Deja en el Gestor los borradores de esta lista (uno por plataforma) con las
 * filas con cantidad de esta confirmación. Llamarla de nuevo con lo mismo no
 * escribe nada. data null = no había nada que dejar ni que sacar.
 */
export async function escribirBorradores(
  supabase: SupabaseAdmin,
  x: {
    proveedorId: string
    /** compras_importaciones.archivo_huella: igual para todas las confirmaciones de una misma lista */
    huellaLista: string
    /** created_at de la importación: da el <ms> del id de un borrador nuevo (igual en un reintento) */
    creadaAt: string
    ahora: string
    plazoPerfil: string | null
    filas: FilaParaNota[]
    decisiones: { fila: number; cantidad: number | null }[]
    /** A qué depósito va la mercadería (lo elige quien confirma) */
    destino?: DestinoNota | null
  },
): Promise<{ data: ResultadoBorradores | null; error: { message?: string } | null }> {
  // 1. Productos de las filas con cantidad y plan
  const conCantidad = new Set(x.decisiones.filter(d => (d.cantidad ?? 0) > 0).map(d => d.fila))
  const pids = [...new Set(x.filas.filter(f => conCantidad.has(f.fila_numero) && f.producto_id).map(f => f.producto_id as string))]
  const productos: ProductoParaBorrador[] = []
  for (const t of tandas(pids, TANDA_IN)) {
    const r = await supabase.from('compras_productos').select('id, codigo, nombre, plataforma, categoria').in('id', t)
    if (r.error) return falla('compras_productos', r.error)
    productos.push(...((r.data ?? []) as ProductoParaBorrador[]))
  }
  const plan = planBorradores({ filas: x.filas, decisiones: x.decisiones, productos })

  // 2. Proveedor y plazos (solo si hay algo que escribir)
  const hayItems = PLATAFORMAS.some(p => plan.porPlataforma[p].length)
  let proveedor: ProveedorBorrador = { id: x.proveedorId, nombre: '', whatsapp: '', email: '' }
  let plazoDefecto = ''
  const plazos = new Map<string, string | null>()
  if (hayItems) {
    const prov = await supabase.from('compras_proveedores').select('nombre, whatsapp, email, notas').eq('id', x.proveedorId).maybeSingle()
    if (prov.error || !prov.data) return falla('compras_proveedores', prov.error ?? { message: 'el proveedor no existe' })
    const d = prov.data as { nombre: string | null; whatsapp: string | null; email: string | null; notas: string | null }
    proveedor = { id: x.proveedorId, nombre: d.nombre ?? '', whatsapp: d.whatsapp ?? '', email: d.email ?? '' }
    plazoDefecto = plazoPorDefecto(x.plazoPerfil, d.notas)
    for (const t of tandas(productos.map(p => p.id), TANDA_IN)) {
      const r = await supabase.from('compras_precios').select('producto_id, plazo').eq('proveedor_id', x.proveedorId).in('producto_id', t)
      if (r.error) return falla('compras_precios', r.error)
      for (const f of (r.data ?? []) as { producto_id: string; plazo: string | null }[]) plazos.set(f.producto_id, f.plazo)
    }
  }

  // 3. Un borrador por plataforma
  const clave = claveLista(x.proveedorId, x.huellaLista)
  const ms = Date.parse(x.creadaAt) || Date.parse(x.ahora)
  const tocados: BorradorTocado[] = []
  const avisos: string[] = []
  for (const plataforma of PLATAFORMAS) {
    const items = plan.porPlataforma[plataforma]
    for (let intento = 0; ; intento++) {
      const leidos = await pedidosDeLista(supabase, clave, plataforma)
      if (leidos.error) return leidos
      const borrador = leidos.data.find(p => p.pedido.estado === 'borrador')
      const hayCerradas = leidos.data.some(p => p.pedido.estado !== 'borrador')

      if (!items.length) {
        if (!borrador) break
        const del = await sinCambios(supabase.from('flujo_config').delete().eq('key', borrador.key), borrador)
        if (del.error) return falla('flujo_config', del.error)
        tocados.push({ pedidoId: borrador.pedido.id, plataforma, items: 0, unidades: 0, accion: 'eliminado' })
        avisos.push(`Se eliminó del Gestor el borrador ${borrador.pedido.id}: esta lista ya no tiene cantidades.`)
        break
      }

      const pedido = armarPedido({
        id: idPedidoBorrador(ms, clave, plataforma), fecha: fechaGestor(x.ahora), plataforma, proveedor, items, plazos, plazoDefecto, base: borrador?.pedido, destino: x.destino,
      })
      const tocado = (accion: BorradorTocado['accion']): BorradorTocado => ({ pedidoId: pedido.id, plataforma, items: items.length, unidades: unidadesDe(items), accion })

      if (borrador) {
        if (firma(borrador.pedido) === firma(pedido)) {
          tocados.push(tocado('sin_cambios'))
          break
        }
        const upd = await sinCambios(
          supabase.from('flujo_config').update({ value: JSON.stringify(pedido), updated_at: x.ahora }).eq('key', borrador.key),
          borrador,
        ).select('key')
        if (upd.error) return falla('flujo_config', upd.error)
        if (!((upd.data ?? []) as unknown[]).length) {
          // Alguien lo cambió en el Gestor justo ahora (quizá lo confirmó): se relee una vez
          if (intento === 0) continue
          return falla('flujo_config', { message: `el borrador ${borrador.pedido.id} se está modificando en el Gestor; volvé a confirmar` })
        }
        tocados.push(tocado('reemplazado'))
        avisos.push(`Se reemplazó en el Gestor el borrador ${pedido.id} con las cantidades de esta confirmación.`)
        break
      }

      const ins = await supabase.from('flujo_config').insert({ key: `pedido_${pedido.id}`, value: JSON.stringify(pedido), updated_at: x.ahora })
      if (ins.error) {
        // 23505: otra petición igual (doble clic) lo creó recién; se relee y queda como esté
        if (ins.error.code === '23505' && intento === 0) continue
        return falla('flujo_config', ins.error)
      }
      tocados.push(tocado('creado'))
      if (hayCerradas) avisos.push(`La nota anterior de esta lista ya está confirmada o enviada y no se toca: se creó el borrador ${pedido.id}.`)
      break
    }
  }

  if (plan.sinProducto.length) {
    const n = plan.sinProducto.length
    const codigos = plan.sinProducto.map(f => f.codigo || f.nombre || `fila ${f.fila}`)
    const lista = codigos.slice(0, 8).join(', ') + (codigos.length > 8 ? '…' : '')
    avisos.push(
      n === 1
        ? `1 ítem con cantidad no fue al Gestor porque todavía no existe como producto: ${lista}.`
        : `${n} ítems con cantidad no fueron al Gestor porque todavía no existen como producto: ${lista}.`,
    )
  }
  if (!tocados.length && !avisos.length) return { data: null, error: null }
  return { data: { borradores: tocados, avisos }, error: null }
}
