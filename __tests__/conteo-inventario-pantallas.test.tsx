// Pantallas del conteo de inventario: la de las tablets (a ciegas) y la del admin.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ConteoAdmin, ConteoPublico } from '@/lib/actions/conteo-inventario'
import type { LineaConteo } from '@/lib/conteo-inventario'

const { acciones } = vi.hoisted(() => ({
  acciones: {
    getConteoPublico: vi.fn(),
    guardarContado: vi.fn(),
    agregarFilaPublico: vi.fn(),
    registrarLecturas: vi.fn(),
    guardarAndreaniManual: vi.fn(),
    guardarExplicacion: vi.fn(),
    guardarObjetivo: vi.fn(),
    actualizarDesdeAndreani: vi.fn(),
    pegarAndreani: vi.fn(),
    regenerarFoto: vi.fn(),
    cerrarConteo: vi.fn(),
    eliminarConteo: vi.fn(),
  },
}))
vi.mock('@/lib/actions/conteo-inventario', () => acciones)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

import ConteoClient from '@/app/share/conteo/ConteoClient'
import ConteoAdminClient from '@/app/(admin)/inventario/conteo/ConteoAdminClient'

const publico = (p: Partial<ConteoPublico> = {}): ConteoPublico => ({
  planilla: 'andreani', estado: 'abierto',
  lineas: [
    { id: 'L1', deposito: 'andreani', negocio: 'gocelular', tipo: 'celular', sku: 'G06-N', modelo: 'Moto G06', nombre: 'G06 negro', contado: null },
    { id: 'L2', deposito: 'andreani', negocio: 'gocelular', tipo: 'celular', sku: 'G06-A', modelo: 'Moto G06', nombre: 'G06 azul', contado: 421 },
    { id: 'L3', deposito: 'andreani', negocio: 'gomarket', tipo: 'gomarket', sku: 'TV50', modelo: 'TV 50', nombre: 'TV 50', contado: null },
  ],
  objetivos: { 'Moto G06': 60 }, progreso: {},
  ...p,
})

async function entrar(conteo = publico()) {
  acciones.getConteoPublico.mockResolvedValue(conteo)
  render(<ConteoClient token="tok" inicial={conteo} />)
  fireEvent.change(screen.getByLabelText('Tu nombre y apellido'), { target: { value: 'Ana' } })
  fireEvent.click(screen.getByRole('button', { name: 'Empezar a contar' }))
  await screen.findByText(/filas contadas/)
}

beforeEach(() => {
  localStorage.clear()
  for (const f of Object.values(acciones)) f.mockReset()
  acciones.guardarContado.mockResolvedValue({ ok: true })
})

