import Link from 'next/link'

// Tarjetas de la sección Tienda Online: la elección de tienda y las tres
// tarjetas de cada una (Ir a la Tienda, Desempeño, Imágenes Tienda).

export interface TarjetaTienda {
  href: string
  titulo: string
  descripcion: string
  /** Clase de fondo del encabezado, ej. 'bg-emerald-600' */
  color: string
  icono: string
  externo?: boolean
}

const CLASE = 'bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-lg transition-shadow'

export const ICONO = {
  carrito: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 100 4 2 2 0 000-4z',
  barras: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z',
  imagen: 'M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z',
  celular: 'M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z',
  hogar: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6',
} as const

export default function TarjetasTienda({ tarjetas, columnas }: { tarjetas: TarjetaTienda[]; columnas: 2 | 3 }) {
  return (
    <div className={`grid grid-cols-1 gap-6 ${columnas === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
      {tarjetas.map(t => {
        const contenido = (
          <>
            <div className={`${t.color} px-5 py-4 flex items-center gap-3`}>
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={t.icono} />
              </svg>
              <h2 className="text-lg font-semibold text-white">{t.titulo}</h2>
              {t.externo && (
                <svg className="w-4 h-4 text-white/60 ml-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-label="Abre en otra pestaña">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              )}
            </div>
            <div className="p-5">
              <p className="text-sm text-gray-500">{t.descripcion}</p>
            </div>
          </>
        )
        return t.externo ? (
          <a key={t.href} href={t.href} target="_blank" rel="noopener noreferrer" className={CLASE}>{contenido}</a>
        ) : (
          <Link key={t.href} href={t.href} className={CLASE}>{contenido}</Link>
        )
      })}
    </div>
  )
}
