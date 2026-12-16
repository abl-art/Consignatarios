// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

const falso = crearSupabaseFalso(UNICAS_IMPORTAR)
const permiso = vi.hoisted(() => ({ nivel: 'operar' as 'operar' | 'ver' | null, falla: null as Error | null }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => falso.cliente }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/permisos-server', () => ({
  requierePermiso: async (seccion: string, sub: string, nivel: string) => {
    if (permiso.falla) throw permiso.falla
    if (seccion !== 'notas' || sub !== 'root' || !permiso.nivel || (nivel === 'operar' && permiso.nivel !== 'operar')) {
      throw new Error('Sin permiso para esta acción')
    }
  },
}))

import * as arbol from '@/app/(admin)/notas/arbol-actions'
import * as notas from '@/app/(admin)/notas/actions'
import { errorPermisoNotas } from '@/lib/notas-permisos'

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const fila = (n: number, padre: number | null, extra = {}) => ({
  id: id(n), parent_id: padre && id(padre), titulo: `N${n}`, contenido: '', orden: n, version: 1, eliminado_at: null, updated_at: 't', ...extra,
})
const nodos = () => falso.db.notas_nodos
const buscar = (n: number) => nodos().find(x => x.id === id(n))!

beforeEach(() => {
  falso.reiniciar()
  permiso.nivel = 'operar'
  permiso.falla = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  falso.db.notas_nodos = [fila(1, null), fila(2, 1), fila(3, 2), fila(4, 3), fila(5, 4), fila(6, null)]
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('lectura', () => {
  it('trae los no eliminados y sanea', async () => {
    buscar(6).contenido = '<script>x</script><b>a</b>'
    buscar(5).eliminado_at = 'x'
    const r = await arbol.fetchNodos()
    expect(r.ok && r.nodos.map(n => n.id)).toEqual([1, 2, 3, 4, 6].map(id))
    expect(r.ok && r.nodos[4].contenido).toBe('<b>a</b>')
  })
  it('trae más de 1000', async () => {
    falso.db.notas_nodos = Array.from({ length: 2300 }, (_, i) => fila(i + 1, null))
    const r = await arbol.fetchNodos()
    expect(r.ok && r.nodos.length).toBe(2300)
  })
  it('no muestra el error crudo', async () => {
    falso.fallarUnaVez('notas_nodos', 'select', { message: 'relation "x" does not exist' })
    const r = await arbol.fetchNodos()
    expect(!r.ok && r.error).not.toContain('relation')
  })
})

describe('fetchCambios', () => {
  it('manda la estructura completa y el texto solo de lo nuevo o con otra versión', async () => {
    falso.db.notas_nodos = [1, 2, 3, 4].map(n => fila(n, null, { contenido: `t${n}<script>x</script>`, version: 3 }))
    buscar(4).eliminado_at = 'x'
    const r = await arbol.fetchCambios({ [id(1)]: 3, [id(2)]: 9 })
    expect(r.ok && r.nodos.map(n => [n.id, n.version, n.contenido])).toEqual([[id(1), 3, undefined], [id(2), 3, 't2'], [id(3), 3, 't3']])
  })
  it('sin cambios no lee ningún texto, y una falla no parece un árbol vacío', async () => {
    const conocidas = Object.fromEntries(nodos().map(n => [n.id, 1]))
    expect((await arbol.fetchCambios(conocidas)).ok).toBe(true)
    expect(falso.llamadas).toHaveLength(1)
    falso.fallarUnaVez('notas_nodos', 'select')
    expect(await arbol.fetchCambios(conocidas)).toMatchObject({ ok: false, pasajero: true })
  })
  it('muchas notas van por lotes', async () => {
    falso.db.notas_nodos = Array.from({ length: 250 }, (_, i) => fila(i + 1, null))
    const r = await arbol.fetchCambios({})
    expect(r.ok && r.nodos.length).toBe(250)
    expect(Math.max(...falso.llamadas.map(l => l.inMax ?? 0))).toBe(100)
  })
})

describe('crear, renombrar y mover', () => {
  it('crea al final y limita a 5 niveles', async () => {
    const r = await arbol.crearNodo(null, '  Nueva ')
    expect(r).toMatchObject({ ok: true, nodo: { titulo: 'Nueva', parentId: null, orden: 7, version: 1 } })
    expect(await arbol.crearNodo(id(5), 'x')).toEqual({ ok: false, error: 'Se permiten hasta 5 niveles.' })
  })
  it('rechaza entradas inválidas', async () => {
    expect((await arbol.crearNodo(null, '  ')).ok).toBe(false)
    expect((await arbol.crearNodo('no-uuid', 'x')).ok).toBe(false)
    expect((await arbol.renombrarNodo(id(99), 'x')).ok).toBe(false)
  })
  it('renombrar no toca la versión: no genera conflicto con el texto abierto', async () => {
    expect(await arbol.renombrarNodo(id(1), 'Otro')).toEqual({ ok: true })
    expect(buscar(1)).toMatchObject({ titulo: 'Otro', version: 1 })
  })
  it('mueve y rechaza ciclos y excesos', async () => {
    expect(await arbol.moverNodo(id(6), id(4))).toEqual({ ok: true })
    expect(buscar(6).parent_id).toBe(id(4))
    expect((await arbol.moverNodo(id(1), id(3))).ok).toBe(false)
    expect((await arbol.moverNodo(id(6), id(5))).ok).toBe(false)
  })
  it('traduce el rechazo de la base', async () => {
    falso.fallarUnaVez('notas_nodos', 'update', { message: 'NOTAS_NIVEL_MAXIMO' })
    expect(await arbol.moverNodo(id(6), id(1))).toEqual({ ok: false, error: 'Se permiten hasta 5 niveles.' })
  })
})

describe('eliminar y restaurar', () => {
  it('marca y desmarca', async () => {
    expect(await arbol.eliminarNodo(id(2))).toEqual({ ok: true })
    expect(buscar(2).eliminado_at).toBeTruthy()
    expect(buscar(3).eliminado_at).toBeNull()
    expect(await arbol.restaurarNodo(id(2))).toEqual({ ok: true })
    expect(buscar(2)).toMatchObject({ eliminado_at: null, parent_id: id(1) })
  })
  it('si el padre ya no se ve, vuelve a la raíz', async () => {
    buscar(1).eliminado_at = 'x'
    buscar(3).eliminado_at = 'x'
    expect(await arbol.restaurarNodo(id(3))).toEqual({ ok: true })
    expect(buscar(3)).toMatchObject({ eliminado_at: null, parent_id: null })
  })
})

describe('guardarContenido', () => {
  it('guarda saneado y sube la versión', async () => {
    expect(await arbol.guardarContenido(id(1), '<b>a</b><script>x</script>', 1)).toEqual({ ok: true, version: 2 })
    expect(buscar(1)).toMatchObject({ contenido: '<b>a</b>', version: 2 })
  })
  it('con versión vieja deja una copia hermana y no pisa', async () => {
    Object.assign(buscar(2), { contenido: 'remoto', version: 4 })
    const r = await arbol.guardarContenido(id(2), 'local', 1)
    expect(r).toMatchObject({ ok: true, version: 4, copia: { titulo: 'N2 (copia en conflicto)', contenido: 'local', parentId: id(1) } })
    expect(buscar(2).contenido).toBe('remoto')
    // El reintento (se cortó la red al responder) no crea otra copia
    const otra = await arbol.guardarContenido(id(2), 'local', 1)
    expect(otra.ok && otra.copia?.id).toBe(r.ok && r.copia?.id)
    expect(nodos()).toHaveLength(7)
  })
  it('reintentar un guardado que sí había entrado no genera conflicto', async () => {
    await arbol.guardarContenido(id(1), 'a & b', 1)
    expect(await arbol.guardarContenido(id(1), 'a & b', 1)).toEqual({ ok: true, version: 2 })
    expect(nodos()).toHaveLength(6)
  })
  it('si la pestaña o su padre se eliminaron, la copia queda visible', async () => {
    buscar(1).eliminado_at = 'x'
    buscar(2).eliminado_at = 'x'
    const r = await arbol.guardarContenido(id(2), 'local', 1)
    expect(r).toMatchObject({ ok: true, copia: { parentId: null, contenido: 'local' } })
  })
  it('si no se puede crear la copia devuelve error', async () => {
    buscar(1).version = 2
    falso.fallarUnaVez('notas_nodos', 'insert')
    expect((await arbol.guardarContenido(id(1), 'local', 1)).ok).toBe(false)
  })
})

describe('crearRecordatorio', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T01:00:00Z')) // miércoles 16, 22 h
  })
  it('usa la ruta como texto y pasa el fin de semana al lunes', async () => {
    expect(await arbol.crearRecordatorio(id(3), '2026-12-19')).toEqual({ ok: true, fecha: '2026-12-21' })
    const [t] = JSON.parse(falso.db.flujo_config[0].value as string)['2026-12-21']
    expect(t).toMatchObject({ text: 'N1 > N2 > N3', done: false, recordatorio: true, notaId: id(3) })
    expect(t.id).toMatch(/^recordatorio-/)
  })
  it('acepta hoy y rechaza ayer y fechas inválidas', async () => {
    expect((await arbol.crearRecordatorio(id(3), '2026-12-16')).ok).toBe(true)
    for (const f of ['2026-12-15', '2026-02-31', 'x']) expect((await arbol.crearRecordatorio(id(3), f)).ok).toBe(false)
  })
})

describe('notas de eventos', () => {
  it('si falla la lectura no pisa lo guardado', async () => {
    falso.fallarUnaVez('flujo_config', 'select')
    expect((await notas.guardarNotasEventos({})).ok).toBe(false)
    expect(falso.llamadas.filter(l => l.op === 'upsert')).toHaveLength(0)
  })
})

describe('permisos', () => {
  // Que cada action lo pida está en permisos-notas-actions.test.ts
  it('una falla al consultar el permiso niega sin mostrar el error crudo', async () => {
    permiso.falla = new Error('ECONNREFUSED 10.0.0.1')
    expect(await errorPermisoNotas('ver')).toEqual({ ok: false, error: 'No se pudo verificar tu permiso. Probá de nuevo.', pasajero: true })
  })
})
