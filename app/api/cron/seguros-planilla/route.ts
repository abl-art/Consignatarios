import { NextResponse } from 'next/server'
import { congelarCierre, getCierres } from '@/lib/actions/seguros'
import { enviarPlanillaMes } from '@/lib/seguros-envios'
import { primerDiaHabil } from '@/lib/dias-habiles'
import { ahoraArgentina } from '@/lib/lista-precios'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Manda al broker la planilla del mes anterior el primer día hábil. Corre los
// días 1 a 10 a las 10 y 14 hs de Argentina (vercel.json): antes del primer
// hábil no hace nada, después reintenta hasta que salga. Pasado el día 10 no
// manda más sola: queda el botón de la pestaña Cierres.
export async function GET(request: Request) {
  const secreto = process.env.CRON_SECRET
  if (!secreto || request.headers.get('authorization') !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const hoy = ahoraArgentina().toISOString().slice(0, 10)
  const mesActual = hoy.slice(0, 7)
  if (hoy < primerDiaHabil(mesActual) || hoy > `${mesActual}-10`) {
    return NextResponse.json({ ok: true, motivo: 'fuera de fecha' })
  }

  const anterior = new Date(`${mesActual}-01T00:00:00Z`)
  anterior.setUTCMonth(anterior.getUTCMonth() - 1)
  const mes = anterior.toISOString().slice(0, 7)

  try {
    let cierre = (await getCierres()).find((c) => c.mes === mes)
    if (!cierre) {
      // El cron del día 1 corre en la ventana de backup de GOcuotas y puede fallar.
      const congelado = await congelarCierre({ mes })
      if (!congelado.ok) throw new Error(`No se pudo congelar ${mes}: ${congelado.motivo}`)
      cierre = (await getCierres()).find((c) => c.mes === mes)
    }
    if (cierre?.mailEnviadoAt) return NextResponse.json({ ok: true, motivo: 'ya enviada', mes })

    const resultado = await enviarPlanillaMes(mes)
    if (!resultado.ok) throw new Error(resultado.error)
    return NextResponse.json({ ok: true, mes })
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Error desconocido'
    console.error(`[seguros] planilla ${mes} al broker falló: ${error}`)
    return NextResponse.json({ ok: false, mes, error }, { status: 500 })
  }
}
