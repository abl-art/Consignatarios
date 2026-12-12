'use server'

// Compras > Importar lista de proveedor (paso 1b): datos de la pantalla
// /compras/importar. SOLO LECTURA de catálogo y precios: lo único que escribe
// es el perfil de columnas del proveedor (compras_import_perfiles).
//
// Todas las acciones verifican sesión y permiso (compras > importar). El input
// llega del navegador y sale de un Excel de terceros: se valida con
// lib/compras-import/carga.ts antes de usarlo. No se registran en logs datos
// de las listas.
//
// Las tablas nuevas (supabase/migrations/20261212_compras_importar_lista.sql)
// pueden no existir todavía: la lectura las trata como vacías y devuelve un
// aviso; guardar el perfil falla con un mensaje claro.

import { createAdminClient } from '@/lib/supabase/admin'
import { requierePermiso } from '@/lib/permisos-server'
import { fetchCatalogoReplicaCompras } from '@/lib/gocelular'
import { ahoraArgentina } from '@/lib/lista-precios'
import { armarVistaPrevia, type VistaPrevia } from '@/lib/compras-import/vista-previa'
import {
  AVISO_TABLAS_FALTANTES,
  armarFilasAnteriores,
  armarProductosCatalogo,
  cotizacionAnterior,
  esTablaFaltante,
  esUuid,
  productosConBonoNoTerminado,
  validarPerfil,
  validarPrevisualizar,
  type ProductoRow,
} from '@/lib/compras-import/carga'
import type { MapeoColumnas } from '@/lib/compras-import/lectura'
import type { FilaAnterior, ImportPerfilRow } from '@/lib/compras-import/tipos'

type Admin = ReturnType<typeof createAdminClient>
type ErrorDb = { code?: string | null; message?: string | null } | null

const SIN_PERMISO = 'No tenés permiso para importar listas de proveedores'
const PAGINA = 1000

async function permiso(nivel: 'ver' | 'operar'): Promise<string | null> {
  try {
    await requierePermiso('compras', 'importar', nivel)
    return null
  } catch {
    return SIN_PERMISO
  }
}

/** Lee todas las filas de a 1000 (PostgREST corta en 1000 por defecto). */
async function leerTodo<T>(
  pagina: (desde: number, hasta: number) => PromiseLike<{ data: unknown[] | null; error: ErrorDb }>,
): Promise<{ data: T[]; error: ErrorDb }> {
  const out: T[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await pagina(desde, desde + PAGINA - 1)
    if (error) return { data: out, error }
    const filas = (data ?? []) as T[]
    out.push(...filas)
    if (filas.length < PAGINA) return { data: out, error: null }
  }
}

/** Resultado de una tabla nueva: si no existe, vacía + marca. Otro error: se propaga. */
function tablaNueva<T>(r: { data: T[]; error: ErrorDb }, tabla: string, faltantes: Set<string>): T[] {
  if (!r.error) return r.data
  if (esTablaFaltante(r.error)) {
    faltantes.add(tabla)
    return []
  }
  throw new Error(`No se pudo leer ${tabla}: ${r.error.message ?? 'error desconocido'}`)
}

// ---------------------------------------------------------------------------
// Proveedores y perfiles
// ---------------------------------------------------------------------------

export interface ProveedorImport {
  id: string
  nombre: string
}

export async function getProveedoresImport(): Promise<{ proveedores: ProveedorImport[] } | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  const supabase = createAdminClient()
  const { data, error } = await supabase.from('compras_proveedores').select('id, nombre').order('nombre', { ascending: true })
  if (error) return { error: 'No se pudieron leer los proveedores' }
  return { proveedores: ((data ?? []) as ProveedorImport[]).filter(p => p.id && p.nombre) }
}

export interface PerfilImport {
  id: string
  nombre: string | null
  firma_encabezados: string
  hoja: string | null
  fila_encabezado: number | null
  columnas: MapeoColumnas
  moneda: 'ARS' | 'USD'
  incluye_iva: boolean
  alicuota_iva: number
  formato_numero: 'coma' | 'punto' | null
  plataforma_default: 'gocelular' | 'gomarket' | null
  plazo_default: string | null
  updated_at: string
}

