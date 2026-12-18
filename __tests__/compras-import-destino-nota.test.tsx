// Destino de la nota que deja Importar lista: propuesta, desajustes con el
// perfil de GoMarket y el selector del panel de confirmación.
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { depositoDePerfil, desajustesDestino, esDestinoNota, ultimoDestino } from '@/lib/compras-import/destino-nota'
import { armarPedido } from '@/lib/compras-import/borrador-gestor'
import PanelConfirmar from '@/app/(admin)/compras/importar/PanelConfirmar'
import type { PlanConfirmacion } from '@/lib/compras-import/confirmacion'

vi.mock('@/lib/compras-import/pantalla', async orig => ({ ...(await orig<object>()), lineasResumen: () => ['algo'] }))

describe('destino de la nota', () => {
  it('propone el destino de la nota más nueva del proveedor', () => {
    expect(ultimoDestino([{ id: 'NP-100-x', destino: 'andreani_wh' }, { id: 'NP-300-x', destino: 'local' }, { id: 'NP-900-x' }, { id: 'NP-200-x', destino: 'otro' }])).toBe('local')
    expect(ultimoDestino([])).toBeNull()
    expect(esDestinoNota('andreani_wh2')).toBe(true)
    expect(esDestinoNota('deposito')).toBe(false)
  })
  it('el perfil local cuenta en el local; cualquier otro, en Andreani', () => {
    expect([depositoDePerfil('local'), depositoDePerfil('andreani_wh'), depositoDePerfil(null)]).toEqual(['local', 'andreani', null])
  })
  it('marca lo que GoMarket cuenta en otro depósito: por SKU existente y, si es nuevo, por categoría', () => {
    const datos = { porSku: { PVP1117N: 'andreani' as const, HDR280: 'local' as const }, porCategoria: { peq: 'andreani' as const, blanca: 'local' as const } }
    const items = [
      { sku: 'pvp1117n', nombre: 'Plancha' }, { sku: 'HDR280' }, { sku: 'NUEVO-1', categoriaId: 'peq' }, { sku: 'NUEVO-2', categoriaId: 'blanca' },
      { sku: 'CEL-1' }, { sku: 'HDR280' },
    ]
    expect(desajustesDestino('local', items, datos)).toEqual([
      'pvp1117n (Plancha): GoMarket lo tiene configurado para Andreani',
      'NUEVO-1: GoMarket lo tiene configurado para Andreani',
    ])
    expect(desajustesDestino('andreani_wh2', items, datos)).toEqual([
      'HDR280: GoMarket lo tiene configurado para el local',
      'NUEVO-2: GoMarket lo tiene configurado para el local',
    ])
  })
  it('la nota sale con el destino elegido; sin elegir conserva el del borrador', () => {
    const base = { id: 'x', fecha: '1/1/2026', plataforma: 'gomarket' as const, proveedor: { id: 'p', nombre: 'P', whatsapp: '', email: '' }, items: [], plazos: new Map(), plazoDefecto: '' }
    expect(armarPedido({ ...base, destino: 'local' }).destino).toBe('local')
    expect(armarPedido(base).destino).toBe('andreani_wh')
    const previo = armarPedido({ ...base, destino: 'local' })
    expect(armarPedido({ ...base, base: previo }).destino).toBe('local')
    expect(armarPedido({ ...base, base: previo, destino: 'andreani_wh' }).destino).toBe('andreani_wh')
  })
})

describe('PanelConfirmar: destino', () => {
  const plan = { filas: [], productos: [], altas: [], equivalencias: [], bloqueos: [], puedeConfirmar: true, resumen: {} } as unknown as PlanConfirmacion
  const props = { plan, costos: null, bloqueosGenerales: [], filasConBloqueo: 0, erroresUI: [], deshabilitadoPor: null, confirmando: false, resultado: null, error: null, onConfirmar: () => {}, onActualizar: () => {} }
  const boton = () => screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement

  it('sin destino elegido no deja confirmar; al elegirlo avisa el cambio', () => {
    const onCambio = vi.fn()
    render(<PanelConfirmar {...props} destino={{ valor: '', onCambio, propuesto: null, avisos: [], proveedorNombre: 'Genesio' }} />)
    expect(boton().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('¿A dónde va la mercadería?'), { target: { value: 'local' } })
    expect(onCambio).toHaveBeenCalledWith('local')
  })
  it('con el destino propuesto deja confirmar, lo explica y muestra los que no coinciden', () => {
    render(<PanelConfirmar {...props} destino={{ valor: 'local', onCambio: () => {}, propuesto: 'local', avisos: ['PVP1117N: GoMarket lo tiene configurado para Andreani'], proveedorNombre: 'Genesio' }} />)
    expect(boton().disabled).toBe(false)
    expect(screen.getByText(/última nota de Genesio/)).toBeTruthy()
    expect(screen.getByText(/Un producto no coincide/)).toBeTruthy()
    expect(screen.getByText(/PVP1117N/)).toBeTruthy()
  })
  it('sin nota de pedido no pregunta el destino', () => {
    render(<PanelConfirmar {...props} destino={null} />)
    expect(screen.queryByLabelText('¿A dónde va la mercadería?')).toBeNull()
    expect(boton().disabled).toBe(false)
  })
})
