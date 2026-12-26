import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DatosPortal, PedidoPortal, TableroDeposito } from '@/lib/despacho-genesio'

const h = vi.hoisted(() => ({ llamadas: [] as unknown[][], respuesta: { ok: true } as { ok: true } | { error: string }, refrescos: 0 }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { h.refrescos++ } }) }))
vi.mock('@/lib/actions/despacho-portal', () => {
  const accion = (nombre: string) => async (...args: unknown[]) => { h.llamadas.push([nombre, ...args]); return h.respuesta }
  return { accionPreparado: accion('preparado'), accionDeshacer: accion('deshacer'), accionSinStock: accion('sinStock'), accionYaLoTengo: accion('yaLoTengo'), accionAvisoVisto: accion('avisoVisto') }
})

import PortalClient from '@/app/(despacho)/despacho/PortalClient'

function pedido(over: Partial<PedidoPortal> = {}): PedidoPortal {
  return {
    groupId: 'g1', orderNumber: 'GM-1', items: [{ titulo: 'Ventilador', sku: 'GEN-1', cantidad: 1 }], unidades: 1,
    cliente: 'Ana Pérez', entrega: 'Domicilio', tracking: '360000000000001',
    etiquetaAt: '2026-12-28T12:30:00Z', impresa: false,
    preparadoAt: null, preparadoNombre: null, puedeDeshacer: false, sinStockMotivo: null, motivo: null, despachadoAt: null,
    ...over,
  }
}
const datos = (over: Partial<DatosPortal> = {}): DatosPortal => ({ paraPreparar: [], listos: [], sinStock: [], noEntregar: [], despachados: [], ...over })
const tablero: TableroDeposito = {
  hoy: { dia: '2026-12-28', recibidos: 7, preparados: 4, pendientes: 3, anteriores: 2 },
  serie: [{ dia: '2026-12-24', recibidos: 5, preparados: 5 }, { dia: '2026-12-28', recibidos: 7, preparados: 4 }],
  enElDia: { semana: { total: 7, enElDia: 4, pct: 57 }, anterior: { total: 10, enElDia: 9, pct: 90 } },
  retiradosSinMarcar: 1, sinStockMes: 2, medianaHorasSemana: 2.5,
}
const mostrar = (d: DatosPortal | null, extra: { soloLectura?: boolean; error?: string | null } = {}) =>
  render(<PortalClient datos={d} tablero={tablero} error={extra.error ?? null} soloLectura={extra.soloLectura ?? false} ahoraISO="2026-12-28T15:00:00Z" />)
const tarjeta = (n: string) => screen.getByText(n).closest('article')!

beforeEach(() => { h.llamadas = []; h.respuesta = { ok: true }; h.refrescos = 0 })
afterEach(cleanup)

describe('portal de Genesio: para preparar', () => {
  it('filtra por producto para preparar juntos los pedidos del mismo SKU', () => {
    const ven = [{ titulo: 'Ventilador', sku: 'VEN-1', cantidad: 1 }]
    const pla = [{ titulo: 'Plancha', sku: 'PLA-1', cantidad: 2 }]
    mostrar(datos({ paraPreparar: [pedido({ groupId: 'a', orderNumber: 'GM-A', items: ven }), pedido({ groupId: 'b', orderNumber: 'GM-B', items: pla, unidades: 2 }), pedido({ groupId: 'c', orderNumber: 'GM-C', items: ven })] }))
    const filtro = screen.getByRole('group', { name: 'Filtrar por producto' })
    expect(within(filtro).getByRole('button', { name: /Todos.*3 pedidos/ })).toBeTruthy()
    const boton = within(filtro).getByRole('button', { name: /VEN-1.*Ventilador.*2 pedidos/ })
    expect(within(filtro).getByRole('button', { name: /PLA-1.*Plancha.*1 pedido.*2 unidades/ })).toBeTruthy()
    fireEvent.click(boton)
    expect(screen.getAllByRole('article').map(a => a.textContent!.match(/GM-\w/)![0])).toEqual(['GM-A', 'GM-C'])
    expect(screen.getByRole('link', { name: 'Descargar las 2 etiquetas de este producto' }).getAttribute('href')).toBe('/api/despacho/etiquetas?sku=VEN-1')
    fireEvent.click(within(filtro).getByRole('button', { name: /Todos/ }))
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Descargar todas las etiquetas' }).getAttribute('href')).toBe('/api/despacho/etiquetas')
  })
  it('con un solo producto no muestra el filtro', () => {
    mostrar(datos({ paraPreparar: [pedido(), pedido({ groupId: 'g2', orderNumber: 'GM-2' })] }))
    expect(screen.queryByRole('group', { name: 'Filtrar por producto' })).toBeNull()
  })
  it('muestra el pedido con producto, cantidad, cliente y el link para imprimir la etiqueta', () => {
    mostrar(datos({ paraPreparar: [pedido()] }))
    const t = tarjeta('GM-1')
    expect(t.textContent).toContain('Ventilador')
    expect(t.textContent).toContain('GEN-1')
    expect(t.textContent).toContain('Ana Pérez')
    expect(within(t).getByRole('link', { name: /Imprimir etiqueta/ }).getAttribute('href')).toBe('/api/despacho/etiqueta/g1')
  })
  it('no deja marcar preparado hasta que se imprimió la etiqueta', () => {
    mostrar(datos({ paraPreparar: [pedido()] }))
    const boton = within(tarjeta('GM-1')).getByRole('button', { name: /Preparado/ }) as HTMLButtonElement
    expect(boton.disabled).toBe(true)
    fireEvent.click(within(tarjeta('GM-1')).getByRole('link', { name: /Imprimir etiqueta/ }))
    expect((within(tarjeta('GM-1')).getByRole('button', { name: /Preparado/ }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('con la etiqueta impresa, un clic lo marca y refresca la lista', async () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: /Preparado/ }))
    await waitFor(() => expect(h.llamadas).toEqual([['preparado', 'g1']]))
    await waitFor(() => expect(h.refrescos).toBe(1))
  })
  it('si son varias unidades pide confirmar antes de marcar', async () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true, unidades: 2, items: [{ titulo: 'Ventilador', sku: 'GEN-1', cantidad: 2 }] })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: /Preparado/ }))
    expect(h.llamadas).toEqual([])
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: /Sí, están los 2/ }))
    await waitFor(() => expect(h.llamadas).toEqual([['preparado', 'g1']]))
  })
  it('muestra el error que devuelve el servidor (por ejemplo, ya lo marcó otro)', async () => {
    h.respuesta = { error: 'Ya lo marcó Lucía a las 12:01.' }
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: /Preparado/ }))
    expect(await screen.findByText('Ya lo marcó Lucía a las 12:01.')).toBeTruthy()
  })
  it('«No lo tengo» pide el motivo y avisa', async () => {
    mostrar(datos({ paraPreparar: [pedido()] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'No lo tengo' }))
    fireEvent.change(within(tarjeta('GM-1')).getByPlaceholderText(/Qué pasó/), { target: { value: 'vino roto' } })
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Avisar' }))
    await waitFor(() => expect(h.llamadas).toEqual([['sinStock', 'g1', 'vino roto']]))
  })
  it('sin pedidos dice que no hay nada para preparar', () => {
    mostrar(datos())
    expect(screen.getByText(/No hay pedidos para preparar/)).toBeTruthy()
  })
})

