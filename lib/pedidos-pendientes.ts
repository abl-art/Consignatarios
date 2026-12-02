// Columnas "Pedido" y "En tránsito" de /inventario/stock según el gestor de
// pedidos, para no depender del procesamiento de GOcelular:
//   Pedido      = enviado al proveedor todavía sin informar a GOcelular
//                 (borrador/confirmado NO cuentan: hasta el envío real no hay pedido)
//   En tránsito = informado a GOcelular y sin ingreso al depósito. GOcelular
//                 crea su propio inventario en tránsito al procesar el informe,
//                 pero puede demorar o trabarse (alias pendiente): por fila se
//                 toma el MÁXIMO entre su tránsito y el del gestor, así las
//                 unidades aparecen apenas se informa y no se duplican después.
//                 En ingresos PARCIALES se descuenta lo ya ingresado según el
//                 detalle por producto del sync (caso 139 A07: 138 en local y
//                 1 sin escanear → tránsito 1, no 139).
//
// El mapeo a filas de stock intenta primero por productoCodigo == sku (exacto
// e inmune a renames del producto: el pedido congela el nombre al crearse) y
// cae al nombre normalizado cuando el código no figura — los productoCodigo
// del gestor no siempre coinciden con GOcelular. En el nombre se tolera el
// prefijo de RAM que el gestor incluye y GOcelular no ("Galaxy A17 4/128GB" ≈
// "Galaxy A17 128GB") y el prefijo de categoría que GOcelular antepone y el
// gestor no ("Auriculares Redmi Buds 6 Play" ≈ "Redmi Buds 6 Play").
// Un modelo sin fila de stock genera una fila nueva.

import type { StockWarehouseRow } from './gocelular'
import { categoriaAccesorio } from './categoria-accesorio'
import { normalizarMarca } from './marca'

export interface PedidoGestor {
  id?: string
  estado: 'borrador' | 'confirmado' | 'enviado'
  items: { productoNombre: string; productoCodigo?: string; cantidad: number }[]
  ingresoStockAt?: string
  gocelular?: {
    estado?: string
    enviadoAt?: string
    unidadesIngresadas?: number
    unidadesTotales?: number
    ingresoPorProducto?: { clave: string; tipo: 'device' | 'addon'; ingresadas: number; totales: number }[]
  }
}

export type StockConPedidoRow = StockWarehouseRow & { pedido: number }

function claves(nombre: string): string[] {
  // GOcelular antepone la categoría en algunos productos ("Celular Samsung...",
  // "Auriculares Redmi Buds..."); el gestor no
  const base = nombre.toLowerCase().replace(/^(celular(es)?|auricular(es)?|parlantes?|smart\s?watch(es)?)\s+/, '')
  const sinRam = base.replace(/\b\d+\s*[/+]\s*(?=\d)/g, '')
  // GOcelular suele nombrar el modelo SIN capacidad ("Xiaomi Redmi A5") y el
  // gestor CON ella ("Xiaomi Redmi A5 4+128GB"): la clave sin capacidad va
  // última, como fallback, para no fusionar variantes reales de almacenamiento
  const sinCapacidad = base.replace(/\b\d+\s*[/+]\s*\d+\s*gb?\b/g, '').replace(/\b\d+\s*gb\b/g, '')
  const limpiar = (s: string) => s.replace(/[^a-z0-9]/g, '')
  const vistas = new Set<string>()
  return [limpiar(base), limpiar(sinRam), limpiar(sinCapacidad)].filter((c) => {
    if (!c || vistas.has(c)) return false
    vistas.add(c)
    return true
  })
}

function activo(p: PedidoGestor): boolean {
  // Confirmado NO cuenta: hasta que no se envía al proveedor no hay nada
  // realmente pedido (regla de Emiliano 2/12 — un confirmado sin enviar de
  // 500u A16 inflaba la columna Pedido del inventario)
  return p.estado === 'enviado' && !p.ingresoStockAt
}

// Items de un pedido informado con la cantidad que REALMENTE sigue en tránsito:
// a cada item se le descuenta lo ya ingresado según el detalle por producto del
// sync (devices por nombre GOcelular con la misma tolerancia de claves(); addons
// por sku == productoCodigo). Sin detalle (pedidos viejos), con un solo item se
// descuenta el agregado unidadesIngresadas; con varios no hay forma de atribuir
// y se mantiene la cantidad completa (comportamiento previo).
function itemsEnTransito(p: PedidoGestor): { productoNombre: string; productoCodigo?: string; cantidad: number }[] {
  const items = p.items ?? []
  const detalle = p.gocelular?.ingresoPorProducto
  if (detalle && detalle.length > 0) {
    const entradas = detalle.map((e) => ({ ...e, usadas: 0 }))
    return items.map((it) => {
      let restante = it.cantidad
      const clavesItem = claves(it.productoNombre)
      for (const e of entradas) {
        if (restante <= 0) break
        const matchea =
          e.tipo === 'addon'
            ? !!it.productoCodigo && it.productoCodigo.trim() === e.clave
            : claves(e.clave).some((c) => clavesItem.includes(c))
        if (!matchea) continue
        const disponibles = e.ingresadas - e.usadas
        if (disponibles <= 0) continue
        const usar = Math.min(disponibles, restante)
        e.usadas += usar
        restante -= usar
      }
      return { ...it, cantidad: restante }
    })
  }
  const ingresadas = p.gocelular?.unidadesIngresadas ?? 0
  if (ingresadas > 0 && items.length === 1) {
    return [{ ...items[0], cantidad: Math.max(0, items[0].cantidad - ingresadas) }]
  }
  return items
}

