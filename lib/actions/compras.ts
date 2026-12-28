'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { SQL_IDS_TODOS } from '@/lib/client-ids'
import { revalidatePath } from 'next/cache'
import { elegirCosto, type CostoProveedor } from '@/lib/lista-precios'
import { normalizarMarca } from '@/lib/marca'
import { listaFacturas, agregarFactura, quitarFactura } from '@/lib/facturas-pedido'
import { requierePermiso } from '@/lib/permisos-server'
import { CUITS_EXTRA } from '@/lib/comprobantes/cuits'
import type { CondicionPago } from '@/lib/comprobantes/plazos'
// procesar/quitar van directo (no como server actions públicas): solo se
// llaman desde acá, después de los controles de cada acción.
import { procesar as procesarComprobante, quitar as quitarComprobante } from '@/lib/comprobantes/aplicar'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ProveedorInput {
  nombre: string
  contacto: string
  whatsapp: string
  email: string
  cuit: string
  direccion: string
  notas: string
  limite_cuenta_corriente?: number | null
  // Días de plazo de pago (ej. [30, 60]); se calcula del texto de plazos al guardar la ficha
  plazo_dias?: number[] | null
}

interface ProductoInput {
  codigo: string
  nombre: string
  categoria: string
  // A qué sistema se informa la compra: 'gocelular' (default) o 'gomarket'
  plataforma?: string
  // EAN real de la caja, opcional: sin él los webhooks mandan el provisorio 299
  ean?: string | null
}

// ---------------------------------------------------------------------------
// CRUD: compras_proveedores
// ---------------------------------------------------------------------------

export async function getProveedores() {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('compras_proveedores')
    .select('*')
    .order('nombre', { ascending: true })
  if (error || !data) return []
  return data
}

export async function agregarProveedor(input: ProveedorInput) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_proveedores').insert({
    nombre: input.nombre,
    contacto: input.contacto,
    whatsapp: input.whatsapp,
    email: input.email,
    cuit: input.cuit,
    direccion: input.direccion,
    notas: input.notas,
    limite_cuenta_corriente: input.limite_cuenta_corriente ?? null,
    // Solo si viene definido: un llamador viejo que no lo manda no pisa el valor con null
    ...(input.plazo_dias !== undefined && { plazo_dias: input.plazo_dias }),
  })
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function editarProveedor(id: string, input: ProveedorInput) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_proveedores').update({
    nombre: input.nombre,
    contacto: input.contacto,
    whatsapp: input.whatsapp,
    email: input.email,
    cuit: input.cuit,
    direccion: input.direccion,
    notas: input.notas,
    limite_cuenta_corriente: input.limite_cuenta_corriente ?? null,
    ...(input.plazo_dias !== undefined && { plazo_dias: input.plazo_dias }),
  }).eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function eliminarProveedor(id: string) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_proveedores').delete().eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// CRUD: compras_productos
// ---------------------------------------------------------------------------

export async function getProductos() {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('compras_productos')
    .select('*')
    .order('nombre', { ascending: true })
  if (error || !data) return []
  return data
}

export async function agregarProducto(input: ProductoInput) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_productos').insert({
    codigo: input.codigo,
    nombre: input.nombre,
    categoria: input.categoria,
    plataforma: input.plataforma === 'gomarket' ? 'gomarket' : 'gocelular',
    ean: input.ean?.trim() || null,
  })
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function editarProducto(id: string, input: ProductoInput) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_productos').update({
    codigo: input.codigo,
    nombre: input.nombre,
    categoria: input.categoria,
    plataforma: input.plataforma === 'gomarket' ? 'gomarket' : 'gocelular',
    ean: input.ean?.trim() || null,
  }).eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function eliminarProducto(id: string) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_productos').delete().eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function toggleOcultoProducto(id: string, oculto: boolean) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_productos').update({ oculto }).eq('id', id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// CRUD: compras_precios
// ---------------------------------------------------------------------------

export async function getPrecios(): Promise<{ id: string; producto_id: string; proveedor_id: string; precio: number; plazo: string; created_at: string | null }[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('compras_precios')
    .select('id, producto_id, proveedor_id, precio, plazo, created_at')
  if (error || !data) return []

  return (data as { id: string; producto_id: string; proveedor_id: string; precio: number; plazo: string; created_at: string | null }[]).map((r) => ({
    ...r,
    precio: Number(r.precio),
  }))
}

export async function setPrecio(producto_id: string, proveedor_id: string, precio: number, plazo: string) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_precios').upsert({
    producto_id,
    proveedor_id,
    precio,
    plazo,
    // Refrescar la fecha en cada carga: "último costo" para la valorización de /inventario
    created_at: new Date().toISOString(),
  }, { onConflict: 'producto_id,proveedor_id' })
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function eliminarPrecio(producto_id: string, proveedor_id: string) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('compras_precios').delete()
    .eq('producto_id', producto_id)
    .eq('proveedor_id', proveedor_id)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Pedidos (stored as JSON in flujo_config with key 'pedido_<id>')
