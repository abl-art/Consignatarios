import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DatosPortal, PedidoPortal, TableroDeposito } from '@/lib/despacho-genesio'

const h = vi.hoisted(() => ({ llamadas: [] as unknown[][], respuesta: { ok: true } as { ok: true; aviso?: string } | { error: string }, porPedido: {} as Record<string, { ok: true; aviso?: string } | { error: string }>, refrescos: 0 }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { h.refrescos++ } }) }))
vi.mock('@/lib/actions/despacho-portal', () => {
  const accion = (nombre: string) => async (...args: unknown[]) => { h.llamadas.push([nombre, ...args]); return h.respuesta }
  return {
    accionPreparado: accion('preparado'), accionDeshacer: accion('deshacer'), accionSinStock: accion('sinStock'), accionYaLoTengo: accion('yaLoTengo'), accionAvisoVisto: accion('avisoVisto'),
    accionErrorEtiqueta: accion('errorEtiqueta'), accionEraCorrecta: accion('eraCorrecta'),
    accionGenerar: async (id: string) => { h.llamadas.push(['generar', id]); return h.porPedido[id] ?? h.respuesta },
  }
})

import PortalClient from '@/app/(despacho)/despacho/PortalClient'

function pedido(over: Partial<PedidoPortal> = {}): PedidoPortal {
  return {
    groupId: 'g1', orderNumber: 'GM-1', items: [{ titulo: 'Ventilador', sku: 'GEN-1', cantidad: 1 }], unidades: 1,
    cliente: 'Ana Pérez', entrega: 'Domicilio', tracking: '360000000000001',
    etiquetaAt: '2026-12-28T12:30:00Z', impresa: false,
    preparadoAt: null, preparadoNombre: null, puedeDeshacer: false, sinStockMotivo: null, motivo: null, despachadoAt: null,
    cajas: 1, trackingCaja2: null,
    listoAt: '2026-12-27T06:00:00Z', conEtiqueta: true, faltaPdf: false, generando: false, trabadoMotivo: null, puedeReintentar: false, errorMotivo: null,
    ...over,
  }
}
const datos = (over: Partial<DatosPortal> = {}): DatosPortal => ({ paraPreparar: [], listos: [], sinStock: [], noEntregar: [], despachados: [], trabados: [], porError: [], ...over })
/** Pedido listo al que todavía no le generaron la etiqueta */
const sinEtiqueta = (over: Partial<PedidoPortal> = {}) => pedido({ conEtiqueta: false, tracking: null, etiquetaAt: null, ...over })
const tablero: TableroDeposito = {
  hoy: { dia: '2026-12-28', recibidos: 7, preparados: 4, pendientes: 3, anteriores: 2 },
  serie: [{ dia: '2026-12-24', recibidos: 5, preparados: 5 }, { dia: '2026-12-28', recibidos: 7, preparados: 4 }],
  enElDia: { semana: { total: 7, enElDia: 4, pct: 57 }, anterior: { total: 10, enElDia: 9, pct: 90 } },
  retiradosSinMarcar: 1, sinStockMes: 2, medianaHorasSemana: 2.5, erroresMes: 3,
}
const mostrar = (d: DatosPortal | null, extra: { soloLectura?: boolean; error?: string | null } = {}) =>
  render(<PortalClient datos={d} tablero={tablero} error={extra.error ?? null} soloLectura={extra.soloLectura ?? false} ahoraISO="2026-12-28T15:00:00Z" />)
const tarjeta = (n: string) => screen.getByText(n).closest('article')!

beforeEach(() => { h.llamadas = []; h.respuesta = { ok: true }; h.porPedido = {}; h.refrescos = 0 })
afterEach(cleanup)

