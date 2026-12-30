import { NextResponse } from 'next/server'
import { ejecutarCorte } from '@/lib/actions/despachos-locales'
import { sincronizarPreparacion } from '@/lib/actions/despacho-genesio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Corre todos los días a las 0 hs de Argentina (vercel.json, 03:00 UTC): registra
// el recorrido de los pedidos del depósito local de GoMarket y le carga a Yami,
// en el Backlog de Operaciones, lo que hay que preparar en el depósito de Go y
// lo de Genesio que no está fluyendo (trabados y atrasados; Genesio genera sus
// etiquetas desde su portal). Una sola tarea por día aunque corra dos veces.
// ?simular=1 arma la lista sin escribir nada ni mandar mail.
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const simular = new URL(request.url).searchParams.get('simular') === '1'
  // Antes del corte se pone al día el portal de Genesio (retirados y anulados), para
  // que el historial copie el dato fresco. Si falla, el corte sigue igual.
  if (!simular) {
    try { await sincronizarPreparacion() } catch (e) {
      console.error('[despachos-locales] no se pudo sincronizar el portal de Genesio:', e instanceof Error ? e.message : 'error')
    }
  }
  try {
    const r = await ejecutarCorte({ simular })
    // La lista trae nombres de clientes: solo cantidades al log
    console.log(`[despachos-locales] ${r.fecha}: ${r.aPreparar} a preparar, tarea ${r.tareaCreada ? 'creada' : r.yaExistia ? 'ya existía' : 'no'}${r.simulado ? ' (simulación)' : ''}`)
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    const error = e instanceof Error ? e.message : 'error'
    console.error('[despachos-locales] corte fallido:', error)
    return NextResponse.json({ ok: false, error }, { status: 500 })
  }
}
