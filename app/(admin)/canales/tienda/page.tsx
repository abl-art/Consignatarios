import Link from 'next/link'
import TarjetasTienda, { ICONO } from './TarjetasTienda'

export default function TiendaPage() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <Link href="/canales" className="text-gray-400 hover:text-gray-600 text-sm">← Canales</Link>
      <h1 className="text-2xl font-bold text-gray-900 mb-1 mt-2">Tienda Online</h1>
      <p className="text-sm text-gray-500 mb-6">Elegí la tienda para ver su desempeño, sus imágenes o entrar a la web</p>
      <TarjetasTienda
        columnas={2}
        tarjetas={[
          { href: '/canales/tienda/gocelular', titulo: 'GOcelular', descripcion: 'Celulares y accesorios — gocelular.gocuotas.com', color: 'bg-emerald-600', icono: ICONO.celular },
          { href: '/canales/tienda/gomarket', titulo: 'GOmarket', descripcion: 'Electrodomésticos, TV y tecnología — gomarket.gocuotas.com', color: 'bg-violet-600', icono: ICONO.hogar },
        ]}
      />
    </div>
  )
}