describe('portal de Genesio: para preparar', () => {
  it('filtra por producto con un desplegable que tiene buscador', () => {
    const ven = [{ titulo: 'Ventilador', sku: 'VEN-1', cantidad: 1 }]
    const pla = [{ titulo: 'Plancha', sku: 'PLA-1', cantidad: 2 }]
    mostrar(datos({ paraPreparar: [pedido({ groupId: 'a', orderNumber: 'GM-A', items: ven }), pedido({ groupId: 'b', orderNumber: 'GM-B', items: pla, unidades: 2 }), pedido({ groupId: 'c', orderNumber: 'GM-C', items: ven })] }))
    const abrir = screen.getByRole('button', { name: /Producto.*Todos.*3 pedidos/ })
    expect(screen.queryByRole('listbox')).toBeNull()   // cerrado: no ocupa lugar aunque haya cien productos
    fireEvent.click(abrir)
    const lista = screen.getByRole('listbox', { name: 'Productos' })
    expect(within(lista).getAllByRole('option').map(o => o.textContent)).toEqual([
      expect.stringMatching(/Todos.*3 pedidos/), expect.stringMatching(/VEN-1.*Ventilador.*2 pedidos/), expect.stringMatching(/PLA-1.*Plancha.*1 pedido.*2 unidades/),
    ])
    // El buscador acota por SKU o por descripción
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar producto' }), { target: { value: 'planc' } })
    expect(within(lista).getAllByRole('option').map(o => o.textContent)).toEqual([expect.stringMatching(/PLA-1/)])
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar producto' }), { target: { value: 'ven-1' } })
    fireEvent.click(within(lista).getByRole('option', { name: /VEN-1/ }))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('button', { name: /Producto.*VEN-1.*Ventilador/ })).toBeTruthy()
    expect(screen.getAllByRole('article').map(a => a.textContent!.match(/GM-\w/)![0])).toEqual(['GM-A', 'GM-C'])
    expect(screen.getByRole('link', { name: 'Descargar las 2 etiquetas de este producto' }).getAttribute('href')).toBe('/api/despacho/etiquetas?sku=VEN-1')
    fireEvent.click(screen.getByRole('button', { name: 'Quitar el filtro de producto' }))
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Descargar todas las etiquetas' }).getAttribute('href')).toBe('/api/despacho/etiquetas')
  })
  it('si la búsqueda no encuentra nada lo dice, y Escape cierra el desplegable', () => {
    mostrar(datos({ paraPreparar: [pedido({ groupId: 'a', items: [{ titulo: 'Ventilador', sku: 'VEN-1', cantidad: 1 }] }), pedido({ groupId: 'b', orderNumber: 'GM-B', items: [{ titulo: 'Plancha', sku: 'PLA-1', cantidad: 1 }] })] }))
    fireEvent.click(screen.getByRole('button', { name: /Producto/ }))
    const buscador = screen.getByRole('searchbox', { name: 'Buscar producto' })
    fireEvent.change(buscador, { target: { value: 'heladera' } })
    expect(screen.getByText('Ningún producto coincide con «heladera».')).toBeTruthy()
    fireEvent.keyDown(buscador, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })
  it('con un solo producto no muestra el filtro', () => {
    mostrar(datos({ paraPreparar: [pedido(), pedido({ groupId: 'g2', orderNumber: 'GM-2' })] }))
    expect(screen.queryByRole('button', { name: /Producto/ })).toBeNull()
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
    const boton = within(tarjeta('GM-1')).getByRole('button', { name: 'Marcar como preparado' }) as HTMLButtonElement
    expect(boton.disabled).toBe(true)
    fireEvent.click(within(tarjeta('GM-1')).getByRole('link', { name: /Imprimir etiqueta/ }))
    expect((within(tarjeta('GM-1')).getByRole('button', { name: 'Marcar como preparado' }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('con la etiqueta impresa deja claro que todavía falta marcarlo (el botón es una acción, no un estado)', () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })] }))
    const t = tarjeta('GM-1')
    expect(within(t).getByRole('button', { name: 'Marcar como preparado' }).textContent).not.toContain('✓')
    expect(t.textContent).toContain('Etiqueta impresa. Cuando el paquete esté listo, marcalo como preparado.')
    expect(screen.queryByRole('button', { name: /✓ Preparado/ })).toBeNull()
  })
  it('con la etiqueta impresa, un clic lo marca y refresca la lista', async () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Marcar como preparado' }))
    await waitFor(() => expect(h.llamadas).toEqual([['preparado', 'g1']]))
    await waitFor(() => expect(h.refrescos).toBe(1))
  })
  it('si son varias unidades pide confirmar antes de marcar', async () => {
    mostrar(datos({ paraPreparar: [pedido({ impresa: true, unidades: 2, items: [{ titulo: 'Ventilador', sku: 'GEN-1', cantidad: 2 }] })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Marcar como preparado' }))
    expect(h.llamadas).toEqual([])
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: /Sí, están los 2/ }))
    await waitFor(() => expect(h.llamadas).toEqual([['preparado', 'g1']]))
  })
  it('muestra el error que devuelve el servidor (por ejemplo, ya lo marcó otro)', async () => {
    h.respuesta = { error: 'Ya lo marcó Lucía a las 12:01.' }
    mostrar(datos({ paraPreparar: [pedido({ impresa: true })] }))
    fireEvent.click(within(tarjeta('GM-1')).getByRole('button', { name: 'Marcar como preparado' }))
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
    expect(screen.queryByRole('button', { name: 'Marcar como preparado' })).toBeNull()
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
    expect(t).toMatch(/Preparados hoy\s*4/)
    expect(t).toMatch(/De días anteriores\s*2/)
    expect(t).toMatch(/57\s*%/)
    expect(t).toMatch(/90\s*%/)
    expect(t).toMatch(/2,5 h/)
  })
})

