export const dynamic = 'force-dynamic'

import Link from 'next/link'

const canales = [
  {
    href: '/canales/tienda',
    title: 'Tienda Online',
    description: 'GOcelular y GOmarket: ecommerce directo al consumidor con financiación GOcuotas',
    color: 'emerald',
    iconPath: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 100 4 2 2 0 000-4z',
  },
  {
    href: '/terceros',
    title: 'Venta a Terceros',
    description: 'Merchants externos que venden con la plataforma GOcuotas',
    color: 'blue',
    iconPath: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4',
  },
  {
    href: '/canales/afiliados',
    title: 'Afiliados',
    description: 'Red de afiliados y call center para venta directa',
    color: 'purple',
    iconPath: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z',
  },
  {
    href: '/canales/mayoristas',
    title: 'Mayoristas',
    description: 'Venta mayorista con proformas y cuenta corriente',
    color: 'rose',
    iconPath: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
  },
  {
    href: '/canales/proyeccion',
    title: 'Proyección de Ventas',
    description: 'Proyectado vs Real por canal — tendencia propia y estacionalidad GOcuotas',
    color: 'amber',
    iconPath: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z',
  },
  {
    href: '/canales/lista-precios',
    title: 'Lista de Precios',
    description: 'PVP por modelo desde el costo sin IVA con múltiplo editable',
    color: 'teal',
    iconPath: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  },
  {
    href: '/upselling',
    title: 'Upselling',
    description: 'Clientes con todas las cuotas pagas — contacto, notas y recompras',
    color: 'indigo',
    iconPath: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6',
  },
  {
    href: 'https://drive.google.com/drive/folders/1Yr4u9OjJ6r4ct90Au3_yy47RFkhWOlbC',
    title: 'Material Publicitario',
    description: 'Piezas de marketing y material gráfico en Drive',
    color: 'orange',
    iconPath: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
    external: true,
  },
]

const colorClasses: Record<string, { bg: string; badge: string }> = {
  emerald: { bg: 'bg-emerald-600', badge: 'bg-emerald-100 text-emerald-700' },
  blue: { bg: 'bg-blue-600', badge: 'bg-blue-100 text-blue-700' },
  purple: { bg: 'bg-purple-600', badge: 'bg-purple-100 text-purple-700' },
  rose: { bg: 'bg-rose-600', badge: 'bg-rose-100 text-rose-700' },
  amber: { bg: 'bg-amber-600', badge: 'bg-amber-100 text-amber-700' },
  teal: { bg: 'bg-teal-600', badge: 'bg-teal-100 text-teal-700' },
  indigo: { bg: 'bg-indigo-600', badge: 'bg-indigo-100 text-indigo-700' },
  orange: { bg: 'bg-orange-600', badge: 'bg-orange-100 text-orange-700' },
}

export default function CanalesPage() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Canales de Comercialización</h1>
      <p className="text-sm text-gray-500 mb-6">Canales de comercialización</p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {canales.map((canal) => {
          const c = colorClasses[canal.color]
          const contenido = (
            <>
              <div className={`${c.bg} px-5 py-4 flex items-center gap-3`}>
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={canal.iconPath} />
                </svg>
                <h2 className="text-lg font-semibold text-white">{canal.title}</h2>
              </div>
              <div className="p-5">
                <p className="text-sm text-gray-500">{canal.description}</p>
              </div>
            </>
          )
          const clase = 'bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-lg transition-shadow group'
          return 'external' in canal && canal.external ? (
            <a key={canal.href} href={canal.href} target="_blank" rel="noopener noreferrer" className={clase}>
              {contenido}
            </a>
          ) : (
            <Link key={canal.href} href={canal.href} className={clase}>
              {contenido}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