// ---------------------------------------------------------------------------

interface PedidoItem {
  productoId: string
  productoNombre: string
  productoCodigo: string
  proveedorId: string
  proveedorNombre: string
  proveedorWhatsapp: string
  proveedorEmail: string
  precio: number
  plazo: string
  cantidad: number
}

export interface GocelularEstado {
  estado: 'no_enviado' | 'validacion_fallida' | 'error_reintentable' | 'rechazado' | 'informado'
  // Referencia real en GOcelular cuando difiere del id del pedido (ej. una compra que
  // GOcelular ingresó por su cuenta, como NP-1790193408441-SERIALES) — la usa sync-ingresos
  purchaseReference?: string
  purchaseId?: string
  requestId?: string
  enviadoAt?: string
  batches?: { type: string; lines: number; units: number }[]
  pendingAliases?: { lineReference: string; sku: string }[]
  errores?: string[]
  warnings?: string[]
  codigoError?: string
  // Ingreso al stock de Andreani detectado contra la DB de GOcelular (sync-ingresos)
  ingresoDetectadoAt?: string
  unidadesIngresadas?: number
  unidadesTotales?: number
  // Progreso por producto (sync-ingresos): clave = nombre GOcelular del modelo
  // (devices) o sku (addons). Lo usa aplicarPedidos para dejar "en tránsito"
  // solo lo que falta ingresar cuando el ingreso es parcial.
  ingresoPorProducto?: import('@/lib/ingreso-stock').IngresoProducto[]
}

export interface Pedido {
  id: string
  proveedorId: string
  proveedorNombre: string
  proveedorWhatsapp: string
  proveedorEmail: string
  items: PedidoItem[]
  estado: 'borrador' | 'confirmado' | 'enviado'
  categoria?: string
  fecha: string
  enviadoPor?: string
  confirmadoAt?: string
  entregadoAt?: string
  ingresoStockAt?: string
  imeiFile?: string
  // Factura del proveedor (proceso Adm y Finanzas): el archivo vive en el bucket
  // privado 'facturas-pedidos', aca solo la referencia. `factura` es el campo
  // legacy de una sola; desde 20/11/2026 las nuevas van a `facturas` (hasta 6)
  factura?: { path: string; nombre: string; subidaAt: string }
  facturas?: { path: string; nombre: string; subidaAt: string }[]
  // CS = Carga Simple: la factura ya se cargo en el sistema de comprobantes de proveedores
  cargaSimple?: boolean
  cargaSimpleAt?: string
  // Control de Adm: productoId de los items ya cotejados contra la factura.
  // Es solo una marca visual, no condiciona informar ni ningún otro paso.
  cotejados?: string[]
  // andreani_wh2 = segundo depósito de Andreani para productos voluminosos (otro contrato)
  destino?: 'andreani_wh' | 'andreani_wh2' | 'local'   // default andreani_wh si falta (pedidos viejos)
  /** Depósito local (solo GOmarket con destino local). Dato nuestro: NO viaja a GOmarket. */
  depositoLocal?: 'go' | 'genesio'
  // A qué sistema se informa: 'gocelular' (default, pedidos viejos) o 'gomarket'
  plataforma?: 'gocelular' | 'gomarket'
  // Contado o al plazo del proveedor: define la fecha del egreso que sale de la factura.
  // Falta en pedidos viejos: ahí se deduce de los plazos de los items (condicionDePedido)
  condicionPago?: CondicionPago
  gocelular?: GocelularEstado
}

export async function getPedidos(): Promise<Pedido[]> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('key, value').like('key', 'pedido_%')
  if (!data) return []
  // Orden por fecha real, más nuevo primero. `fecha` es texto "D/M/YYYY" y
  // compararlo como string mezcla todo ("5/8" > "19/8"): se usa el timestamp
  // del id (NP-<ms>-...) y la fecha parseada como respaldo.
  const ts = (p: Pedido): number => {
    const m = p.id?.match(/^NP-(\d{10,})/)
    if (m) return Number(m[1])
    const [d, mes, anio] = (p.fecha ?? '').split('/').map(Number)
    return anio ? new Date(anio, (mes || 1) - 1, d || 1).getTime() : 0
  }
  return data.map(r => JSON.parse(r.value) as Pedido).sort((a, b) => ts(b) - ts(a))
}

