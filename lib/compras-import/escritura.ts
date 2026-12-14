// Compras > Importar lista, paso 3a: las filas que escribe "Confirmar"
// (diseño 5.4, 5.6, 5.9, 5.12). Funciones puras de SERVIDOR (node:crypto): la
// server action (lib/actions/compras-import.ts) solo ordena las escrituras.
//
// Idempotencia sin transacciones (PostgREST no las da entre tablas): los ids
// de la importación y de cada producto nuevo son DETERMINÍSTICOS, así la clave
// primaria hace de candado. Un doble clic o un reintento escriben las mismas
// filas con los mismos ids (upsert ... ignoreDuplicates), nunca filas nuevas.
//   - importación = proveedor + huella de la lista + huella de las decisiones
//   - producto nuevo = importación + SKU
// La migración no tiene índice único por huella: por eso el id.

import { createHash } from 'node:crypto'
import { claveSku, type AltaACrear, type AltaExistente, type DecisionFila, type PlanConfirmacion, type ProductoACrear } from './confirmacion'
import type { PrevisualizarInput } from './carga'
import type { FilaCruda } from './lectura'
import type { VistaPrevia } from './vista-previa'

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex')
}

/** UUID con forma de v5 derivado de un texto (sha256): estable, sin colisiones prácticas. */
export function uuidDe(texto: string): string {
  const h = sha256(texto)
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/**
 * Huella de la lista (5.6, "reimportar la misma lista"). El servidor no ve el
 * archivo (se lee en el navegador): la huella es de lo que llega y arma la
 * vista previa — filas ya validadas, perfil de precio, cotización e
 * interruptor —, que es lo que decide qué se escribe.
 */
export function huellaLista(e: PrevisualizarInput): string {
  return sha256(
    JSON.stringify({
      v: 1,
      proveedor: e.proveedorId,
      perfil: [e.perfil.moneda, e.perfil.incluyeIva, e.perfil.alicuotaIva, e.perfil.formatoNumero],
      plataformaDefault: e.plataformaDefault,
      cotizacion: e.cotizacion,
      recalcular: e.recalcularPorCotizacion,
      filas: e.filas.map(f => [f.fila, f.codigo, f.descripcion, f.precio, f.marca, f.ean, f.color, f.alicuota_iva, f.categoria_proveedor]),
    }),
  )
}

/** Huella de las decisiones: sin orden y sin las vacías (cantidad 0 = sin cargar). */
/** Las decisiones que cuentan (sin las filas vacías), ordenadas por fila */
export function decisionesUtiles(decisiones: DecisionFila[]): DecisionFila[] {
  return decisiones
    .filter(d => (d.cantidad ?? 0) > 0 || d.tildada || d.cruce || d.sku !== null || d.nombre !== null || d.categoria !== null || d.aplicarIgual)
    .sort((a, b) => a.fila - b.fila)
}

export function huellaDecisiones(decisiones: DecisionFila[]): string {
  // «Aplicar igual» solo se agrega cuando está: las huellas de siempre no cambian
  const utiles = decisionesUtiles(decisiones).map(d => {
    const base: unknown[] = [d.fila, d.cantidad || 0, d.tildada, d.cruce, d.sku, d.nombre, d.categoria]
    if (d.aplicarIgual) base.push('aplicar_igual')
    return base
  })
  return sha256(JSON.stringify(utiles))
}

export function idImportacion(proveedorId: string, huellaDeLista: string, huellaDeDecisiones: string): string {
  return uuidDe(`importacion|${proveedorId}|${huellaDeLista}|${huellaDeDecisiones}`)
}

export function idProductoNuevo(importacionId: string, sku: string): string {
  return uuidDe(`producto|${importacionId}|${claveSku(sku)}`)
}

// ---------------------------------------------------------------------------
// Qué importación usar
// ---------------------------------------------------------------------------

export interface ImportacionPrevia {
  id: string
  estado: string
  created_at: string
  aplicada_at: string | null
  contadores: Record<string, unknown> | null
}

export type EleccionImportacion =
  | { tipo: 'nueva' | 'reanudar'; id: string; otrasAMedias: string[] }
  | { tipo: 'repetida'; importacion: ImportacionPrevia }
  | { tipo: 'anulada' }

/**
 * Entre las importaciones del proveedor con la MISMA huella de lista. El id
 * sale de la lista + las decisiones, así que "mismo id" = "misma confirmación":
 *   - ya aplicada (doble clic, reintento después de terminar) → repetida;
 *   - a medias con el mismo id → se reanuda (mismas decisiones: reescribe lo
 *     mismo con los mismos ids);
 *   - si no → nueva. Una a medias con OTRAS decisiones nunca se reanuda (su
 *     dueño puede estar escribiéndola ahora, o dejó productos que el plan nuevo
 *     no conoce): se devuelve en `otrasAMedias` y la acción frena si dio de alta algo.
 */
export function elegirImportacion(previas: ImportacionPrevia[], idExacto: string): EleccionImportacion {
  const exacta = previas.find(p => p.id === idExacto)
  if (exacta?.estado === 'aplicada') return { tipo: 'repetida', importacion: exacta }
  if (exacta?.estado === 'anulada') return { tipo: 'anulada' }
  const otrasAMedias = previas
    .filter(p => p.estado === 'previsualizada' && p.id !== idExacto)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(p => p.id)
  return { tipo: exacta ? 'reanudar' : 'nueva', id: idExacto, otrasAMedias }
}

/**
 * Productos que ya creó una confirmación a medias, a partir de sus altas: el
 * producto ligado o, si se cortó antes de ligarlo, el id determinístico si
 * existe en el catálogo.
 */
export function productosDeAltas(altas: AltaExistente[], idsCatalogo: Set<string>): Set<string> {
  const out = new Set<string>()
  for (const a of altas) {
    if (a.producto_id) out.add(a.producto_id)
    else if (a.importacion_id) {
      const id = idProductoNuevo(a.importacion_id, a.sku)
      if (idsCatalogo.has(id)) out.add(id)
    }
  }
  return out
}

/**
 * Un «¿es este?» que apunta a un producto que creó una confirmación a medias
 * de ESTA misma lista no es una sugerencia: es lo que esa confirmación está
 * dando de alta. Se muestra (y se planea) como estaba antes de crearlo, así
 * el reintento con las mismas decisiones reusa el producto en vez de pedir
 * "sí/no" o crear otro.
 */
export function neutralizarSugeridosPropios(vista: VistaPrevia, propios: Set<string>): VistaPrevia {
  if (propios.size === 0) return vista
  let cambio = false
  const filas = vista.filas.map(f => {
    const c = f.cruce
    if ((c.nivel !== 'sugerido' && c.nivel !== 'es_este') || !c.sugeridoId || !propios.has(c.sugeridoId)) return f
    cambio = true
    return { ...f, cruce: { ...c, nivel: 'nuevo' as const, paso: null, productoId: null, sugeridoId: null, skuColor: null, nombresNoSeParecen: false, motivo: 'No coincide con ningún producto' } }
  })
  return cambio ? { ...vista, filas } : vista
}

/**
 * Reintento que se cortó después de crear un producto y antes de ligarlo a su
 * alta: el producto tiene el id determinístico, así que si existe se completa
 * producto_id y el plan lo reusa en vez de crear otro.
 */
export function enriquecerAltas(altas: AltaExistente[], importacionId: string, idsCatalogo: Set<string>): AltaExistente[] {
  return altas.map(a => {
    if (a.producto_id || a.importacion_id !== importacionId) return a
    const id = idProductoNuevo(importacionId, a.sku)
    return idsCatalogo.has(id) ? { ...a, producto_id: id } : a
  })
}

/** claveSku → producto_id de cada producto a crear (el existente si se reanuda). */
export function productoIdsPorSku(plan: PlanConfirmacion, importacionId: string): Map<string, string> {
  return new Map(plan.productos.map(p => [claveSku(p.sku), p.productoExistente ?? idProductoNuevo(importacionId, p.sku)]))
}

// ---------------------------------------------------------------------------
// Filas
// ---------------------------------------------------------------------------

export function contadoresConfirmacion(vista: VistaPrevia, plan: PlanConfirmacion, filasRegistradas: number): Record<string, number> {
  const r = plan.resumen
  return {
    ...vista.contadores,
    filas: filasRegistradas,
    elegidas: r.elegidas,
    unidades: r.unidades,
    productos_nuevos: r.productosNuevos,
    pendientes_gomarket: r.productosGomarket,
    // Lo que falta crear afuera: kits y productos de GoMarket (estos ya están en 360)
    altas_pendientes: r.altasPendientes + r.productosGomarket,
    altas_ya_pendientes: r.altasYaPendientes,
    equivalencias: r.equivalencias,
    existentes: r.existentes,
    no_elegidas: r.noElegidas,
  }
}

export function filaCabecera(x: {
  id: string
  proveedorId: string
  perfilId: string | null
  usuario: string | null
  archivoNombre: string | null
  huella: string
  moneda: string
  cotizacion: number | null
  contadores: Record<string, unknown>
}) {
  return {
    id: x.id,
    proveedor_id: x.proveedorId,
    perfil_id: x.perfilId,
    usuario: x.usuario,
    archivo_nombre: x.archivoNombre,
    archivo_huella: x.huella,
    moneda: x.moneda,
    tipo_cambio: x.cotizacion,
    estado: 'previsualizada' as const,
    contadores: x.contadores,
  }
}

/** La fila tal como vino, en las columnas mapeadas (la fila completa no viaja al servidor). */
function original(c: FilaCruda): Record<string, unknown> {
  return {
    codigo: c.codigo, descripcion: c.descripcion, precio: c.precio, marca: c.marca, ean: c.ean, color: c.color,
    alicuota_iva: c.alicuota_iva, categoria_proveedor: c.categoria_proveedor,
  }
}

/**
 * compras_importacion_filas: TODA la lista (5.4 nivel 1), también las filas
 * fusionadas por repetidas y las con error. producto_id solo si es seguro:
 * cruce seguro, cruce confirmado o producto creado ahora.
 */
export function filasImportacion(x: {
  importacionId: string
  proveedorId: string
  crudas: FilaCruda[]
  vista: VistaPrevia
  plan: PlanConfirmacion
  productoIds: Map<string, string>
  /** Paso 3b: filas frenadas aplicadas igual («Aplicar igual este costo») */
  forzadas?: Set<number>
  /** Paso 3b: filas de modelos frenados contra el costo actual → se registran «Con error» */
  frenadas?: Map<number, string>
}) {
  const porFila = new Map(x.vista.filas.map(f => [f.fila, f]))
  const principalDe = new Map<number, number>()
  for (const f of x.vista.filas) for (const o of f.filasFusionadas) principalDe.set(o, f.fila)
  const planPorFila = new Map(x.plan.filas.map(p => [p.fila, p]))

  const out = []
  for (const c of x.crudas) {
    const principal = principalDe.get(c.fila)
    const f = porFila.get(principal ?? c.fila)
    if (!f) continue
    const pf = planPorFila.get(f.fila)
    const productoId =
      pf?.productoId ?? (pf?.accion === 'crear_producto' && pf.sku ? x.productoIds.get(claveSku(pf.sku)) ?? null : null)
    const cl = f.clasificacion
    out.push({
      importacion_id: x.importacionId,
      proveedor_id: x.proveedorId,
      fila_numero: c.fila,
      codigo: f.codigo,
      clave_comparacion: f.clave || null,
      descripcion: f.descripcion || null,
      fila_original: original(c),
      precio_original: f.precio.original,
      moneda: f.precio.moneda,
      incluye_iva: f.precio.incluyeIva,
      alicuota_iva: f.precio.alicuotaIva,
      cotizacion: f.precio.cotizacion,
      costo_pesos: f.precio.costoPesos,
      // Paso 3b: una fila frenada que se aplicó igual con tilde queda como
      // «cambiado» (es la base de la lista siguiente, revisión C1)
      resultado: x.forzadas?.has(f.fila) ? 'cambiado' : x.frenadas?.has(f.fila) ? 'error' : f.estado,
      motivo:
        principal !== undefined
          ? `Repetida de la fila ${principal}`
          : x.forzadas?.has(f.fila)
            ? `Aplicada igual con tilde: ${f.motivos.join('; ')}`
            : x.frenadas?.has(f.fila)
              ? (x.frenadas.get(f.fila) as string)
              : f.motivos.length ? f.motivos.join('; ') : null,
      categoria_proveedor: f.categoriaProveedor,
      clasificacion: cl
        ? { plataforma: cl.plataforma, grupo: cl.grupo, categoria: cl.categoria, categoria_id: cl.categoriaId, confianza: cl.confianza, semaforo: cl.semaforo, origen: cl.origen }
        : null,
      producto_id: productoId,
    })
  }
  return out
}

/**
 * compras_productos: los mismos campos que agregarProducto (lib/actions/compras.ts) + el id determinístico.
 * GoMarket: la forma de planSyncGomarket (codigo = SKU, categoria = nombre de
 * la categoría de GoMarket); cuando el SKU exista allá, el sync lo encuentra
 * por codigo y lo actualiza en vez de duplicarlo.
 */
export function filaProductoNuevo(p: ProductoACrear, id: string) {
  return { id, codigo: p.sku, nombre: p.nombre, categoria: p.categoria, plataforma: p.plataforma, ean: p.ean?.trim() || null }
}

export function filaExtra(p: ProductoACrear, id: string, ahora: string) {
  return { producto_id: id, grupo: p.grupo, confianza: p.confianza, origen: p.origen, clave_modelo: p.claveModelo, updated_at: ahora }
}

/** compras_altas: una por plataforma + SKU, en estado pendiente. producto_id se completa después (productos de GoCelular y GoMarket); los kits quedan sin producto. */
export function filaAlta(
  x: ProductoACrear | AltaACrear,
  ctx: { importacionId: string; proveedorId: string; proveedorNombre: string | null; ahora: string },
) {
  const tipo = 'tipo' in x ? x.tipo : x.plataforma === 'gomarket' ? 'gomarket' : 'producto'
  const colores = x.colores
  const textos = [...new Set(colores.map(c => c.color).filter((c): c is string => !!c))]
  // La pide el endpoint de altas (Pedro, 14/12/2026): sale de la columna Marca de la lista
  const marca = colores.map(c => c.marca?.trim()).find(m => !!m) ?? null
  return {
    plataforma: x.plataforma,
    sku: x.sku,
    importacion_id: ctx.importacionId,
    producto_id: null,
    color: colores.length === 1 ? colores[0].color : null,
    ean: x.ean,
    estado: 'pendiente' as const,
    updated_at: ctx.ahora,
    datos: {
      tipo,
      nombre: x.nombre,
      marca,
      categoria: x.categoria,
      categoria_id: x.categoriaId,
      grupo: x.grupo,
      codigos_proveedor: colores.map(c => c.codigo).filter((c): c is string => !!c),
      descripcion_proveedor: [...new Set(colores.map(c => c.descripcion))].join(' / '),
      colores: colores.map(c => ({ fila: c.fila, color: c.color, codigo: c.codigo, ean: c.ean, precio_original: c.precioOriginal, costo_pesos: c.costoPesos })),
      colores_texto: textos.length ? textos.join(', ') : null,
      costo_pesos: x.costoPesos,
      moneda: x.moneda,
      filas: x.filas,
      proveedor_id: ctx.proveedorId,
      proveedor_nombre: ctx.proveedorNombre,
      importacion_id: ctx.importacionId,
    },
  }
}

// ---------------------------------------------------------------------------
// Paso 3b: costos (flag COMPRAS_IMPORT_APLICAR_COSTOS)
// ---------------------------------------------------------------------------

/** Una fila de historial por importación + modelo: la clave primaria es el candado del reintento. */
export function idHistorialCosto(importacionId: string, productoId: string): string {
  return uuidDe(`historial_costo|${importacionId}|${productoId}`)
}

/** compras_precios con la MISMA forma que setPrecio (lib/actions/compras.ts): upsert por producto_id,proveedor_id y created_at refrescado. */
export function filaPrecioCosto(x: { productoId: string; proveedorId: string; precio: number; plazo: string; ahora: string }) {
  return { producto_id: x.productoId, proveedor_id: x.proveedorId, precio: x.precio, plazo: x.plazo, created_at: x.ahora }
}

export function filaHistorialCosto(x: {
  importacionId: string
  productoId: string
  proveedorId: string
  costoAnterior: number | null
  costoNuevo: number
  porcentaje: number | null
  usuario: string | null
  ahora: string
}) {
  return {
    id: idHistorialCosto(x.importacionId, x.productoId),
    producto_id: x.productoId,
    proveedor_id: x.proveedorId,
    costo_anterior: x.costoAnterior,
    costo_nuevo: x.costoNuevo,
    porcentaje: x.porcentaje,
    importacion_id: x.importacionId,
    origen: 'importador',
    usuario: x.usuario,
    created_at: x.ahora,
  }
}

/** compras_equivalencias: cada cruce confirmado y cada clave de un producto creado (la próxima lista cruza sola). */
export function equivalenciasAEscribir(plan: PlanConfirmacion, productoIds: Map<string, string>, proveedorId: string) {
  const out = new Map<string, { proveedor_id: string; clave_proveedor: string; producto_id: string; sku_color: string | null }>()
  for (const e of plan.equivalencias) {
    out.set(e.clave, { proveedor_id: proveedorId, clave_proveedor: e.clave, producto_id: e.productoId, sku_color: e.skuColor })
  }
  for (const p of plan.productos) {
    const id = productoIds.get(claveSku(p.sku))
    if (!id) continue
    for (const clave of p.claves) if (!out.has(clave)) out.set(clave, { proveedor_id: proveedorId, clave_proveedor: clave, producto_id: id, sku_color: null })
  }
  return [...out.values()]
}
