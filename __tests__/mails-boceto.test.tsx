import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const bocetos = vi.hoisted(() => ({
  listarBorradores: vi.fn(), guardarBorrador: vi.fn(), enviarBorrador: vi.fn(), eliminarBorrador: vi.fn(), liberarBorrador: vi.fn(),
}))
const gmail = vi.hoisted(() => ({
  enviarMailNuevo: vi.fn(), getContactos: vi.fn(), listarMails: vi.fn(), getConteosVistas: vi.fn(), archivarSpsAutomatico: vi.fn(),
}))
vi.mock('@/lib/actions/mail-borradores', () => bocetos)
vi.mock('@/lib/actions/gmail', () => ({
  ...gmail, leerMail: vi.fn(), eliminarMail: vi.fn(), ocultarMailApp: vi.fn(), pasarAPendiente: vi.fn(), descargarAdjunto: vi.fn(),
  marcarImportante: vi.fn(), marcarNoLeido: vi.fn(), responderMail: vi.fn(), marcarTodosLeidos: vi.fn(), quitarImportante: vi.fn(),
}))

import MailsTab from '@/app/(admin)/notas/MailsTab'
import type { MailBorrador } from '@/lib/mail-borradores'

const borrador: MailBorrador = { id: 'b1', nodoId: 'n', para: '', asunto: 'Precio', cuerpo: '<p>Hola</p>', estado: 'borrador', updatedAt: '2026-12-16T10:00:00Z' }

beforeEach(() => {
  vi.resetAllMocks()
  bocetos.listarBorradores.mockResolvedValue({ ok: true, borradores: [borrador] })
  gmail.getContactos.mockResolvedValue({ contactos: [], miEmail: '' })
  render(<MailsTab active pedido={{ borrador }} />)
  fireEvent.change(screen.getByLabelText('Para'), { target: { value: 'a@b.com' } })
})
afterEach(cleanup)
const enviar = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))

describe('envío de un boceto', () => {
  it('un doble clic manda uno solo, por enviarBorrador y sin autoguardado después', async () => {
    bocetos.enviarBorrador.mockResolvedValue({ ok: true })
    const boton = screen.getByRole('button', { name: 'Enviar' })
    fireEvent.click(boton)
    fireEvent.click(boton)
    expect(await screen.findByText('Correo enviado')).toBeInTheDocument()
    await new Promise(r => setTimeout(r, 1200))
    expect(bocetos.enviarBorrador.mock.calls).toEqual([['b1', { para: 'a@b.com', asunto: 'Precio', cuerpo: '<p>Hola</p>', adjuntos: [] }]])
    expect(bocetos.guardarBorrador).not.toHaveBeenCalled()
    expect(gmail.enviarMailNuevo).not.toHaveBeenCalled()
  })

  it('si Gmail lo rechaza sigue abierto y vuelve a guardarse', async () => {
    bocetos.enviarBorrador.mockResolvedValue({ ok: false, error: 'Gmail respondió 400: x' })
    bocetos.guardarBorrador.mockResolvedValue({ ok: true })
    enviar()
    expect(await screen.findByText('Gmail respondió 400: x')).toBeInTheDocument()
    await waitFor(() => expect(bocetos.guardarBorrador).toHaveBeenCalledWith('b1', { para: 'a@b.com', asunto: 'Precio', cuerpo: '<p>Hola</p>' }), { timeout: 2000 })
  })

  it('si no se sabe si salió, cierra y avisa en Borradores', async () => {
    bocetos.enviarBorrador.mockResolvedValue({ ok: false, incierto: true, error: 'No sabemos si el mail salió.' })
    bocetos.listarBorradores.mockResolvedValue({ ok: true, borradores: [{ ...borrador, estado: 'enviando' }] })
    enviar()
    expect(await screen.findByText('No sabemos si el mail salió.')).toBeInTheDocument()
    expect(screen.queryByText('Boceto de mail')).toBeNull()
    expect(screen.getByRole('button', { name: 'No salió, volver a borrador' })).toBeInTheDocument()
  })
})
