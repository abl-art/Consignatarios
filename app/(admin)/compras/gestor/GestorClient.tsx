'use client'

import React, { useState, useMemo, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { formatearMoneda } from '@/lib/utils'
import { guardarPedido, actualizarEstadoPedido, actualizarFechaPedido,
  actualizarDestinoPedido, actualizarDepositoLocalPedido, eliminarPedido, marcarEntregado, marcarIngresoStock, subirImeiPedido, modificarItemsPedido, actualizarCondicionPago, subirFacturaPedido, eliminarFacturaPedido, getFacturaPedidoUrl, setCargaSimple, setItemCotejado } from '@/lib/actions/compras'
import { fechaAIso, isoAFecha, filtrarNotas } from '@/lib/notas-pedido-filtros'
import { depositoLocalDe, skusEnOtroDeposito, type NotaCompra } from '@/lib/despachos-locales'
import DepositoLocalSelect from './DepositoLocalSelect'
import CondicionPagoSelect from './CondicionPagoSelect'
import { condicionDePedido, textoDePlazo, type CondicionPago } from '@/lib/comprobantes/plazos'
import { textoEstado } from '@/lib/comprobantes/vista'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'
import { enviarPedidoEmail } from '@/lib/actions/enviar-email'
import { ingresoSinRespaldo } from '@/lib/ingreso-stock'
import { proveedorVendeProducto, MARCAS_CELULARES } from '@/lib/compras-modelos-filtros'

interface Proveedor {
  id: string
  nombre: string
  whatsapp: string
  email: string
  direccion: string
  notas: string
  // Plazo en días del proveedor; puede faltar (columna nueva o proveedor sin plazo cargado)
  plazo_dias?: number[] | null
}

interface Producto {
  id: string
  codigo: string
  nombre: string
  categoria: string
  plataforma?: string // 'gocelular' (default) | 'gomarket'
  oculto?: boolean
}

type Destino = 'andreani_wh' | 'andreani_wh2' | 'local'
type Plataforma = 'gocelular' | 'gomarket'

type DepositoLocal = 'go' | 'genesio'

const DESTINO_LABEL: Record<Destino, string> = {
  andreani_wh: 'Warehouse Andreani',
  andreani_wh2: 'Warehouse Andreani 2',
  local: 'Local',
}

interface Precio {
  id: string
  producto_id: string
  proveedor_id: string
  precio: number
  plazo: string
}

interface CartItem {
  id: string
  producto: Producto
  proveedor: Proveedor
  precio: number
  plazo: string
  cantidad: number
}

interface NotaPedido {
  id: string
  proveedor: Proveedor
  items: CartItem[]
  estado: 'borrador' | 'confirmado' | 'enviado'
  categoria?: string
  fecha: string
  destino?: Destino
  plataforma?: Plataforma
  depositoLocal?: DepositoLocal
  condicionPago?: CondicionPago
}

type Tab = 'catalogo' | 'pedido' | 'notas' | 'confirmados'

interface PedidoGuardado {
  id: string
  proveedorId: string
  proveedorNombre: string
  proveedorWhatsapp: string
  proveedorEmail: string
  items: { productoId: string; productoNombre: string; productoCodigo: string; proveedorId: string; proveedorNombre: string; proveedorWhatsapp: string; proveedorEmail: string; precio: number; plazo: string; cantidad: number }[]
  estado: 'borrador' | 'confirmado' | 'enviado'
  categoria?: string
  fecha: string
  enviadoPor?: string
  confirmadoAt?: string
  entregadoAt?: string
  ingresoStockAt?: string
  imeiFile?: string
  factura?: { path: string; nombre: string; subidaAt: string }
  facturas?: { path: string; nombre: string; subidaAt: string }[]
  cargaSimple?: boolean
  cargaSimpleAt?: string
  cotejados?: string[]
  destino?: Destino
  plataforma?: Plataforma
  depositoLocal?: DepositoLocal
  condicionPago?: CondicionPago
  gocelular?: {
    estado: 'no_enviado' | 'validacion_fallida' | 'error_reintentable' | 'rechazado' | 'informado'
    purchaseId?: string
    requestId?: string
    enviadoAt?: string
    batches?: { type: string; lines: number; units: number }[]
    pendingAliases?: { lineReference: string; sku: string }[]
    errores?: string[]
    warnings?: string[]
    codigoError?: string
    ingresoDetectadoAt?: string
    unidadesIngresadas?: number
    unidadesTotales?: number
  }
}

// Texto de plazo que llevan los items de una nota según su condición de pago:
// 'Contado', o el plazo del proveedor (si no lo tiene cargado, lo que ya tenían)
function plazoDeCondicion(c: CondicionPago, plazoDias: number[] | null | undefined, actual: string): string {
  if (c === 'contado') return 'Contado'
  return plazoDias && plazoDias.length > 0 ? textoDePlazo(plazoDias) : actual
}

export default function GestorClient({
  productos,
  proveedores,
  precios,
  pedidosGuardados,
  comprobantes = [],
  forecastApiUrl,
  forecastEvents,
  forecastDias,
  tabInicial = 'catalogo',
}: {
  productos: Producto[]
  proveedores: Proveedor[]
  precios: Precio[]
  pedidosGuardados: PedidoGuardado[]
  /** Comprobantes leídos de las facturas (estado del egreso por factura) */
  comprobantes?: ComprobanteVista[]
  forecastApiUrl: string
  forecastEvents: Record<string, number>
  forecastDias: number
  /** Pestaña con la que abre (Importar lista enlaza a ?tab=notas) */
  tabInicial?: 'catalogo' | 'notas'
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>(tabInicial)
  const [busqueda, setBusqueda] = useState('')
  const [filtroCategoria, setFiltroCategoria] = useState('Celulares')
  const [filtroMarca, setFiltroMarca] = useState('')
  const [cart, setCart] = useState<CartItem[]>([])
  const [mostrarInactivos, setMostrarInactivos] = useState(false)
  const [notas, setNotas] = useState<NotaPedido[]>(() =>
    pedidosGuardados.filter(p => p.estado === 'borrador' || p.estado === 'confirmado').map(p => ({
      id: p.id,
      proveedor: { id: p.proveedorId, nombre: p.proveedorNombre, whatsapp: p.proveedorWhatsapp, email: p.proveedorEmail, direccion: '', notas: '' },
      items: p.items.map(i => ({
        id: `${i.productoId}-${i.proveedorId}`,
        producto: { id: i.productoId, codigo: i.productoCodigo, nombre: i.productoNombre, categoria: '' },
        proveedor: { id: i.proveedorId, nombre: i.proveedorNombre, whatsapp: i.proveedorWhatsapp, email: i.proveedorEmail, direccion: '', notas: '' },
        precio: i.precio,
        plazo: i.plazo,
        cantidad: i.cantidad,
      })),
      estado: p.estado,
      fecha: p.fecha,
      destino: p.destino,
      plataforma: p.plataforma,
      depositoLocal: p.depositoLocal,
      condicionPago: p.condicionPago,
    }))
  )
  // Depósito local cambiado en esta sesión en un pedido ya enviado
  const [depositosEnviados, setDepositosEnviados] = useState<Record<string, DepositoLocal>>({})
  const [destinoSeleccionado, setDestinoSeleccionado] = useState<Destino>('andreani_wh')
  // Condición de pago elegida por nota del carrito (clave proveedor|plataforma); sin elegir sale de los plazos de sus items
  const [condicionesCart, setCondicionesCart] = useState<Record<string, CondicionPago>>({})
  // cantidadesPorProv: { "prodId-provId": number }
  const [cantidadesPorProv, setCantidadesPorProv] = useState<Record<string, number>>({})

  // Forecast data: { "Motorola Moto G06 64GB": 258, ... }
  const [forecastByModel, setForecastByModel] = useState<Record<string, number>>({})
  const [forecastLoading, setForecastLoading] = useState(true)

  useEffect(() => {
    fetch(`${forecastApiUrl}/forecast/compras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: forecastEvents, days: forecastDias }),
    })
      .then(res => res.json())
      .then((data: { modelo: string; forecast: number }[]) => {
        if (Array.isArray(data)) {
          const map: Record<string, number> = {}
          data.forEach(d => { map[d.modelo] = d.forecast })
          setForecastByModel(map)
        }
        setForecastLoading(false)
      })
      .catch(() => setForecastLoading(false))
  }, [forecastApiUrl, forecastEvents, forecastDias])

  // Normalize name for matching: remove RAM prefix (4/, 8/), extra spaces, case
  function normalizeName(name: string): string {
    return name.toLowerCase().replace(/\d+\//g, '').replace(/\s+/g, ' ').trim()
  }

  // Match forecast to product by name similarity
  function getForecastForProduct(prodName: string): number {
    // Direct match
    if (forecastByModel[prodName]) return forecastByModel[prodName]
    // Normalized match
    const norm = normalizeName(prodName)
    for (const [model, qty] of Object.entries(forecastByModel)) {
      if (normalizeName(model) === norm) return qty
    }
    // Partial match - check if key parts match
    for (const [model, qty] of Object.entries(forecastByModel)) {
      const normModel = normalizeName(model)
      if (norm.includes(normModel) || normModel.includes(norm)) return qty
    }
    return 0
  }

  // Send modal
  const [sendModal, setSendModal] = useState<{ nota: NotaPedido } | null>(null)
  const [filtroNotasProveedor, setFiltroNotasProveedor] = useState('')
  const [filtroNotasDesde, setFiltroNotasDesde] = useState('')
  const [filtroNotasHasta, setFiltroNotasHasta] = useState('')
  const [emailEnviando, setEmailEnviando] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)

  const categoriasUsadas = Array.from(new Set([...productos.map((p) => p.categoria), 'Kits de Seguridad']))

  // Categoria por producto (para determinar si un pedido tiene celulares o solo addons).
  // Mismo default que el server (informarCompraGocelular): sin categoria conocida => 'Celulares'.
  const categoriaPorProducto = useMemo(() => {
    const map = new Map<string, string>()
    productos.forEach((p) => map.set(p.id, p.categoria))
    return map
  }, [productos])

  // Plataforma por producto (mismo default que el server: sin dato => 'gocelular')
  const plataformaPorProducto = useMemo(() => {
    const map = new Map<string, Plataforma>()
    productos.forEach((p) => map.set(p.id, p.plataforma === 'gomarket' ? 'gomarket' : 'gocelular'))
    return map
  }, [productos])

  const plataformaDeProducto = (productoId: string): Plataforma =>
    plataformaPorProducto.get(productoId) ?? 'gocelular'

  // Plataforma de un pedido guardado: el campo persistido o, para pedidos
  // anteriores al campo, derivada de sus productos
  const plataformaDePedidoGuardado = (p: PedidoGuardado): Plataforma =>
    p.plataforma ?? (p.items.length > 0 && p.items.every(i => plataformaDeProducto(i.productoId) === 'gomarket') ? 'gomarket' : 'gocelular')

  const filtrados = useMemo(() => {
    let result = productos
    // Kits de Seguridad: solo los sincronizados desde GOcelular (SKU KS-*)
    if (filtroCategoria) {
      result = result.filter((p) => p.categoria === filtroCategoria)
    }
    if (filtroMarca && filtroCategoria === 'Celulares') {
      result = result.filter((p) => p.nombre.toLowerCase().includes(filtroMarca.toLowerCase()))
    }
    if (busqueda) {
      const q = busqueda.toLowerCase()
      result = result.filter(
        (p) => p.nombre.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q)
      )
    }
    if (!mostrarInactivos) {
      result = result.filter((p) => !p.oculto)
    }
    return result
  }, [productos, filtroCategoria, filtroMarca, busqueda, mostrarInactivos])

  // Columnas = solo proveedores que venden al menos uno de los productos
  // visibles (por categoría + marca, misma lógica que Modelos y Precios): no
  // tiene sentido ofrecer un proveedor al que no le podés pedir estos productos.
  const proveedoresFiltrados = useMemo(() => {
    return proveedores.filter((prov) => filtrados.some((prod) => proveedorVendeProducto(prov, prod)))
  }, [proveedores, filtrados])

  function getPrecio(productoId: string, proveedorId: string): Precio | undefined {
    return precios.find((p) => p.producto_id === productoId && p.proveedor_id === proveedorId)
  }

  function getCantKey(prodId: string, provId: string) {
    return `${prodId}-${provId}`
  }

  function getCantProv(prodId: string, provId: string): number {
    return cantidadesPorProv[getCantKey(prodId, provId)] || 0
  }

  function setCantProv(prodId: string, provId: string, qty: number) {
    setCantidadesPorProv(prev => ({ ...prev, [getCantKey(prodId, provId)]: Math.max(0, qty) }))
  }

  function getTotalCant(prodId: string): number {
    return proveedoresFiltrados.reduce((sum, prov) => sum + getCantProv(prodId, prov.id), 0)
  }

  function addToCart(producto: Producto) {
    const newItems: CartItem[] = []
    proveedoresFiltrados.forEach(prov => {
      const qty = getCantProv(producto.id, prov.id)
      if (qty <= 0) return
      const precio = getPrecio(producto.id, prov.id)
      if (!precio) return

      const existingIdx = cart.findIndex(
        item => item.producto.id === producto.id && item.proveedor.id === prov.id
      )

      if (existingIdx >= 0) {
        setCart(prev => {
          const updated = [...prev]
          updated[existingIdx] = { ...updated[existingIdx], cantidad: updated[existingIdx].cantidad + qty }
          return updated
        })
      } else {
        newItems.push({
          id: `${producto.id}-${prov.id}-${Date.now()}`,
          producto,
          proveedor: prov,
          precio: precio.precio,
          plazo: precio.plazo,
          cantidad: qty,
        })
      }
    })

    if (newItems.length > 0) {
      setCart(prev => [...prev, ...newItems])
    }

    // Reset quantities for this product
    const resetKeys: Record<string, number> = {}
    proveedoresFiltrados.forEach(prov => { resetKeys[getCantKey(producto.id, prov.id)] = 0 })
    setCantidadesPorProv(prev => ({ ...prev, ...resetKeys }))
  }

  function removeFromCart(id: string) {
    setCart((prev) => prev.filter((item) => item.id !== id))
  }

  function updateCartQty(id: string, qty: number) {
    if (qty < 1) return
    setCart((prev) => prev.map((item) => (item.id === id ? { ...item, cantidad: qty } : item)))
  }

  const totalPedido = cart.reduce((sum, item) => sum + item.precio * item.cantidad, 0)
  const totalItems = cart.reduce((sum, item) => sum + item.cantidad, 0)

  const resumenPorPlazo = useMemo(() => {
    const map: Record<string, number> = {}
    cart.forEach((item) => {
      map[item.plazo] = (map[item.plazo] || 0) + item.precio * item.cantidad
    })
    return Object.entries(map)
  }, [cart])

  function plazoDiasDe(proveedorId: string): number[] | null | undefined {
    return proveedores.find(p => p.id === proveedorId)?.plazo_dias
  }

  // Un grupo por nota que se va a generar (proveedor y plataforma), con su condición actual
  const gruposCart = useMemo(() => {
    const m = new Map<string, { key: string; proveedor: Proveedor; plataforma: Plataforma; items: CartItem[] }>()
    cart.forEach(item => {
      const plataforma = plataformaDeProducto(item.producto.id)
      const key = `${item.proveedor.id}|${plataforma}`
      const g = m.get(key) ?? { key, proveedor: item.proveedor, plataforma, items: [] }
      g.items.push(item)
      m.set(key, g)
    })
    return [...m.values()]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, productos])

  function cambiarCondicionCart(key: string, proveedorId: string, c: CondicionPago) {
    setCondicionesCart(prev => ({ ...prev, [key]: c }))
    const dias = plazoDiasDe(proveedorId)
    setCart(prev => prev.map(i =>
      `${i.proveedor.id}|${plataformaDeProducto(i.producto.id)}` === key ? { ...i, plazo: plazoDeCondicion(c, dias, i.plazo) } : i
    ))
  }

  async function generarNotas() {
    // Una nota por proveedor Y por plataforma: una compra GOcelular y una GOmarket
    // al mismo proveedor van en pedidos separados (se informan a endpoints distintos)
    const porGrupo: Record<string, CartItem[]> = {}
    cart.forEach((item) => {
      const key = `${item.proveedor.id}|${plataformaDeProducto(item.producto.id)}`
      if (!porGrupo[key]) porGrupo[key] = []
      porGrupo[key].push(item)
    })

    const fecha = new Date().toLocaleDateString('es-AR')
    const nuevasNotas: NotaPedido[] = Object.entries(porGrupo).map(([key, itemsGrupo]) => {
      let items = itemsGrupo
      const [provId, plataforma] = key.split('|') as [string, Plataforma]
      // Lo elegido en el carrito; si no, lo que dicen los plazos de los items. Los items quedan con el plazo de esa condición
      const elegida = condicionesCart[key]
      const condicionPago = elegida ?? condicionDePedido({ items })
      if (elegida) {
        const dias = plazoDiasDe(provId)
        items = items.map(i => ({ ...i, plazo: plazoDeCondicion(elegida, dias, i.plazo) }))
      }
      return {
        id: `NP-${Date.now()}-${provId}${plataforma === 'gomarket' ? '-gm' : ''}`,
        proveedor: items[0].proveedor,
        items,
        estado: 'borrador' as const,
        categoria: filtroCategoria || 'Celulares',
        fecha,
        destino: destinoSeleccionado,
        plataforma,
        condicionPago,
        // Depósito local explícito desde que nace la nota (por defecto según el proveedor)
        ...(plataforma === 'gomarket' && destinoSeleccionado === 'local' && { depositoLocal: depositoLocalDe({ proveedorNombre: items[0].proveedor.nombre }) }),
      }
    })

    // Save each to DB
    for (const nota of nuevasNotas) {
      await guardarPedido({
        id: nota.id,
        proveedorId: nota.proveedor.id,
        proveedorNombre: nota.proveedor.nombre,
        proveedorWhatsapp: nota.proveedor.whatsapp,
        proveedorEmail: nota.proveedor.email,
        items: nota.items.map(i => ({
          productoId: i.producto.id, productoNombre: i.producto.nombre, productoCodigo: i.producto.codigo,
          proveedorId: i.proveedor.id, proveedorNombre: i.proveedor.nombre, proveedorWhatsapp: i.proveedor.whatsapp, proveedorEmail: i.proveedor.email,
          precio: i.precio, plazo: i.plazo, cantidad: i.cantidad,
        })),
        estado: 'borrador',
        categoria: nota.categoria,
        fecha,
        destino: nota.destino,
        plataforma: nota.plataforma,
        condicionPago: nota.condicionPago,
        ...(nota.depositoLocal && { depositoLocal: nota.depositoLocal }),
      })
    }

    setNotas(prev => [...prev, ...nuevasNotas])
    setCart([])
    setCondicionesCart({})
    setTab('notas')
    router.refresh()
  }

  async function confirmarNota(notaId: string) {
    await actualizarEstadoPedido(notaId, 'confirmado')
    setNotas((prev) =>
      prev.map((n) => (n.id === notaId ? { ...n, estado: 'confirmado' } : n))
    )
  }

  function enviarNota(notaId: string) {
    const nota = notas.find((n) => n.id === notaId)
    if (!nota) return
    setEmailError(null)
    setSendModal({ nota })
  }

  async function marcarEnviada(notaId: string, via: string) {
    await actualizarEstadoPedido(notaId, 'enviado', via)
    setNotas((prev) =>
      prev.map((n) => (n.id === notaId ? { ...n, estado: 'enviado' } : n))
    )
    setSendModal(null)
  }

  function buildMessage(nota: NotaPedido) {
    let msg = `*Nota de Pedido - GOcelular*\n`
    msg += `Fecha: ${nota.fecha}\n`
    msg += `Proveedor: ${nota.proveedor.nombre}\n\n`
    nota.items.forEach((item) => {
      msg += `- ${item.producto.nombre} x${item.cantidad} @ ${formatearMoneda(item.precio)} = ${formatearMoneda(item.precio * item.cantidad)}\n`
    })
    const total = nota.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
    msg += `\nSubtotal Neto: ${formatearMoneda(total)}`
    msg += `\nIVA 21%: ${formatearMoneda(total * 0.21)}`
    msg += `\n*Total General: ${formatearMoneda(total * 1.21)}*`
    return msg
  }

  function openWhatsApp(nota: NotaPedido) {
    const phone = (nota.proveedor.whatsapp || '').replace(/\D/g, '')
    const msg = encodeURIComponent(buildMessage(nota))
    window.open(`https://wa.me/${phone}?text=${msg}`, '_blank')
    marcarEnviada(nota.id, 'whatsapp')
  }

  // Envio directo por Gmail (sin precios) al email cargado en el proveedor
  async function enviarPorEmail(nota: NotaPedido) {
    setEmailEnviando(true)
    setEmailError(null)
    try {
      const result = await enviarPedidoEmail({
        proveedorEmail: nota.proveedor.email || '',
        proveedorNombre: nota.proveedor.nombre,
        fecha: nota.fecha,
        items: nota.items.map(i => ({
          codigo: i.producto.codigo,
          nombre: i.producto.nombre,
          cantidad: i.cantidad,
        })),
        pedidoId: nota.id,
      })
      if (result.ok) {
        // El server ya dejó el pedido como 'enviado' junto con el mail — acá
        // solo se refleja en pantalla (si esta respuesta se pierde por un
        // timeout en mobile, el estado en la base igual quedó bien)
        setNotas((prev) => prev.map((n) => (n.id === nota.id ? { ...n, estado: 'enviado' } : n)))
        setSendModal(null)
      } else {
        setEmailError(result.error ?? 'Error al enviar el email')
      }
    } finally {
      setEmailEnviando(false)
    }
  }

  function openPrintPreview(nota: NotaPedido) {
    const total = nota.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
    const rows = nota.items
      .map(
        (i) =>
          `<tr><td style="padding:8px;border-bottom:1px solid #eee">${i.producto.codigo || '-'}</td><td style="padding:8px;border-bottom:1px solid #eee">${i.producto.nombre}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${i.cantidad}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${formatearMoneda(i.precio)}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${formatearMoneda(i.precio * i.cantidad)}</td></tr>`
      )
      .join('')

    const iva = total * 0.21
    const totalGral = total * 1.21
    const html = `<!DOCTYPE html><html><head><title>Nota de Pedido - ${nota.proveedor.nombre}</title>
<style>
body{font-family:Arial,sans-serif;max-width:800px;margin:0 auto;padding:40px;color:#333}
.header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #E91E7B;padding-bottom:16px;margin-bottom:24px}
.header-left h1{color:#E91E7B;font-size:24px;margin:0 0 4px 0;font-weight:800}
.header-left p{margin:0;color:#666;font-size:12px}
.header-right{text-align:right;font-size:12px;color:#666}
.header-right strong{display:block;font-size:14px;color:#333}
.info-box{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;margin-bottom:20px;display:flex;gap:32px;font-size:13px}
.info-box span{color:#666}
.info-box strong{color:#333}
table{width:100%;border-collapse:collapse;margin:16px 0}
th{background:#f3f4f6;padding:10px 12px;text-align:left;border-bottom:2px solid #d1d5db;font-size:12px;color:#374151}
td{padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px}
.text-right{text-align:right}
.text-center{text-align:center}
.totals td{border-bottom:none;padding:4px 12px}
.total-final td{font-weight:bold;font-size:15px;color:#E91E7B;padding-top:8px;border-top:2px solid #E91E7B}
.footer{margin-top:32px;padding-top:12px;border-top:1px solid #e5e7eb;text-align:center;font-size:10px;color:#9ca3af}
@media print{body{margin:0;padding:20px}}
</style></head><body>
<div class="header">
  <div class="header-left">
    <h1>GOcelular</h1>
    <p>NOTA DE PEDIDO</p>
  </div>
  <div class="header-right">
    <strong>${nota.fecha}</strong>
    <span>ID: ${nota.id}</span>
  </div>
</div>
<div class="info-box">
  <div><span>Proveedor: </span><strong>${nota.proveedor.nombre}</strong></div>
  <div><span>Email: </span><strong>${nota.proveedor.email || '-'}</strong></div>
  <div><span>Estado: </span><strong>${nota.estado}</strong></div>
</div>
<table>
  <thead><tr><th>Codigo</th><th>Producto</th><th class="text-center">Cant.</th><th class="text-right">Precio Unit.</th><th class="text-right">Subtotal</th></tr></thead>
  <tbody>${rows}</tbody>
  <tbody>
    <tr class="totals"><td colspan="4" class="text-right">Subtotal Neto:</td><td class="text-right">${formatearMoneda(total)}</td></tr>
    <tr class="totals"><td colspan="4" class="text-right" style="color:#666;font-size:12px">IVA 21%:</td><td class="text-right" style="color:#666;font-size:12px">${formatearMoneda(iva)}</td></tr>
    <tr class="total-final"><td colspan="4" class="text-right">TOTAL GENERAL:</td><td class="text-right">${formatearMoneda(totalGral)}</td></tr>
  </tbody>
</table>
<div class="footer">Generado por GOcelular360 | ${nota.fecha}</div>
</body></html>`

    const w = window.open('', '_blank')
    if (w) {
      w.document.write(html)
      w.document.close()
    }
  }

  function downloadPDF(nota: NotaPedido) {
    // Open print preview in a new window and trigger print/save as PDF
    const total = nota.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
    const iva = total * 0.21
    const totalGral = total * 1.21
    const rows = nota.items
      .map(
        (i) =>
          `<tr><td style="padding:8px;border-bottom:1px solid #eee">${i.producto.codigo || '-'}</td><td style="padding:8px;border-bottom:1px solid #eee">${i.producto.nombre}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${i.cantidad}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${formatearMoneda(i.precio)}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${formatearMoneda(i.precio * i.cantidad)}</td></tr>`
      )
      .join('')

    const html = `<!DOCTYPE html><html><head><title>Nota de Pedido - ${nota.proveedor.nombre}</title>
<style>
body{font-family:Arial,sans-serif;max-width:800px;margin:0 auto;padding:40px;color:#333}
.header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #E91E7B;padding-bottom:16px;margin-bottom:24px}
.header-left h1{color:#E91E7B;font-size:24px;margin:0 0 4px 0;font-weight:800}
.header-left p{margin:0;color:#666;font-size:12px}
.header-right{text-align:right;font-size:12px;color:#666}
.header-right strong{display:block;font-size:14px;color:#333}
.info-box{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;margin-bottom:20px;display:flex;gap:32px;font-size:13px}
table{width:100%;border-collapse:collapse;margin:16px 0}
th{background:#f3f4f6;padding:10px 12px;text-align:left;border-bottom:2px solid #d1d5db;font-size:12px;color:#374151}
td{padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px}
.totals td{border-bottom:none;padding:4px 12px}
.total-final td{font-weight:bold;font-size:15px;color:#E91E7B;padding-top:8px;border-top:2px solid #E91E7B}
.footer{margin-top:32px;padding-top:12px;border-top:1px solid #e5e7eb;text-align:center;font-size:10px;color:#9ca3af}
</style></head><body>
<div class="header"><div class="header-left"><h1>GOcelular</h1><p>NOTA DE PEDIDO</p></div><div class="header-right"><strong>${nota.fecha}</strong><span>ID: ${nota.id}</span></div></div>
<div class="info-box"><div><span>Proveedor: </span><strong>${nota.proveedor.nombre}</strong></div><div><span>Email: </span><strong>${nota.proveedor.email || '-'}</strong></div></div>
<table><thead><tr><th>Codigo</th><th>Producto</th><th class="text-center">Cant.</th><th class="text-right">Precio Unit.</th><th class="text-right">Subtotal</th></tr></thead>
<tbody>${rows}</tbody>
<tbody><tr class="totals"><td colspan="4" class="text-right">Subtotal Neto:</td><td class="text-right">${formatearMoneda(total)}</td></tr>
<tr class="totals"><td colspan="4" class="text-right" style="color:#666;font-size:12px">IVA 21%:</td><td class="text-right" style="color:#666;font-size:12px">${formatearMoneda(iva)}</td></tr>
<tr class="total-final"><td colspan="4" class="text-right">TOTAL GENERAL:</td><td class="text-right">${formatearMoneda(totalGral)}</td></tr></tbody></table>
<div class="footer">Generado por GOcelular360 | ${nota.fecha}</div>
<script>window.onload=function(){window.print()}</script>
</body></html>`

    const w = window.open('', '_blank')
    if (w) {
      w.document.write(html)
      w.document.close()
    }
  }

  const [expandedPedido, setExpandedPedido] = useState<string | null>(null)
  const [entregados, setEntregados] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {}
    pedidosGuardados.forEach(p => { if (p.entregadoAt) map[p.id] = p.entregadoAt })
    return map
  })
  const [ingresosStock, setIngresosStock] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {}
    pedidosGuardados.forEach(p => { if (p.ingresoStockAt) map[p.id] = p.ingresoStockAt })
    return map
  })
  // CS (Carga Simple) optimista: el valor persistido llega por router.refresh
  const [cargaSimples, setCargaSimples] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {}
    pedidosGuardados.forEach(p => { if (p.cargaSimple) map[p.id] = true })
    return map
  })
  // Items cotejados contra la factura (optimista, mismo criterio que CS)
  const [cotejados, setCotejados] = useState<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {}
    pedidosGuardados.forEach(p => { if (p.cotejados?.length) map[p.id] = p.cotejados })
    return map
  })
  const [editingPedidoId, setEditingPedidoId] = useState<string | null>(null)
  const [editingItems, setEditingItems] = useState<PedidoGuardado['items']>([])
  const [filtroProvEnviados, setFiltroProvEnviados] = useState('')
  const [filtroFechaEnviados, setFiltroFechaEnviados] = useState('')
  const [filtroEstado, setFiltroEstado] = useState<'' | 'transito' | 'recibido' | 'ingresado'>('')
  const [filtroTienda, setFiltroTienda] = useState<'todas' | Plataforma>('todas')

  const pedidosEnviadosTodos = pedidosGuardados.filter(p => p.estado === 'enviado')
  const pedidosEnviados = pedidosEnviadosTodos.filter(p => {
    if (filtroTienda !== 'todas' && plataformaDePedidoGuardado(p) !== filtroTienda) return false
    if (filtroProvEnviados && p.proveedorId !== filtroProvEnviados) return false
    if (filtroFechaEnviados) {
      const entregadoAt = entregados[p.id] || p.entregadoAt
      const fechaPedido = p.confirmadoAt ? p.confirmadoAt.slice(0, 10) : ''
      const fechaEntrega = entregadoAt ? entregadoAt.slice(0, 10) : ''
      if (fechaPedido !== filtroFechaEnviados && fechaEntrega !== filtroFechaEnviados) return false
    }
    if (filtroEstado) {
      const entregadoAt = entregados[p.id] || p.entregadoAt
      const ingresoAt = ingresosStock[p.id] || p.ingresoStockAt
      if (filtroEstado === 'transito' && entregadoAt) return false
      if (filtroEstado === 'recibido' && (!entregadoAt || ingresoAt)) return false
      if (filtroEstado === 'ingresado' && !ingresoAt) return false
    }
    return true
  })
  const notasSinEnviar = notas.filter(n => n.estado !== 'enviado')
  const notasFiltradas = filtrarNotas(notasSinEnviar, {
    proveedorId: filtroNotasProveedor || undefined,
    desde: filtroNotasDesde || undefined,
    hasta: filtroNotasHasta || undefined,
  })
  const proveedoresDeNotas = [...new Map(notasSinEnviar.map(n => [n.proveedor.id, n.proveedor])).values()]
    .sort((a, b) => a.nombre.localeCompare(b.nombre))

  function cambiarFechaNota(nota: NotaPedido, iso: string) {
    const fecha = isoAFecha(iso)
    if (!fecha) return
    setNotas(prev => prev.map(n => (n.id === nota.id ? { ...n, fecha } : n)))
    actualizarFechaPedido(nota.id, fecha)
  }

  async function cambiarDestinoNota(nota: NotaPedido, destino: Destino) {
    const anterior = nota.destino
    setNotas(prev => prev.map(n => (n.id === nota.id ? { ...n, destino, depositoLocal: destino === 'local' ? n.depositoLocal : undefined } : n)))
    const r = await actualizarDestinoPedido(nota.id, destino)
    if (r && 'error' in r && r.error) {
      setNotas(prev => prev.map(n => (n.id === nota.id ? { ...n, destino: anterior, depositoLocal: nota.depositoLocal } : n)))
      alert(r.error)
    }
  }

  async function cambiarCondicionNota(nota: NotaPedido, c: CondicionPago) {
    const anterior = nota
    const dias = plazoDiasDe(nota.proveedor.id)
    // Sin plazo cargado en el proveedor, los items conservan lo que tenían
    const plazoItems = c === 'contado' ? 'Contado' : dias && dias.length > 0 ? textoDePlazo(dias) : null
    setNotas(prev => prev.map(n => n.id === nota.id
      ? { ...n, condicionPago: c, items: n.items.map(i => ({ ...i, plazo: plazoItems ?? i.plazo })) }
      : n))
    const r = await actualizarCondicionPago(nota.id, c, plazoItems)
    if (r && 'error' in r && r.error) {
      setNotas(prev => prev.map(n => (n.id === nota.id ? anterior : n)))
      alert(r.error)
    }
  }

  async function cambiarDepositoNota(nota: NotaPedido, deposito: DepositoLocal) {
    const anterior = nota.depositoLocal
    setNotas(prev => prev.map(n => (n.id === nota.id ? { ...n, depositoLocal: deposito } : n)))
    const r = await actualizarDepositoLocalPedido(nota.id, deposito)
    if (r && 'error' in r && r.error) {
      setNotas(prev => prev.map(n => (n.id === nota.id ? { ...n, depositoLocal: anterior } : n)))
      alert(r.error)
    }
  }

  async function cambiarDepositoEnviado(p: PedidoGuardado, deposito: DepositoLocal) {
    const anterior = depositosEnviados[p.id]
    setDepositosEnviados(prev => ({ ...prev, [p.id]: deposito }))
    const r = await actualizarDepositoLocalPedido(p.id, deposito)
    if (r && 'error' in r && r.error) {
      setDepositosEnviados(prev => { const s = { ...prev }; if (anterior) s[p.id] = anterior; else delete s[p.id]; return s })
      alert(r.error)
    }
  }

  // Todas las notas con su depósito actual, para avisar un SKU informado en los dos depósitos
  const notasCompra: NotaCompra[] = pedidosGuardados.map(p => {
    const viva = notas.find(n => n.id === p.id)
    return {
      id: p.id, proveedorNombre: p.proveedorNombre, plataforma: p.plataforma, gocelular: p.gocelular,
      destino: viva ? viva.destino : p.destino,
      depositoLocal: viva ? viva.depositoLocal : depositosEnviados[p.id] ?? p.depositoLocal,
      items: p.items.map(i => ({ productoCodigo: i.productoCodigo, proveedorNombre: i.proveedorNombre })),
    }
  })
  const enOtroDeposito = (n: { id: string; proveedorNombre: string; plataforma?: string; destino?: string; depositoLocal?: DepositoLocal; codigos: string[] }) =>
    skusEnOtroDeposito({ ...n, items: n.codigos.map(productoCodigo => ({ productoCodigo })) }, notasCompra)

  const tabs = [
    { key: 'catalogo' as Tab, label: 'Catalogo' },
    { key: 'pedido' as Tab, label: `Mi Pedido (${cart.length})` },
    { key: 'notas' as Tab, label: `Notas de Pedido (${notasSinEnviar.length})` },
    { key: 'confirmados' as Tab, label: `Enviados (${pedidosEnviadosTodos.length})` },
  ]

  return (
    <div className="p-4 md:p-6 max-w-full mx-auto">
      <div className="flex items-center gap-4 mb-6">
        <Link
          href="/compras"
          className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Compras
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Gestor de Pedidos</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-gray-100 rounded-lg p-1 w-fit">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${
              tab === t.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Catalogo tab */}
      {tab === 'catalogo' && (
        <div>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar producto o codigo..."
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm w-72"
            />
            <div className="flex flex-wrap gap-2">
              {categoriasUsadas.map((cat) => (
                <button
                  key={cat}
                  onClick={() => { setFiltroCategoria(cat); setFiltroMarca('') }}
                  className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                    filtroCategoria === cat ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
          {filtroCategoria === 'Celulares' && (
            <div className="flex flex-wrap gap-2 mb-4">
              <button
                onClick={() => setFiltroMarca('')}
                className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                  !filtroMarca ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                Todas las marcas
              </button>
              {MARCAS_CELULARES.map((m) => (
                <button
                  key={m}
                  onClick={() => setFiltroMarca(m)}
                  className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                    filtroMarca === m ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {/* Toggle mostrar inactivos */}
          <div className="flex items-center gap-2 mb-4">
            <button
              onClick={() => setMostrarInactivos(!mostrarInactivos)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full transition-colors ${
                mostrarInactivos ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              }`}
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {mostrarInactivos ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                )}
              </svg>
              {mostrarInactivos ? 'Ocultando inactivos' : 'Mostrar inactivos'}
            </button>
            {mostrarInactivos && (
              <span className="text-xs text-gray-400">
                ({productos.filter(p => p.oculto).length} ocultos)
              </span>
            )}
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <th className="text-left px-4 py-3 font-medium text-gray-600">Codigo</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600">Producto</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600">Categoria</th>
                  {proveedoresFiltrados.map((prov) => (
                    <th key={prov.id} className="text-center px-3 py-3 font-medium text-gray-600 min-w-[120px]">
                      {prov.nombre}
                    </th>
                  ))}
                  <th className="text-center px-3 py-3 font-medium text-gray-600 w-24">Total</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.length === 0 ? (
                  <tr>
                    <td colSpan={4 + proveedoresFiltrados.length} className="px-4 py-8 text-center text-gray-400">
                      No hay productos
                    </td>
                  </tr>
                ) : (
                  filtrados.map((prod) => {
                    const enCarrito = cart.some(item => item.producto.id === prod.id)
                    const forecast = getForecastForProduct(prod.nombre)
                    return (
                    <tr key={prod.id} className={`border-b border-gray-100 hover:bg-gray-50 ${enCarrito ? 'bg-green-50' : ''} ${prod.oculto ? 'opacity-50' : ''}`}>
                      <td className="px-4 py-3 text-gray-500 font-mono text-xs">
                        <div className="flex items-center gap-1">
                          {enCarrito && <svg className="w-4 h-4 text-green-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                          <span>{prod.codigo || '-'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{prod.nombre}</div>
                        {forecast > 0 && (
                          <div className="text-[10px] text-blue-600 mt-0.5">Forecast {forecastDias}d: {forecast} u.</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 text-xs rounded-full bg-gray-100 text-gray-600">{prod.categoria}</span>
                      </td>
                      {proveedoresFiltrados.map((prov) => {
                        // Proveedor que no vende la marca/categoría de este producto: celda inerte
                        if (!proveedorVendeProducto(prov, prod)) {
                          return (
                            <td key={prov.id} className="px-3 py-2 text-center text-gray-200" title="Este proveedor no vende este producto">
                              —
                            </td>
                          )
                        }
                        const precio = getPrecio(prod.id, prov.id)
                        const cant = getCantProv(prod.id, prov.id)
                        return (
                          <td key={prov.id} className="px-3 py-2 text-center">
                            {precio ? (
                              <div className="flex flex-col items-center gap-1">
                                <span className="font-medium text-sm text-gray-800">{formatearMoneda(precio.precio)}</span>
                                <input
                                  type="number"
                                  min="0"
                                  value={cant || ''}
                                  onChange={(e) => setCantProv(prod.id, prov.id, Number(e.target.value) || 0)}
                                  placeholder={forecast > 0 ? String(forecast) : '0'}
                                  onFocus={(e) => { if (!cant && forecast > 0) { setCantProv(prod.id, prov.id, forecast); e.target.value = String(forecast) } }}
                                  className={`w-16 px-2 py-1 border rounded text-sm text-center ${cant > 0 ? 'border-blue-500 bg-blue-50' : 'border-gray-300'}`}
                                />
                              </div>
                            ) : (
                              <span className="text-xs text-gray-300">-</span>
                            )}
                          </td>
                        )
                      })}
                      <td className="px-3 py-2 text-center">
                        {(() => {
                          const total = getTotalCant(prod.id)
                          return (
                            <div className="flex flex-col items-center gap-1">
                              <span className={`text-lg font-bold ${total > 0 ? 'text-blue-700' : 'text-gray-300'}`}>{total}</span>
                              {total > 0 && (
                                <button
                                  onClick={() => addToCart(prod)}
                                  className="px-3 py-1 text-xs font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                                >
                                  Agregar
                                </button>
                              )}
                            </div>
                          )
                        })()}
                      </td>
                    </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mi Pedido tab */}
      {tab === 'pedido' && (
        <div>
          {cart.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
              <p className="text-gray-400 text-sm">El pedido esta vacio. Agrega productos desde el Catalogo.</p>
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto mb-6">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Codigo</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Producto</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Proveedor</th>
                      <th className="text-center px-4 py-3 font-medium text-gray-600">Cant.</th>
                      <th className="text-right px-4 py-3 font-medium text-gray-600">Precio</th>
                      <th className="text-left px-4 py-3 font-medium text-gray-600">Plazo</th>
                      <th className="text-right px-4 py-3 font-medium text-gray-600">Subtotal</th>
                      <th className="text-center px-4 py-3 font-medium text-gray-600 w-16"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((item) => (
                      <tr key={item.id} className="border-b border-gray-100">
                        <td className="px-4 py-3 text-gray-500 font-mono text-xs">{item.producto.codigo || '-'}</td>
                        <td className="px-4 py-3 font-medium text-gray-900">{item.producto.nombre}</td>
                        <td className="px-4 py-3 text-gray-600">{item.proveedor.nombre}</td>
                        <td className="px-4 py-3 text-center">
                          <input
                            type="number"
                            min="1"
                            value={item.cantidad}
                            onChange={(e) => updateCartQty(item.id, Number(e.target.value))}
                            className="w-16 px-2 py-1 border border-gray-300 rounded-lg text-sm text-center"
                          />
                        </td>
                        <td className="px-4 py-3 text-right text-gray-700">{formatearMoneda(item.precio)}</td>
                        <td className="px-4 py-3 text-gray-500 text-xs">{item.plazo}</td>
                        <td className="px-4 py-3 text-right font-medium text-gray-900">
                          {formatearMoneda(item.precio * item.cantidad)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            onClick={() => removeFromCart(item.id)}
                            className="text-red-400 hover:text-red-600 transition-colors"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Summary cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                <div className="bg-white rounded-xl border border-gray-200 p-5">
                  <p className="text-xs text-gray-500 mb-1">Subtotal (Neto)</p>
                  <p className="text-xl font-bold text-gray-900">{formatearMoneda(totalPedido)}</p>
                  <div className="mt-2 pt-2 border-t border-gray-100">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">IVA 21%</span>
                      <span className="text-gray-700">{formatearMoneda(totalPedido * 0.21)}</span>
                    </div>
                    <div className="flex justify-between text-sm mt-1">
                      <span className="font-semibold text-gray-900">Total General</span>
                      <span className="font-bold text-blue-700">{formatearMoneda(totalPedido * 1.21)}</span>
                    </div>
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-5">
                  <p className="text-xs text-gray-500 mb-1">Items</p>
                  <p className="text-2xl font-bold text-gray-900">{totalItems} unidades</p>
                  <p className="text-xs text-gray-400">{cart.length} lineas</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-5">
                  <p className="text-xs text-gray-500 mb-2">Por plazo (con IVA)</p>
                  {resumenPorPlazo.map(([plazo, total]) => (
                    <div key={plazo} className="flex justify-between text-sm">
                      <span className="text-gray-600">{plazo}</span>
                      <span className="font-medium text-gray-900">{formatearMoneda(total * 1.21)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between text-sm mt-2 pt-2 border-t border-gray-100">
                    <span className="font-semibold text-gray-900">Total</span>
                    <span className="font-bold text-blue-700">{formatearMoneda(totalPedido * 1.21)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 mb-4">
                <div className="flex items-center gap-2">
                  <label className="text-xs text-gray-500">Destino:</label>
                  <select
                    value={destinoSeleccionado}
                    onChange={e => setDestinoSeleccionado(e.target.value as Destino)}
                    className="border border-gray-300 rounded-lg px-2 py-1 text-xs text-gray-700"
                  >
                    <option value="andreani_wh">Warehouse Andreani</option>
                    <option value="andreani_wh2">Warehouse Andreani 2 (voluminosos)</option>
                    <option value="local">Local</option>
                  </select>
                </div>
                {gruposCart.map(g => (
                  <div key={g.key} className="flex items-center gap-2">
                    <label className="text-xs text-gray-500">
                      Pago {g.proveedor.nombre}{g.plataforma === 'gomarket' ? ' (GOmarket)' : ''}:{' '}
                      <CondicionPagoSelect
                        value={condicionesCart[g.key] ?? condicionDePedido({ items: g.items })}
                        plazoDias={plazoDiasDe(g.proveedor.id)}
                        onChange={c => cambiarCondicionCart(g.key, g.proveedor.id, c)}
                        etiqueta={`Condición de pago de ${g.proveedor.nombre}`}
                      />
                    </label>
                  </div>
                ))}
                {cart.some(i => plataformaDeProducto(i.producto.id) === 'gomarket') && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
                    El carrito tiene productos GOmarket: se generan notas separadas por plataforma
                  </span>
                )}
              </div>

              <button
                onClick={generarNotas}
                className="px-6 py-3 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors"
              >
                Generar Notas de Pedido
              </button>
            </>
          )}
        </div>
      )}

      {/* Notas de Pedido tab */}
      {tab === 'notas' && (
        <div>
          {notasSinEnviar.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 px-4 py-3 mb-4 flex flex-wrap items-center gap-3">
              <select
                value={filtroNotasProveedor}
                onChange={(e) => setFiltroNotasProveedor(e.target.value)}
                className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="">Todos los proveedores</option>
                {proveedoresDeNotas.map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre}</option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-gray-500">
                Desde
                <input type="date" value={filtroNotasDesde} onChange={(e) => setFiltroNotasDesde(e.target.value)}
                  className="px-2 py-1.5 border border-gray-300 rounded-lg text-sm" />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-gray-500">
                Hasta
                <input type="date" value={filtroNotasHasta} onChange={(e) => setFiltroNotasHasta(e.target.value)}
                  className="px-2 py-1.5 border border-gray-300 rounded-lg text-sm" />
              </label>
              {(filtroNotasProveedor || filtroNotasDesde || filtroNotasHasta) && (
                <button
                  onClick={() => { setFiltroNotasProveedor(''); setFiltroNotasDesde(''); setFiltroNotasHasta('') }}
                  className="text-xs text-gray-400 hover:text-gray-600"
                >
                  ✕ Limpiar
                </button>
              )}
              <span className="ml-auto text-xs text-gray-400">{notasFiltradas.length} de {notasSinEnviar.length} notas</span>
            </div>
          )}
          {notasSinEnviar.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
              <p className="text-gray-400 text-sm">No hay notas de pedido. Arma un pedido desde el Catalogo y genera las notas.</p>
            </div>
          ) : notasFiltradas.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
              <p className="text-gray-400 text-sm">Ninguna nota coincide con el filtro.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {notasFiltradas.map((nota) => {
                const total = nota.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
                return (
                  <div key={nota.id} className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
                    {/* Document header */}
                    <div className="bg-gray-50 border-b border-gray-200 px-6 py-4 flex items-center justify-between">
                      <div>
                        <h3 className="font-semibold text-gray-900">
                          Nota de Pedido - {nota.proveedor.nombre}
                        </h3>
                        <p className="text-xs text-gray-500 flex items-center gap-1.5 flex-wrap">
                          Fecha:
                          <input
                            type="date"
                            value={fechaAIso(nota.fecha)}
                            onChange={(e) => cambiarFechaNota(nota, e.target.value)}
                            className="px-1.5 py-0.5 border border-gray-200 rounded text-xs text-gray-700 bg-white hover:border-gray-400"
                            title="Editar la fecha de la nota"
                          />
                          <span>| ID: {nota.id}</span>
                          {nota.estado !== 'enviado' ? (
                            <label className="flex items-center gap-1">
                              | Destino:
                              <select
                                value={nota.destino ?? 'andreani_wh'}
                                onChange={e => cambiarDestinoNota(nota, e.target.value as Destino)}
                                className="px-1.5 py-0.5 border border-gray-200 rounded text-xs text-gray-700 bg-white hover:border-gray-400"
                                title="A qué depósito va la mercadería"
                              >
                                <option value="andreani_wh">Warehouse Andreani</option>
                                <option value="andreani_wh2">Warehouse Andreani 2 (voluminosos)</option>
                                <option value="local">Local</option>
                              </select>
                            </label>
                          ) : (
                            nota.destino && <span>| Destino: {DESTINO_LABEL[nota.destino]}</span>
                          )}
                          {nota.estado !== 'enviado' && (
                            <label className="flex items-center gap-1">
                              | Pago:
                              <CondicionPagoSelect
                                value={condicionDePedido({ condicionPago: nota.condicionPago, items: nota.items.map(i => ({ plazo: i.plazo })) })}
                                plazoDias={plazoDiasDe(nota.proveedor.id)}
                                onChange={c => cambiarCondicionNota(nota, c)}
                              />
                            </label>
                          )}
                          <DepositoLocalSelect
                            plataforma={nota.plataforma} destino={nota.destino} depositoLocal={nota.depositoLocal}
                            proveedorNombre={nota.proveedor.nombre}
                            enOtroDeposito={enOtroDeposito({ id: nota.id, proveedorNombre: nota.proveedor.nombre, plataforma: nota.plataforma, destino: nota.destino, depositoLocal: nota.depositoLocal, codigos: nota.items.map(i => i.producto.codigo) })}
                            onChange={d => cambiarDepositoNota(nota, d)}
                          />
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {nota.plataforma === 'gomarket' && (
                          <span className="px-3 py-1 text-xs font-semibold rounded-full bg-violet-100 text-violet-700">GOmarket</span>
                        )}
                        <span
                          className={`px-3 py-1 text-xs font-semibold rounded-full ${
                            nota.estado === 'borrador'
                              ? 'bg-yellow-100 text-yellow-700'
                              : nota.estado === 'confirmado'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {nota.estado.charAt(0).toUpperCase() + nota.estado.slice(1)}
                        </span>
                      </div>
                    </div>

                    {/* Document body */}
                    <div className="p-6">
                      <table className="w-full text-sm mb-4">
                        <thead>
                          <tr className="border-b border-gray-200">
                            <th className="text-left py-2 font-medium text-gray-600">Codigo</th>
                            <th className="text-left py-2 font-medium text-gray-600">Producto</th>
                            <th className="text-center py-2 font-medium text-gray-600">Cant.</th>
                            <th className="text-right py-2 font-medium text-gray-600">Precio</th>
                            <th className="text-right py-2 font-medium text-gray-600">Subtotal</th>
                            {nota.estado === 'borrador' && <th className="py-2 w-8"></th>}
                          </tr>
                        </thead>
                        <tbody>
                          {nota.items.map((item) => (
                            <tr key={item.id} className="border-b border-gray-50">
                              <td className="py-2 text-gray-500 font-mono text-xs">{item.producto.codigo || '-'}</td>
                              <td className="py-2 text-gray-900">{item.producto.nombre}</td>
                              <td className="py-2 text-center">
                                {nota.estado !== 'enviado' ? (
                                  <input
                                    type="number"
                                    min="1"
                                    value={item.cantidad}
                                    onChange={(e) => {
                                      const newQty = Math.max(1, Number(e.target.value))
                                      setNotas(prev => prev.map(n =>
                                        n.id === nota.id
                                          ? { ...n, items: n.items.map(i => i.id === item.id ? { ...i, cantidad: newQty } : i) }
                                          : n
                                      ))
                                      // Update in DB
                                      const updated = { ...nota, items: nota.items.map(i => i.id === item.id ? { ...i, cantidad: newQty } : i) }
                                      const totalN = updated.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
                                      guardarPedido({
                                        id: nota.id, proveedorId: nota.proveedor.id, proveedorNombre: nota.proveedor.nombre,
                                        proveedorWhatsapp: nota.proveedor.whatsapp, proveedorEmail: nota.proveedor.email,
                                        items: updated.items.map(i => ({ productoId: i.producto.id, productoNombre: i.producto.nombre, productoCodigo: i.producto.codigo, proveedorId: i.proveedor.id, proveedorNombre: i.proveedor.nombre, proveedorWhatsapp: i.proveedor.whatsapp, proveedorEmail: i.proveedor.email, precio: i.precio, plazo: i.plazo, cantidad: i.cantidad })),
                                        estado: 'borrador', fecha: nota.fecha, destino: nota.destino, plataforma: nota.plataforma, ...(nota.condicionPago && { condicionPago: nota.condicionPago }), ...(nota.depositoLocal && { depositoLocal: nota.depositoLocal }),
                                      })
                                    }}
                                    className="w-16 px-2 py-1 border border-gray-300 rounded text-sm text-center"
                                  />
                                ) : (
                                  item.cantidad
                                )}
                              </td>
                              <td className="py-2 text-right">{formatearMoneda(item.precio)}</td>
                              <td className="py-2 text-right font-medium">{formatearMoneda(item.precio * item.cantidad)}</td>
                              {nota.estado === 'borrador' && (
                                <td className="py-2 text-center">
                                  <button
                                    onClick={() => {
                                      if (nota.items.length <= 1) {
                                        if (!confirm('Es el último item. ¿Eliminar toda la nota?')) return
                                        eliminarPedido(nota.id)
                                        setNotas(prev => prev.filter(n => n.id !== nota.id))
                                        router.refresh()
                                        return
                                      }
                                      const updated = nota.items.filter(i => i.id !== item.id)
                                      setNotas(prev => prev.map(n => n.id === nota.id ? { ...n, items: updated } : n))
                                      guardarPedido({
                                        id: nota.id, proveedorId: nota.proveedor.id, proveedorNombre: nota.proveedor.nombre,
                                        proveedorWhatsapp: nota.proveedor.whatsapp, proveedorEmail: nota.proveedor.email,
                                        items: updated.map(i => ({ productoId: i.producto.id, productoNombre: i.producto.nombre, productoCodigo: i.producto.codigo, proveedorId: i.proveedor.id, proveedorNombre: i.proveedor.nombre, proveedorWhatsapp: i.proveedor.whatsapp, proveedorEmail: i.proveedor.email, precio: i.precio, plazo: i.plazo, cantidad: i.cantidad })),
                                        estado: 'borrador', fecha: nota.fecha, destino: nota.destino, plataforma: nota.plataforma, ...(nota.condicionPago && { condicionPago: nota.condicionPago }), ...(nota.depositoLocal && { depositoLocal: nota.depositoLocal }),
                                      })
                                    }}
                                    className="text-xs text-red-400 hover:text-red-600"
                                  >
                                    ✕
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr>
                            <td colSpan={4} className="pt-3 text-right text-gray-700 border-t border-gray-200">Subtotal (Neto):</td>
                            <td className="pt-3 text-right text-gray-700 border-t border-gray-200">{formatearMoneda(total)}</td>
                          </tr>
                          <tr>
                            <td colSpan={4} className="pt-1 text-right text-gray-500 text-xs">IVA 21%:</td>
                            <td className="pt-1 text-right text-gray-500 text-xs">{formatearMoneda(total * 0.21)}</td>
                          </tr>
                          <tr>
                            <td colSpan={4} className="pt-1 text-right font-bold text-blue-700">Total General:</td>
                            <td className="pt-1 text-right font-bold text-blue-700">{formatearMoneda(total * 1.21)}</td>
                          </tr>
                        </tfoot>
                      </table>

                      {/* Actions */}
                      <div className="flex gap-3 justify-end">
                        <button
                          onClick={() => openPrintPreview(nota)}
                          className="px-4 py-2 text-sm text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                        >
                          Ver PDF
                        </button>
                        <button
                          onClick={() => downloadPDF(nota)}
                          className="px-4 py-2 text-sm text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                        >
                          Descargar PDF
                        </button>
                        {nota.estado === 'borrador' && (
                          <button
                            onClick={() => confirmarNota(nota.id)}
                            className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors"
                          >
                            Confirmar
                          </button>
                        )}
                        {nota.estado === 'confirmado' && (
                          <button
                            onClick={() => enviarNota(nota.id)}
                            className="px-5 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition-colors"
                          >
                            Enviar
                          </button>
                        )}
                        {(nota.estado === 'borrador' || nota.estado === 'confirmado') && (
                          <button
                            onClick={async () => {
                              if (!confirm('¿Eliminar esta nota de pedido?')) return
                              await eliminarPedido(nota.id)
                              setNotas(prev => prev.filter(n => n.id !== nota.id))
                              router.refresh()
                            }}
                            className="px-4 py-2 text-sm text-red-600 border border-red-300 rounded-lg hover:bg-red-50 transition-colors"
                          >
                            Eliminar
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Confirmados tab */}
      {tab === 'confirmados' && (
        <div>
          {/* Filtros */}
          <div className="flex flex-wrap gap-3 mb-4 items-center">
            <div className="flex items-center gap-1">
              {([['todas', 'Todas'], ['gocelular', 'GOcelular'], ['gomarket', 'GOmarket']] as const).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setFiltroTienda(id)}
                  className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors ${
                    filtroTienda === id
                      ? id === 'gomarket' ? 'bg-violet-600 text-white border-violet-600' : 'bg-gray-900 text-white border-gray-900'
                      : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              value={filtroProvEnviados}
              onChange={e => setFiltroProvEnviados(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              <option value="">Todos los proveedores</option>
              {[...new Set(pedidosEnviadosTodos.map(p => JSON.stringify({ id: p.proveedorId, nombre: p.proveedorNombre })))].map(json => {
                const prov = JSON.parse(json)
                return <option key={prov.id} value={prov.id}>{prov.nombre}</option>
              })}
            </select>
            <select
              value={filtroEstado}
              onChange={e => setFiltroEstado(e.target.value as typeof filtroEstado)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              <option value="">Todos los estados</option>
              <option value="transito">En transito</option>
              <option value="recibido">Recibido</option>
              <option value="ingresado">Ingresado a stock</option>
            </select>
            <input
              type="date"
              value={filtroFechaEnviados}
              onChange={e => setFiltroFechaEnviados(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
            {(filtroProvEnviados || filtroFechaEnviados || filtroEstado) && (
              <button
                onClick={() => { setFiltroProvEnviados(''); setFiltroFechaEnviados(''); setFiltroEstado('') }}
                className="px-3 py-2 text-xs text-gray-500 hover:text-gray-700"
              >
                Limpiar filtros
              </button>
            )}
          </div>

          {pedidosEnviados.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
              <p className="text-gray-400 text-sm">{pedidosEnviadosTodos.length === 0 ? 'No hay pedidos enviados.' : 'No hay pedidos que coincidan con los filtros.'}</p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Proveedor</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Fecha pedido</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Items</th>
                    <th className="text-right px-4 py-3 font-medium text-gray-600">Total c/IVA</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Estado</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">IMEI</th>
                    {/* Columnas de proceso Adm y Finanzas, con color propio */}
                    <th className="text-center px-4 py-3 font-medium text-indigo-700 bg-indigo-50">Factura</th>
                    <th className="text-center px-4 py-3 font-medium text-amber-700 bg-amber-50" title="Carga Simple: factura cargada en el sistema de comprobantes de proveedores">CS</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Entrega</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Demora</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Ingreso stock</th>
                  </tr>
                </thead>
                <tbody>
                  {pedidosEnviados.map((p) => {
                    const totalNeto = p.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
                    const totalConIva = totalNeto * 1.21
                    const totalUnidades = p.items.reduce((s, i) => s + i.cantidad, 0)
                    const entregadoAt = entregados[p.id] || p.entregadoAt

                    let demora = ''
                    if (entregadoAt && p.confirmadoAt) {
                      const dias = Math.round((new Date(entregadoAt).getTime() - new Date(p.confirmadoAt).getTime()) / (1000 * 60 * 60 * 24))
                      demora = `${dias} día${dias !== 1 ? 's' : ''}`
                    } else if (p.confirmadoAt) {
                      const dias = Math.round((Date.now() - new Date(p.confirmadoAt).getTime()) / (1000 * 60 * 60 * 24))
                      demora = `${dias}d en tránsito`
                    }

                    return (
                      <React.Fragment key={p.id}>
                      <tr onClick={() => setExpandedPedido(prev => prev === p.id ? null : p.id)} className={`border-b border-gray-100 cursor-pointer transition-colors ${entregadoAt ? 'bg-green-50 hover:bg-green-100' : 'hover:bg-gray-50'}`}>
                        <td className="px-4 py-3 font-medium text-gray-900">
                          <span className="mr-1 text-gray-400">{expandedPedido === p.id ? '▾' : '▸'}</span>
                          {p.proveedorNombre}
                          {/* Candado = ya informado (no se modifica ni cancela) y falta recibirlo */}
                          {p.gocelular?.estado === 'informado' && !entregadoAt && (
                            <span role="img" aria-label="Ya informado, esperando recepción" title="Ya informado: no se puede modificar ni cancelar. Solo queda esperar la recepción." className="ml-1.5 text-xs">🔒</span>
                          )}
                          {plataformaDePedidoGuardado(p) === 'gomarket' && (
                            <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-violet-100 text-violet-700 align-middle">GOmarket</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600 text-xs">{p.fecha}</td>
                        <td className="px-4 py-3 text-center text-gray-600">{totalUnidades} u.</td>
                        <td className="px-4 py-3 text-right font-medium text-gray-900">{formatearMoneda(totalConIva)}</td>
                        <td className="px-4 py-3 text-center">
                          {entregadoAt ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-700">
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                              Recibido
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-100 text-blue-700">En tránsito</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {p.imeiFile ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                const raw = p.imeiFile!
                                const b64 = raw.length >= 50 && /^[A-Za-z0-9+/\n]+=*$/.test(raw.slice(0, 200))
                                if (b64) {
                                  const byteChars = atob(raw)
                                  const byteArray = new Uint8Array(byteChars.length)
                                  for (let i = 0; i < byteChars.length; i++) byteArray[i] = byteChars.charCodeAt(i)
                                  const blob = new Blob([byteArray], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
                                  const url = URL.createObjectURL(blob)
                                  const a = document.createElement('a')
                                  a.href = url
                                  a.download = `IMEI_${p.proveedorNombre.replace(/\s+/g, '_')}_${p.fecha.replace(/\//g, '-')}.xlsx`
                                  a.click()
                                  URL.revokeObjectURL(url)
                                } else {
                                  const blob = new Blob([raw], { type: 'text/csv' })
                                  const url = URL.createObjectURL(blob)
                                  const a = document.createElement('a')
                                  a.href = url
                                  a.download = `IMEI_${p.proveedorNombre.replace(/\s+/g, '_')}_${p.fecha.replace(/\//g, '-')}.csv`
                                  a.click()
                                  URL.revokeObjectURL(url)
                                }
                              }}
                              className="px-2 py-1 text-xs bg-green-100 text-green-700 rounded hover:bg-green-200 transition-colors"
                            >
                              Descargar
                            </button>
                          ) : (
                            <span className="text-xs text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center bg-indigo-50/40" onClick={(e) => e.stopPropagation()}>
                          <FacturaCell pedidoId={p.id} facturas={p.facturas && p.facturas.length > 0 ? p.facturas : p.factura ? [p.factura] : []} comprobantes={comprobantes.filter((c) => c.pedido_id === p.id)} />
                        </td>
                        <td className="px-4 py-3 text-center bg-amber-50/40" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={cargaSimples[p.id] ?? false}
                            title="Carga Simple"
                            className="w-4 h-4 accent-amber-500 cursor-pointer"
                            onChange={async (e) => {
                              const valor = e.target.checked
                              setCargaSimples(prev => ({ ...prev, [p.id]: valor }))
                              await setCargaSimple(p.id, valor)
                              router.refresh()
                            }}
                          />
                        </td>
                        <td className="px-4 py-3 text-center">
                          {entregadoAt ? (
                            <span className="text-xs text-green-700">{new Date(entregadoAt).toLocaleDateString('es-AR')}</span>
                          ) : (
                            <button
                              onClick={async () => {
                                if (!confirm('¿Marcar como recibido?')) return
                                const now = new Date().toISOString()
                                setEntregados(prev => ({ ...prev, [p.id]: now }))
                                await marcarEntregado(p.id)
                                router.refresh()
                              }}
                              className="px-3 py-1 text-xs bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                            >
                              Marcar recibido
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center text-xs text-gray-500">{demora}</td>
                        <td className="px-4 py-3 text-center">
                          {(() => {
                            const ingresoAt = ingresosStock[p.id] || p.ingresoStockAt
                            return ingresoAt ? (
                              <div className="flex flex-col items-center">
                                <svg className="w-4 h-4 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                                <span className="text-[10px] text-gray-400">{new Date(ingresoAt).toLocaleDateString('es-AR')}</span>
                              </div>
                            ) : (
                              <input
                                type="checkbox"
                                className="w-4 h-4 accent-green-600 cursor-pointer"
                                onChange={async (e) => {
                                  e.stopPropagation()
                                  const now = new Date().toISOString()
                                  setIngresosStock(prev => ({ ...prev, [p.id]: now }))
                                  await marcarIngresoStock(p.id)
                                  router.refresh()
                                }}
                                onClick={(e) => e.stopPropagation()}
                              />
                            )
                          })()}
                        </td>
                      </tr>
                      {expandedPedido === p.id && (
                        <tr>
                          <td colSpan={11} className="px-6 py-4 bg-gray-50 border-b border-gray-200">
                            {plataformaDePedidoGuardado(p) === 'gomarket' && p.destino === 'local' && (
                              <p className="text-xs text-gray-500 flex items-center gap-1.5 flex-wrap mb-3">
                                Destino: Local
                                <DepositoLocalSelect
                                  plataforma="gomarket" destino={p.destino} depositoLocal={depositosEnviados[p.id] ?? p.depositoLocal}
                                  proveedorNombre={p.proveedorNombre}
                                  enOtroDeposito={enOtroDeposito({ id: p.id, proveedorNombre: p.proveedorNombre, plataforma: 'gomarket', destino: p.destino, depositoLocal: depositosEnviados[p.id] ?? p.depositoLocal, codigos: p.items.map(i => i.productoCodigo) })}
                                  onChange={d => cambiarDepositoEnviado(p, d)}
                                />
                              </p>
                            )}
                            {editingPedidoId === p.id ? (
                              <>
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="border-b border-gray-200">
                                      <th className="text-left py-1.5 font-medium text-gray-500">Producto</th>
                                      <th className="text-center py-1.5 font-medium text-gray-500">Cant.</th>
                                      <th className="text-right py-1.5 font-medium text-gray-500">Precio unit.</th>
                                      <th className="text-right py-1.5 font-medium text-gray-500">Subtotal</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {editingItems.map((item, idx) => (
                                      <tr key={idx} className="border-b border-gray-100">
                                        <td className="py-1.5 text-gray-800">{item.productoNombre}</td>
                                        <td className="py-1.5 text-center">
                                          <input
                                            type="number"
                                            min="0"
                                            value={item.cantidad}
                                            onChange={(e) => {
                                              const val = parseInt(e.target.value) || 0
                                              setEditingItems(prev => prev.map((it, i) => i === idx ? { ...it, cantidad: val } : it))
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                            className="w-16 px-2 py-1 text-center border border-gray-300 rounded text-xs"
                                          />
                                        </td>
                                        <td className="py-1.5 text-right text-gray-600">{formatearMoneda(item.precio)}</td>
                                        <td className="py-1.5 text-right font-medium text-gray-800">{formatearMoneda(item.precio * item.cantidad)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                  <tfoot>
                                    {(() => {
                                      const netoEdit = editingItems.reduce((s, i) => s + i.precio * i.cantidad, 0)
                                      return (
                                        <>
                                          <tr><td colSpan={3} className="pt-2 text-right text-gray-500">Neto:</td><td className="pt-2 text-right text-gray-700">{formatearMoneda(netoEdit)}</td></tr>
                                          <tr><td colSpan={3} className="text-right text-gray-400">IVA 21%:</td><td className="text-right text-gray-400">{formatearMoneda(netoEdit * 0.21)}</td></tr>
                                          <tr><td colSpan={3} className="text-right font-bold text-blue-700">Total:</td><td className="text-right font-bold text-blue-700">{formatearMoneda(netoEdit * 1.21)}</td></tr>
                                        </>
                                      )
                                    })()}
                                  </tfoot>
                                </table>
                                <p className="text-[11px] text-amber-600 mt-2">Los items con cantidad 0 se eliminarán del pedido.</p>
                                <div className="mt-3 flex gap-2 justify-end">
                                  <button
                                    onClick={(e) => { e.stopPropagation(); setEditingPedidoId(null) }}
                                    className="px-4 py-2 text-xs text-gray-600 hover:text-gray-800 transition-colors"
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    onClick={async (e) => {
                                      e.stopPropagation()
                                      if (!confirm('¿Guardar los cambios en este pedido enviado?')) return
                                      const r = await modificarItemsPedido(p.id, editingItems)
                                      if ('error' in r) alert(r.error)
                                      setEditingPedidoId(null)
                                      router.refresh()
                                    }}
                                    className="px-5 py-2 text-xs bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors"
                                  >
                                    Guardar cambios
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="border-b border-gray-200">
                                      <th
                                        className="w-9 py-1.5 text-left text-[10px] font-normal tabular-nums text-gray-400"
                                        title="Items cotejados contra la factura (solo control, no bloquea nada)"
                                      >
                                        {(() => {
                                          const n = p.items.filter(i => (cotejados[p.id] ?? []).includes(i.productoId)).length
                                          return n > 0 ? <span className={n === p.items.length ? 'text-emerald-600' : ''}>{n}/{p.items.length}</span> : null
                                        })()}
                                      </th>
                                      <th className="text-left py-1.5 font-medium text-gray-500">Codigo</th>
                                      <th className="text-left py-1.5 font-medium text-gray-500">Producto</th>
                                      <th className="text-center py-1.5 font-medium text-gray-500">Cant.</th>
                                      <th className="text-right py-1.5 font-medium text-gray-500">Precio unit.</th>
                                      <th className="text-right py-1.5 font-medium text-gray-500">Subtotal</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {p.items.map((item, idx) => (
                                      <tr key={idx} className="border-b border-gray-100">
                                        <td className="py-1.5">
                                          <input
                                            type="checkbox"
                                            checked={(cotejados[p.id] ?? []).includes(item.productoId)}
                                            title="Cotejado con la factura"
                                            aria-label={`Cotejado con la factura: ${item.productoNombre}`}
                                            className="block w-3 h-3 accent-emerald-600 cursor-pointer opacity-40 hover:opacity-100 checked:opacity-100 transition-opacity"
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={async (e) => {
                                              const valor = e.target.checked
                                              setCotejados(prev => {
                                                const resto = (prev[p.id] ?? []).filter(k => k !== item.productoId)
                                                return { ...prev, [p.id]: valor ? [...resto, item.productoId] : resto }
                                              })
                                              const r = await setItemCotejado(p.id, item.productoId, valor)
                                              if ('error' in r) alert(r.error)
                                            }}
                                          />
                                        </td>
                                        <td className="py-1.5 text-gray-500 font-mono text-[11px]">{item.productoCodigo || '-'}</td>
                                        <td className="py-1.5 text-gray-800">{item.productoNombre}</td>
                                        <td className="py-1.5 text-center text-gray-600">{item.cantidad}</td>
                                        <td className="py-1.5 text-right text-gray-600">{formatearMoneda(item.precio)}</td>
                                        <td className="py-1.5 text-right font-medium text-gray-800">{formatearMoneda(item.precio * item.cantidad)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                  <tfoot>
                                    <tr><td colSpan={5} className="pt-2 text-right text-gray-500">Neto:</td><td className="pt-2 text-right text-gray-700">{formatearMoneda(totalNeto)}</td></tr>
                                    <tr><td colSpan={5} className="text-right text-gray-400">IVA 21%:</td><td className="text-right text-gray-400">{formatearMoneda(totalNeto * 0.21)}</td></tr>
                                    <tr><td colSpan={5} className="text-right font-bold text-blue-700">Total:</td><td className="text-right font-bold text-blue-700">{formatearMoneda(totalConIva)}</td></tr>
                                  </tfoot>
                                </table>
                                {p.enviadoPor && <p className="text-xs text-gray-400 mt-2">Enviado por {p.enviadoPor}</p>}

                                {/* PDF download */}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    // Reconstruct nota for PDF
                                    const nota: NotaPedido = {
                                      id: p.id,
                                      proveedor: { id: p.proveedorId, nombre: p.proveedorNombre, whatsapp: p.proveedorWhatsapp || '', email: p.proveedorEmail || '', direccion: '', notas: '' },
                                      items: p.items.map(i => ({
                                        id: `${i.productoId}-${i.proveedorId}`,
                                        producto: { id: i.productoId, codigo: i.productoCodigo, nombre: i.productoNombre, categoria: '' },
                                        proveedor: { id: i.proveedorId, nombre: i.proveedorNombre, whatsapp: i.proveedorWhatsapp || '', email: i.proveedorEmail || '', direccion: '', notas: '' },
                                        precio: i.precio,
                                        plazo: i.plazo,
                                        cantidad: i.cantidad,
                                      })),
                                      estado: p.estado,
                                      fecha: p.fecha,
                                    }
                                    downloadPDF(nota)
                                  }}
                                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                  Descargar PDF
                                </button>

                                {/* IMEI upload/download — las compras GOmarket van por cantidad, sin IMEIs */}
                                {plataformaDePedidoGuardado(p) !== 'gomarket' && (
                                  <ImeiFileSection pedidoId={p.id} proveedorNombre={p.proveedorNombre} fecha={p.fecha} imeiData={p.imeiFile} />
                                )}

                                {/* Estado de sincronizacion con GOcelular / GOmarket */}
                                <GocelularChip
                                  pedidoId={p.id}
                                  gocelular={p.gocelular}
                                  ingresoStockAt={ingresosStock[p.id] || p.ingresoStockAt}
                                  soloAddons={p.items.every(i => (categoriaPorProducto.get(i.productoId) ?? 'Celulares') !== 'Celulares')}
                                  plataforma={plataformaDePedidoGuardado(p)}
                                />

                                {/* Modificar / Cancelar pedido */}
                                <div className="mt-4 pt-3 border-t border-gray-200 flex justify-between">
                                  {p.gocelular?.estado === 'informado' ? (
                                    <p className="py-2 text-xs text-gray-500">🔒 Ya informado: no se puede modificar ni cancelar.</p>
                                  ) : (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setEditingPedidoId(p.id)
                                        setEditingItems(p.items.map(i => ({ ...i })))
                                      }}
                                      className="px-4 py-2 text-xs text-blue-600 border border-blue-300 rounded-lg hover:bg-blue-50 transition-colors"
                                    >
                                      Modificar pedido
                                    </button>
                                  )}
                                  {p.gocelular?.estado !== 'informado' && (
                                    <button
                                      onClick={async (e) => {
                                        e.stopPropagation()
                                        const motivo = prompt('Motivo de cancelacion (ej: proveedor sin stock, error, etc.):')
                                        if (!motivo) return
                                        if (!confirm(`¿Cancelar este pedido de ${p.proveedorNombre}? Se eliminara permanentemente.\n\nMotivo: ${motivo}`)) return
                                        const r = await eliminarPedido(p.id)
                                        if ('error' in r) alert(r.error)
                                        router.refresh()
                                      }}
                                      className="px-4 py-2 text-xs text-red-600 border border-red-300 rounded-lg hover:bg-red-50 transition-colors"
                                    >
                                      Cancelar pedido
                                    </button>
                                  )}
                                </div>
                              </>
                            )}
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Send modal */}
      {sendModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-lg shadow border border-gray-200 p-6 w-full max-w-sm">
            <h3 className="text-lg font-semibold text-gray-900 mb-2">Enviar Nota de Pedido</h3>
            <p className="text-sm text-gray-500 mb-6">
              Proveedor: {sendModal.nota.proveedor.nombre}
            </p>
            <div className="space-y-3">
              <button
                onClick={() => openWhatsApp(sendModal.nota)}
                className="w-full flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-lg hover:bg-green-100 transition-colors"
              >
                <svg className="w-5 h-5 text-green-600" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                </svg>
                <div className="text-left">
                  <p className="font-medium text-green-800 text-sm">WhatsApp</p>
                  <p className="text-xs text-green-600">{sendModal.nota.proveedor.whatsapp || 'Sin numero'}</p>
                </div>
              </button>
              <button
                onClick={() => enviarPorEmail(sendModal.nota)}
                disabled={emailEnviando || !sendModal.nota.proveedor.email}
                className="w-full flex items-center gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-60 transition-colors"
              >
                <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
                <div className="text-left">
                  <p className="font-medium text-blue-800 text-sm">
                    {emailEnviando ? 'Enviando...' : 'Email directo (sin precios)'}
                  </p>
                  <p className="text-xs text-blue-600">{sendModal.nota.proveedor.email || 'Sin email'}</p>
                </div>
              </button>
              {emailError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{emailError}</p>
              )}
            </div>
            <div className="mt-4 text-right">
              <button
                onClick={() => setSendModal(null)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// Facturas del proveedor directo en la fila de Enviados (sin desplegar el
// pedido). Hasta 6 por pedido: un chip numerado por factura (click = URL
// firmada del bucket privado 'facturas-pedidos', ✕ al lado la borra) y "+"
// para agregar otra.
function FacturaCell({ pedidoId, facturas, comprobantes }: { pedidoId: string; facturas: { path: string; nombre: string; subidaAt: string }[]; comprobantes: ComprobanteVista[] }) {
  const router = useRouter()
  const [subiendo, setSubiendo] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null) // path en acción (abrir/borrar)
  const [error, setError] = useState<string | null>(null)

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setSubiendo(true)
    setError(null)
    try {
      const fd = new FormData()
      fd.append('factura', file)
      const res = await subirFacturaPedido(pedidoId, fd)
      if ('error' in res && res.error) setError(res.error)
      else router.refresh()
    } catch {
      setError('No se pudo subir — reintentá')
    } finally {
      setSubiendo(false)
    }
  }

  async function handleVer(path: string) {
    setOcupado(path)
    setError(null)
    try {
      const res = await getFacturaPedidoUrl(pedidoId, path)
      if ('url' in res && res.url) window.open(res.url, '_blank')
      else setError('error' in res && res.error ? res.error : 'No se pudo abrir')
    } finally {
      setOcupado(null)
    }
  }

  async function handleBorrar(f: { path: string; nombre: string }) {
    if (!window.confirm(`¿Borrar la factura "${f.nombre}"?`)) return
    setOcupado(f.path)
    setError(null)
    try {
      const res = await eliminarFacturaPedido(pedidoId, f.path)
      if ('error' in res && res.error) setError(res.error)
      else router.refresh()
    } finally {
      setOcupado(null)
    }
  }

  const botonAgregar = (
    <label className={`px-2 py-1 text-xs rounded cursor-pointer transition-colors ${facturas.length === 0 ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'text-indigo-500 hover:text-indigo-700 border border-dashed border-indigo-300'} ${subiendo ? 'opacity-50' : ''}`}>
      {subiendo ? 'Subiendo...' : facturas.length === 0 ? 'Cargar' : '+'}
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls" className="hidden" onChange={handleUpload} disabled={subiendo} />
    </label>
  )

  return (
    <div className="flex flex-col items-center gap-0.5">
      <div className="flex items-center justify-center gap-1 flex-wrap max-w-[150px]">
        {facturas.map((f, i) => (
          <span key={f.path} className="inline-flex items-center rounded bg-indigo-100 overflow-hidden">
            <button
              onClick={() => handleVer(f.path)}
              disabled={ocupado === f.path}
              title={f.nombre}
              className="px-1.5 py-1 text-xs text-indigo-700 hover:bg-indigo-200 transition-colors disabled:opacity-50"
            >
              {ocupado === f.path ? '...' : `F${i + 1}`}
            </button>
            <button
              onClick={() => handleBorrar(f)}
              disabled={ocupado === f.path}
              title={`Borrar ${f.nombre}`}
              className="px-1 py-1 text-[10px] text-indigo-300 hover:text-red-600 transition-colors"
            >
              ✕
            </button>
          </span>
        ))}
        {facturas.length < 6 && botonAgregar}
      </div>
      {/* Estado del egreso por factura; las anteriores al cambio no tienen fila y no muestran nada */}
      {facturas.map((f, i) => {
        const c = comprobantes.find((x) => x.factura_path === f.path)
        if (!c) return null
        const alerta = c.estado === 'para_revisar' || c.estado === 'error_lectura'
        return (
          <span key={f.path} className={`text-[10px] max-w-[150px] leading-tight ${alerta ? 'text-amber-700' : 'text-gray-500'}`}>
            F{i + 1}: {textoEstado(c)}
          </span>
        )
      })}
      {error && <span className="text-[10px] text-red-600 max-w-[140px]">{error}</span>}
    </div>
  )
}

function ImeiFileSection({ pedidoId, proveedorNombre, fecha, imeiData }: { pedidoId: string; proveedorNombre: string; fecha: string; imeiData?: string }) {
  const router = useRouter()
  const [uploading, setUploading] = useState(false)
  const [localData, setLocalData] = useState(imeiData)

  function isBase64(str: string): boolean {
    if (str.length < 50) return false
    return /^[A-Za-z0-9+/\n]+=*$/.test(str.slice(0, 200))
  }

  function handleDownload() {
    if (!localData) return
    if (isBase64(localData)) {
      const byteChars = atob(localData)
      const byteArray = new Uint8Array(byteChars.length)
      for (let i = 0; i < byteChars.length; i++) byteArray[i] = byteChars.charCodeAt(i)
      const blob = new Blob([byteArray], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `IMEI_${proveedorNombre.replace(/\s+/g, '_')}_${fecha.replace(/\//g, '-')}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } else {
      // Legacy: datos guardados como texto plano
      const blob = new Blob([localData], { type: 'text/csv' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `IMEI_${proveedorNombre.replace(/\s+/g, '_')}_${fecha.replace(/\//g, '-')}.csv`
      a.click()
      URL.revokeObjectURL(url)
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    const base64: string = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve((reader.result as string).split(',')[1])
      reader.readAsDataURL(file)
    })
    try {
      await subirImeiPedido(pedidoId, base64)
      setLocalData(base64)
      router.refresh()
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="mt-4 pt-3 border-t border-gray-200">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-600">IMEI</p>
        <div className="flex gap-2">
          {localData ? (
            <button onClick={handleDownload} className="px-3 py-1 text-xs bg-green-100 text-green-700 rounded-lg hover:bg-green-200 transition-colors">
              Descargar IMEI
            </button>
          ) : (
            <span className="text-xs text-gray-400">Sin archivo</span>
          )}
          <label className={`px-3 py-1 text-xs bg-blue-100 text-blue-700 rounded-lg hover:bg-blue-200 transition-colors cursor-pointer ${uploading ? 'opacity-50' : ''}`}>
            {uploading ? 'Subiendo...' : localData ? 'Reemplazar' : 'Cargar Excel'}
            <input type="file" accept=".csv,.xlsx,.xls,.txt" className="hidden" onChange={handleUpload} disabled={uploading} />
          </label>
        </div>
      </div>
    </div>
  )
}

function GocelularChip({ pedidoId, gocelular, ingresoStockAt, soloAddons, plataforma = 'gocelular' }: {
  pedidoId: string
  gocelular?: PedidoGuardado['gocelular']
  ingresoStockAt?: string
  soloAddons: boolean
  plataforma?: Plataforma
}) {
  const router = useRouter()
  const [enviando, setEnviando] = useState(false)
  const [expandido, setExpandido] = useState(false)
  const [verAvisos, setVerAvisos] = useState(false)
  const [validando, setValidando] = useState(false)
  const [validacion, setValidacion] = useState<{ ok: boolean; mensajes: string[] } | null>(null)

  // Dry run contra GOmarket (mode validate): corre toda la validación de
  // GOcelular sin escribir nada — sirve mientras el apply siga apagado
  async function validar() {
    setValidando(true)
    setValidacion(null)
    try {
      const { validarCompraGomarket } = await import('@/lib/actions/purchase-webhook')
      setValidacion(await validarCompraGomarket(pedidoId))
    } catch {
      setValidacion({ ok: false, mensajes: ['No se pudo correr la validación — reintentá'] })
    } finally {
      setValidando(false)
    }
  }

  async function disparar() {
    setEnviando(true)
    try {
      const { informarCompraGocelular } = await import('@/lib/actions/purchase-webhook')
      await informarCompraGocelular(pedidoId)
    } catch {
      // el estado persistido en el pedido (via router.refresh) mostrara el error si lo hubo
    } finally {
      setEnviando(false)
      router.refresh()
    }
  }

  const sistema = plataforma === 'gomarket' ? 'GOmarket' : 'GOcelular'
  const estado = gocelular?.estado ?? 'no_enviado'
  const chips: Record<string, { label: string; cls: string }> = {
    no_enviado: { label: `${sistema}: sin informar`, cls: 'bg-gray-100 text-gray-500 border-gray-300' },
    validacion_fallida: { label: `${sistema}: validación fallida`, cls: 'bg-red-50 text-red-700 border-red-200' },
    error_reintentable: { label: `${sistema}: error de envío`, cls: 'bg-amber-50 text-amber-700 border-amber-200' },
    rechazado: { label: `${sistema}: rechazado`, cls: 'bg-red-50 text-red-700 border-red-200' },
    informado: { label: `${sistema}: informado ✓`, cls: 'bg-green-50 text-green-700 border-green-200' },
  }
  const c = chips[estado]
  // Progreso de ingreso al deposito de Andreani detectado por sync-ingresos
  const enIngreso = estado === 'informado' && !gocelular?.ingresoDetectadoAt
    && (gocelular?.unidadesTotales ?? 0) > 0
  // Marcado a mano como ingresado pero el deposito todavia no lo respalda
  const sinRespaldo = ingresoSinRespaldo({ ingresoStockAt, gocelular })
  const labelChip = gocelular?.ingresoDetectadoAt
    ? `${sistema}: ingresado al stock ✓✓`
    : sinRespaldo
      ? `⚠ marcado ingresado · Andreani recibió ${gocelular!.unidadesIngresadas ?? 0}/${gocelular!.unidadesTotales}`
      : enIngreso
        ? `${c.label} · stock ${gocelular!.unidadesIngresadas ?? 0}/${gocelular!.unidadesTotales}`
        : c.label
  const clsChip = sinRespaldo ? 'bg-amber-50 text-amber-700 border-amber-300' : c.cls
  const tieneDetalle = (gocelular?.errores?.length ?? 0) > 0 || (gocelular?.pendingAliases?.length ?? 0) > 0 || estado === 'informado'

  return (
    <div className="mt-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => tieneDetalle && setExpandido(!expandido)}
          className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${clsChip} ${tieneDetalle ? 'cursor-pointer' : 'cursor-default'}`}
        >
          {labelChip}{tieneDetalle ? (expandido ? ' ▴' : ' ▾') : ''}
        </button>
        {/* Compras GOmarket y de solo accesorios no tienen Excel de IMEIs que dispare
            el envío automático: se informan con este botón */}
        {estado === 'no_enviado' && (soloAddons || plataforma === 'gomarket') && (
          <button onClick={disparar} disabled={enviando}
            className="text-[11px] px-2 py-0.5 bg-gray-900 text-white rounded-full disabled:opacity-50">
            {enviando ? 'Enviando...' : `Informar a ${sistema}`}
          </button>
        )}
        {plataforma === 'gomarket' && estado !== 'informado' && (
          <button onClick={validar} disabled={validando || enviando}
            className="text-[11px] px-2 py-0.5 border border-violet-300 text-violet-700 rounded-full hover:bg-violet-50 disabled:opacity-50">
            {validando ? 'Validando...' : 'Probar (validate)'}
          </button>
        )}
        {estado === 'validacion_fallida' && (
          <button onClick={disparar} disabled={enviando}
            className="text-[11px] px-2 py-0.5 bg-gray-900 text-white rounded-full disabled:opacity-50">
            {enviando ? 'Enviando...' : 'Revalidar y enviar'}
          </button>
        )}
        {estado === 'error_reintentable' && (
          <button onClick={disparar} disabled={enviando}
            className="text-[11px] px-2 py-0.5 bg-gray-900 text-white rounded-full disabled:opacity-50">
            {enviando ? 'Enviando...' : 'Reintentar'}
          </button>
        )}
        {estado === 'rechazado' && gocelular?.codigoError !== 'purchase_conflict' && (
          <button onClick={disparar} disabled={enviando}
            className="text-[11px] px-2 py-0.5 bg-gray-900 text-white rounded-full disabled:opacity-50">
            {enviando ? 'Enviando...' : 'Reintentar'}
          </button>
        )}
      </div>
      {validacion && (
        <div className="mt-1.5 text-[11px] space-y-0.5">
          {validacion.mensajes.map((m, i) => (
            <p key={`${i}-${m.slice(0, 40)}`} className={validacion.ok ? (i === 0 ? 'text-green-700' : 'text-gray-500') : 'text-red-600'}>
              {validacion.ok && i === 0 ? '✓ ' : '• '}{m}
            </p>
          ))}
        </div>
      )}
      {expandido && gocelular && (
        <div className="mt-1.5 text-[11px] space-y-0.5 max-h-40 overflow-y-auto">
          {estado === 'informado' && (
            <p className="text-green-700">
              {gocelular.purchaseId && <>purchase_id: <span className="font-mono">{gocelular.purchaseId}</span></>}
              {gocelular.enviadoAt && ` · ${new Date(gocelular.enviadoAt).toLocaleString('es-AR')}`}
              {gocelular.batches?.map(b => ` · ${b.units} ${b.type === 'device' ? 'celulares' : 'accesorios'}`).join('')}
            </p>
          )}
          {estado === 'informado' && gocelular.ingresoDetectadoAt && (
            <p className="text-green-700">
              Ingresado al stock de Andreani el {new Date(gocelular.ingresoDetectadoAt).toLocaleString('es-AR')}
              {gocelular.unidadesTotales ? ` (${gocelular.unidadesIngresadas}/${gocelular.unidadesTotales} unidades)` : ''}
            </p>
          )}
          {sinRespaldo && (
            <p className="text-amber-700">
              El pedido figura ingresado al stock el {new Date(ingresoStockAt!).toLocaleDateString('es-AR')}, pero en {sistema}
              {' '}{gocelular.unidadesIngresadas ?? 0} de {gocelular.unidadesTotales} unidades siguen en tránsito a Andreani.
              Se corrige solo cuando el depósito las reciba.
            </p>
          )}
          {(gocelular.errores ?? []).map((e, i) => <p key={`${i}-${e.slice(0, 40)}`} className="text-red-600">• {e}</p>)}
          {(gocelular.pendingAliases ?? []).length > 0 && (
            <p className={estado === 'informado' ? 'text-gray-500' : 'text-amber-600'}>
              SKUs pendientes de alias (GOcelular los resuelve, no requiere acción): {gocelular.pendingAliases!.map(a => a.sku).join(', ')}
            </p>
          )}
          {/* Con el envío ya informado los warnings son avisos históricos de la validación
              previa, no pendientes: van colapsados y en gris para no teñir todo de naranja */}
          {(gocelular.warnings ?? []).length > 0 && (estado === 'informado' ? (
            <>
              <button onClick={() => setVerAvisos(!verAvisos)} className="text-gray-500 hover:text-gray-700">
                {verAvisos ? '▴' : '▸'} {gocelular.warnings!.length} avisos de la validación previa al envío (sin acción pendiente)
              </button>
              {verAvisos && gocelular.warnings!.map((w, i) => <p key={`${i}-${w.slice(0, 40)}`} className="text-gray-500">• {w}</p>)}
            </>
          ) : (
            gocelular.warnings!.map((w, i) => <p key={`${i}-${w.slice(0, 40)}`} className="text-amber-600">• {w}</p>)
          ))}
        </div>
      )}
    </div>
  )
}