function sumarItems(destino: Map<string, number>, p: PedidoGestor, codigoPorNombre: Map<string, string>) {
  for (const it of p.items ?? []) {
    const nombre = it.productoNombre.trim()
    if (!nombre) continue
    destino.set(nombre, (destino.get(nombre) ?? 0) + it.cantidad)
    const codigo = it.productoCodigo?.trim()
    if (codigo && !codigoPorNombre.has(nombre)) codigoPorNombre.set(nombre, codigo)
  }
}

function filaNueva(nombre: string): StockConPedidoRow {
  return {
    sku: '—',
    nombre,
    whAndreani: 0,
    whGocuotas: 0,
    enTransito: 0,
    enTransitoDesde: null,
    total: 0,
    tipo: categoriaAccesorio('', nombre) === 'otro' ? 'celular' : 'accesorio',
    marca: normalizarMarca(nombre.split(/\s+/)[0] ?? null),
    pedido: 0,
  }
}

export function aplicarPedidos(
  rows: StockWarehouseRow[],
  pedidos: PedidoGestor[],
  opts: { confiarTransitoBase?: boolean } = {},
): StockConPedidoRow[] {
  // cantidades por nombre crudo (para crear filas nuevas con nombre lindo)
  const pedidoPorNombre = new Map<string, number>()
  const transitoPorNombre = new Map<string, number>()
  const transitoDesde = new Map<string, string>()
  const codigoPorNombre = new Map<string, string>()
  for (const p of pedidos.filter(activo)) {
    if (p.gocelular?.estado === 'informado') {
      // Ingresos parciales: en tránsito va solo lo que falta ingresar — lo ya
      // ingresado lo cuenta el stock del depósito (si no, se duplica)
      const restantes = itemsEnTransito(p).filter((it) => it.cantidad > 0)
      sumarItems(transitoPorNombre, { ...p, items: restantes }, codigoPorNombre)
      if (p.gocelular.enviadoAt) {
        for (const it of restantes) {
          const nombre = it.productoNombre.trim()
          const previo = transitoDesde.get(nombre)
          if (!previo || p.gocelular.enviadoAt < previo) transitoDesde.set(nombre, p.gocelular.enviadoAt)
        }
      }
    } else {
      sumarItems(pedidoPorNombre, p, codigoPorNombre)
    }
  }

  // índice de filas por sku y por todas sus claves de nombre
  const porClave = new Map<string, StockConPedidoRow>()
  const porSku = new Map<string, StockConPedidoRow>()
  const resultado: StockConPedidoRow[] = rows.map((r) => ({ ...r, pedido: 0 }))
  for (const r of resultado) {
    if (r.sku && r.sku !== '—' && !porSku.has(r.sku)) porSku.set(r.sku, r)
    for (const c of claves(r.nombre)) if (!porClave.has(c)) porClave.set(c, r)
  }

  const filaPara = (nombre: string): StockConPedidoRow => {
    const codigo = codigoPorNombre.get(nombre)
    const porCodigo = codigo ? porSku.get(codigo) : undefined
    if (porCodigo) return porCodigo
    const match = claves(nombre).map((c) => porClave.get(c)).find(Boolean)
    if (match) return match
    const nueva = filaNueva(nombre)
    resultado.push(nueva)
    for (const c of claves(nombre)) if (!porClave.has(c)) porClave.set(c, nueva)
    return nueva
  }

  for (const [nombre, cantidad] of pedidoPorNombre) {
    filaPara(nombre).pedido += cantidad
  }

  // GOmarket (confiarTransitoBase): el inventario commerce ya trackea el ciclo
  // in_transit→sellable, así que el tránsito de la fila es la fuente de verdad.
  // No lo pisamos con la cantidad del pedido informado — ese pedido nunca se
  // marca ingresado para gomarket (el sync solo mira tablas de GOcelular) y
  // quedaría como tránsito fantasma eterno, doble-contando con commerce
  // (caso Xiaomi Robot Vacuum S40C, oct 2026).
  if (!opts.confiarTransitoBase) {
    for (const [nombre, cantidad] of transitoPorNombre) {
      const fila = filaPara(nombre)
      fila.enTransito = Math.max(fila.enTransito, cantidad)
      if (!fila.enTransitoDesde) fila.enTransitoDesde = transitoDesde.get(nombre) ?? null
    }
  }

  return resultado
}
