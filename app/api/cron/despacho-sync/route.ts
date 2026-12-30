import { NextResponse } from 'next/server'
import { sincronizarPreparacion } from '@/lib/actions/despacho-genesio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Corre cada 15 minutos en horario de Genesio (vercel.json, lunes a viernes de
// 8 a 18 hs de Argentina): cruza el portal de Genesio con GoMarket. Da de alta
// los pedidos que cumplieron la espera, trae las etiquetas generadas por fuera,
// anula el tilde de un pedido cancelado, arrepentido o con etiqueta nueva (y
// avisa «NO ENTREGAR») y da por retirado lo que ya se llevó Andreani.
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const r = await sincronizarPreparacion()
    console.log(`[despacho-sync] altas ${r.altas}, importadas ${r.importadas}, trabados ${r.trabados}, anulados ${r.anulados}, no entregar ${r.noEntregar}, retirados ${r.retirados}`)
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    console.error('[despacho-sync] falló:', e instanceof Error ? e.message : 'error')
    return NextResponse.json({ ok: false, error: 'No se pudo sincronizar el portal de despacho' }, { status: 500 })
  }
}