describe('portal de Genesio: avisos y otros bloques', () => {
  it('NO ENTREGAR arriba de todo, con el motivo y el botón para confirmar que se apartó', async () => {
    mostrar(datos({ noEntregar: [pedido({ motivo: 'arrepentimiento', preparadoAt: '2026-12-28T13:00:00Z' })] }))
    const aviso = screen.getByRole('alert')
    expect(aviso.textContent).toMatch(/NO ENTREGAR/)
    expect(aviso.textContent).toMatch(/GM-1/)
    expect(aviso.textContent).toMatch(/se arrepintió/)
    fireEvent.click(within(aviso).getByRole('button', { name: /Ya lo aparté/ }))
    await waitFor(() => expect(h.llamadas).toEqual([['avisoVisto', 'g1']]))
  })
  it('los avisados sin stock se pueden recuperar con «Ya lo tengo»', async () => {
    mostrar(datos({ sinStock: [pedido({ sinStockMotivo: 'vino roto' })] }))
    expect(tarjeta('GM-1').textContent).toContain('vino roto')
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Ya lo tengo' }))
    await waitFor(() => expect(h.llamadas).toEqual([['yaLoTengo', 'g1']]))
  })
  it('en Listos, quien lo marcó puede deshacer', async () => {
    mostrar(datos({ listos: [pedido({ preparadoAt: '2026-12-28T14:50:00Z', preparadoNombre: 'Marcos', puedeDeshacer: true })] }))
    fireEvent.click(screen.getByRole('tab', { name: /Listos/ }))
    expect(tarjeta('GM-1').textContent).toContain('Marcos')
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(h.llamadas).toEqual([['deshacer', 'g1']]))
  })
  it('las tarjetas de arriba cuentan cada bloque', () => {
    mostrar(datos({ paraPreparar: [pedido(), pedido({ groupId: 'g2', orderNumber: 'GM-2' })], listos: [pedido({ groupId: 'g3', orderNumber: 'GM-3', preparadoAt: '2026-12-28T14:00:00Z' })] }))
    const resumen = screen.getByRole('group', { name: 'Resumen' })
    expect(resumen.textContent).toMatch(/2\s*Para preparar/)
    expect(resumen.textContent).toMatch(/1\s*Listos/)
  })
  it('si GoMarket no responde lo dice y no muestra «no hay pedidos»', () => {
    mostrar(null, { error: 'No pudimos consultar GoMarket. Probá de nuevo en unos minutos.' })
    expect(screen.getByRole('alert').textContent).toMatch(/GoMarket/)
    expect(screen.queryByText(/No hay pedidos para preparar/)).toBeNull()
  })
  it('un admin mirando no tiene botones de acción', () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })], noEntregar: [pedido({ groupId: 'g9', orderNumber: 'GM-9', motivo: 'cancelado' })] }), { soloLectura: true })
    expect(screen.queryByRole('button', { name: /Preparado/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'No lo tengo' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Ya lo aparté/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Imprimir etiqueta/ })).toBeNull()
  })
})

describe('portal de Genesio: tablero', () => {
  it('muestra lo del día, la comparación con la semana anterior y los datos de uso', () => {
    mostrar(datos())
    fireEvent.click(screen.getByRole('tab', { name: /Tablero/ }))
    const t = screen.getByRole('tabpanel').textContent!
    expect(t).toMatch(/Recibidos hoy\s*7/)
    expect(t).toMatch(/Preparados\s*4/)
    expect(t).toMatch(/De días anteriores\s*2/)
    expect(t).toMatch(/57\s*%/)
    expect(t).toMatch(/90\s*%/)
    expect(t).toMatch(/2,5 h/)
  })
})