export async function guardarPedido(pedido: Pedido) {
  const supabase = createAdminClient()
  const { error } = await supabase.from('flujo_config').upsert({
    key: `pedido_${pedido.id}`,
    value: JSON.stringify(pedido),
    updated_at: new Date().toISOString(),
  })
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

export async function actualizarEstadoPedido(pedidoId: string, estado: 'borrador' | 'confirmado' | 'enviado', enviadoPor?: string) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.estado = estado
  if (enviadoPor) pedido.enviadoPor = enviadoPor
  if (estado === 'confirmado') pedido.confirmadoAt = new Date().toISOString()
  return guardarPedido(pedido)
}

// Cambia SOLO la fecha de la nota (lee-modifica-escribe para no pisar el resto
// del pedido: facturas, estado gocelular, timestamps). Formato "D/M/YYYY".
export async function actualizarFechaPedido(pedidoId: string, fecha: string) {
  if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(fecha)) return { error: 'Fecha inválida' }
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.fecha = fecha
  return guardarPedido(pedido)
}

// Cambia SOLO el destino de la nota. Una vez informada a GOcelular/GOmarket ya
// no: la compra existe del otro lado con el destino viejo.
export async function actualizarDestinoPedido(pedidoId: string, destino: string) {
  if (destino !== 'andreani_wh' && destino !== 'andreani_wh2' && destino !== 'local') return { error: 'Destino inválido' }
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  if (pedido.gocelular?.estado === 'informado') return { error: 'El pedido ya fue informado: el destino no se puede cambiar' }
  pedido.destino = destino
  // El depósito local solo tiene sentido con destino local
  if (destino !== 'local') delete pedido.depositoLocal
  return guardarPedido(pedido)
}

// Depósito local (Go o Genesio) de una nota local de GOmarket. Es un dato
// nuestro: GOmarket recibe siempre destination 'local', así que se puede
// corregir aunque la nota ya esté informada.
export async function actualizarDepositoLocalPedido(pedidoId: string, deposito: string) {
  // Las server actions se pueden invocar desde cualquier página: el permiso se valida acá
  try { await requierePermiso('compras', 'gestor', 'operar') } catch { return { error: 'Sin permiso para esta acción' } }
  if (deposito !== 'go' && deposito !== 'genesio') return { error: 'Depósito inválido' }
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  if (pedido.plataforma !== 'gomarket' || pedido.destino !== 'local') {
    return { error: 'El depósito solo se elige en una nota local de GOmarket' }
  }
  pedido.depositoLocal = deposito
  return guardarPedido(pedido)
}

// Cambia la condición de pago de una nota. `plazoItems` pisa el texto de plazo de
// todos sus items (null = dejarlos como están, p. ej. proveedor sin plazo cargado).
export async function actualizarCondicionPago(pedidoId: string, condicion: CondicionPago, plazoItems: string | null) {
  // Las server actions se pueden invocar desde cualquier página: el permiso se valida acá
  try { await requierePermiso('compras', 'gestor', 'operar') } catch { return { error: 'Sin permiso para esta acción' } }
  if (condicion !== 'contado' && condicion !== 'plazo_proveedor') return { error: 'Condición de pago inválida' }
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  if (pedido.estado === 'enviado') return { error: 'El pedido ya fue enviado y no se puede modificar' }
  pedido.condicionPago = condicion
  if (plazoItems) pedido.items = pedido.items.map(i => ({ ...i, plazo: plazoItems }))
  return guardarPedido(pedido)
}

export async function modificarItemsPedido(pedidoId: string, items: Pedido['items']) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  // Ya informado = la compra y su ASN existen del lado de GOcelular/Andreani, que no
  // se enteran de un cambio local: quedarían unidades en tránsito que nunca llegan.
  if (pedido.gocelular?.estado === 'informado') {
    return { error: 'El pedido ya fue informado y no se puede modificar' }
  }
  // Un item cuya cantidad cambió hay que volver a cotejarlo contra la factura
  const antes = new Map(pedido.items.map(i => [i.productoId, i.cantidad]))
  pedido.items = items.filter(i => i.cantidad > 0)
  if (pedido.cotejados) {
    const iguales = new Set(pedido.items.filter(i => antes.get(i.productoId) === i.cantidad).map(i => i.productoId))
    pedido.cotejados = pedido.cotejados.filter(k => iguales.has(k))
  }
  return guardarPedido(pedido)
}

