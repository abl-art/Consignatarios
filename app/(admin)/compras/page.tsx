export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

import Link from 'next/link'
import { getProveedores, getProductos, getPedidos, getLineasDisponibles, getLastSyncCheques } from '@/lib/actions/compras'
import { getFacturasEnvios } from '@/lib/actions/envios'
import PlazoEntrega from './PlazoEntrega'
import ComprasAnalisis from './ComprasAnalisis'
import LineasDisponiblesChart from './LineasDisponiblesChart'
import TransitoModelos from './TransitoModelos'

export default async function ComprasPage() {
  const [proveedores, productos, pedidos, lineas, lastSync, facturasEnvios] = await Promise.all([
    getProveedores(),
    getProductos(),
    getPedidos(),
    getLineasDisponibles(),
    getLastSyncCheques(),
    getFacturasEnvios(),
  ])

  const pedidosEnTransito = pedidos.filter(p => p.estado === 'enviado' && !p.entregadoAt)
  const enTransito = pedidosEnTransito.length

  // Resumen por modelo en tránsito
  const transitoPorModelo: Record<string, { cantidad: number; proveedores: Set<string> }> = {}
  for (const ped of pedidosEnTransito) {
    for (const item of ped.items || []) {
      const key = item.productoNombre
      if (!transitoPorModelo[key]) transitoPorModelo[key] = { cantidad: 0, proveedores: new Set() }
      transitoPorModelo[key].cantidad += item.cantidad
      transitoPorModelo[key].proveedores.add(ped.proveedorNombre)
    }
  }
  const transitoModelos = Object.entries(transitoPorModelo)
    .map(([modelo, d]) => ({ modelo, cantidad: d.cantidad, proveedores: Array.from(d.proveedores) }))
    .sort((a, b) => b.cantidad - a.cantidad)

  // Calcular plazos de entrega por proveedor y categoría
  const prodCatMap: Record<string, string> = {}
  productos.forEach((p: { nombre: string; categoria: string }) => { prodCatMap[p.nombre.toLowerCase()] = p.categoria })

  interface PlazoData {
    proveedor: string
    categoria: string
    dias: number
  }
  const plazos: PlazoData[] = []
  for (const p of pedidos) {
    if (!p.confirmadoAt || !p.entregadoAt) continue
    const dias = Math.round((new Date(p.entregadoAt).getTime() - new Date(p.confirmadoAt).getTime()) / (1000 * 60 * 60 * 24))
    // Determinar categoría del pedido por su primer item
    const primerItem = p.items?.[0]
    const cat = primerItem ? (prodCatMap[primerItem.productoNombre?.toLowerCase()] || 'Celulares') : 'Celulares'
    plazos.push({ proveedor: p.proveedorNombre, categoria: cat, dias })
  }

  const cards = [
    {
      href: '/compras/proveedores',
      title: 'Proveedores',
      description: 'Gestionar proveedores, contactos y datos fiscales',
      count: proveedores.length,
      countLabel: 'proveedores registrados',
      color: 'indigo',
      iconPath: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4',
    },
    {
      href: '/compras/modelos',
      title: 'Modelos y Precios',
      description: 'Catálogo de productos y precios por proveedor',
      count: productos.length,
      countLabel: 'productos en catálogo',
      color: 'emerald',
      iconPath: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
    },
    {
      href: '/compras/gestor',
      title: 'Gestor de Pedidos',
      description: 'Crear pedidos, generar notas y enviar a proveedores',
      count: enTransito,
      countLabel: 'pedidos en tránsito',
      color: 'blue',
      iconPath: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01',
    },
    {
      href: '/compras/envios',
      title: 'Envíos',
      description: 'Control de facturación de Andreani y conciliación de envíos',
      count: facturasEnvios.length,
      countLabel: 'facturas cargadas',
      color: 'orange',
      iconPath: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
    },
    {
      href: '/compras/cta-cte-ns',
      title: 'Cta Cte Prov NS',
      description: 'Cuenta corriente de proveedores según NetSuite: facturas, pagos y saldos',
      count: '' as const,
      countLabel: 'NetSuite · GO Celular',
      color: 'violet',
      iconPath: 'M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z',
    },
    {
      href: '/compras/forecast',
      title: 'Forecast de Compras',
      description: 'Compra sugerida por modelo y addon desde la proyección de venta propia',
      count: '' as const,
      countLabel: 'proyección propia · 4 meses',
      color: 'rose',
      iconPath: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6',
    },
    {
      href: '/compras/importar',
      title: 'Importar lista',
      description: 'Subí la lista de un proveedor y mirá nuevos, precios cambiados y errores',
      count: '' as const,
      countLabel: 'vista previa · no guarda nada',
      color: 'teal',
      iconPath: 'M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12',
    },
    {
      href: '/compras/notas',
      title: 'Notas de pedido',
      description: 'Lo que se va sumando a cada proveedor al confirmar importaciones con cantidades',
      count: '' as const,
      countLabel: 'notas abiertas · solo lectura',
      color: 'cyan',
      iconPath: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
    },
  ]

  const colorClasses: Record<string, { bg: string; text: string; border: string; badge: string }> = {
    indigo: { bg: 'bg-indigo-600', text: 'text-indigo-600', border: 'border-indigo-200', badge: 'bg-indigo-100 text-indigo-700' },
    emerald: { bg: 'bg-emerald-600', text: 'text-emerald-600', border: 'border-emerald-200', badge: 'bg-emerald-100 text-emerald-700' },
    blue: { bg: 'bg-blue-600', text: 'text-blue-600', border: 'border-blue-200', badge: 'bg-blue-100 text-blue-700' },
    orange: { bg: 'bg-orange-600', text: 'text-orange-600', border: 'border-orange-200', badge: 'bg-orange-100 text-orange-700' },
    violet: { bg: 'bg-violet-600', text: 'text-violet-600', border: 'border-violet-200', badge: 'bg-violet-100 text-violet-700' },
    rose: { bg: 'bg-rose-600', text: 'text-rose-600', border: 'border-rose-200', badge: 'bg-rose-100 text-rose-700' },
    teal: { bg: 'bg-teal-600', text: 'text-teal-600', border: 'border-teal-200', badge: 'bg-teal-100 text-teal-700' },
    cyan: { bg: 'bg-cyan-700', text: 'text-cyan-700', border: 'border-cyan-200', badge: 'bg-cyan-100 text-cyan-800' },
  }

  return (
    <div className="p-4 md:p-6">
      <div className="flex items-center gap-3 mb-1">
        <h1 className="text-2xl font-bold text-gray-900">Compras</h1>
        <a
          href="/compras/manual"
          target="_blank"
          rel="noreferrer"
          className="text-xs font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-3 py-1 hover:bg-violet-100"
          title="Las 6 tarjetas y el proceso completo de un pedido: Forecast → Gestor → informe a GOcelular — con capturas"
        >
          📖 Manual operativo
        </a>
      </div>
      <p className="text-sm text-gray-500 mb-8">Gestión de proveedores, productos y pedidos de compra</p>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {cards.map((card) => {
          const c = colorClasses[card.color]
          return (
            <Link
              key={card.href}
              href={card.href}
              className={`bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-lg transition-shadow group`}
            >
              <div className={`${c.bg} px-5 py-4 flex items-center gap-3`}>
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={card.iconPath} />
                </svg>
                <h2 className="text-lg font-semibold text-white">{card.title}</h2>
              </div>
              <div className="p-5">
                <p className="text-sm text-gray-500 mb-4">{card.description}</p>
                <span className={`inline-block px-3 py-1 text-xs font-semibold rounded-full ${c.badge}`}>
                  {card.count} {card.countLabel}
                </span>
              </div>
            </Link>
          )
        })}
      </div>

      <LineasDisponiblesChart lineas={lineas} lastSync={lastSync} />

      <TransitoModelos modelos={transitoModelos} enTransito={enTransito} />

      {/* Plazo promedio de entrega */}
      {plazos.length > 0 && <PlazoEntrega data={plazos} />}

      {/* Análisis de compras */}
      <ComprasAnalisis pedidos={pedidos} productoCategorias={
        (productos as { nombre: string; categoria: string }[]).reduce<Record<string, string>>((m, p) => { m[p.nombre] = p.categoria; return m }, {})
      } />
    </div>
  )
}