describe('portal de Genesio: generar la etiqueta', () => {
  it('un pedido sin etiqueta ofrece generarla y «No lo tengo»; no imprimir ni marcar preparado', async () => {
    mostrar(datos({ paraPreparar: [sinEtiqueta()] }))
    const t = within(tarjeta('GM-1'))
    expect(tarjeta('GM-1').textContent).toContain('listo desde 27/12')
    expect(tarjeta('GM-1').textContent).toContain('sin etiqueta')
    expect(t.queryByRole('link', { name: /Imprimir/ })).toBeNull()
    expect(t.queryByRole('button', { name: 'Marcar como preparado' })).toBeNull()
    expect(t.queryByRole('button', { name: 'La generé por error' })).toBeNull()
    expect(t.getByRole('button', { name: 'No lo tengo' })).toBeTruthy()
    fireEvent.click(t.getByRole('button', { name: 'Generar etiqueta' }))
    await waitFor(() => expect(h.llamadas).toEqual([['generar', 'g1']]))
    await waitFor(() => expect(h.refrescos).toBe(1))
  })
  it('muestra el motivo si GOcelular la rechaza, y el aviso si quedó generándose', async () => {
    h.respuesta = { error: 'No se pudo generar la etiqueta: falta el peso. Ya avisamos a GOcelular.' }
    mostrar(datos({ paraPreparar: [sinEtiqueta()] }))
    fireEvent.click(screen.getByRole('button', { name: 'Generar etiqueta' }))
    await waitFor(() => expect(tarjeta('GM-1').textContent).toContain('falta el peso'))
    h.respuesta = { ok: true, aviso: 'La etiqueta se está generando.' }
    fireEvent.click(screen.getByRole('button', { name: 'Generar etiqueta' }))
    await waitFor(() => expect(tarjeta('GM-1').textContent).toContain('La etiqueta se está generando.'))
  })
  it('mientras otro la está generando el botón queda deshabilitado', () => {
    mostrar(datos({ paraPreparar: [sinEtiqueta({ generando: true })] }))
    expect((screen.getByRole('button', { name: 'Generando la etiqueta…' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('la tanda pide confirmación, genera de a una, cuenta el avance y no se frena si una falla', async () => {
    h.porPedido = { b: { error: 'No se pudo generar la etiqueta: falta el peso.' } }
    mostrar(datos({ paraPreparar: [sinEtiqueta({ groupId: 'a', orderNumber: 'GM-A' }), sinEtiqueta({ groupId: 'b', orderNumber: 'GM-B' }), sinEtiqueta({ groupId: 'c', orderNumber: 'GM-C' }), pedido({ groupId: 'd', orderNumber: 'GM-D' })] }))
    fireEvent.click(screen.getByRole('button', { name: 'Generar las 3 etiquetas' }))
    expect(h.llamadas).toEqual([])   // todavía no generó nada
    expect(screen.getByRole('alertdialog').textContent).toContain('se facturan')
    fireEvent.click(screen.getByRole('button', { name: 'Sí, generarlas' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Listo: 2 de 3 etiquetas generadas.'))
    expect(h.llamadas).toEqual([['generar', 'a'], ['generar', 'b'], ['generar', 'c']])
    expect(screen.getByRole('status').textContent).toContain('1 no se pudo generar')
    expect(tarjeta('GM-B').textContent).toContain('falta el peso')
  })
  it('cancelar la confirmación no genera nada', () => {
    mostrar(datos({ paraPreparar: [sinEtiqueta({ groupId: 'a', orderNumber: 'GM-A' }), sinEtiqueta({ groupId: 'b', orderNumber: 'GM-B' })] }))
    fireEvent.click(screen.getByRole('button', { name: 'Generar las 2 etiquetas' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))
    expect(h.llamadas).toEqual([])
    expect(screen.getByRole('button', { name: 'Generar las 2 etiquetas' })).toBeTruthy()
  })
  it('«La generé por error» pide el motivo y avisa', async () => {
    mostrar(datos({ paraPreparar: [pedido()] }))
    fireEvent.click(screen.getByRole('button', { name: 'La generé por error' }))
    expect((screen.getByRole('button', { name: 'Avisar a GOcelular' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/me equivoqué de pedido/), { target: { value: 'era otro' } })
    fireEvent.click(screen.getByRole('button', { name: 'Avisar a GOcelular' }))
    await waitFor(() => expect(h.llamadas).toEqual([['errorEtiqueta', 'g1', 'era otro']]))
  })
  it('los trabados se ven con su motivo; solo los que se trabaron al generar se pueden reintentar', async () => {
    mostrar(datos({ trabados: [
      sinEtiqueta({ groupId: 'a', orderNumber: 'GM-A', trabadoMotivo: 'GOcelular está revisando este pedido.', puedeReintentar: false }),
      sinEtiqueta({ groupId: 'b', orderNumber: 'GM-B', trabadoMotivo: 'no está en cola', puedeReintentar: true }),
    ] }))
    expect(screen.getByText('Trabados (2)')).toBeTruthy()
    expect(tarjeta('GM-A').textContent).toContain('GOcelular está revisando este pedido.')
    expect(within(tarjeta('GM-A')).queryByRole('button')).toBeNull()
    fireEvent.click(within(tarjeta('GM-B')).getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(h.llamadas).toEqual([['generar', 'b']]))
  })
  it('las avisadas por error se pueden recuperar con «Era correcta, la preparo»', async () => {
    mostrar(datos({ porError: [pedido({ errorMotivo: 'era otro' })] }))
    expect(tarjeta('GM-1').textContent).toContain('Avisaste: era otro')
    fireEvent.click(screen.getByRole('button', { name: 'Era correcta, la preparo' }))
    await waitFor(() => expect(h.llamadas).toEqual([['eraCorrecta', 'g1']]))
  })
  it('un admin mirando no puede generar ni avisar', () => {
    mostrar(datos({ paraPreparar: [sinEtiqueta({ groupId: 'a', orderNumber: 'GM-A' }), sinEtiqueta({ groupId: 'b', orderNumber: 'GM-B' })], trabados: [sinEtiqueta({ groupId: 'c', orderNumber: 'GM-C', trabadoMotivo: 'x', puedeReintentar: true })] }), { soloLectura: true })
    expect(screen.queryByRole('button', { name: /Generar|Reintentar/ })).toBeNull()
  })
})

describe('portal de Genesio: pedidos en dos cajas', () => {
  it('antes de generar avisa que el pedido sale en 2 cajas', () => {
    mostrar(datos({ paraPreparar: [sinEtiqueta({ cajas: 2 })] }))
    expect(within(tarjeta('GM-1')).getByText('2 cajas')).toBeTruthy()
    expect(tarjeta('GM-1').textContent).toContain('la etiqueta va a traer dos hojas')
  })
  it('con etiqueta muestra los dos seguimientos y pide confirmar las dos cajas antes de marcarlo', async () => {
    mostrar(datos({ paraPreparar: [pedido({ cajas: 2, trackingCaja2: '360000000000002', impresa: true })] }))
    const t = tarjeta('GM-1')
    expect(t.textContent).toContain('caja 1: 360000000000001')
    expect(t.textContent).toContain('caja 2: 360000000000002')
    expect(t.textContent).toContain('Pegá una hoja en cada caja')
    fireEvent.click(within(t).getByRole('button', { name: 'Marcar como preparado' }))
    expect(h.llamadas).toEqual([])
    expect(t.textContent).toContain('¿Están las 2 cajas, cada una con su etiqueta?')
    fireEvent.click(within(t).getByRole('button', { name: 'Sí, están las 2 cajas' }))
    await waitFor(() => expect(h.llamadas).toEqual([['preparado', 'g1']]))
  })
  it('un pedido de una caja no muestra nada de esto', () => {
    mostrar(datos({ paraPreparar: [pedido()] }))
    expect(screen.queryByText('2 cajas')).toBeNull()
  })
})
