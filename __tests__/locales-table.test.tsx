import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import LocalesTable from '@/app/(admin)/compras/envios/LocalesTable'
import { armarLocales, type PedidoLocalRaw } from '@/lib/despachos-locales'

const AHORA = '2026-12-24T12:00:00Z'

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g', orderNumber: 'GM-X',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-22T15:00:00Z', holdUntil: '2026-12-23T06:00:00Z', holdReleasedAt: '2026-12-23T06:00:00Z',
    tracking: null, sentAt: null, acceptedAt: null, admittedAt: null, deliveredAt: null, statusChangedAt: null,
    items: [{ sku: 'GEN-1', titulo: 'Ventilador', cantidad: 1 }],
    ...over,
  }
}
const pedidos = () => armarLocales([
  raw({ groupId: 'a', orderNumber: 'GM-GEN' }),
  raw({ groupId: 'b', orderNumber: 'GM-GO', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] }),
  raw({ groupId: 'm', orderNumber: 'GM-MIX', items: [{ sku: 'GEN-1', titulo: 'a', cantidad: 1 }, { sku: 'GO-1', titulo: 'b', cantidad: 1 }] }),
  raw({ groupId: 'p', orderNumber: 'GM-PREP', groupStatus: 'accepted', tracking: '360001', acceptedAt: '2026-12-20T12:00:00Z' }),
  raw({ groupId: 'e', orderNumber: 'GM-ESP', orderStatus: 'paid_on_hold', holdReleasedAt: null, holdUntil: '2026-12-22T06:00:00Z' }),
], new Set(['GEN-1']), new Map(), AHORA)

const numeros = () => screen.queryAllByRole('row').slice(1).map(f => within(f).getAllByRole('cell')[0].textContent)
const mostrar = () => render(<LocalesTable pedidos={pedidos()} error={null} ahoraISO={AHORA} />)

afterEach(cleanup)

describe('LocalesTable', () => {
  it('arranca mostrando lo que hay que preparar en los dos depósitos', () => {
    mostrar()
    expect(numeros().sort()).toEqual(['GM-GEN', 'GM-GO', 'GM-MIX'])
    expect(screen.getByRole('button', { name: /A preparar 3/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Preparado 1/ })).toBeTruthy()
  })
  it('al elegir Genesio saca lo de Go y las cantidades de los estados pasan a ser las de Genesio', () => {
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /^Genesio/ }))
    expect(numeros().sort()).toEqual(['GM-GEN', 'GM-MIX'])
    expect(screen.getByRole('button', { name: /A preparar 2/ })).toBeTruthy()
  })
  it('un pedido mixto aparece en Go y en Genesio, marcado', () => {
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /^Go/ }))
    expect(numeros().sort()).toEqual(['GM-GO', 'GM-MIX'])
    expect(screen.getByText('Mixto')).toBeTruthy()
  })
  it('Preparado muestra el tracking con enlace a Andreani y los días que lleva', () => {
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /Preparado 1/ }))
    expect(numeros()).toEqual(['GM-PREP'])
    expect(screen.getByRole('link', { name: '360001' }).getAttribute('href')).toBe('https://www.andreani.com/envio/360001')
    expect(screen.getByText(/hace 4 días/)).toBeTruthy()
  })
  it('En espera distingue la espera vencida', () => {
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /En espera 1/ }))
    const fila = screen.getAllByRole('row')[1]
    expect(within(fila).getByText(/espera vencida · hace 1 día/)).toBeTruthy()
  })
  it('Copiar lista copia las filas que se están viendo', () => {
    const writeText = vi.fn(async (_texto: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /^Genesio/ }))
    fireEvent.click(screen.getByRole('button', { name: /Copiar lista/ }))
    const texto = writeText.mock.calls[0][0] as string
    expect(texto.split('\n')).toHaveLength(2)
    expect(texto).toContain('GM-GEN · 1× Ventilador (GEN-1) · Ana Pérez · sin tracking')
    expect(texto).not.toContain('GM-GO ·')
  })
  it('si GoMarket no respondió muestra el aviso y no una lista vacía', () => {
    render(<LocalesTable pedidos={[]} error="No se pudieron leer los pedidos locales de GoMarket." ahoraISO={AHORA} />)
    expect(screen.getByText(/No se pudieron leer los pedidos locales/)).toBeTruthy()
    expect(screen.queryByText(/Sin pedidos/)).toBeNull()
  })
})
