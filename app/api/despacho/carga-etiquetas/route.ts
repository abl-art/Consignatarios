import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { leerTextoPdf, esPdf } from '@/lib/pdf-texto'
import { registrarEtiquetas } from '@/lib/actions/despacho-genesio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_ARCHIVO = 2 * 1024 * 1024
const MAX_POR_PEDIDO = 30

// Carga de etiquetas de Genesio por Yami (Compras > Envíos > Warehouses locales),
// en tandas chicas porque una función de Vercel acepta hasta 4,5 MB por pedido.
//   ?paso=texto   → devuelve el texto de cada PDF (para asignarlo a su pedido)
//   ?paso=guardar → guarda los PDF ya asignados (campo `asignaciones`: {nombre: groupId})
export async function POST(request: Request) {
  try { await requierePermiso('compras', 'envios', 'operar') } catch { return NextResponse.json({ error: 'Sin permiso' }, { status: 403 }) }
  const usuario = await getUsuarioActual()
  if (!usuario) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

  const paso = new URL(request.url).searchParams.get('paso')
  let form: FormData
  try { form = await request.formData() } catch { return NextResponse.json({ error: 'No se pudo leer la carga' }, { status: 400 }) }
  const archivos = form.getAll('archivos').filter((a): a is File => a instanceof File)
  if (archivos.length === 0 || archivos.length > MAX_POR_PEDIDO) return NextResponse.json({ error: 'Cantidad de archivos inválida' }, { status: 400 })

  const leidos: { nombre: string; contenido: Uint8Array; valido: boolean }[] = []
  for (const a of archivos) {
    const contenido = a.size <= MAX_ARCHIVO ? new Uint8Array(await a.arrayBuffer()) : new Uint8Array()
    leidos.push({ nombre: a.name, contenido, valido: esPdf(contenido) })
  }

  if (paso === 'texto') {
    const textos = []
    for (const l of leidos) textos.push({ nombre: l.nombre, valido: l.valido, texto: l.valido ? (await leerTextoPdf(l.contenido)).slice(0, 5000) : '' })
    return NextResponse.json({ textos })
  }

  if (paso === 'guardar') {
    let asignaciones: Record<string, string>
    try { asignaciones = JSON.parse(String(form.get('asignaciones') ?? '{}')) } catch { return NextResponse.json({ error: 'Asignaciones inválidas' }, { status: 400 }) }
    const items = leidos
      .filter(l => l.valido && typeof asignaciones[l.nombre] === 'string')
      .map(l => ({ groupId: asignaciones[l.nombre], pdf: Buffer.from(l.contenido) }))
    if (items.length === 0) return NextResponse.json({ error: 'Ningún PDF válido para guardar' }, { status: 400 })
    const r = await registrarEtiquetas(items, { id: usuario.userId, nombre: usuario.email })
    if ('error' in r) return NextResponse.json({ error: r.error }, { status: 409 })
    // Warehouses locales guarda 5 min la lectura de GoMarket: se descarta para que el pedido pase ya a «En preparación»
    // ('pedidos-locales' = TAG_PEDIDOS_LOCALES de lib/gocelular, que no se importa acá para no arrastrar el cliente de la réplica)
    if (r.guardadas > 0) revalidateTag('pedidos-locales')
    return NextResponse.json(r)
  }

  return NextResponse.json({ error: 'Paso desconocido' }, { status: 400 })
}
