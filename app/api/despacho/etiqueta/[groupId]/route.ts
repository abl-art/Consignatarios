import { NextResponse } from 'next/server'
import { operadorDespacho } from '@/lib/despacho-sesion'
import { descargarEtiqueta } from '@/lib/actions/despacho-genesio'

export const dynamic = 'force-dynamic'

// La etiqueta en PDF de un pedido del portal. Solo con sesión de operador y
// solo si el pedido sigue para preparar en su depósito. Nunca hay URL pública.
export async function GET(_request: Request, { params }: { params: { groupId: string } }) {
  const quien = await operadorDespacho()
  if (!quien) return NextResponse.json({ error: 'Sin permiso' }, { status: 401 })
  const r = await descargarEtiqueta(params.groupId, quien)
  if ('error' in r) return new NextResponse(r.error, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  return new NextResponse(new Uint8Array(r.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="etiqueta-${r.orderNumber.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
