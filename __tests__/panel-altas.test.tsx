import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const { panel, procesar } = vi.hoisted(() => ({ panel: vi.fn(), procesar: vi.fn() }))
vi.mock('@/lib/actions/compras-altas', () => ({ getAltasPanel: panel, procesarAltas: procesar }))
import PanelAltas from '@/app/(admin)/compras/importar/PanelAltas'

const alta = (id: string, p = {}) => ({
  id, plataforma: 'gomarket', sku: `SKU-${id}`, estado: 'pendiente', proveedor: 'Prov', categoria: 'Línea blanca', manual: null,
  envio: { sku: `SKU-${id}`, nombre: `Producto ${id}`, marca: 'Marca', variante: 'Único', categoriaId: 'c', ean: null, eanProvisorio: true, llevaSerie: false, faltantes: [], avisos: [] }, ...p,
})
const boton = (t: RegExp) => screen.getByRole('button', { name: t }) as HTMLButtonElement

beforeEach(() => {
  panel.mockReset().mockResolvedValue({ altas: [alta('a'), alta('b')], aviso: null })
  procesar.mockReset().mockResolvedValue({ ok: true, mensaje: 'La prueba salió bien.', lineas: [{ id: 'a', ok: true, texto: 'Lista para crear' }] })
  vi.stubGlobal('confirm', () => true)
})

describe('PanelAltas', () => {
  it('solo deja dar de alta lo mismo que se probó', async () => {
    render(<PanelAltas recarga={0} />)
    await screen.findByText('SKU-a')
    expect(boton(/Dar de alta/).disabled).toBe(true)
    fireEvent.click(boton(/Probar/))
    await screen.findByText('Lista para crear')
    expect(boton(/Dar de alta/).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Color o variante de SKU-a'), { target: { value: 'Rojo' } })
    expect(boton(/Dar de alta/).disabled).toBe(true)
  })
  it('da de alta las elegidas y el resultado queda a la vista aunque la lista se vacíe', async () => {
    render(<PanelAltas recarga={0} />)
    fireEvent.click(await screen.findByLabelText('Incluir SKU-b'))
    fireEvent.click(boton(/Probar \(1\)/))
    await waitFor(() => expect(boton(/Dar de alta \(1\)/).disabled).toBe(false))
    panel.mockResolvedValue({ altas: [], aviso: null })
    procesar.mockResolvedValue({ ok: true, mensaje: 'Se dio de alta 1 producto.', lineas: [] })
    fireEvent.click(boton(/Dar de alta/))
    await screen.findByText('Se dio de alta 1 producto.')
    expect(procesar).toHaveBeenLastCalledWith('gomarket', 'aplicar', [{ id: 'a', nombre: 'Producto a', marca: 'Marca', variante: 'Único' }])
    expect(await screen.findByText('No hay altas pendientes.')).toBeTruthy()
  })
  it('un celular nuevo no se puede elegir', async () => {
    panel.mockResolvedValue({ altas: [alta('c', { plataforma: 'gocelular', manual: 'Modelo nuevo' })], aviso: null })
    render(<PanelAltas recarga={0} />)
    expect((await screen.findByLabelText('Incluir SKU-c') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /Probar/ })).toBeNull()
  })
})
