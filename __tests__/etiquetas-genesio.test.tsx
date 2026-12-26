import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ pedidos: [] as { paso: string; nombres: string[]; asignaciones: string | null }[], textos: {} as Record<string, string>, nuevos: [] as { groupId: string; orderNumber: string; tracking: string; tieneEtiqueta: boolean }[] }))
vi.mock('@/lib/actions/despacho-etiquetas', () => ({
  estadoEtiquetas: async () => ({
    desde: '2026-12-26T03:00:00Z', superAdmin: false, error: null,
    candidatos: [
      { groupId: 'g1', orderNumber: 'GM-1', tracking: '360000000000001', tieneEtiqueta: false },
      { groupId: 'g2', orderNumber: 'GM-2', tracking: '360000000000002', tieneEtiqueta: false },
      { groupId: 'g3', orderNumber: 'GM-3', tracking: '360000000000003', tieneEtiqueta: true },
      ...h.nuevos,
    ],
  }),
  guardarDesdeDespacho: async () => ({ ok: true }),
}))
const refrescar = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refrescar }) }))
vi.mock('@/lib/actions/despacho-usuarios', () => ({ listarUsuariosDespacho: async () => ({ usuarios: [] }), invitarUsuarioDespacho: async () => ({ ok: true }), bajaUsuarioDespacho: async () => ({ ok: true }) }))

import EtiquetasGenesio from '@/app/(admin)/compras/envios/EtiquetasGenesio'

const pdf = (nombre: string) => new File(['%PDF-1.4 x'], nombre, { type: 'application/pdf' })

beforeEach(() => {
  h.pedidos = []; h.textos = {}; h.nuevos = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: FormData }) => {
    const paso = new URL(url, 'http://x').searchParams.get('paso')!
    const nombres = (init.body.getAll('archivos') as File[]).map(f => f.name)
    h.pedidos.push({ paso, nombres, asignaciones: init.body.get('asignaciones') as string | null })
    const cuerpo = paso === 'texto'
      ? { textos: nombres.map(n => ({ nombre: n, valido: true, texto: h.textos[n] ?? '' })) }
      : { ok: true, guardadas: nombres.length, rechazadas: [] }
    return { ok: true, status: 200, json: async () => cuerpo }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Etiquetas de Genesio (carga de Yami)', () => {
  it('avisa cuántos pedidos de Genesio tienen etiqueta generada y todavía no tienen el PDF', async () => {
    render(<EtiquetasGenesio />)
    expect(await screen.findByText('2 pedidos sin etiqueta cargada')).toBeTruthy()
    expect(screen.getByText(/GM-1 \(360000000000001\) · GM-2/)).toBeTruthy()
  })
  it('reconoce la etiqueta de un pedido cuya etiqueta se generó después de abrir la pantalla', async () => {
    render(<EtiquetasGenesio />)
    await screen.findByText('2 pedidos sin etiqueta cargada')
    h.nuevos = [{ groupId: 'g9', orderNumber: 'GM-9', tracking: '360000000000009', tieneEtiqueta: false }]
    h.textos = { 'n.pdf': 'Envío 360000000000009' }
    fireEvent.change(screen.getByLabelText('Subir etiquetas'), { target: { files: [pdf('n.pdf')] } })
    expect(await screen.findByText('1 reconocida de 1 archivo')).toBeTruthy()
  })
  it('asigna sola la etiqueta reconocida, deja elegir a mano la que no, y publica las dos', async () => {
    h.textos = { 'a.pdf': 'Envío 360000000000001', 'b.pdf': 'sin número' }
    render(<EtiquetasGenesio />)
    await screen.findByText('2 pedidos sin etiqueta cargada')
    fireEvent.change(screen.getByLabelText('Subir etiquetas'), { target: { files: [pdf('a.pdf'), pdf('b.pdf')] } })
    expect(await screen.findByText('1 reconocida de 2 archivos')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Publicar 1 en el portal de Genesio' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Pedido de b.pdf'), { target: { value: 'g2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Publicar 2 en el portal de Genesio' }))
    await waitFor(() => expect(h.pedidos.some(p => p.paso === 'guardar')).toBe(true))
    const guardado = h.pedidos.find(p => p.paso === 'guardar')!
    expect(JSON.parse(guardado.asignaciones!)).toEqual({ 'a.pdf': 'g1', 'b.pdf': 'g2' })
    expect(await screen.findByText(/2 etiquetas publicadas en el portal de Genesio/)).toBeTruthy()
    // La lista de abajo se vuelve a pedir sola: los pedidos pasan a «En preparación» sin recargar
    expect(refrescar).toHaveBeenCalled()
  })
  it('una etiqueta de un pedido que ya tenía PDF no se pisa salvo que se elija reemplazarla', async () => {
    h.textos = { 'c.pdf': '360000000000003' }
    render(<EtiquetasGenesio />)
    await screen.findByText('2 pedidos sin etiqueta cargada')
    fireEvent.change(screen.getByLabelText('Subir etiquetas'), { target: { files: [pdf('c.pdf')] } })
    expect(await screen.findByText(/Reemplazar la de GM-3 con c.pdf/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Publicar 0 en el portal de Genesio' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('button', { name: 'Publicar 1 en el portal de Genesio' })).toBeTruthy()
  })
})
