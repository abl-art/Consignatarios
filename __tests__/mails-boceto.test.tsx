import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const bocetos = vi.hoisted(() => ({
  listarBorradores: vi.fn(), guardarBorrador: vi.fn(), enviarBorrador: vi.fn(), eliminarBorrador: vi.fn(), liberarBorrador: vi.fn(),
  leerBorrador: vi.fn(), duplicarBorrador: vi.fn(),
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
  gmail.archivarSpsAutomatico.mockResolvedValue({ archivados: 0 })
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
    expect(bocetos.enviarBorrador.mock.calls).toEqual([['b1', { para: 'a@b.com', asunto: 'Precio', cuerpo: '<p>Hola</p>', adjuntos: [] }, borrador.updatedAt]])
    expect(bocetos.guardarBorrador).not.toHaveBeenCalled()
    expect(gmail.enviarMailNuevo).not.toHaveBeenCalled()
  })

  it('si Gmail lo rechaza sigue abierto y vuelve a guardarse', async () => {
    bocetos.enviarBorrador.mockResolvedValue({ ok: false, error: 'Gmail respondió 400: x' })
    bocetos.guardarBorrador.mockResolvedValue({ ok: true, updatedAt: 't2' })
    enviar()
    expect(await screen.findByText('Gmail respondió 400: x')).toBeInTheDocument()
    await waitFor(() => expect(bocetos.guardarBorrador).toHaveBeenCalledWith('b1', { para: 'a@b.com', asunto: 'Precio', cuerpo: '<p>Hola</p>' }, borrador.updatedAt), { timeout: 2000 })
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

const asunto = (value: string) => fireEvent.change(screen.getByLabelText('Asunto'), { target: { value } })
const CONFLICTO = { ok: false, conflicto: true, error: 'Cambió en otro dispositivo.' }

describe('boceto editado en otro dispositivo', () => {
  it('cada guardado usa la fecha que devolvió el anterior', async () => {
    bocetos.guardarBorrador.mockResolvedValueOnce({ ok: true, updatedAt: 't2' }).mockResolvedValueOnce({ ok: true, updatedAt: 't3' })
    await waitFor(() => expect(bocetos.guardarBorrador).toHaveBeenCalledTimes(1), { timeout: 2000 })
    asunto('Otro')
    await waitFor(() => expect(bocetos.guardarBorrador).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(bocetos.guardarBorrador.mock.calls.map(c => c[2])).toEqual([borrador.updatedAt, 't2'])
  })

  it('ante un conflicto conserva el texto y lo guarda como boceto nuevo', async () => {
    bocetos.guardarBorrador.mockResolvedValue(CONFLICTO)
    bocetos.duplicarBorrador.mockImplementation(async (_: string, c: object) => ({ ok: true, borrador: { ...borrador, ...c, id: 'b2', updatedAt: 'n1' } }))
    asunto('Lo mío')
    expect(await screen.findByText(CONFLICTO.error, {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
    asunto('Lo mío y más')
    fireEvent.click(screen.getByRole('button', { name: 'Guardar lo mío como boceto nuevo' }))
    await waitFor(() => expect(screen.queryByText(CONFLICTO.error)).toBeNull())
    expect(bocetos.duplicarBorrador).toHaveBeenCalledWith('n', { para: 'a@b.com', asunto: 'Lo mío y más', cuerpo: '<p>Hola</p>' })
    expect(screen.getByLabelText('Asunto')).toHaveValue('Lo mío y más')
    bocetos.enviarBorrador.mockResolvedValue({ ok: true })
    enviar()
    await waitFor(() => expect(bocetos.enviarBorrador).toHaveBeenCalledWith('b2', expect.objectContaining({ asunto: 'Lo mío y más' }), 'n1'))
    expect(bocetos.guardarBorrador).toHaveBeenCalledTimes(1)
  })

  it('un guardado sin respuesta se repite igual antes de mandar lo nuevo', async () => {
    bocetos.guardarBorrador.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ok: true, updatedAt: 't2' })
    bocetos.enviarBorrador.mockResolvedValue({ ok: true })
    asunto('Primero')
    await waitFor(() => expect(bocetos.guardarBorrador).toHaveBeenCalledTimes(1), { timeout: 2000 })
    asunto('Segundo')
    enviar()
    await waitFor(() => expect(bocetos.enviarBorrador).toHaveBeenCalledWith('b1', expect.objectContaining({ asunto: 'Segundo' }), 't2'))
    expect(bocetos.guardarBorrador.mock.calls.map(c => c[1].asunto)).toEqual(['Primero', 'Primero'])
  })

  it('al abrir uno de la lista usa lo que hay en la base', async () => {
    bocetos.guardarBorrador.mockResolvedValue({ ok: true, updatedAt: 't2' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0])
    await waitFor(() => expect(screen.queryByText('Boceto de mail')).toBeNull())
    bocetos.leerBorrador.mockResolvedValue({ ok: true, borrador: { ...borrador, asunto: 'Fresco', updatedAt: 't9' } })
    fireEvent.click(await screen.findByRole('button', { name: /^Precio/ }))
    expect(await screen.findByLabelText('Asunto')).toHaveValue('Fresco')
  })

  it('entrar por un boceto también archiva los SPS, una vez', () => {
    expect(gmail.archivarSpsAutomatico).toHaveBeenCalledTimes(1)
    expect(gmail.listarMails).not.toHaveBeenCalled()
  })
})
