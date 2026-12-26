import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
vi.mock('@/app/(admin)/compras/envios/EtiquetasGenesio', () => ({ default: () => null }))
import LocalesTable from '@/app/(admin)/compras/envios/LocalesTable'
import { armarLocales, conPreparacion, type PedidoLocalRaw } from '@/lib/despachos-locales'

const AHORA = '2026-12-24T12:00:00Z'

function raw(over: Partial<PedidoLocalRaw> = {}): PedidoLocalRaw {
  return {
    groupId: 'g', orderNumber: 'GM-X',
    orderStatus: 'fulfilling', attentionPreviousStatus: null, groupStatus: 'queued',
    clienteNombre: 'Ana Pérez', deliveryType: 'home',
    paidAt: '2026-12-22T15:00:00Z', holdReleasedAt: '2026-12-23T06:00:00Z',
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
  raw({ groupId: 'e', orderNumber: 'GM-ESP', orderStatus: 'paid_on_hold', holdReleasedAt: null }),
], new Set(['GEN-1']), new Map(), AHORA)

const numeros = () => screen.queryAllByRole('row').slice(1).map(f => within(f).getAllByRole('cell')[0].textContent)
const mostrar = () => render(<LocalesTable pedidos={pedidos()} error={null} ahoraISO={AHORA} />)

afterEach(cleanup)

describe('LocalesTable', () => {
  it('muestra quién de Genesio preparó el pedido y lo cuenta en su tarjeta', () => {
    const ps = conPreparacion(pedidos(), [{ group_id: 'p', preparado_at: '2026-12-23T14:00:00Z', preparado_nombre: 'Lucas' }])
    render(<LocalesTable pedidos={ps} error={null} ahoraISO={AHORA} />)
    const tarjeta = within(screen.getByRole('group', { name: 'Resumen' })).getByText('Preparados por Genesio').parentElement!
    expect(tarjeta.textContent).toContain('1')
    fireEvent.click(screen.getByRole('button', { name: /Preparado 1/ }))
    expect(screen.getByText(/Preparado por Genesio · Lucas/)).toBeTruthy()
  })
  it('señala el pedido cuyo SKU está informado en los dos depósitos', () => {
    const ps = armarLocales([raw({ groupId: 'a', orderNumber: 'GM-GEN' }), raw({ groupId: 'b', orderNumber: 'GM-GO', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] })],
      new Set(['GEN-1']), new Map(), AHORA, new Set(['GEN-1']))
    render(<LocalesTable pedidos={ps} error={null} ahoraISO={AHORA} />)
    const fila = (n: string) => screen.getAllByRole('row').find(f => f.textContent?.includes(n))!
    expect(within(fila('GM-GEN')).getByText('Depósito en duda')).toBeTruthy()
    expect(within(fila('GM-GO')).queryByText('Depósito en duda')).toBeNull()
  })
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
  it('Preparado muestra «Pedido preparado» con la fecha de la etiqueta y el tracking con enlace a Andreani', () => {
    mostrar()
    fireEvent.click(screen.getByRole('button', { name: /Preparado 1/ }))
    expect(numeros()).toEqual(['GM-PREP'])
    expect(screen.getByRole('link', { name: '360001' }).getAttribute('href')).toBe('https://www.andreani.com/envio/360001')
    expect(screen.getByText('Pedido preparado · etiqueta del 20/12')).toBeTruthy()
  })
  it('hay solo dos estados y un pedido sin liberar no aparece en ninguno', () => {
    mostrar()
    expect(screen.queryByRole('button', { name: /En espera|Despachado/ })).toBeNull()
    expect(numeros()).not.toContain('GM-ESP')
    fireEvent.click(screen.getByRole('button', { name: /Preparado 1/ }))
    expect(numeros()).not.toContain('GM-ESP')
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
  it('muestra de qué negocio es cada pedido: GoMarket o GOcelular', () => {
    render(<LocalesTable pedidos={armarLocales([
      raw({ groupId: 'c', orderNumber: 'SO-1', origen: 'gocelular', orderStatus: 'paid', items: [{ sku: null, titulo: 'Moto G15', cantidad: 1 }] }),
      raw({ groupId: 'b', orderNumber: 'GM-GO', items: [{ sku: 'GO-1', titulo: 'Parlante', cantidad: 1 }] }),
    ], new Set(), new Map(), AHORA)} error={null} ahoraISO={AHORA} />)
    const fila = (n: string) => screen.getAllByRole('row').find(f => within(f).queryByText(n))!
    expect(within(fila('SO-1')).getByText('GOcelular')).toBeTruthy()
    expect(within(fila('GM-GO')).getByText('GoMarket')).toBeTruthy()
  })
  it('arriba hay tarjetas con cuántos hay a preparar, preparados, en viaje y entregados', () => {
    render(<LocalesTable pedidos={armarLocales([
      raw({ groupId: 'a' }),
      raw({ groupId: 'c', tracking: '360002', acceptedAt: '2026-12-22T12:00:00Z', groupStatus: 'in_transit' }),
      raw({ groupId: 'e', tracking: '360003', acceptedAt: '2026-12-22T12:00:00Z', groupStatus: 'delivered', deliveredAt: '2026-12-23T12:00:00Z' }),
      raw({ groupId: 'e2', tracking: '360004', acceptedAt: '2026-12-22T12:00:00Z', groupStatus: 'delivered', deliveredAt: '2026-12-23T13:00:00Z' }),
    ], new Set(), new Map(), AHORA)} error={null} ahoraISO={AHORA} />)
    const tarjeta = (n: string) => within(screen.getByRole('group', { name: 'Resumen' })).getByText(n).parentElement!.textContent
    expect([tarjeta('A preparar'), tarjeta('Preparados'), tarjeta('En viaje'), tarjeta('Entregados')].map(t => t!.match(/\d+/)![0])).toEqual(['1', '0', '1', '2'])
  })
})
