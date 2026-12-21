import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const acc = vi.hoisted(() => ({
  getObjetivos: vi.fn(), guardarEnunciado: vi.fn(), crearTareaObjetivo: vi.fn(), agregarPersonaEquipo: vi.fn(),
  editarTareaObjetivo: vi.fn(), tildarTareaObjetivo: vi.fn(), borrarTareaObjetivo: vi.fn(),
}))
vi.mock('@/lib/actions/objetivos', () => acc)
vi.mock('@/lib/todos', () => ({ hoyArgentina: () => '2026-11-10' }))

import ObjetivosPanel from '@/app/(admin)/notas/ObjetivosPanel'
import { avanceAnio, avanceTrimestre, esPeso, etiquetaAnio, limpiarNombre, periodoDe, pesoAsignado, pct, type TareaObjetivo } from '@/lib/objetivos'

const t = (id: string, trimestre: 1 | 2 | 3 | 4, peso: number, realizada: boolean): TareaObjetivo =>
  ({ id, trimestre, titulo: `Tarea ${id}`, peso, realizada, responsable: id === 'b' ? 'Yamila' : null })

describe('reglas', () => {
  const tareas = [t('a', 1, 60, true), t('b', 1, 40, true), t('c', 4, 30, true), t('d', 4, 50, false)]
  it('el avance del trimestre es el peso de lo tildado, y lo sin repartir no suma', () => {
    expect(avanceTrimestre(tareas, 1)).toBe(100)
    expect(avanceTrimestre(tareas, 4)).toBe(30)
    expect(avanceTrimestre(tareas, 2)).toBe(0)
    expect(pesoAsignado(tareas, 4)).toBe(80)
    expect(avanceTrimestre([t('x', 1, 70, true), t('y', 1, 70, true)], 1)).toBe(100)
  })
  it('el año promedia los cuatro trimestres', () => {
    expect(avanceAnio(tareas)).toBe(32.5)
    expect(pct(avanceAnio(tareas))).toBe('32,5%')
  })
  it('el año de GO empieza en abril; valida pesos y nombres', () => {
    expect(periodoDe('2026-04-01')).toEqual({ anio: 2026, trimestre: 1 })
    expect(periodoDe('2026-09-30')).toEqual({ anio: 2026, trimestre: 2 })
    expect(periodoDe('2026-12-21')).toEqual({ anio: 2026, trimestre: 3 })
    expect(periodoDe('2027-01-01')).toEqual({ anio: 2026, trimestre: 4 })
    expect(periodoDe('2027-03-31')).toEqual({ anio: 2026, trimestre: 4 })
    expect([etiquetaAnio(2026), etiquetaAnio(2099)]).toEqual(['2026/27', '2099/00'])
    expect([limpiarNombre('  Ana   Paula '), limpiarNombre('  '), limpiarNombre('x'.repeat(61)), limpiarNombre(3)]).toEqual(['Ana Paula', null, null, null])
    expect([12.5, 100, 0.01].every(esPeso)).toBe(true)
    expect([0, -1, 100.01, 1.234, NaN, '10'].some(esPeso)).toBe(false)
  })
})

