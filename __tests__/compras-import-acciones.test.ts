// Server actions de Compras > Importar lista (paso 1b) con Supabase, permisos,
// réplica y bonos simulados. No toca bases reales.
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Resp = { data: unknown; error: { code?: string; message: string } | null }

const { estado, requierePermiso } = vi.hoisted(() => ({
  estado: {
    respuestas: {} as Record<string, Resp>,
    llamadas: [] as { tabla: string; metodo: string; args: unknown[] }[],
  },
  requierePermiso: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (tabla: string) => {
      const builder: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'in', 'order', 'range', 'not', 'maybeSingle', 'single', 'upsert', 'insert', 'update', 'delete']) {
        builder[m] = (...args: unknown[]) => {
          estado.llamadas.push({ tabla, metodo: m, args })
          return builder
        }
      }
      builder.then = (ok: (r: Resp) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve(estado.respuestas[tabla] ?? { data: [], error: null }).then(ok, ko)
      return builder
    },
  }),
}))
vi.mock('@/lib/permisos-server', () => ({ requierePermiso }))
vi.mock('@/lib/gocelular', () => ({ fetchCatalogoReplicaCompras: vi.fn(async () => ({ modelos: [], skusColor: [], skusComercio: [] })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))

import { previsualizarLista, guardarPerfilImport, getContextoProveedor } from '@/lib/actions/compras-import'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const FALTA = { code: 'PGRST205', message: "Could not find the table 'public.x' in the schema cache" }

const entrada = (p: Record<string, unknown> = {}) => ({
  proveedorId: PROV,
  filas: [{ fila: 2, codigo: 'A-1', descripcion: 'Cable', precio: 100, marca: null, ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {} }],
  perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma' },
  cotizacion: null,
  recalcularPorCotizacion: false,
  ...p,
})

const escrituras = () => estado.llamadas.filter(l => ['upsert', 'insert', 'update', 'delete'].includes(l.metodo))

beforeEach(() => {
  estado.respuestas = { compras_proveedores: { data: { id: PROV }, error: null } }
  estado.llamadas.length = 0
  requierePermiso.mockReset().mockResolvedValue(undefined)
})

describe('previsualizarLista', () => {
  it('pide permiso compras/importar con nivel ver', async () => {
    await previsualizarLista(entrada())
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'importar', 'ver')
  })

  it('sin permiso: error y no consulta la base', async () => {
    requierePermiso.mockRejectedValue(new Error('Sin permiso para esta acción'))
    expect(await previsualizarLista(entrada())).toEqual({ error: 'No tenés permiso para importar listas de proveedores' })
    expect(estado.llamadas).toHaveLength(0)
  })

  it('input inválido: error y no consulta la base', async () => {
    const r = await previsualizarLista(entrada({ filas: [{ fila: 2, precio: { $ne: 1 } }] }))
    expect(r).toHaveProperty('error')
    expect(estado.llamadas).toHaveLength(0)
  })

  it('lista en dólares sin cotización: error', async () => {
    const r = await previsualizarLista(entrada({ perfil: { moneda: 'USD', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'punto' } }))
    expect(r).toEqual({ error: 'Cargá la cotización del dólar: la lista es en dólares' })
  })

  it('proveedor inexistente: error', async () => {
    estado.respuestas.compras_proveedores = { data: null, error: null }
    expect(await previsualizarLista(entrada())).toEqual({ error: 'El proveedor no existe' })
  })

  it('tablas nuevas inexistentes: vista previa igual, con el aviso, y sin escribir nada', async () => {
    for (const t of ['compras_equivalencias', 'compras_producto_extra', 'compras_importaciones', 'compras_importacion_filas']) {
      estado.respuestas[t] = { data: null, error: FALTA }
    }
    const r = await previsualizarLista(entrada())
    expect('vista' in r).toBe(true)
    if (!('vista' in r)) return
    expect(r.vista.contadores).toEqual({ nuevo: 1, cambiado: 0, sin_cambios: 0, error: 0 })
    expect(r.avisosCarga.some(a => a.startsWith('Faltan crear las tablas de importación'))).toBe(true)
    expect(escrituras()).toHaveLength(0)
  })

  it('cruza contra el catálogo y devuelve el nombre del producto cruzado', async () => {
    estado.respuestas.compras_productos = { data: [{ id: 'p1', codigo: 'A-1', nombre: 'Cable USB', plataforma: 'gocelular' }], error: null }
    estado.respuestas.compras_precios = { data: [{ producto_id: 'p1', proveedor_id: PROV, precio: '100' }], error: null }
    const r = await previsualizarLista(entrada())
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.vista.filas[0]).toMatchObject({ estado: 'sin_cambios', cruce: { nivel: 'seguro', productoId: 'p1' }, costoActual: 100 })
    expect(r.productos).toEqual({ p1: { nombre: 'Cable USB', codigo: 'A-1' } })
    expect(r.avisosCarga).toEqual([])
    expect(escrituras()).toHaveLength(0)
  })

  it('4: si falla la lectura de bonos, todos los productos del proveedor vienen con candado y avisa', async () => {
    estado.respuestas.compras_productos = { data: [{ id: 'p1', codigo: 'A-1', nombre: 'Cable', plataforma: 'gocelular' }], error: null }
    estado.respuestas.compras_precios = { data: [{ producto_id: 'p1', proveedor_id: PROV, precio: 90 }], error: null }
    estado.respuestas.lista_precios_bonos = { data: null, error: { message: 'timeout' } }
    const r = await previsualizarLista(entrada())
    if ('error' in r) throw new Error(r.error)
    expect(r.vista.filas[0]).toMatchObject({ conBono: true, aplicarPorDefecto: false })
    expect(r.avisosCarga.join(' ')).toMatch(/campañas de bono/)
  })

  it('4: lee los bonos con su vencimiento y si ya se repuso el precio', async () => {
    estado.respuestas.compras_productos = { data: [{ id: 'p1', codigo: 'A-1', nombre: 'Cable', plataforma: 'gocelular' }], error: null }
    estado.respuestas.compras_precios = { data: [{ producto_id: 'p1', proveedor_id: PROV, precio: 90 }], error: null }
    estado.respuestas.lista_precios_bonos = { data: [{ producto_id: 'p1', hasta: '2020-01-01', precio_repuesto_at: null }], error: null }
    const r = await previsualizarLista(entrada())
    if ('error' in r) throw new Error(r.error)
    expect(r.vista.filas[0].conBono).toBe(true)
    expect(r.avisosCarga).toEqual([])
  })

  it('11: "costo cargado a mano" sale de lo que escribió la importación (compras_precios_historial del proveedor)', async () => {
    estado.respuestas.compras_productos = { data: [{ id: 'p1', codigo: 'A-1', nombre: 'Cable', plataforma: 'gocelular' }], error: null }
    estado.respuestas.compras_precios = { data: [{ producto_id: 'p1', proveedor_id: PROV, precio: 90 }], error: null }
    estado.respuestas.compras_importaciones = { data: [{ id: 'i1', aplicada_at: '2026-12-01T00:00:00Z', estado: 'aplicada' }], error: null }
    estado.respuestas.compras_importacion_filas = { data: [{ importacion_id: 'i1', clave_comparacion: 'A1', producto_id: 'p1', precio_original: 100, moneda: 'ARS', incluye_iva: false, alicuota_iva: 21, cotizacion: null, costo_pesos: 100 }], error: null }
    estado.respuestas.compras_precios_historial = { data: [{ producto_id: 'p1', costo_nuevo: 100, created_at: '2026-12-01T00:00:00Z' }], error: null }
    const r = await previsualizarLista(entrada())
    if ('error' in r) throw new Error(r.error)
    expect(r.vista.filas[0]).toMatchObject({ estado: 'sin_cambios', costoCargadoAMano: true })
    const hist = estado.llamadas.filter(l => l.tabla === 'compras_precios_historial')
    expect(hist.some(l => l.metodo === 'eq' && l.args[0] === 'proveedor_id' && l.args[1] === PROV)).toBe(true)
    expect(hist.some(l => l.metodo === 'not' && l.args[0] === 'importacion_id')).toBe(true)
  })

  it('un error de una tabla existente no se disimula: mensaje genérico', async () => {
    estado.respuestas.compras_productos = { data: null, error: { message: 'timeout' } }
    expect(await previsualizarLista(entrada())).toEqual({ error: 'No se pudo armar la vista previa. Probá de nuevo en un rato.' })
  })
})