export async function marcarEntregado(pedidoId: string) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.entregadoAt = new Date().toISOString()
  return guardarPedido(pedido)
}

export async function marcarIngresoStock(pedidoId: string) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.ingresoStockAt = new Date().toISOString()
  return guardarPedido(pedido)
}

export async function subirImeiPedido(pedidoId: string, imeiData: string) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.imeiFile = imeiData
  const res = await guardarPedido(pedido)
  if ('error' in res && res.error) return res

  // Disparo automatico del webhook de compras (la subida nunca se bloquea por esto)
  if (pedido.gocelular?.estado !== 'informado') {
    const { informarCompraGocelular } = await import('@/lib/actions/purchase-webhook')
    await informarCompraGocelular(pedidoId).catch((e) => console.error('Error informando compra a GOcelular:', e))
  }
  return res
}

// Sube UNA factura más del proveedor al bucket privado 'facturas-pedidos' y la
// agrega a la lista del pedido (hasta MAX_FACTURAS_PEDIDO; los pedidos viejos
// con `factura` única se migran a la lista al agregar).
export async function subirFacturaPedido(pedidoId: string, formData: FormData) {
  // Las server actions se pueden invocar desde cualquier página: el permiso se valida acá
  try { await requierePermiso('compras', 'gestor', 'operar') } catch { return { error: 'Sin permiso para esta acción' } }
  const file = formData.get('factura') as File | null
  if (!file) return { error: 'Falta el archivo' }
  if (file.size > 4 * 1024 * 1024) return { error: 'El archivo supera los 4MB' }

  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido

  const lista = listaFacturas(pedido)
  const nombre = file.name.replace(/[^\w.\-]+/g, '_')
  const nueva = { path: `pedido_${pedidoId}/${Date.now()}_${nombre}`, nombre: file.name, subidaAt: new Date().toISOString() }
  const agregado = agregarFactura(lista, nueva)
  if ('error' in agregado) return agregado

  const bytes = Buffer.from(await file.arrayBuffer())
  const { error: errUpload } = await supabase.storage
    .from('facturas-pedidos')
    .upload(nueva.path, bytes, { contentType: file.type || 'application/octet-stream' })
  if (errUpload) return { error: `Storage: ${errUpload.message}` }

  pedido.facturas = agregado.ok
  pedido.factura = agregado.ok[0] // espejo legacy, por si algo viejo lo lee
  const res = await guardarPedido(pedido)
  if ('error' in res && res.error) return res
  // Lee la factura y carga su egreso en el flujo. Nunca hace fallar la subida:
  // ante cualquier problema el comprobante queda en error_lectura para revisar.
  try {
    await procesarComprobante(supabase, pedidoId, nueva.path)
    revalidatePath('/finanzas')
  } catch (e) {
    console.error('[compras] procesando el comprobante subido', nueva.path, e instanceof Error ? e.message : e)
  }
  return res
}

// Borra una factura puntual del pedido (referencia + archivo del bucket)
export async function eliminarFacturaPedido(pedidoId: string, path: string) {
  // Las server actions se pueden invocar desde cualquier página: el permiso se valida acá
  try { await requierePermiso('compras', 'gestor', 'operar') } catch { return { error: 'Sin permiso para esta acción' } }
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido

  const lista = listaFacturas(pedido)
  if (!lista.some(f => f.path === path)) return { error: 'Esa factura no está en el pedido' }
  // Primero el comprobante leído y sus egresos del flujo: si falla, la factura
  // sigue en el pedido y se puede reintentar (un egreso de una factura que ya
  // no está es justo lo que no puede quedar).
  try {
    await quitarComprobante(supabase, path)
  } catch (e) {
    console.error('[compras] quitando el comprobante', path, e instanceof Error ? e.message : e)
    return { error: 'No se pudo quitar el egreso de esta factura del flujo de fondos. Probá de nuevo.' }
  }
  revalidatePath('/finanzas')
  const quedan = quitarFactura(lista, path)
  pedido.facturas = quedan
  pedido.factura = quedan[0]
  const res = await guardarPedido(pedido)
  if ('error' in res && res.error) return res
  await supabase.storage.from('facturas-pedidos').remove([path])
  return res
}