export interface ContextoProveedor {
  perfiles: PerfilImport[]
  /** Cotización de la última importación aplicada en dólares (referencia del campo) */
  cotizacionAnterior: { valor: number; fecha: string } | null
  /** Aviso "faltan crear las tablas de importación" (null si existen) */
  avisoTablas: string | null
}

async function leerFilasAnteriores(supabase: Admin, proveedorId: string, faltantes: Set<string>): Promise<FilaAnterior[]> {
  const imps = tablaNueva(
    await leerTodo<{ id: string; aplicada_at: string | null; estado: string }>((a, b) =>
      supabase
        .from('compras_importaciones')
        .select('id, aplicada_at, estado')
        .eq('proveedor_id', proveedorId)
        .eq('estado', 'aplicada')
        .order('id')
        .range(a, b),
    ),
    'compras_importaciones',
    faltantes,
  )
  if (imps.length === 0) return []
  const ids = imps.map(i => i.id)
  const filas: (Omit<FilaAnterior, 'aplicada_at'> & { importacion_id: string })[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200)
    filas.push(
      ...tablaNueva(
        await leerTodo<Omit<FilaAnterior, 'aplicada_at'> & { importacion_id: string }>((a, b) =>
          supabase
            .from('compras_importacion_filas')
            .select('importacion_id, clave_comparacion, producto_id, precio_original, moneda, incluye_iva, alicuota_iva, cotizacion, costo_pesos')
            .eq('proveedor_id', proveedorId)
            .in('importacion_id', lote)
            .order('id')
            .range(a, b),
        ),
        'compras_importacion_filas',
        faltantes,
      ),
    )
  }
  return armarFilasAnteriores(imps, filas)
}

/** Perfiles de columnas del proveedor y la cotización de su última lista en dólares. */
export async function getContextoProveedor(proveedorId: string): Promise<ContextoProveedor | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  if (!esUuid(proveedorId)) return { error: 'Proveedor inválido' }
  const supabase = createAdminClient()
  const faltantes = new Set<string>()
  try {
    const perfiles = tablaNueva(
      await leerTodo<PerfilImport>((a, b) =>
        supabase
          .from('compras_import_perfiles')
          .select('id, nombre, firma_encabezados, hoja, fila_encabezado, columnas, moneda, incluye_iva, alicuota_iva, formato_numero, plataforma_default, plazo_default, updated_at')
          .eq('proveedor_id', proveedorId)
          .order('updated_at', { ascending: false })
          .range(a, b),
      ),
      'compras_import_perfiles',
      faltantes,
    ).map(p => ({ ...p, alicuota_iva: Number(p.alicuota_iva), columnas: (p.columnas ?? {}) as MapeoColumnas }))
    const anteriores = await leerFilasAnteriores(supabase, proveedorId, faltantes)
    return {
      perfiles,
      cotizacionAnterior: cotizacionAnterior(anteriores),
      avisoTablas: faltantes.size ? AVISO_TABLAS_FALTANTES : null,
    }
  } catch (e) {
    console.error('[compras-import] contexto proveedor:', e instanceof Error ? e.message : 'error')
    return { error: 'No se pudieron leer los perfiles del proveedor' }
  }
}