describe('guardarPerfilImport', () => {
  const perfil = {
    proveedorId: PROV, nombre: null, firmaEncabezados: 'codigo|descripcion|precio', hoja: 'Hoja1', filaEncabezado: 2,
    columnas: { codigo: 0, descripcion: 1, precio: 2 }, moneda: 'ARS', incluyeIva: false, alicuotaIva: 21,
    formatoNumero: 'coma', plataformaDefault: null, plazoDefault: null,
  }

  it('pide permiso operar y hace upsert solo en compras_import_perfiles por proveedor + firma', async () => {
    estado.respuestas.compras_import_perfiles = { data: { id: 'perf-1' }, error: null }
    expect(await guardarPerfilImport(perfil)).toEqual({ ok: true, id: 'perf-1' })
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'importar', 'operar')
    const w = escrituras()
    expect(w).toHaveLength(1)
    expect(w[0].tabla).toBe('compras_import_perfiles')
    expect(w[0].args[1]).toEqual({ onConflict: 'proveedor_id,firma_encabezados' })
    expect(w[0].args[0]).toMatchObject({ proveedor_id: PROV, columnas: { codigo: 0, descripcion: 1, precio: 2 } })
  })

  it('tabla inexistente: mensaje claro', async () => {
    estado.respuestas.compras_import_perfiles = { data: null, error: FALTA }
    const r = await guardarPerfilImport(perfil)
    expect('error' in r && r.error).toMatch(/faltan crear las tablas de importación/)
  })

  it('perfil inválido: no escribe', async () => {
    expect(await guardarPerfilImport({ ...perfil, columnas: { codigo: 0 } })).toHaveProperty('error')
    expect(escrituras()).toHaveLength(0)
  })
})

describe('getContextoProveedor', () => {
  it('tablas inexistentes: perfiles vacíos y aviso', async () => {
    estado.respuestas.compras_import_perfiles = { data: null, error: FALTA }
    estado.respuestas.compras_importaciones = { data: null, error: FALTA }
    const r = await getContextoProveedor(PROV)
    expect(r).toMatchObject({ perfiles: [], cotizacionAnterior: null })
    expect('avisoTablas' in r && r.avisoTablas).toMatch(/^Faltan crear las tablas/)
  })
  it('proveedor inválido: error sin consultar', async () => {
    expect(await getContextoProveedor('nope')).toEqual({ error: 'Proveedor inválido' })
    expect(estado.llamadas).toHaveLength(0)
  })
})
