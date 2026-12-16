import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ mandarSiniestroBroker: vi.fn(), setRecuperado: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/actions/seguros', () => ({
  ...m, getDenunciaUrl: vi.fn(), setEstadoSiniestro: vi.fn(), resolverSiniestro: vi.fn(),
}))

import SiniestrosTab from '@/components/seguros/SiniestrosTab'
import type { SiniestroRow } from '@/lib/actions/seguros'

const caso = (extra: Partial<SiniestroRow> = {}): SiniestroRow => ({
  id: 's1', certificadoId: 'c1', estado: 'resuelto_positivo', dniIngresado: '1', archivoPath: 'a.pdf', fechaRobo: null,
  montoReconocido: 200000, nota: null, createdAt: '2026-12-01', resueltoAt: '2026-12-02', bajaImeiGestion: 'G1',
  mailBrokerAt: null, recuperadoAt: null, numero: 1, cliente: 'Cliente', dni: '1', articulo: 'Moto', imei: '35',
  sumaAsegurada: 250000, inicioVig: '2026-11-03', finVig: '2027-07-03', gocuotasOrderId: 'o', pedidoNumero: null,
  enMora: false, diasMaximos: 0, deudaTotal: 0, moraSinDato: false, ...extra,
})

beforeEach(() => {
  m.mandarSiniestroBroker.mockReset().mockResolvedValue({ ok: false, error: 'SMTP caído' })
  m.setRecuperado.mockReset().mockResolvedValue(undefined)
})

describe('SiniestrosTab: mail al broker y recuperado', () => {
  it('avisa lo pendiente y manda recién al confirmar, mostrando el error', async () => {
    render(<SiniestrosTab siniestros={[caso()]} operar />)
    expect(screen.getByText(/Pendiente de recuperar/)).toHaveTextContent('200.000')
    expect(screen.getByText(/sin mail enviado al broker/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Enviar'))
    expect(m.mandarSiniestroBroker).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('¿Confirmar envío?'))
    expect(await screen.findByText('SMTP caído')).toBeInTheDocument()
    expect(m.mandarSiniestroBroker).toHaveBeenCalledWith('s1', false)
  })

  it('tilda recuperado', async () => {
    render(<SiniestrosTab siniestros={[caso()]} operar />)
    fireEvent.click(screen.getByLabelText('Recuperado'))
    await waitFor(() => expect(m.setRecuperado).toHaveBeenCalledWith('s1', true))
  })

  it('sin permiso de operar no deja enviar ni tildar; cobrado y enviado no avisa', () => {
    render(<SiniestrosTab siniestros={[caso({ mailBrokerAt: '2026-12-02T18:00:00Z', recuperadoAt: '2026-12-10T18:00:00Z' })]} operar={false} />)
    expect(screen.queryByText('Reenviar')).toBeNull()
    expect(screen.getByLabelText('Recuperado')).toBeDisabled()
    expect(screen.queryByText(/Pendiente de recuperar/)).toBeNull()
  })

  it('los negativos no llevan tilde ni envío', () => {
    render(<SiniestrosTab siniestros={[caso({ estado: 'resuelto_negativo' })]} operar />)
    expect(screen.queryByLabelText('Recuperado')).toBeNull()
    expect(screen.queryByText('Enviar')).toBeNull()
  })
})
