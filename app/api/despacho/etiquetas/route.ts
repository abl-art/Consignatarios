import { NextResponse } from 'next/server'
import JSZip from 'jszip'
import { operadorDespacho } from '@/lib/despacho-sesion'
import { descargarPendientes } from '@/lib/actions/despacho-genesio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Todas las etiquetas de lo que está para preparar, en un .zip (un PDF por pedido).
// Con ?sku= solo las de los pedidos que llevan ese producto.
export async function GET(request: Request) {
  const quien = await operadorDespacho()
  if (!quien) return NextResponse.json({ error: 'Sin permiso' }, { status: 401 })
  const sku = new URL(request.url).searchParams.get('sku')?.slice(0, 120) || undefined
  const r = await descargarPendientes(quien, new Date(), sku)
  if ('error' in r) return new NextResponse(r.error, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  const zip = new JSZip()
  for (const e of r.etiquetas) zip.file(`${e.orderNumber.replace(/[^A-Za-z0-9-]/g, '')}-${e.tracking}.pdf`, e.pdf)
  const cuerpo = await zip.generateAsync({ type: 'arraybuffer' })
  return new NextResponse(cuerpo, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="etiquetas-para-preparar.zip"',
      'Cache-Control': 'private, no-store',
    },
  })
}
