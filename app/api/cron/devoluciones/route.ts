import { NextResponse } from 'next/server'
import { sincronizarDevoluciones } from '@/lib/actions/devoluciones'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Corre una vez por día (vercel.json): refresca el cache de seguimientos de la
// pestaña Devoluciones de /compras/envios contra Andreani y Pedro. Los trackings
// con estado terminal (Devuelto/Entregado/Retirado) no se re-consultan nunca.
// ?max=N sube el presupuesto de consultas por corrida (para sembrar el backlog).
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const max = Math.min(Number(url.searchParams.get('max')) || 150, 400)
  const resumen = await sincronizarDevoluciones(max)
  return NextResponse.json({ ok: true, ...resumen })
}
