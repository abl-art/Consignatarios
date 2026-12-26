import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import DepositoLocalSelect from '@/app/(admin)/compras/gestor/DepositoLocalSelect'

afterEach(cleanup)
const base = { plataforma: 'gomarket', destino: 'local', proveedorNombre: 'Genesio Hogar', enOtroDeposito: [] as string[], onChange: vi.fn() }

describe('DepositoLocalSelect', () => {
  it('no aparece si la nota no es local de GoMarket', () => {
    const { container, rerender } = render(<DepositoLocalSelect {...base} destino="andreani_wh" />)
    expect(container.textContent).toBe('')
    rerender(<DepositoLocalSelect {...base} plataforma="gocelular" />)
    expect(container.textContent).toBe('')
  })
  it('arranca en Genesio para una nota de Genesio y en Go para otro proveedor', () => {
    const { rerender } = render(<DepositoLocalSelect {...base} />)
    expect((screen.getByLabelText(/Depósito/) as HTMLSelectElement).value).toBe('genesio')
    rerender(<DepositoLocalSelect {...base} proveedorNombre="Avenida Hogar" />)
    expect((screen.getByLabelText(/Depósito/) as HTMLSelectElement).value).toBe('go')
  })
  it('muestra el depósito guardado y avisa el cambio', () => {
    const onChange = vi.fn()
    render(<DepositoLocalSelect {...base} depositoLocal="go" onChange={onChange} />)
    const sel = screen.getByLabelText(/Depósito/) as HTMLSelectElement
    expect(sel.value).toBe('go')
    fireEvent.change(sel, { target: { value: 'genesio' } })
    expect(onChange).toHaveBeenCalledWith('genesio')
  })
  it('avisa los SKU que ya están informados para el otro depósito', () => {
    render(<DepositoLocalSelect {...base} depositoLocal="go" enOtroDeposito={['PE-VP150', 'HDR280']} />)
    expect(screen.getByRole('alert').textContent).toMatch(/PE-VP150, HDR280.*Genesio/)
  })
  it('sin SKU repetidos no muestra aviso', () => {
    render(<DepositoLocalSelect {...base} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