describe('panel', () => {
  let tareas: TareaObjetivo[]
  beforeEach(() => {
    vi.resetAllMocks()
    tareas = [t('a', 3, 30, true), t('b', 3, 50, false), t('z', 1, 100, true)]
    acc.getObjetivos.mockImplementation(async (anio: number) => ({ ok: true, objetivos: { anio, enunciados: { 3: 'Bajar la mora' }, tareas: structuredClone(tareas), equipo: ['Yamila'] } }))
    for (const f of [acc.guardarEnunciado, acc.crearTareaObjetivo, acc.editarTareaObjetivo, acc.tildarTareaObjetivo, acc.borrarTareaObjetivo]) f.mockResolvedValue({ ok: true })
  })
  afterEach(cleanup)
  const barra = (name: string) => screen.getByRole('progressbar', { name }).getAttribute('aria-valuenow')

  it('abre en el trimestre actual y muestra las dos barras', async () => {
    render(<ObjetivosPanel />)
    expect(await screen.findByDisplayValue('Bajar la mora')).toBeTruthy()
    expect(acc.getObjetivos).toHaveBeenCalledWith(2026)
    expect(screen.getByRole('tab', { name: /Q3/ }).getAttribute('aria-selected')).toBe('true')
    expect(barra('Cumplimiento del Q3')).toBe('30')
    expect(barra('Acumulado del año 2026/27')).toBe('32.5')
    expect(screen.getByText('Yamila', { selector: 'p' })).toBeTruthy()
    expect(screen.getByText(/Falta repartir 20%/)).toBeTruthy()
  })

  it('tildar mueve la barra al instante y lo guarda', async () => {
    render(<ObjetivosPanel />)
    fireEvent.click(await screen.findByLabelText('Tarea b'))
    expect(barra('Cumplimiento del Q3')).toBe('80')
    await waitFor(() => expect(acc.tildarTareaObjetivo).toHaveBeenCalledWith('b', true))
  })

  it('carga, edita y elimina con confirmación; un error se muestra', async () => {
    render(<ObjetivosPanel />)
    await screen.findByLabelText('Tarea b')
    fireEvent.change(screen.getByLabelText('Nueva tarea'), { target: { value: ' Llamar ' } })
    expect((screen.getByRole('button', { name: 'Agregar' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Peso de la nueva tarea en %'), { target: { value: '12,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(acc.crearTareaObjetivo).toHaveBeenCalledWith(2026, 3, ' Llamar ', 12.5, null))

    fireEvent.click(screen.getByRole('button', { name: 'Editar Tarea b' }))
    fireEvent.change(screen.getByLabelText('Peso en %'), { target: { value: '70' } })
    acc.editarTareaObjetivo.mockResolvedValueOnce({ error: 'Los pesos no pueden pasar de 100%.' })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect((await screen.findByRole('alert')).textContent).toContain('no pueden pasar de 100%')
    expect(acc.editarTareaObjetivo).toHaveBeenCalledWith('b', 'Tarea b', 70, 'Yamila')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar Tarea a' }))
    expect(acc.borrarTareaObjetivo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar Tarea a' }))
    await waitFor(() => expect(acc.borrarTareaObjetivo).toHaveBeenCalledWith('a'))
  })

  it('el + suma una persona, la deja elegida y la tarea sale a su nombre', async () => {
    acc.agregarPersonaEquipo.mockResolvedValue({ ok: true, nombre: 'Cristian' })
    acc.getObjetivos.mockImplementation(async (anio: number) => ({ ok: true, objetivos: { anio, enunciados: {}, tareas: [], equipo: acc.agregarPersonaEquipo.mock.calls.length ? ['Yamila', 'Cristian'] : ['Yamila'] } }))
    render(<ObjetivosPanel />)
    const quien = (await screen.findByLabelText('Responsable de la nueva tarea')) as HTMLSelectElement
    expect(Array.from(quien.options).map(o => o.text)).toEqual(['Sin asignar', 'Yamila'])
    fireEvent.click(screen.getByRole('button', { name: 'Agregar una persona al equipo' }))
    fireEvent.change(screen.getByLabelText('Nombre de la persona'), { target: { value: 'cristian' } })
    // Con otro guardado en vuelo (el del enunciado) el alta no se pierde
    fireEvent.change(screen.getByLabelText(/Objetivo del Q3/), { target: { value: 'Otro' } })
    fireEvent.blur(screen.getByLabelText(/Objetivo del Q3/))
    fireEvent.click(screen.getByRole('button', { name: 'Sumar al equipo' }))
    await waitFor(() => expect((screen.getByLabelText('Responsable de la nueva tarea') as HTMLSelectElement).value).toBe('Cristian'))
    expect(acc.agregarPersonaEquipo).toHaveBeenCalledWith('cristian')
    fireEvent.change(screen.getByLabelText('Nueva tarea'), { target: { value: 'Conciliar' } })
    fireEvent.change(screen.getByLabelText('Peso de la nueva tarea en %'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    fireEvent.keyDown(screen.getByLabelText('Nueva tarea'), { key: 'Enter' }) // doble envío
    await waitFor(() => expect(acc.crearTareaObjetivo).toHaveBeenCalledWith(2026, 3, 'Conciliar', 10, 'Cristian'))
    expect(acc.crearTareaObjetivo).toHaveBeenCalledTimes(1)
  })

  it('cambiar de trimestre y de año muestra lo de cada uno', async () => {
    render(<ObjetivosPanel />)
    await screen.findByLabelText('Tarea b')
    fireEvent.click(screen.getByRole('tab', { name: /Q1/ }))
    expect(barra('Cumplimiento del Q1')).toBe('100')
    expect(screen.queryByLabelText('Tarea b')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Año siguiente' }))
    await waitFor(() => expect(acc.getObjetivos).toHaveBeenLastCalledWith(2027))
  })
})