describe('pantalla de conteo (tablets)', () => {
  it('pide el nombre una vez y después muestra las filas con su avance', async () => {
    await entrar()
    expect(screen.getByText('1 de 3 filas contadas')).toBeInTheDocument()
    expect(screen.getByLabelText('Cantidad contada de G06 azul (G06-A)')).toHaveValue(421)
    expect(localStorage.getItem('conteo-inventario-nombre')).toBe('Ana')
  })

  it('cuenta a ciegas: no muestra Nosotros ni Andreani', async () => {
    await entrar()
    expect(screen.queryByText(/nosotros/i)).toBeNull()
    expect(screen.queryByText(/dice andreani|dif/i)).toBeNull()
  })

  it('guarda la fila al salir del campo, con quién contó', async () => {
    await entrar()
    const campo = screen.getByLabelText('Cantidad contada de G06 negro (G06-N)')
    fireEvent.change(campo, { target: { value: '398' } })
    fireEvent.blur(campo)
    await waitFor(() => expect(acciones.guardarContado).toHaveBeenCalledWith('tok', 'L1', 398, 'Ana'))
    expect(acciones.guardarContado).toHaveBeenCalledTimes(1)
  })

  it('cero es un conteo; vaciar el campo vuelve a sin contar', async () => {
    await entrar()
    const vacio = screen.getByLabelText('Cantidad contada de G06 negro (G06-N)')
    fireEvent.change(vacio, { target: { value: '0' } }); fireEvent.blur(vacio)
    await waitFor(() => expect(acciones.guardarContado).toHaveBeenCalledWith('tok', 'L1', 0, 'Ana'))
    const lleno = screen.getByLabelText('Cantidad contada de G06 azul (G06-A)')
    fireEvent.change(lleno, { target: { value: '' } }); fireEvent.blur(lleno)
    await waitFor(() => expect(acciones.guardarContado).toHaveBeenCalledWith('tok', 'L2', null, 'Ana'))
  })

  it('no guarda si no cambió, ni un negativo; y muestra el error si falla el guardado', async () => {
    await entrar()
    const igual = screen.getByLabelText('Cantidad contada de G06 azul (G06-A)')
    fireEvent.change(igual, { target: { value: '421' } }); fireEvent.blur(igual)
    const campo = screen.getByLabelText('Cantidad contada de G06 negro (G06-N)')
    fireEvent.change(campo, { target: { value: '-4' } }); fireEvent.blur(campo)
    expect(await screen.findByText(/número entero/)).toBeInTheDocument()
    expect(acciones.guardarContado).not.toHaveBeenCalled()
    acciones.guardarContado.mockResolvedValue({ error: 'Este conteo ya se cerró' })
    fireEvent.change(campo, { target: { value: '5' } }); fireEvent.blur(campo)
    expect(await screen.findByText(/Este conteo ya se cerró/)).toBeInTheDocument()
    expect(campo).toHaveValue(5)
  })

  it('filtra por negocio y busca por código', async () => {
    await entrar()
    fireEvent.click(screen.getByRole('button', { name: 'GOmarket' }))
    expect(screen.queryByLabelText('Cantidad contada de G06 negro (G06-N)')).toBeNull()
    expect(screen.getByLabelText('Cantidad contada de TV 50 (TV50)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Total' }))
    fireEvent.change(screen.getByLabelText('Buscar por código o nombre'), { target: { value: 'g06-a' } })
    expect(screen.queryByLabelText('Cantidad contada de TV 50 (TV50)')).toBeNull()
    expect(screen.getByLabelText('Cantidad contada de G06 azul (G06-A)')).toBeInTheDocument()
  })

  it('locales: separa Go y Genesio y no ofrece Seriales si no hay objetivos', async () => {
    await entrar(publico({
      planilla: 'locales', objetivos: {},
      lineas: [
        { id: 'A', deposito: 'go', negocio: 'gocelular', tipo: 'celular', sku: 'A27', modelo: 'A27', nombre: 'A27', contado: null },
        { id: 'B', deposito: 'genesio', negocio: 'gomarket', tipo: 'gomarket', sku: 'COL', modelo: 'Colchón', nombre: 'Colchón', contado: null },
      ],
    }))
    const go = screen.getByRole('heading', { name: 'Depósito Go' }).closest('section')!
    const genesio = screen.getByRole('heading', { name: 'Depósito Genesio' }).closest('section')!
    expect(within(go).getByLabelText('Cantidad contada de A27 (A27)')).toBeInTheDocument()
    expect(within(genesio).getByLabelText('Cantidad contada de Colchón (COL)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Seriales' })).toBeNull()
  })

  it('seriales: cada lectura se manda y muestra su resultado; el avance sube', async () => {
    acciones.registrarLecturas
      .mockResolvedValueOnce({ ok: true, resultados: [{ codigo: '350000000000011', resultado: 'validado', sku: 'G06-N', modelo: 'Moto G06', motivo: null }], progreso: { 'Moto G06': 1 } })
      .mockResolvedValueOnce({ ok: true, resultados: [{ codigo: '350000000000029', resultado: 'no_reconocido', sku: null, modelo: null, motivo: null }], progreso: { 'Moto G06': 1 } })
      .mockResolvedValueOnce({ ok: true, resultados: [{ codigo: '350000000000037', resultado: 'alerta', sku: 'G06-N', modelo: 'Moto G06', motivo: 'Figura asignado a un pedido' }], progreso: { 'Moto G06': 1 } })
    await entrar()
    fireEvent.click(screen.getByRole('button', { name: 'Seriales' }))
    const lector = screen.getByLabelText('Escaneá el código de la caja')
    const leer = (c: string) => { fireEvent.change(lector, { target: { value: c } }); fireEvent.submit(lector.closest('form')!) }

    leer('350000000000011')
    expect(await screen.findByText('Validado')).toBeInTheDocument()
    expect(acciones.registrarLecturas).toHaveBeenCalledWith('tok', ['350000000000011'], 'Ana')
    expect(screen.getByText('1/60')).toBeInTheDocument()
    expect(lector).toHaveValue('')

    leer('350000000000029')
    expect(await screen.findByText(/No reconocido: probá el otro código/)).toBeInTheDocument()
    expect(screen.getByText('1/60')).toBeInTheDocument()

    leer('350000000000037')
    expect(await screen.findByText(/Alerta: separá este equipo/)).toBeInTheDocument()
    expect(screen.getAllByText('Figura asignado a un pedido').length).toBeGreaterThan(0)
  })

  it('seriales: si se corta la conexión la lectura queda guardada en el dispositivo y se reintenta', async () => {
    acciones.registrarLecturas.mockResolvedValueOnce({ error: 'No se pudo verificar la lectura, reintentá' })
    await entrar()
    fireEvent.click(screen.getByRole('button', { name: 'Seriales' }))
    const lector = screen.getByLabelText('Escaneá el código de la caja')
    fireEvent.change(lector, { target: { value: '350000000000011' } }); fireEvent.submit(lector.closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 lectura guardada/)
    expect(JSON.parse(localStorage.getItem('conteo-inventario-cola-tok')!)).toEqual(['350000000000011'])

    acciones.registrarLecturas.mockResolvedValue({ ok: true, resultados: [{ codigo: '350000000000011', resultado: 'validado', sku: 'G06-N', modelo: 'Moto G06', motivo: null }], progreso: { 'Moto G06': 1 } })
    fireEvent.change(lector, { target: { value: '350000000000045' } }); fireEvent.submit(lector.closest('form')!)
    await waitFor(() => expect(acciones.registrarLecturas).toHaveBeenLastCalledWith('tok', ['350000000000011', '350000000000045'], 'Ana'))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('conteo-inventario-cola-tok')!)).toEqual([]))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('pantalla de admin', () => {
  const linea = (p: Partial<LineaConteo>): LineaConteo => ({
    id: 'X', deposito: 'andreani', negocio: 'gocelular', tipo: 'celular', sku: 'X', modelo: 'Moto G06', nombre: 'X', nosotros: 0, compartido: false,
    andreani: null, andreaniTotal: null, andreaniOrigen: null, andreaniLeidoAt: null, contado: null, explicacion: '',
    contadoPor: null, contadoAt: null, agregadaAMano: false, ...p,
  })
  const admin = (p: Partial<ConteoAdmin> = {}): ConteoAdmin => ({
    id: 'C1', planilla: 'andreani', estado: 'abierto', token: 'tok', fotoAt: '2027-01-04T12:00:00.000Z',
    lineas: [
      linea({ id: 'L1', sku: 'G06-N', nombre: 'G06 negro', nosotros: 400, andreani: 399, andreaniOrigen: 'lectura', andreaniLeidoAt: '2026-12-31T12:44:00.000Z', contado: 402, contadoPor: 'Ana' }),
      linea({ id: 'L2', sku: 'G06-A', nombre: 'G06 azul', nosotros: 421, contado: 419 }),
      linea({ id: 'L3', sku: 'VIEJO', modelo: 'A37', nombre: 'A37', nosotros: 0, andreani: 5, andreaniOrigen: 'lectura', andreaniLeidoAt: '2026-12-09T10:00:00.000Z' }),
    ],
    objetivos: { 'Moto G06': 60 }, progreso: { 'Moto G06': 42 },
    sugerencias: { L1: ['Cruce de color: el modelo completo da cero'] },
    seriales: [
      { codigo: '350000000000037', resultado: 'alerta', modelo: 'Moto G06', motivo: 'Figura asignado a un pedido', leidoPor: 'Ana', leidoAt: '2027-01-04T13:00:00.000Z' },
      { codigo: '350000000000029', resultado: 'no_reconocido', modelo: null, motivo: null, leidoPor: 'Ana', leidoAt: '2027-01-04T13:00:00.000Z' },
    ],
    aVerificar: [{ imei: '350000000000999', modelo: 'Moto G06', pedido: 'SO-1', estado: 'requires_attention' }],
    resumen: [
      { negocio: 'total', nosotros: 821, andreani: 404, contado: 821, filas: 3, filasConDiferencia: 2, filasSinContar: 1 },
      { negocio: 'gocelular', nosotros: 821, andreani: 404, contado: 821, filas: 3, filasConDiferencia: 2, filasSinContar: 1 },
      { negocio: 'gomarket', nosotros: 0, andreani: 0, contado: 0, filas: 0, filasConDiferencia: 0, filasSinContar: 0 },
    ],
    ...p,
  })

  it('muestra por SKU Nosotros, Andreani, Contado y las diferencias; el subtotal del modelo netea el cruce de color', () => {
    render(<ConteoAdminClient conteo={admin()} />)
    const fila = screen.getByText('G06 negro').closest('tr')!
    expect(within(fila).getByText('400')).toBeInTheDocument()
    expect(within(fila).getByLabelText('Andreani para G06-N')).toHaveValue(399)
    expect(within(fila).getByText('402')).toBeInTheDocument()
    expect(within(fila).getByText('+2')).toBeInTheDocument()   // vs nosotros
    expect(within(fila).getByText('+3')).toBeInTheDocument()   // vs Andreani
    expect(within(screen.getByText('G06 azul').closest('tr')!).getByText('-2')).toBeInTheDocument()
    const subtotal = screen.getByText('Subtotal del modelo').closest('tr')!
    expect(within(subtotal).getAllByText('821')).toHaveLength(2)
    expect(within(subtotal).getByText('0')).toBeInTheDocument()
    expect(within(subtotal).getByText('seriales 42/60')).toBeInTheDocument()
  })

  it('marca para cargar a mano lo que no tiene lectura o la tiene vieja', () => {
    render(<ConteoAdminClient conteo={admin()} />)
    expect(within(screen.getByText('G06 azul').closest('tr')!).getByText('cargar a mano')).toBeInTheDocument()
    expect(within(screen.getByText('VIEJO').closest('tr')!).getByText(/lectura vieja/)).toBeInTheDocument()
    expect(within(screen.getByText('G06 negro').closest('tr')!).queryByText(/vieja|cargar a mano/)).toBeNull()
    expect(screen.getByText(/2 filas no tienen una lectura reciente de Andreani/)).toBeInTheDocument()
  })

  it('el valor de Andreani cargado a mano se guarda al salir del campo', async () => {
    acciones.guardarAndreaniManual.mockResolvedValue({ ok: true })
    render(<ConteoAdminClient conteo={admin()} />)
    const campo = screen.getByLabelText('Andreani para G06-A')
    fireEvent.change(campo, { target: { value: '420' } }); fireEvent.blur(campo)
    await waitFor(() => expect(acciones.guardarAndreaniManual).toHaveBeenCalledWith('L2', 420))
  })

  it('una sugerencia completa la explicación de la fila', async () => {
    acciones.guardarExplicacion.mockResolvedValue({ ok: true })
    render(<ConteoAdminClient conteo={admin()} />)
    fireEvent.click(screen.getByRole('button', { name: /Cruce de color/ }))
    await waitFor(() => expect(acciones.guardarExplicacion).toHaveBeenCalledWith('L1', 'Cruce de color: el modelo completo da cero'))
  })

  it('muestra el link de las tablets, las alertas de seriales y los equipos a verificar', async () => {
    render(<ConteoAdminClient conteo={admin()} />)
    await waitFor(() => expect(screen.getByLabelText('Link del conteo')).toHaveValue(`${window.location.origin}/share/conteo?token=tok`))
    expect(screen.getByText(/Alertas: seriales nuestros/)).toBeInTheDocument()
    expect(screen.getByText('Con alertas: revisar')).toBeInTheDocument()
    expect(screen.getByText(/1 código no reconocido/)).toBeInTheDocument()
    expect(screen.getByText('A verificar con Andreani (1)')).toBeInTheDocument()
  })

  it('locales: sin columna Andreani, separado por depósito, y el SKU compartido no muestra diferencia por fila', () => {
    render(<ConteoAdminClient conteo={admin({
      planilla: 'locales', aVerificar: [], objetivos: {}, seriales: [],
      lineas: [
        linea({ id: 'A', deposito: 'go', negocio: 'gomarket', tipo: 'gomarket', sku: 'SILLA', modelo: 'Silla', nombre: 'Silla', nosotros: 10, compartido: true, contado: 4 }),
        linea({ id: 'B', deposito: 'genesio', negocio: 'gomarket', tipo: 'gomarket', sku: 'SILLA', modelo: 'Silla', nombre: 'Silla', nosotros: 10, compartido: true, contado: 6 }),
      ],
    })} />)
    expect(screen.getByRole('heading', { name: 'Depósito Go' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Depósito Genesio' })).toBeInTheDocument()
    expect(screen.queryByText('Dif vs And.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Actualizar desde Andreani' })).toBeNull()
    expect(screen.getAllByText(/compartido Go\/Genesio/)).toHaveLength(2)
    expect(screen.queryByText('-6')).toBeNull()
  })

  it('cerrado: solo lectura, sin link ni acciones de carga', () => {
    render(<ConteoAdminClient conteo={admin({ estado: 'cerrado' })} />)
    expect(screen.queryByLabelText('Link del conteo')).toBeNull()
    expect(screen.queryByLabelText('Andreani para G06-N')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cerrar conteo' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeInTheDocument()
  })

  it('cerrar con filas sin contar pide confirmación y respeta el no', async () => {
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ConteoAdminClient conteo={admin()} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cerrar conteo' })) })
    expect(confirmar).toHaveBeenCalledWith(expect.stringMatching(/Quedan 1 filas sin contar/))
    expect(acciones.cerrarConteo).not.toHaveBeenCalled()
    confirmar.mockRestore()
  })
})