// URL firmada (1h) para ver/descargar una factura del pedido. Sin `path` abre
// la primera (compatibilidad con el flujo viejo de factura única).
export async function getFacturaPedidoUrl(pedidoId: string, path?: string) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  const lista = listaFacturas(pedido)
  const factura = path ? lista.find(f => f.path === path) : lista[0]
  if (!factura) return { error: 'El pedido no tiene esa factura cargada' }
  const { data: signed, error } = await supabase.storage
    .from('facturas-pedidos')
    .createSignedUrl(factura.path, 3600)
  if (error || !signed) return { error: error?.message ?? 'No se pudo generar el link' }
  return { ok: true as const, url: signed.signedUrl, nombre: factura.nombre }
}

// CS = Carga Simple (sistema de carga de comprobantes de proveedores).
// Es un tilde de proceso: se puede marcar y desmarcar.
export async function setCargaSimple(pedidoId: string, valor: boolean) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  pedido.cargaSimple = valor
  pedido.cargaSimpleAt = valor ? new Date().toISOString() : undefined
  return guardarPedido(pedido)
}

// Tilde de control por item: lo facturado coincide con lo pedido. Es una ayuda
// para pedidos con muchos SKU; no bloquea nada y vale también ya informado.
export async function setItemCotejado(pedidoId: string, productoId: string, valor: boolean) {
  const supabase = createAdminClient()
  const { data } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).single()
  if (!data) return { error: 'Pedido no encontrado' }
  const pedido = JSON.parse(data.value) as Pedido
  const resto = (pedido.cotejados ?? []).filter(k => k !== productoId)
  pedido.cotejados = valor ? [...resto, productoId] : resto
  return guardarPedido(pedido)
}

