import Link from 'next/link'
import TarjetasTienda, { ICONO } from '../TarjetasTienda'

export default function TiendaGOcelularPage() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="flex items-center gap-3">
        <Link href="/canales/tienda" className="text-gray-400 hover:text-gray-600 text-sm">← Tienda Online</Link>
        <span className="text-gray-300 text-sm">/</span>
        <Link href="/canales" className="text-gray-400 hover:text-gray-600 text-sm">← Canales</Link>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mb-1 mt-2">Tienda GOcelular</h1>
      <p className="text-sm text-gray-500 mb-6">Celulares y accesorios con financiación GOcuotas</p>
      <TarjetasTienda
        columnas={3}
        tarjetas={[
          { href: 'https://gocelular.gocuotas.com/tienda', titulo: 'Ir a la Tienda', descripcion: 'Abrir la tienda de GOcelular', color: 'bg-emerald-600', icono: ICONO.carrito, externo: true },
          { href: '/canales/tienda/desempeno', titulo: 'Desempeño', descripcion: 'Funnel de conversión por canal, revenue y modelos más vendidos', color: 'bg-blue-600', icono: ICONO.barras },
          { href: '/canales/tienda/imagenes?tienda=gocelular', titulo: 'Imágenes Tienda', descripcion: 'Subí fotos de la web y salen en el formato estándar de la tienda, listas para cargar', color: 'bg-violet-600', icono: ICONO.imagen },
        ]}
      />
    </div>
  )
}