/** Guarda (o actualiza, por proveedor + firma de encabezados) el perfil de columnas. */
export async function guardarPerfilImport(input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return { error: sinPermiso }
  const v = validarPerfil(input)
  if (!v.ok) return { error: v.error }
  const p = v.valor
  const supabase = createAdminClient()

  const { data: prov, error: errProv } = await supabase.from('compras_proveedores').select('id').eq('id', p.proveedorId).maybeSingle()
  if (errProv || !prov) return { error: 'El proveedor no existe' }

  const fila: Omit<ImportPerfilRow, 'id' | 'created_at'> = {
    proveedor_id: p.proveedorId,
    nombre: p.nombre,
    firma_encabezados: p.firmaEncabezados,
    hoja: p.hoja,
    fila_encabezado: p.filaEncabezado,
    columnas: p.columnas as Record<string, unknown>,
    moneda: p.moneda,
    incluye_iva: p.incluyeIva,
    alicuota_iva: p.alicuotaIva,
    formato_numero: p.formatoNumero,
    plataforma_default: p.plataformaDefault,
    plazo_default: p.plazoDefault,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await supabase
    .from('compras_import_perfiles')
    .upsert(fila, { onConflict: 'proveedor_id,firma_encabezados' })
    .select('id')
    .single()
  if (error) {
    if (esTablaFaltante(error)) {
      return { error: 'No se pudo guardar el perfil: faltan crear las tablas de importación en la base. Podés ver la vista previa igual, sin guardarlo.' }
    }
    console.error('[compras-import] guardar perfil:', error.message)
    return { error: 'No se pudo guardar el perfil de columnas' }
  }
  return { ok: true, id: (data as { id: string }).id }
}

// ---------------------------------------------------------------------------
// Vista previa (solo lectura)
// ---------------------------------------------------------------------------

/**
 * Campañas de bono (lista_precios_bonos). Lectura propia y no
 * getBonosRegistros: esa ignora el error de Supabase y devuelve [], y acá un
 * error tiene que notarse (sin datos de bonos, todo va con candado).
 */
async function leerBonos(supabase: Admin): Promise<{ productoId: string; hasta: string | null; precioRepuestoAt: string | null }[]> {
  const r = await leerTodo<{ producto_id: string; hasta: string | null; precio_repuesto_at: string | null }>((a, b) =>
    supabase.from('lista_precios_bonos').select('producto_id, hasta, precio_repuesto_at').order('id').range(a, b),
  )
  if (r.error) throw new Error(`lista_precios_bonos: ${r.error.message ?? 'error desconocido'}`)
  return r.data.map(b => ({ productoId: b.producto_id, hasta: b.hasta, precioRepuestoAt: b.precio_repuesto_at }))
}

export interface ResultadoPrevisualizar {
  vista: VistaPrevia
  /** Nombre y código de los productos que aparecen en la vista (cruzados, sugeridos, candidatos) */
  productos: Record<string, { nombre: string; codigo: string | null }>
  /** Avisos de carga: tablas faltantes, réplica o bonos no disponibles */
  avisosCarga: string[]
}

export async function previsualizarLista(input: unknown): Promise<ResultadoPrevisualizar | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  const v = validarPrevisualizar(input)
  if (!v.ok) return { error: v.error }
  const e = v.valor
  if (e.perfil.moneda === 'USD' && e.cotizacion === null) {
    return { error: 'Cargá la cotización del dólar: la lista es en dólares' }
  }

  const supabase = createAdminClient()
  const faltantes = new Set<string>()
  const avisosCarga: string[] = []

  try {
    const { data: prov, error: errProv } = await supabase.from('compras_proveedores').select('id').eq('id', e.proveedorId).maybeSingle()
    if (errProv || !prov) return { error: 'El proveedor no existe' }

    const [productos, precios, equivalencias, extra, anteriores, replica, bonos, historial] = await Promise.all([
      leerTodo<ProductoRow>((a, b) => supabase.from('compras_productos').select('id, codigo, nombre, plataforma').order('id').range(a, b)),
      leerTodo<{ producto_id: string; proveedor_id: string; precio: number }>((a, b) =>
        supabase.from('compras_precios').select('producto_id, proveedor_id, precio').order('id').range(a, b),
      ),
      leerTodo<{ proveedor_id: string; clave_proveedor: string; producto_id: string; sku_color: string | null }>((a, b) =>
        supabase
          .from('compras_equivalencias')
          .select('proveedor_id, clave_proveedor, producto_id, sku_color')
          .eq('proveedor_id', e.proveedorId)
          .order('id')
          .range(a, b),
      ),
      leerTodo<{ producto_id: string; clave_modelo: string }>((a, b) =>
        supabase
          .from('compras_producto_extra')
          .select('producto_id, clave_modelo')
          .not('clave_modelo', 'is', null)
          .order('producto_id')
          .range(a, b),
      ),
      leerFilasAnteriores(supabase, e.proveedorId, faltantes),
      fetchCatalogoReplicaCompras().catch(err => {
        console.error('[compras-import] réplica:', err instanceof Error ? err.message : 'error')
        return undefined
      }),
      leerBonos(supabase).catch(err => {
        console.error('[compras-import] bonos:', err instanceof Error ? err.message : 'error')
        return undefined
      }),
      // Lo que cada importación escribió en compras_precios (para "costo cargado a mano")
      leerTodo<{ producto_id: string | null; costo_nuevo: number; created_at: string }>((a, b) =>
        supabase
          .from('compras_precios_historial')
          .select('producto_id, costo_nuevo, created_at')
          .eq('proveedor_id', e.proveedorId)
          .not('importacion_id', 'is', null)
          .order('id')
          .range(a, b),
      ),
    ])

    if (productos.error) throw new Error(`compras_productos: ${productos.error.message}`)
    if (precios.error) throw new Error(`compras_precios: ${precios.error.message}`)
    const eqs = tablaNueva(equivalencias, 'compras_equivalencias', faltantes)
    const claves = tablaNueva(extra, 'compras_producto_extra', faltantes)
    const dejados = tablaNueva(historial, 'compras_precios_historial', faltantes)

    if (faltantes.size) avisosCarga.push(AVISO_TABLAS_FALTANTES)
    if (replica === undefined) {
      avisosCarga.push('No se pudo leer el catálogo de GoCelular: el cruce por EAN y por SKU de color no está disponible en esta vista previa.')
    } else if (replica === null) {
      avisosCarga.push('La réplica de GoCelular no está configurada: el cruce por EAN y por SKU de color no está disponible.')
    }
    let conBono: string[]
    if (bonos === undefined) {
      // Sin datos de bonos no se puede asegurar nada: se marcan todos los productos con precio de este proveedor.
      conBono = precios.data.filter(p => p.proveedor_id === e.proveedorId).map(p => p.producto_id)
      avisosCarga.push('No se pudieron leer las campañas de bono: por las dudas, todos los productos cruzados vienen marcados con candado.')
    } else {
      conBono = productosConBonoNoTerminado(bonos, ahoraArgentina().toISOString().slice(0, 10))
    }

    const catalogoProductos = armarProductosCatalogo(productos.data, precios.data)
    const vista = armarVistaPrevia({
      proveedorId: e.proveedorId,
      filas: e.filas,
      perfil: e.perfil,
      cotizacion: e.cotizacion,
      recalcularPorCotizacion: e.recalcularPorCotizacion,
      catalogos: {
        equivalencias: eqs,
        productos: catalogoProductos,
        modelosReplica: replica?.modelos ?? [],
        skusColorReplica: replica?.skusColor ?? [],
        skusComercioReplica: replica?.skusComercio ?? [],
        filasAnteriores: anteriores,
        clavesModelo: claves,
      },
      costosActuales: precios.data.map(p => ({ ...p, precio: Number(p.precio) })),
      productosConBono: conBono,
      costosDejadosPorImportacion: dejados.map(h => ({ ...h, costo_nuevo: Number(h.costo_nuevo) })),
    })

    const porId = new Map(catalogoProductos.map(p => [p.id, p]))
    const nombres: ResultadoPrevisualizar['productos'] = {}
    for (const f of vista.filas) {
      for (const id of [f.cruce.productoId, f.cruce.sugeridoId, ...f.cruce.candidatos]) {
        const p = id ? porId.get(id) : undefined
        if (id && p) nombres[id] = { nombre: p.nombre, codigo: p.codigo }
      }
    }

    return { vista, productos: nombres, avisosCarga }
  } catch (err) {
    console.error('[compras-import] vista previa:', err instanceof Error ? err.message : 'error')
    return { error: 'No se pudo armar la vista previa. Probá de nuevo en un rato.' }
  }
}