export async function eliminarPedido(pedidoId: string) {
  const supabase = createAdminClient()
  // Mismo motivo que en modificarItemsPedido: borrarlo acá no anula la compra ni la ASN
  const { data, error: selectError } = await supabase.from('flujo_config').select('value').eq('key', `pedido_${pedidoId}`).maybeSingle()
  if (selectError) return { error: selectError.message }
  if (data && (JSON.parse(data.value) as Pedido).gocelular?.estado === 'informado') {
    return { error: 'El pedido ya fue informado y no se puede cancelar desde acá' }
  }
  const { error } = await supabase.from('flujo_config').delete().eq('key', `pedido_${pedidoId}`)
  if (error) return { error: error.message }
  revalidatePath('/compras')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Inventario por categoría (sumando items de pedidos recibidos)
// ---------------------------------------------------------------------------

export interface InventarioCategoria {
  modelo: string
  compras: number
  ventas: number
  disponible: number
  stockCelulares: number
  precioUnitario: number
  valuacion: number
  proveedor: string
  fechaRecepcion: string
}

/** Extrae clave de matching: marca-modelo-storage. Ej: "motorola-g06-128", "xiaomi-note14pro-256" */
function modelMatchKey(name: string): string {
  const lower = name.toLowerCase()
  const brand = lower.includes('samsung') ? 'samsung'
    : (lower.includes('motorola') || lower.includes('moto')) ? 'motorola'
    : (lower.includes('xiaomi') || lower.includes('redmi')) ? 'xiaomi'
    : 'other'
  let model = ''
  const noteMatch = lower.match(/note\s*(\d+)\s*(pro)?/i)
  if (noteMatch) {
    model = `note${noteMatch[1]}${noteMatch[2] || ''}`
  } else {
    const letterNumMatch = lower.match(/[gaets]\d{2,3}/i)
    if (letterNumMatch) {
      model = letterNumMatch[0].toLowerCase()
    } else {
      const cMatch = lower.match(/(\d{2,3}c)/i)
      if (cMatch) model = cMatch[1].toLowerCase()
    }
  }
  const allNumbers = [...lower.matchAll(/(\d+)/g)].map(m => Number(m[1])).filter(n => n >= 32 && n <= 1024)
  const storage = allNumbers.length > 0 ? Math.max(...allNumbers).toString() : ''
  return `${brand}-${model}-${storage}`
}

export async function getInventarioByCategoria(
  categoria: string,
  modelosOcultos: string[] = [],
): Promise<InventarioCategoria[]> {
  const pedidos = await getPedidos()

  const items: { modelo: string; cantidad: number; precio: number; proveedor: string; fechaRecepcion: string }[] = []
  let fechaMasAntigua: string | null = null

  for (const p of pedidos) {
    if (!p.entregadoAt) continue
    if (p.categoria !== categoria) continue

    if (!fechaMasAntigua || p.entregadoAt < fechaMasAntigua) {
      fechaMasAntigua = p.entregadoAt
    }

    for (const item of p.items) {
      items.push({
        modelo: item.productoNombre,
        cantidad: item.cantidad,
        precio: item.precio,
        proveedor: p.proveedorNombre,
        fechaRecepcion: p.entregadoAt,
      })
    }
  }

  // Agrupar compras por modelo
  const grouped = new Map<string, { modelo: string; compras: number; precio: number; valuacion: number; proveedor: string; fechaRecepcion: string }>()
  for (const item of items) {
    const key = item.modelo
    const existing = grouped.get(key)
    if (existing) {
      existing.compras += item.cantidad
      existing.valuacion += item.precio * item.cantidad
      existing.precio = Math.round(existing.valuacion / existing.compras)
    } else {
      grouped.set(key, {
        modelo: item.modelo,
        compras: item.cantidad,
        precio: item.precio,
        valuacion: item.precio * item.cantidad,
        proveedor: item.proveedor,
        fechaRecepcion: item.fechaRecepcion,
      })
    }
  }

  // Obtener ventas, stock de celulares y catálogo activo en paralelo
  const [ventasPorModelo, stockCelulares, catalogoActivo] = await Promise.all([
    fechaMasAntigua ? fetchVentasPorModeloDesde(fechaMasAntigua) : Promise.resolve({}),
    fetchStockCelularesPorModelo(),
    fetchModelosActivos(),
  ])

  // Registrar qué matchKeys ya están en el mapa de compras
  const keysConCompras = new Set<string>()
  for (const g of grouped.values()) {
    keysConCompras.add(modelMatchKey(g.modelo))
  }

  // Agregar modelos activos del catálogo que no tengan compras aún
  for (const cat of catalogoActivo) {
    const key = modelMatchKey(cat.name)
    if (!keysConCompras.has(key)) {
      keysConCompras.add(key)
      grouped.set(cat.name, {
        modelo: cat.name,
        compras: 0,
        precio: 0,
        valuacion: 0,
        proveedor: '',
        fechaRecepcion: '',
      })
    }
  }

  // Matchear ventas y stock con modelos
  const result: InventarioCategoria[] = []
  for (const g of grouped.values()) {
    const matchKey = modelMatchKey(g.modelo)
    let ventas = 0
    for (const [ventaModelo, qty] of Object.entries(ventasPorModelo)) {
      if (modelMatchKey(ventaModelo) === matchKey) {
        ventas += Number(qty)
      }
    }
    let stock = 0
    for (const [stockModelo, qty] of Object.entries(stockCelulares)) {
      if (modelMatchKey(stockModelo) === matchKey) {
        stock += Number(qty)
      }
    }
    const disponible = g.compras - ventas
    result.push({
      modelo: g.modelo,
      compras: g.compras,
      ventas,
      disponible,
      stockCelulares: stock,
      precioUnitario: g.precio,
      valuacion: disponible * g.precio,
      proveedor: g.proveedor,
      fechaRecepcion: g.fechaRecepcion,
    })
  }

  const ocultos = new Set(modelosOcultos.map(m => m.toLowerCase()))
  const filtered = ocultos.size > 0
    ? result.filter(r => !ocultos.has(r.modelo.toLowerCase()))
    : result

  return filtered.sort((a, b) => b.compras - a.compras)
}

async function fetchModelosActivos(): Promise<{ name: string; model_code: string }[]> {
  const { getPool } = await import('@/lib/db-pool')
  const pool = getPool()
  if (!pool) return []

  const client = await pool.connect()
  try {
    const res = await client.query<{ name: string; model_code: string }>(
      `SELECT name, model_code FROM device_models WHERE active = true ORDER BY brand, name`
    )
    return res.rows
  } finally {
    client.release()
  }
}

async function fetchVentasPorModeloDesde(desde: string): Promise<Record<string, number>> {
  const { getPool } = await import('@/lib/db-pool')
  const pool = getPool()
  if (!pool) return {}

  const client = await pool.connect()
  try {
    const res = await client.query<{ modelo: string; ventas: string }>(
      `SELECT COALESCE(so.product_name, 'Desconocido') AS modelo, COUNT(*)::text AS ventas
       FROM gocuotas_orders o
       LEFT JOIN store_orders so ON so.id::text = o.store_order_id
       WHERE o.order_delivered_at IS NOT NULL
         AND o.order_discarded_at IS NULL
         AND o.client_id::text IN (${SQL_IDS_TODOS})
         AND o.order_delivered_at >= $1::date
       GROUP BY 1`,
      [desde.slice(0, 10)]
    )
    const result: Record<string, number> = {}
    for (const r of res.rows) {
      result[r.modelo] = Number(r.ventas)
    }
    return result
  } finally {
    client.release()
  }
}

async function fetchStockCelularesPorModelo(): Promise<Record<string, number>> {
  const { getPool } = await import('@/lib/db-pool')
  const pool = getPool()
  if (!pool) return {}

  const client = await pool.connect()
  try {
    const [dispRes, pendRes] = await Promise.all([
      // Disponibles por modelo
      client.query<{ modelo: string; qty: string }>(
        `SELECT COALESCE(dm.name, ii.model_code) AS modelo, COUNT(*)::text AS qty
         FROM inventory_items ii
         LEFT JOIN device_models dm ON dm.model_code = ii.model_code
         WHERE ii.status = 'available'
         GROUP BY 1`
      ),
      // Pendientes de asignar por product_name
      client.query<{ modelo: string; pendientes: string }>(
        `SELECT so.product_name AS modelo, COUNT(*)::text AS pendientes
         FROM store_orders so
         JOIN gocuotas_orders go ON go.order_id = so.gocuotas_order_id
         WHERE go.order_status = 'approved'
           AND go.order_discarded_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.order_id = go.order_id)
         GROUP BY 1`
      ),
    ])

    // Agrupar por matchKey: disponibles - pendientes
    const byKey = new Map<string, { name: string; qty: number }>()

    for (const r of dispRes.rows) {
      const key = modelMatchKey(r.modelo)
      const existing = byKey.get(key)
      if (existing) {
        existing.qty += Number(r.qty)
      } else {
        byKey.set(key, { name: r.modelo, qty: Number(r.qty) })
      }
    }

    for (const r of pendRes.rows) {
      const key = modelMatchKey(r.modelo)
      const existing = byKey.get(key)
      if (existing) {
        existing.qty -= Number(r.pendientes)
      } else {
        byKey.set(key, { name: r.modelo, qty: -Number(r.pendientes) })
      }
    }

    const result: Record<string, number> = {}
    for (const { name, qty } of byKey.values()) {
      result[name] = qty
    }
    return result
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Mejor precio disponible por producto (menor precio entre todos los proveedores)
// ---------------------------------------------------------------------------

// Normaliza nombres de producto para matching flexible
// "Motorola Motorola Moto G06 64gb" -> "motorola moto g06 64gb"
// "Samsung Celular Samsung Galaxy A07 4/64 GB" -> "samsung galaxy a07 4/64 gb"
function normalizarNombreProducto(nombre: string): string {
  let n = nombre.toLowerCase().trim()
  // Quitar prefijo "celular"
  n = n.replace(/\bcelular\b/g, '')
  // Quitar duplicación de marca al inicio
  n = n.replace(/^(motorola|samsung|xiaomi|apple|honor|nubia)\s+\1/i, '$1')
  // Normalizar espacios
  n = n.replace(/\s+/g, ' ').trim()
  return n
}

export async function getMejorPrecio(): Promise<Record<string, number>> {
  const supabase = createAdminClient()
  const { data: precios } = await supabase
    .from('compras_precios')
    .select('producto_id, precio')
  if (!precios) return {}

  // Agrupar por producto, quedarse con el menor precio
  const mejorPorProducto: Record<string, number> = {}
  for (const p of precios) {
    const precio = Number(p.precio)
    if (!mejorPorProducto[p.producto_id] || precio < mejorPorProducto[p.producto_id]) {
      mejorPorProducto[p.producto_id] = precio
    }
  }

  const prodIds = Object.keys(mejorPorProducto)
  if (prodIds.length === 0) return {}

  const { data: prods } = await supabase
    .from('compras_productos')
    .select('id, nombre')
    .in('id', prodIds)
  if (!prods) return {}

  const result: Record<string, number> = {}
  for (const prod of prods) {
    const nombre = normalizarNombreProducto(prod.nombre)
    result[nombre] = mejorPorProducto[prod.id]
  }
  return result
}

export interface UltimoCosto {
  categoria: string
  nombre: string // nombre normalizado del producto
  precio: number
}

/**
 * Costo de reposición por producto para /inventario: misma regla que la
 * Lista de Precios (elegirCosto): el proveedor preferido de cada marca
 * (Mirgor→Samsung, Newsan→Motorola, Solnik→Xiaomi, R.Fueguina→Nubia) aunque
 * no sea el más barato; sin precio ahí (o marca sin regla, ej. accesorios),
 * el más barato del resto. De cada proveedor se toma su última actualización.
 */
export async function getUltimosCostos(): Promise<UltimoCosto[]> {
  const supabase = createAdminClient()
  const [{ data: precios }, { data: provs }] = await Promise.all([
    supabase
      .from('compras_precios')
      .select('producto_id, proveedor_id, precio, created_at')
      .order('created_at', { ascending: false }),
    supabase.from('compras_proveedores').select('id, nombre'),
  ])
  if (!precios || precios.length === 0) return []

  const nombreProveedor = new Map<string, string>((provs ?? []).map(p => [p.id as string, p.nombre as string]))

  // Última actualización por (producto, proveedor) — vienen ordenados desc,
  // así en empate de precio el fallback elige al actualizado más recientemente
  const vistos = new Set<string>()
  const costosPorProducto: Record<string, CostoProveedor[]> = {}
  for (const p of precios) {
    const key = `${p.producto_id}|${p.proveedor_id}`
    if (vistos.has(key)) continue
    vistos.add(key)
    const proveedor = nombreProveedor.get(p.proveedor_id as string)
    if (!proveedor) continue
    ;(costosPorProducto[p.producto_id as string] ??= []).push({ proveedor, precio: Number(p.precio) })
  }

  const { data: prods } = await supabase
    .from('compras_productos')
    .select('id, nombre, categoria')
    .in('id', Object.keys(costosPorProducto))
  if (!prods) return []

  return prods.flatMap(prod => {
    const marca = normalizarMarca((prod.nombre as string).split(/\s+/)[0] ?? null) ?? '—'
    const eleccion = elegirCosto(marca, costosPorProducto[prod.id as string] ?? [])
    if (!eleccion) return []
    return [{
      categoria: prod.categoria as string,
      nombre: normalizarNombreProducto(prod.nombre),
      precio: eleccion.costo.precio,
    }]
  })
}

// ---------------------------------------------------------------------------
// Cheques & Líneas disponibles
// ---------------------------------------------------------------------------

// Razones sociales extra de un mismo proveedor: CUITS_EXTRA (lib/comprobantes/cuits.ts).

export async function getLineasDisponibles() {
  const supabase = createAdminClient()

  const { data: proveedores } = await supabase
    .from('compras_proveedores')
    .select('id, nombre, cuit, limite_cuenta_corriente')
    .not('limite_cuenta_corriente', 'is', null)
    .order('nombre')

  if (!proveedores || proveedores.length === 0) return []

  const hoy = new Date().toISOString().slice(0, 10)

  const cuits = proveedores.flatMap(p => (p.cuit ? [p.cuit, ...(CUITS_EXTRA[p.cuit] ?? [])] : []))
  const { data: cheques } = await supabase
    .from('cheques_proveedor')
    .select('cuit, importe, fecha_pago')
    .in('cuit', cuits)
    .gte('fecha_pago', hoy)
    .order('fecha_pago')

  const chequesByCuit: Record<string, { importe: number; fecha_pago: string }[]> = {}
  for (const ch of cheques || []) {
    if (!chequesByCuit[ch.cuit]) chequesByCuit[ch.cuit] = []
    chequesByCuit[ch.cuit].push({ importe: ch.importe, fecha_pago: ch.fecha_pago })
  }

  return proveedores.map(p => {
    const chequesProveedor = [p.cuit, ...(CUITS_EXTRA[p.cuit] ?? [])]
      .flatMap(c => chequesByCuit[c] || [])
      .sort((a, b) => a.fecha_pago.localeCompare(b.fecha_pago))
    const totalPendiente = chequesProveedor.reduce((s, c) => s + c.importe, 0)
    const limite = p.limite_cuenta_corriente || 0
    const disponible = limite - totalPendiente

    return {
      id: p.id,
      nombre: p.nombre,
      cuit: p.cuit,
      limite,
      totalPendiente,
      disponible,
      cheques: chequesProveedor,
    }
  })
}

export async function getLastSyncCheques(): Promise<string | null> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from('flujo_config')
    .select('value')
    .eq('key', 'cheques_last_sync')
    .single()
  return data?.value ?? null
}

export async function triggerSyncCheques() {
  const baseUrl = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'http://localhost:3000'
  const res = await fetch(`${baseUrl}/api/cron/sync-cheques`, {
    headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` },
  })
  if (!res.ok) throw new Error('Sync failed')
  revalidatePath('/compras')
  return res.json()
}
