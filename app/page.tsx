import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ROL_DESPACHO, RUTA_DESPACHO } from '@/lib/despacho-acceso'

export default async function RootPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const rol = user.app_metadata?.rol
  if (rol === ROL_DESPACHO) redirect(RUTA_DESPACHO)
  redirect(rol === 'admin' || rol === 'restringido' ? '/dashboard' : '/stock')
}
