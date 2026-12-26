// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ tags: [] as string[], guardadas: 1 }))
vi.mock('next/cache', () => ({ revalidateTag: (t: string) => { h.tags.push(t) } }))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso: async () => {}, getUsuarioActual: async () => ({ userId: 'y', email: 'yami@x.com' }) }))
vi.mock('@/lib/pdf-texto', () => ({ esPdf: () => true, leerTextoPdf: async () => '' }))
vi.mock('@/lib/actions/despacho-genesio', () => ({ registrarEtiquetas: async () => ({ ok: true, guardadas: h.guardadas, rechazadas: [], sinApartar: [] }) }))

import { POST } from '@/app/api/despacho/carga-etiquetas/route'

const pedir = () => {
  const form = new FormData()
  form.append('archivos', new File(['%PDF-1.4'], 'a.pdf', { type: 'application/pdf' }))
  form.append('asignaciones', JSON.stringify({ 'a.pdf': 'g1' }))
  return POST(new Request('https://x/api/despacho/carga-etiquetas?paso=guardar', { method: 'POST', body: form }))
}

beforeEach(() => { h.tags = []; h.guardadas = 1 })

describe('carga de etiquetas', () => {
  it('al publicar una etiqueta se descarta la copia guardada de los pedidos locales: la pestaña muestra el cambio enseguida', async () => {
    expect((await pedir()).status).toBe(200)
    expect(h.tags).toEqual(['pedidos-locales'])
  })
  it('si no se guardó ninguna no toca la copia', async () => {
    h.guardadas = 0
    await pedir()
    expect(h.tags).toEqual([])
  })
})
