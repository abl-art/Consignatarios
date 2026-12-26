import { redirect } from 'next/navigation'
import { sesionDespacho } from '@/lib/despacho-sesion'

export const metadata = { title: 'Despachos · Genesio Hogar' }

export default async function DespachoLayout({ children }: { children: React.ReactNode }) {
  const sesion = await sesionDespacho()
  if (!sesion) redirect('/login')

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
          <img src="/logo.png" alt="GOcelular" className="h-7" />
          <div className="leading-tight">
            <p className="text-sm font-semibold text-gray-900">Genesio Hogar · Despachos</p>
            <p className="text-xs text-gray-500">{sesion.soloLectura ? `${sesion.nombre} — vista de solo lectura` : `Hola, ${sesion.nombre}`}</p>
          </div>
          <form action="/api/auth/signout" method="post" className="ml-auto">
            <button type="submit" className="px-3 py-2 text-sm text-gray-500 rounded-lg hover:bg-gray-100">Salir</button>
          </form>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-5">{children}</main>
    </div>
  )
}
