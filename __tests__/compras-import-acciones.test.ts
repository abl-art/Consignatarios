// Server actions de Compras > Importar lista (paso 1b) con Supabase, permisos,
// réplica y bonos simulados. No toca bases reales.
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Resp = { data: unknown; error: { code?: string; message: string } | null }

const { estado, requierePermiso, getCategoriasGomarketConId, getUsuarioActual } = vi.hoisted(() => ({
  estado: {
    respuestas: {} as Record<string, Resp>,
    llamadas: [] as { tabla: string; metodo: string; args: unknown[] }[],
  },
  requierePermiso: vi.fn(),
  getCategoriasGomarketConId: vi.fn(),
  getUsuarioActual: vi.fn(),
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
vi.mock('@/lib/permisos-server', () => ({ requierePermiso, getUsuarioActual }))
vi.mock('@/lib/gocelular', () => ({
  fetchCatalogoReplicaCompras: vi.fn(async () => ({ modelos: [], skusColor: [], skusComercio: [] })),
  getCategoriasGomarketConId,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }))

import {
  previsualizarLista,
  guardarPerfilImport,
  getContextoProveedor,
  guardarCorreccionClasificacion,
  crearReglaCategoriaProveedor,
} from '@/lib/actions/compras-import'

const PROV = '5f2c9a1e-0000-4000-8000-00000000000b'
const CATS = [{ id: '11', name: 'TV, sonido y electrónicos' }, { id: '13', name: 'Línea blanca' }]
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
  getCategoriasGomarketConId.mockReset().mockResolvedValue(CATS)
  getUsuarioActual.mockReset().mockResolvedValue({ email: 'compras@x.com' })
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

  it('4: si falla la lectura de bonos no se bloquea nada: sin marca de bono y avisa que no se pudo verificar ([Cambio del 12/12/2026])', async () => {
    estado.respuestas.compras_productos = { data: [{ id: 'p1', codigo: 'A-1', nombre: 'Cable', plataforma: 'gocelular' }], error: null }
    estado.respuestas.compras_precios = { data: [{ producto_id: 'p1', proveedor_id: PROV, precio: 90 }], error: null }
    estado.respuestas.lista_precios_bonos = { data: null, error: { message: 'timeout' } }
    const r = await previsualizarLista(entrada())
    if ('error' in r) throw new Error(r.error)
    expect(r.vista.filas[0]).toMatchObject({ conBono: false })
    expect(r.avisosCarga.join(' ')).toMatch(/No se pudieron leer las campañas de bono: no se puede avisar qué modelos tienen bono/)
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

describe('previsualizarLista: clasificación (paso 2a)', () => {
  it('lee las reglas del proveedor y los patrones, clasifica y devuelve las categorías de GoMarket; no escribe', async () => {
    estado.respuestas.compras_clasif_reglas = {
      data: [{ tipo: 'exacta', alcance: PROV, valor: 'A1', plataforma: 'gomarket', grupo: null, categoria: '13', updated_at: '2026-12-01T00:00:00Z' }],
      error: null,
    }
    const r = await previsualizarLista(entrada())
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.vista.filas[0].clasificacion).toMatchObject({ plataforma: 'gomarket', categoriaId: '13', origen: 'correccion', semaforo: 'verde' })
    expect(r.categoriasGomarket).toEqual(CATS)
    const reglas = estado.llamadas.filter(l => l.tabla === 'compras_clasif_reglas')
    // Dos consultas simples (nada de in.(<uuid>,) con un elemento vacío)
    expect(reglas.some(l => l.metodo === 'eq' && l.args[0] === 'alcance' && l.args[1] === PROV)).toBe(true)
    expect(reglas.some(l => l.metodo === 'eq' && l.args[0] === 'alcance' && l.args[1] === '')).toBe(true)
    expect(reglas.some(l => l.metodo === 'in')).toBe(false)
    expect(escrituras()).toHaveLength(0)
  })

  it('usa la plataforma por defecto del perfil', async () => {
    const r = await previsualizarLista(entrada({
      filas: [{ fila: 2, codigo: 'Z9', descripcion: 'Modelo raro', precio: 100, marca: null, ean: null, color: null, alicuota_iva: null, categoria_proveedor: null, original: {} }],
      perfil: { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: 'coma', plataformaDefault: 'gomarket' },
    }))
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.vista.filas[0].clasificacion).toMatchObject({ plataforma: 'gomarket', semaforo: 'rojo' })
  })

  it('si no se pueden leer las categorías de GoMarket, avisa y ninguna fila sale con categoría de GoMarket', async () => {
    getCategoriasGomarketConId.mockRejectedValue(new Error('down'))
    const r = await previsualizarLista(entrada({
      filas: [{ fila: 2, codigo: 'H1', descripcion: 'Heladera Philco', precio: 100, marca: null, ean: null, color: null, alicuota_iva: null, categoria_proveedor: 'Línea blanca', original: {} }],
    }))
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.vista.filas[0].clasificacion?.categoriaId).toBeNull()
    expect(r.categoriasGomarket).toEqual([])
    expect(r.avisosCarga.join(' ')).toMatch(/categorías de GoMarket/)
  })

  it('si falla la lectura de reglas (cualquier error), la vista previa no se cae: clasifica sin reglas y avisa', async () => {
    estado.respuestas.compras_clasif_reglas = { data: null, error: { message: 'syntax error in in.()' } }
    const r = await previsualizarLista(entrada())
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.vista.filas[0].clasificacion).not.toBeNull()
    expect(r.avisosCarga.join(' ')).toMatch(/reglas de clasificación/)
  })

  it('tabla de reglas inexistente: vista previa igual, con el aviso de tablas', async () => {
    estado.respuestas.compras_clasif_reglas = { data: null, error: FALTA }
    const r = await previsualizarLista(entrada())
    if (!('vista' in r)) throw new Error('sin vista')
    expect(r.avisosCarga.some(a => a.startsWith('Faltan crear las tablas'))).toBe(true)
  })
})

describe('guardarCorreccionClasificacion', () => {
  const corr = (p: Record<string, unknown> = {}) => ({
    proveedorId: PROV,
    clave: 'JBLGO4BLK',
    categoriaProveedor: null,
    productoId: null,
    destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' },
    anterior: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null, confianza: 60 },
    patron: null,
    ...p,
  })

  it('pide permiso operar; sin permiso no consulta ni escribe', async () => {
    requierePermiso.mockRejectedValue(new Error('x'))
    expect(await guardarCorreccionClasificacion(corr())).toEqual({ error: 'No tenés permiso para importar listas de proveedores' })
    expect(requierePermiso).toHaveBeenCalledWith('compras', 'importar', 'operar')
    expect(estado.llamadas).toHaveLength(0)
  })

  it('escribe la regla exacta (alta sin pisar, después el destino) y el historial; nada más', async () => {
    const r = await guardarCorreccionClasificacion(corr({ patron: 'parlante' }))
    expect(r).toMatchObject({ ok: true })
    const w = escrituras()
    expect(w.map(x => `${x.tabla}.${x.metodo}`)).toEqual([
      'compras_clasif_reglas.upsert', 'compras_clasif_reglas.update', 'compras_clasif_reglas.update', 'compras_categoria_historial.insert',
    ])
    // Alta con quién la creó, sin tocar las que ya existen
    expect(w[0].args[1]).toEqual({ onConflict: 'tipo,alcance,valor', ignoreDuplicates: true })
    expect(w[0].args[0]).toEqual([
      expect.objectContaining({ tipo: 'exacta', alcance: PROV, valor: 'JBLGO4BLK', plataforma: 'gomarket', categoria: '11', grupo: null, creada_por: 'compras@x.com' }),
      expect.objectContaining({ tipo: 'patron', alcance: '', valor: 'parlante' }),
    ])
    // Actualización del destino: sin creada_por (no se pisa quién la creó)
    expect(w[1].args[0]).toMatchObject({ plataforma: 'gomarket', categoria: '11', grupo: null })
    expect(w[1].args[0]).not.toHaveProperty('creada_por')
    expect(w[3].args[0]).toMatchObject({ valor_anterior: 'GoCelular / Addons', valor_nuevo: 'GoMarket / TV, sonido y electrónicos', origen: 'manual', usuario: 'compras@x.com' })
    expect(estado.llamadas.some(l => l.tabla === 'compras_precios')).toBe(false)
    expect(estado.llamadas.some(l => l.tabla === 'compras_productos' && l.metodo !== 'select' && l.metodo !== 'eq' && l.metodo !== 'maybeSingle')).toBe(false)
  })

  it('el historial lleva el producto solo si existe; si no, va con producto vacío', async () => {
    const pid = '1b1b1b1b-0000-4000-8000-000000000001'
    estado.respuestas.compras_productos = { data: null, error: null }
    await guardarCorreccionClasificacion(corr({ productoId: pid }))
    expect(escrituras().find(x => x.tabla === 'compras_categoria_historial')!.args[0]).toMatchObject({ producto_id: null })
    estado.llamadas.length = 0
    estado.respuestas.compras_productos = { data: { id: pid }, error: null }
    await guardarCorreccionClasificacion(corr({ productoId: pid }))
    expect(escrituras().find(x => x.tabla === 'compras_categoria_historial')!.args[0]).toMatchObject({ producto_id: pid })
  })

  it('patrón trivial: error claro y no escribe', async () => {
    const r = await guardarCorreccionClasificacion(corr({ patron: 'con' }))
    expect('error' in r && r.error).toMatch(/al menos 4 letras/)
    expect(escrituras()).toHaveLength(0)
  })

  it('categoría de GoMarket que no está en la lista real: error y no escribe', async () => {
    expect(await guardarCorreccionClasificacion(corr({ destino: { plataforma: 'gomarket', grupo: null, categoriaId: '99' } }))).toHaveProperty('error')
    expect(escrituras()).toHaveLength(0)
  })

  it('proveedor inexistente: error y no escribe', async () => {
    estado.respuestas.compras_proveedores = { data: null, error: null }
    expect(await guardarCorreccionClasificacion(corr())).toEqual({ error: 'El proveedor no existe' })
    expect(escrituras()).toHaveLength(0)
  })

  it('tabla inexistente: mensaje claro', async () => {
    estado.respuestas.compras_clasif_reglas = { data: null, error: FALTA }
    const r = await guardarCorreccionClasificacion(corr())
    expect('error' in r && r.error).toMatch(/faltan crear las tablas/)
  })
})

describe('crearReglaCategoriaProveedor', () => {
  it('upsert de una regla por categoría del proveedor, normalizada', async () => {
    const r = await crearReglaCategoriaProveedor({ proveedorId: PROV, categoriaProveedor: ' AUDIO ', destino: { plataforma: 'gomarket', grupo: null, categoriaId: '11' } })
    expect(r).toEqual({ ok: true })
    const w = escrituras()
    expect(w.map(x => `${x.tabla}.${x.metodo}`)).toEqual(['compras_clasif_reglas.upsert', 'compras_clasif_reglas.update'])
    expect(w[0].args[0]).toEqual([expect.objectContaining({ tipo: 'categoria_proveedor', alcance: PROV, valor: 'audio', categoria: '11', creada_por: 'compras@x.com' })])
    expect(w[1].args[0]).not.toHaveProperty('creada_por')
  })
})
