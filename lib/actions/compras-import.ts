'use server'

// Compras > Importar lista de proveedor (pasos 1b, 2a y 3a): datos de la
// pantalla /compras/importar. La vista previa es SOLO LECTURA. Escriben: el
// perfil de columnas (compras_import_perfiles), las correcciones de
// clasificación (compras_clasif_reglas y compras_categoria_historial) y
// Confirmar (paso 3a: importación, filas, equivalencias, altas y productos
// nuevos). compras_precios y compras_precios_historial solo con el flag
// COMPRAS_IMPORT_APLICAR_COSTOS encendido (paso 3b; apagado por defecto).
//
// Todas las acciones verifican sesión y permiso (compras > importar). El input
// llega del navegador y sale de un Excel de terceros: se valida con
// lib/compras-import/carga.ts antes de usarlo. No se registran en logs datos
// de las listas.
//
// Las tablas nuevas (supabase/migrations/20261212_compras_importar_lista.sql)
// pueden no existir todavía: la lectura las trata como vacías y devuelve un
// aviso; guardar el perfil falla con un mensaje claro.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { fetchCatalogoReplicaCompras, getCategoriasGomarketConId } from '@/lib/gocelular'
import { ahoraArgentina } from '@/lib/lista-precios'
import { armarVistaPrevia, type VistaPrevia } from '@/lib/compras-import/vista-previa'
import { prepararAltaGomarket } from '@/lib/compras-import/alta-envio'
import { avisoPendientesGomarket, claveSku, huellaVista, planConfirmacion, validarDecisiones, type AltaExistente, type AltaParaPlanilla, type DecisionFila, type ProductoACrear } from '@/lib/compras-import/confirmacion'
import { claveModelo } from '@/lib/compras-import/cruce'
import { contadoresCostos, costosHabilitados, planCostos, resumenDeContadores, type CostoAEscribir, type ResumenCostos } from '@/lib/compras-import/costos'
import {
  contadoresConfirmacion,
  elegirImportacion,
  enriquecerAltas,
  equivalenciasAEscribir,
  filaAlta,
  filaCabecera,
  filaExtra,
  filaHistorialCosto,
  filaPrecioCosto,
  filaProductoNuevo,
  filasImportacion,
  decisionesUtiles,
  huellaDecisiones,
  huellaLista,
  idImportacion,
  neutralizarSugeridosPropios,
  productoIdsPorSku,
  productosDeAltas,
  type ImportacionPrevia,
} from '@/lib/compras-import/escritura'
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
  type PrevisualizarInput,
  type ProductoRow,
} from '@/lib/compras-import/carga'
import type { MapeoColumnas } from '@/lib/compras-import/lectura'
import type { FilaAnterior, ImportPerfilRow } from '@/lib/compras-import/tipos'
import type { CategoriaGomarket, Grupo, ReglaClasif } from '@/lib/compras-import/clasificacion'
import { leerTodo, type ErrorDb } from '@/lib/compras-import/leer-todo'
import { getPool } from '@/lib/db-pool'
import { depositoDePerfil, esDestinoNota, ultimoDestino, type DatosDestino, type DestinoNota } from '@/lib/compras-import/destino-nota'
import { escribirBorradores, plazoPorDefecto, type FilaParaNota, type ResultadoBorradores } from '@/lib/compras-import/borrador-gestor'
import { filasDeCorreccion, filaReglaCategoria, validarCorreccion, validarReglaCategoria, type FilaRegla } from '@/lib/compras-import/correccion'

type Admin = ReturnType<typeof createAdminClient>

const SIN_PERMISO = 'No tenés permiso para importar listas de proveedores'
const AVISO_SIN_BONOS =
  'No se pudieron leer las campañas de bono: no se puede avisar qué modelos tienen bono (su costo se aplica igual; el precio de la tienda puede actualizarse solo cuando un bono arranque o venza).'
/** Tamaño de las listas de un .in() (la URL de PostgREST tiene un largo máximo) */
const TANDA_IN = 200

async function permiso(nivel: 'ver' | 'operar'): Promise<string | null> {
  try {
    await requierePermiso('compras', 'importar', nivel)
    return null
  } catch {
    return SIN_PERMISO
  }
}

/** Email del usuario logueado, para la auditoría (null si no se puede leer). */
async function usuarioActual(): Promise<string | null> {
  try {
    const u = await getUsuarioActual()
    return u?.email || null
  } catch {
    return null
  }
}

/**
 * Categorías activas de GoMarket con id. undefined = no se pudieron leer;
 * null = réplica sin configurar. La lista es la única fuente de categorías.
 */
async function leerCategoriasGomarket(): Promise<CategoriaGomarket[] | null | undefined> {
  try {
    return await getCategoriasGomarketConId()
  } catch (err) {
    console.error('[compras-import] categorías GoMarket:', err instanceof Error ? err.message : 'error')
    return undefined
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
  /** Para elegir a qué depósito va la nota de pedido */
  destino: DatosDestino
}

/** Último destino del proveedor y dónde cuenta el stock GoMarket. Si algo no se puede leer, queda vacío: es solo ayuda. */
async function leerDatosDestino(supabase: Admin, proveedorId: string): Promise<DatosDestino> {
  const out: DatosDestino = { ultimo: null, porSku: {}, porCategoria: {} }
  try {
    const r = await supabase.from('flujo_config').select('value').like('key', 'pedido_NP-%').like('value', `%"proveedorId":"${proveedorId}"%`).order('updated_at', { ascending: false }).limit(30)
    const pedidos = ((r.data ?? []) as { value: string }[]).flatMap(f => {
      try { const p = JSON.parse(f.value) as { id?: unknown; destino?: unknown; proveedorId?: unknown }; return p.proveedorId === proveedorId ? [p] : [] } catch { return [] }
    })
    out.ultimo = ultimoDestino(pedidos)
  } catch (e) {
    console.error('[compras-import] último destino:', e instanceof Error ? e.message : 'error')
  }
  const pool = getPool()
  if (!pool) return out
  try {
    const [skus, cats] = await Promise.all([
      pool.query<{ sku: string; kind: string }>('SELECT s.sku, f.kind FROM commerce_skus s JOIN commerce_fulfillment_profiles f ON f.id = s.fulfillment_profile_id WHERE s.is_active = true AND s.sku IS NOT NULL'),
      pool.query<{ id: string; kind: string }>('SELECT c.id, f.kind FROM commerce_categories c JOIN commerce_fulfillment_profiles f ON f.id = c.suggested_fulfillment_profile_id'),
    ])
    for (const r of skus.rows) { const d = depositoDePerfil(r.kind); if (d) out.porSku[r.sku.trim().toUpperCase()] = d }
    for (const r of cats.rows) { const d = depositoDePerfil(r.kind); if (d) out.porCategoria[r.id] = d }
  } catch (e) {
    console.error('[compras-import] perfiles GoMarket:', e instanceof Error ? e.message : 'error')
  }
  return out
}

async function leerFilasAnteriores(supabase: Admin, proveedorId: string, faltantes: Set<string>): Promise<FilaAnterior[]> {
  const imps = tablaNueva(
    await leerTodo<{ id: string; aplicada_at: string | null; estado: string; contadores: Record<string, unknown> | null }>((a, b) =>
      supabase
        .from('compras_importaciones')
        .select('id, aplicada_at, estado, contadores')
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
  const filas: (Omit<FilaAnterior, 'aplicada_at' | 'aplico_costos'> & { importacion_id: string; resultado: string | null })[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200)
    filas.push(
      ...tablaNueva(
        await leerTodo<Omit<FilaAnterior, 'aplicada_at' | 'aplico_costos'> & { importacion_id: string; resultado: string | null }>((a, b) =>
          supabase
            .from('compras_importacion_filas')
            .select('importacion_id, clave_comparacion, producto_id, precio_original, moneda, incluye_iva, alicuota_iva, cotizacion, costo_pesos, resultado')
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
      destino: await leerDatosDestino(supabase, proveedorId),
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
 * error tiene que notarse (sin datos de bonos no se puede avisar cuáles tienen bono; no bloquea nada).
 */
async function leerBonos(supabase: Admin): Promise<{ productoId: string; hasta: string | null; precioRepuestoAt: string | null }[]> {
  const r = await leerTodo<{ producto_id: string; hasta: string | null; precio_repuesto_at: string | null }>((a, b) =>
    supabase.from('lista_precios_bonos').select('producto_id, hasta, precio_repuesto_at').order('id').range(a, b),
  )
  if (r.error) throw new Error(`lista_precios_bonos: ${r.error.message ?? 'error desconocido'}`)
  return r.data.map(b => ({ productoId: b.producto_id, hasta: b.hasta, precioRepuestoAt: b.precio_repuesto_at }))
}

const COLUMNAS_REGLA = 'tipo, alcance, valor, plataforma, grupo, categoria, updated_at'

async function leerReglas(supabase: Admin, proveedorId: string): Promise<{ data: ReglaClasif[]; error: ErrorDb }> {
  try {
    const [delProveedor, patrones] = await Promise.all([
      leerTodo<ReglaClasif>((a, b) => supabase.from('compras_clasif_reglas').select(COLUMNAS_REGLA).eq('alcance', proveedorId).order('id').range(a, b)),
      leerTodo<ReglaClasif>((a, b) => supabase.from('compras_clasif_reglas').select(COLUMNAS_REGLA).eq('alcance', '').order('id').range(a, b)),
    ])
    const error = delProveedor.error ?? patrones.error
    return { data: error ? [] : [...delProveedor.data, ...patrones.data], error }
  } catch (err) {
    return { data: [], error: { message: err instanceof Error ? err.message : 'error' } }
  }
}

export interface ResultadoPrevisualizar {
  vista: VistaPrevia
  /** Nombre y código de los productos que aparecen en la vista (cruzados, sugeridos, candidatos) */
  productos: Record<string, { nombre: string; codigo: string | null }>
  /** Avisos de carga: tablas faltantes, réplica o bonos no disponibles */
  avisosCarga: string[]
  /** Categorías activas de GoMarket (las únicas que se pueden elegir al corregir); [] si no se pudieron leer */
  categoriasGomarket: CategoriaGomarket[]
  /** claveSku de cada SKU del catálogo: un producto nuevo no puede repetir uno (paso 3a) */
  codigosCatalogo: string[]
  /** Esta misma lista ya se confirmó: fecha de la última vez (5.6) */
  yaImportada: string | null
  /** Hay una confirmación de esta misma lista que quedó a medias */
  sinTerminar: boolean
  /** Paso 3b: si Confirmar escribe costos (flag) y si las campañas de bono no se pudieron leer (solo cambia el aviso) */
  costos: { habilitado: boolean; sinBonos: boolean }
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

  try {
    const c = await cargarVistaPrevia(createAdminClient(), e)
    if ('error' in c) return c
    const { vista, catalogoProductos, avisosCarga, categoriasGomarket } = c
    const porId = new Map(catalogoProductos.map(p => [p.id, p]))
    const nombres: ResultadoPrevisualizar['productos'] = {}
    for (const f of vista.filas) {
      for (const id of [f.cruce.productoId, f.cruce.sugeridoId, ...f.cruce.candidatos]) {
        const p = id ? porId.get(id) : undefined
        if (id && p) nombres[id] = { nombre: p.nombre, codigo: p.codigo }
      }
    }
    // Los SKU que ya creó una confirmación a medias de esta lista no cuentan
    // como "ya existe": el reintento los reusa (el servidor lo verifica igual)
    const codigosCatalogo = [
      ...new Set(catalogoProductos.filter(p => p.codigo && !c.propios.has(p.id)).map(p => claveSku(p.codigo as string))),
    ]
    // ¿Esta misma lista ya se importó? (5.6)
    const ps = c.previas
    const yaImportada = ps.filter(p => p.estado === 'aplicada' && p.aplicada_at).map(p => p.aplicada_at as string).sort().pop() ?? null
    const sinTerminar = ps.some(p => p.estado === 'previsualizada')
    const costos = { habilitado: costosHabilitados(process.env.COMPRAS_IMPORT_APLICAR_COSTOS), sinBonos: c.sinBonos }
    return { vista, productos: nombres, avisosCarga, categoriasGomarket, codigosCatalogo, yaImportada, sinTerminar, costos }
  } catch (err) {
    console.error('[compras-import] vista previa:', err instanceof Error ? err.message : 'error')
    return { error: 'No se pudo armar la vista previa. Probá de nuevo en un rato.' }
  }
}

interface VistaCargada {
  vista: VistaPrevia
  catalogoProductos: ReturnType<typeof armarProductosCatalogo>
  /** compras_producto_extra con clave_modelo (candado de modelos, 5.4) */
  clavesModelo: { producto_id: string; clave_modelo: string }[]
  avisosCarga: string[]
  categoriasGomarket: CategoriaGomarket[]
  /** Tablas nuevas que no existen todavía */
  faltantes: Set<string>
  /** Importaciones de esta misma lista (misma huella) */
  previas: ImportacionPrevia[]
  /** compras_altas de las que quedaron a medias (previsualizada) */
  altasAMedias: AltaExistente[]
  /** Productos que crearon esas confirmaciones a medias */
  propios: Set<string>
  /** No se pudieron leer las campañas de bono */
  sinBonos: boolean
}

const COLUMNAS_PREVIA = 'id, estado, created_at, aplicada_at, contadores'

async function leerPrevias(supabase: Admin, proveedorId: string, huella: string): Promise<{ data: ImportacionPrevia[]; error: ErrorDb }> {
  return leerTodo<ImportacionPrevia>((a, b) =>
    supabase
      .from('compras_importaciones')
      .select(COLUMNAS_PREVIA)
      .eq('proveedor_id', proveedorId)
      .eq('archivo_huella', huella)
      .order('created_at')
      .range(a, b),
  )
}

/** compras_altas de un conjunto de importaciones, en tandas (para no armar un .in() enorme) */
async function leerAltasDe(supabase: Admin, importaciones: string[]): Promise<AltaExistente[]> {
  const out: AltaExistente[] = []
  for (let i = 0; i < importaciones.length; i += TANDA_IN) {
    const r = await leerTodo<AltaExistente>((a, b) =>
      supabase
        .from('compras_altas')
        .select('plataforma, sku, producto_id, importacion_id')
        .in('importacion_id', importaciones.slice(i, i + TANDA_IN))
        .order('id')
        .range(a, b),
    )
    if (r.error) throw new Error(`compras_altas: ${r.error.message ?? 'error'}`)
    out.push(...r.data)
  }
  return out
}

/**
 * Carga los catálogos (una consulta por tabla) y arma la vista previa. La
 * usan previsualizarLista y confirmarImportacion: el servidor recalcula la
 * vista con ESTA función y nunca usa la que tiene el navegador.
 */
async function cargarVistaPrevia(supabase: Admin, e: PrevisualizarInput, previasLeidas?: ImportacionPrevia[]): Promise<VistaCargada | { error: string }> {
  const faltantes = new Set<string>()
  const avisosCarga: string[] = []

  const { data: prov, error: errProv } = await supabase.from('compras_proveedores').select('id').eq('id', e.proveedorId).maybeSingle()
  if (errProv || !prov) return { error: 'El proveedor no existe' }

  const [productos, precios, equivalencias, extra, anteriores, replica, bonos, historial, reglas, categorias] = await Promise.all([
    leerTodo<ProductoRow>((a, b) => supabase.from('compras_productos').select('id, codigo, nombre, plataforma, categoria').order('id').range(a, b)),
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
    // Todas las filas: clave_modelo para el cruce (4c) y grupo para la clasificación (capa 2)
    leerTodo<{ producto_id: string; clave_modelo: string | null; grupo: string | null }>((a, b) =>
      supabase
        .from('compras_producto_extra')
        .select('producto_id, clave_modelo, grupo')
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
    // Reglas de clasificación: exactas y por categoría de ESTE proveedor + patrones (alcance '').
    // Dos consultas simples: un in.(<uuid>,) con un elemento vacío no está garantizado en PostgREST.
    leerReglas(supabase, e.proveedorId),
    leerCategoriasGomarket(),
  ])

  if (productos.error) throw new Error(`compras_productos: ${productos.error.message}`)
  if (precios.error) throw new Error(`compras_precios: ${precios.error.message}`)
  const eqs = tablaNueva(equivalencias, 'compras_equivalencias', faltantes)
  const extras = tablaNueva(extra, 'compras_producto_extra', faltantes)
  const claves = extras.filter((x): x is { producto_id: string; clave_modelo: string; grupo: string | null } => !!x.clave_modelo)
  // Las reglas nunca tiran abajo la vista previa: sin ellas se clasifica igual, con aviso
  let reglasClasif: ReglaClasif[] = []
  if (reglas.error && esTablaFaltante(reglas.error)) faltantes.add('compras_clasif_reglas')
  else if (reglas.error) {
    console.error('[compras-import] reglas de clasificación:', reglas.error.message ?? 'error')
    avisosCarga.push('No se pudieron leer las reglas de clasificación: esta vista previa no usa tus correcciones guardadas. Probá de nuevo en un rato.')
  } else reglasClasif = reglas.data
  const dejados = tablaNueva(historial, 'compras_precios_historial', faltantes)

  if (faltantes.size) avisosCarga.push(AVISO_TABLAS_FALTANTES)
  if (replica === undefined) {
    avisosCarga.push('No se pudo leer el catálogo de GoCelular: el cruce por EAN y por SKU de color no está disponible en esta vista previa.')
  } else if (replica === null) {
    avisosCarga.push('La réplica de GoCelular no está configurada: el cruce por EAN y por SKU de color no está disponible.')
  }
  if (categorias === undefined) {
    avisosCarga.push('No se pudieron leer las categorías de GoMarket: las filas de GoMarket quedan sin categoría y no se pueden corregir hacia GoMarket por ahora.')
  } else if (categorias === null) {
    avisosCarga.push('La réplica de GoMarket no está configurada: las filas de GoMarket quedan sin categoría.')
  }
  const categoriasGomarket = categorias ?? []
  // [Cambio del 12/12/2026 a pedido de Emiliano] El bono no bloquea el costo:
  // solo se avisa. Si no se pueden leer las campañas, no se marca ninguno y se
  // avisa que no se pudo verificar.
  let conBono: string[] = []
  if (bonos === undefined) {
    avisosCarga.push(AVISO_SIN_BONOS)
  } else {
    conBono = productosConBonoNoTerminado(bonos, ahoraArgentina().toISOString().slice(0, 10))
  }

  const catalogoProductos = armarProductosCatalogo(productos.data, precios.data)
  const grupoPorProducto = new Map(extras.map(x => [x.producto_id, x.grupo]))
  const vista = armarVistaPrevia({
    proveedorId: e.proveedorId,
    filas: e.filas,
    perfil: e.perfil,
    cotizacion: e.cotizacion,
    recalcularPorCotizacion: e.recalcularPorCotizacion,
    conCostos: costosHabilitados(process.env.COMPRAS_IMPORT_APLICAR_COSTOS),
    catalogos: {
      equivalencias: eqs,
      productos: catalogoProductos,
      modelosReplica: replica?.modelos ?? [],
      skusColorReplica: replica?.skusColor ?? [],
      skusComercioReplica: replica?.skusComercio ?? [],
      filasAnteriores: anteriores,
      clavesModelo: claves.map(c => ({ producto_id: c.producto_id, clave_modelo: c.clave_modelo })),
    },
    costosActuales: precios.data.map(p => ({ ...p, precio: Number(p.precio) })),
    productosConBono: conBono,
    costosDejadosPorImportacion: dejados.map(h => ({ ...h, costo_nuevo: Number(h.costo_nuevo) })),
    clasificacion: {
      plataformaDefault: e.plataformaDefault,
      categoriasGomarket,
      reglas: reglasClasif,
      productos: productos.data.map(p => {
        const g = grupoPorProducto.get(p.id)
        return { id: p.id, plataforma: p.plataforma, categoria: p.categoria ?? null, grupo: g === 'Celulares' || g === 'Addons' ? (g as Grupo) : null }
      }),
    },
  })

  // Confirmaciones a medias de ESTA lista: sus productos no son "sugerencias" (C1)
  let previas: ImportacionPrevia[] = previasLeidas ?? []
  if (!previasLeidas) {
    const r = await leerPrevias(supabase, e.proveedorId, huellaLista(e))
    previas = tablaNueva(r, 'compras_importaciones', faltantes)
  }
  const aMedias = previas.filter(p => p.estado === 'previsualizada').map(p => p.id)
  const altasAMedias = aMedias.length ? await leerAltasDe(supabase, aMedias) : []
  const propios = productosDeAltas(altasAMedias, new Set(catalogoProductos.map(p => p.id)))

  return {
    vista: neutralizarSugeridosPropios(vista, propios),
    catalogoProductos,
    clavesModelo: claves.map(c => ({ producto_id: c.producto_id, clave_modelo: c.clave_modelo })),
    avisosCarga,
    categoriasGomarket,
    faltantes,
    previas,
    altasAMedias,
    propios,
    sinBonos: bonos === undefined,
  }
}

// ---------------------------------------------------------------------------
// Confirmar sin tocar costos (paso 3a: 4.3, 5.4, 5.6, 5.9)
// ---------------------------------------------------------------------------

export interface ResultadoConfirmacion {
  ok: true
  importacionId: string
  /** La misma confirmación ya estaba aplicada (doble clic o reintento): no se escribió nada */
  repetida: boolean
  aplicadaAt: string | null
  contadores: Record<string, number>
  productosCreados: { sku: string; nombre: string; plataforma: string }[]
  /** Productos de GoMarket creados en 360 que quedan pendientes de crear en GoMarket */
  pendientesGomarket: { sku: string; nombre: string }[]
  altasPendientes: { sku: string; nombre: string; plataforma: string; tipo: string }[]
  /** Paso 3b: costos actualizados y salteados; null = flag apagado */
  costos: ResumenCostos | null
  /** Paso 5: notas en borrador del Gestor que dejó esta confirmación; null = nada que dejar (o no se pudo: ver avisos) */
  borradores: ResultadoBorradores | null
  avisos: string[]
}

/** Una confirmación anterior de la misma lista quedó a medias con otras decisiones */
export interface ConfirmacionAMedias {
  importacionId: string
  createdAt: string
  /** Las decisiones con las que se empezó (para volver a ellas y terminarla) */
  decisiones: DecisionFila[] | null
  /** SKU que ya dio de alta */
  skus: string[]
}

export type ErrorConfirmacion = { error: string; bloqueos?: string[]; vistaCambio?: boolean; aMedias?: ConfirmacionAMedias }

const LOTE = 500
const ERROR_A_MEDIAS =
  'La confirmación quedó sin terminar: no se pudo guardar todo. Lo que se escribió queda en la importación (figura «sin terminar» en el historial). Volvé a apretar Confirmar con la misma lista para completarla: no se duplica nada.'
const VISTA_CAMBIO =
  'La lista cambió desde que armaste la vista previa (alguien modificó el catálogo o las reglas, o un intento anterior de confirmar quedó a medias). Actualizá la vista previa, revisala y confirmá de nuevo.'

function validarConfirmar(input: unknown):
  | { ok: true; e: PrevisualizarInput; decisiones: DecisionFila[]; archivoNombre: string | null; perfilId: string | null; huella: string }
  | { ok: false; error: string } {
  const v = validarPrevisualizar(input)
  if (!v.ok) return v
  const x = input as Record<string, unknown>
  const dec = validarDecisiones(x.decisiones, v.valor.filas.length)
  if (!dec.ok) return dec
  const nombre = x.archivoNombre
  if (nombre !== null && nombre !== undefined && (typeof nombre !== 'string' || nombre.length > 300)) return { ok: false, error: 'Nombre de archivo inválido' }
  const perfil = x.perfilId
  if (perfil !== null && perfil !== undefined && !esUuid(perfil)) return { ok: false, error: 'Perfil inválido' }
  if (typeof x.huellaVista !== 'string' || x.huellaVista.length > 100) return { ok: false, error: 'Falta la vista previa que confirmás' }
  return {
    ok: true,
    e: v.valor,
    decisiones: dec.valor,
    archivoNombre: typeof nombre === 'string' ? nombre.trim() || null : null,
    perfilId: (perfil as string | null | undefined) ?? null,
    huella: x.huellaVista,
  }
}

/** Solo los contadores numéricos (contadores también guarda las decisiones) */
function soloNumeros(c: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(c ?? {})) if (typeof v === 'number') out[k] = v
  return out
}

function mensajeAMedias(a: ConfirmacionAMedias): string {
  const skus = a.skus.length > 5 ? `${a.skus.slice(0, 5).join(', ')} y ${a.skus.length - 5} más` : a.skus.join(', ')
  return (
    `Una confirmación anterior de esta lista quedó sin terminar y ya dio de alta ${skus}. No se escribió nada. ` +
    'Para no dejar productos ni altas sueltos, primero terminala: volvé a las decisiones de ese intento y confirmá de nuevo. ' +
    'Después podés importar la lista otra vez con los cambios. Si otra persona la está confirmando ahora, esperá a que termine y actualizá la vista previa.'
  )
}

function repetida(imp: ImportacionPrevia, b: { borradores: ResultadoBorradores | null; avisos: string[] }): ResultadoConfirmacion {
  return {
    ok: true,
    importacionId: imp.id,
    repetida: true,
    aplicadaAt: imp.aplicada_at,
    contadores: soloNumeros(imp.contadores as Record<string, unknown>),
    productosCreados: [],
    pendientesGomarket: [],
    altasPendientes: [],
    costos: resumenDeContadores(imp.contadores as Record<string, unknown>),
    borradores: b.borradores,
    avisos: b.avisos,
  }
}

const AVISO_NOTA_REPETIDA = 'No se pudo dejar la nota de pedido en el Gestor: volvé a confirmar.'
const COLUMNAS_FILA_NOTA = 'fila_numero, codigo, descripcion, costo_pesos, producto_id, clasificacion'

/**
 * Camino «repetida» (paso 5): la importación ya está aplicada, pero puede
 * haberse aplicado antes de que existiera el envío al Gestor (o cortarse justo
 * antes). Se completa con sus filas y decisiones guardadas. Nunca hace fallar
 * la respuesta: si no puede, avisa.
 */
async function borradoresDeRepetida(
  supabase: Admin,
  imp: ImportacionPrevia,
  previas: ImportacionPrevia[],
  proveedorId: string,
  huella: string,
  maxFilas: number,
  destino: DestinoNota | null,
): Promise<{ borradores: ResultadoBorradores | null; avisos: string[] }> {
  const contadores = (imp.contadores ?? {}) as Record<string, unknown>
  // Ya dejó su borrador (marca del paso 9): no se vuelve a escribir. Si esa nota
  // se confirmó, se envió o se editó en el Gestor, reconfirmar lo mismo no la repite ni la pisa.
  if (contadores.nota_ok === true) return { borradores: null, avisos: [] }
  // Otra confirmación de esta misma lista se aplicó después: el borrador es de
  // esa, una «repetida» vieja no lo pisa.
  const masNueva = previas.some(p => p.id !== imp.id && p.estado === 'aplicada' && (p.aplicada_at ?? '') > (imp.aplicada_at ?? ''))
  if (masNueva) return { borradores: null, avisos: [] }
  try {
    const guardadas = contadores.decisiones
    const hayCantidad = Array.isArray(guardadas) && guardadas.some(d => Number((d as { cantidad?: unknown } | null)?.cantidad) > 0)
    let decisiones: DecisionFila[] = []
    let filas: FilaParaNota[] = []
    // Sin cantidades no hace falta validar ni leer filas, pero sí pasar por el
    // Gestor: puede faltar sacar el borrador que esta lista había dejado.
    if (hayCantidad) {
      const dec = validarDecisiones(guardadas, maxFilas)
      if (!dec.ok) {
        console.error('[compras-import] borrador (repetida): decisiones guardadas inválidas')
        return { borradores: null, avisos: [AVISO_NOTA_REPETIDA] }
      }
      const leidas = await leerTodo<FilaParaNota>((a, b) =>
        supabase.from('compras_importacion_filas').select(COLUMNAS_FILA_NOTA).eq('importacion_id', imp.id).order('fila_numero').range(a, b),
      )
      if (leidas.error) {
        console.error('[compras-import] borrador (repetida, filas):', leidas.error.message ?? 'error')
        return { borradores: null, avisos: [AVISO_NOTA_REPETIDA] }
      }
      decisiones = dec.valor
      filas = leidas.data
    }
    const r = await escribirBorradores(supabase, {
      proveedorId, huellaLista: huella, creadaAt: imp.created_at, ahora: new Date().toISOString(), plazoPerfil: null, filas, decisiones, destino,
    })
    if (r.error) {
      console.error('[compras-import] borrador (repetida):', r.error.message ?? 'error')
      return { borradores: null, avisos: [AVISO_NOTA_REPETIDA] }
    }
    await marcarNotaHecha(supabase, imp.id, contadores)
    if (r.data) revalidatePath('/compras')
    return { borradores: r.data, avisos: r.data?.avisos ?? [] }
  } catch (err) {
    console.error('[compras-import] borrador (repetida):', err instanceof Error ? err.message : 'error')
    return { borradores: null, avisos: [AVISO_NOTA_REPETIDA] }
  }
}

/**
 * Marca en la importación que su borrador del Gestor ya quedó escrito
 * (contadores.nota_ok): desde ahí la «repetida» no lo toca más. Si la marca falla solo se registra:
 * la próxima «repetida» vuelve a pasar por el Gestor (con lo mismo no cambia nada).
 */
async function marcarNotaHecha(supabase: Admin, importacionId: string, contadores: Record<string, unknown>): Promise<void> {
  const r = await supabase.from('compras_importaciones').update({ contadores: { ...contadores, nota_ok: true } }).eq('id', importacionId).eq('estado', 'aplicada')
  if (r.error) console.error('[compras-import] nota (marca):', r.error.message ?? 'error')
}

/** Lo que dejó un intento anterior de ESTA importación en el historial (producto → costo escrito) */
async function historialDe(supabase: Admin, importacionId: string): Promise<{ data: Map<string, number>; error: ErrorDb }> {
  const r = await leerTodo<{ producto_id: string | null; costo_nuevo: number }>((a, b) =>
    supabase.from('compras_precios_historial').select('producto_id, costo_nuevo').eq('importacion_id', importacionId).order('id').range(a, b),
  )
  const data = new Map<string, number>()
  for (const h of r.data) if (h.producto_id) data.set(h.producto_id, Number(h.costo_nuevo))
  return { data, error: r.error }
}

/** Plazo actual de cada producto de este proveedor en compras_precios, en tandas */
async function plazosActuales(supabase: Admin, proveedorId: string, productos: string[]): Promise<{ data: Map<string, string | null>; error: ErrorDb }> {
  const data = new Map<string, string | null>()
  for (let i = 0; i < productos.length; i += TANDA_IN) {
    const r = await supabase
      .from('compras_precios')
      .select('producto_id, plazo')
      .eq('proveedor_id', proveedorId)
      .in('producto_id', productos.slice(i, i + TANDA_IN))
    if (r.error) return { data, error: r.error }
    for (const x of (r.data ?? []) as { producto_id: string; plazo: string | null }[]) data.set(x.producto_id, x.plazo)
  }
  return { data, error: null }
}

/** SKU por .in(): un SKU puede tener hasta 60 caracteres (y crecer al ir en la URL) */
const TANDA_SKU = 100

/** Quién tiene tomada cada alta (plataforma + SKU), en tandas */
async function duenosDeAltas(
  supabase: Admin,
  plataforma: string,
  skus: string[],
): Promise<{ data: { sku: string; importacion_id: string | null }[]; error: ErrorDb }> {
  const data: { sku: string; importacion_id: string | null }[] = []
  for (let i = 0; i < skus.length; i += TANDA_SKU) {
    const r = await supabase.from('compras_altas').select('sku, importacion_id').eq('plataforma', plataforma).in('sku', skus.slice(i, i + TANDA_SKU))
    if (r.error) return { data, error: r.error }
    data.push(...((r.data ?? []) as { sku: string; importacion_id: string | null }[]))
  }
  return { data, error: null }
}

async function enLotes<T>(filas: T[], escribir: (lote: T[]) => PromiseLike<{ error: ErrorDb }>): Promise<ErrorDb> {
  for (let i = 0; i < filas.length; i += LOTE) {
    const { error } = await escribir(filas.slice(i, i + LOTE))
    if (error) return error
  }
  return null
}

/**
 * Confirmar: el servidor NO usa la vista previa del navegador. Recibe las
 * filas crudas, el perfil y las decisiones (cantidad, tilde, cruce, SKU,
 * nombre, categoría), recalcula la vista con cargarVistaPrevia y aplica el
 * plan (planConfirmacion) sobre ESE resultado.
 *
 * Escribe, en este orden (sin transacción: cada paso es idempotente y la
 * importación solo pasa a «aplicada» al final, ver lib/compras-import/escritura.ts):
 *   1. compras_importaciones (previsualizada, id determinístico)
 *   2. compras_altas de los productos nuevos de GoCelular y GoMarket (candado por plataforma + SKU)
 *   3. compras_productos (id determinístico) + compras_producto_extra
 *   4. compras_altas.producto_id (liga el alta con su producto)
 *   5. compras_equivalencias
 *   6. compras_altas de los Kits de Seguridad (sin producto)
 * Los de GoMarket (desde el 12/12/2026, a pedido de Emiliano) quedan en 360
 * para poder pedirlos y con el alta pendiente de crear en GoMarket: el sync
 * de GoMarket no los oculta mientras esa alta esté pendiente o enviada.
 *   7. compras_importacion_filas (toda la lista)
 *   7b. Paso 3b, solo con COMPRAS_IMPORT_APLICAR_COSTOS encendido
 *       (lib/compras-import/costos.ts): compras_precios_historial (id
 *       determinístico importación + producto, ignoreDuplicates) y DESPUÉS
 *       compras_precios (mismo upsert que setPrecio). Un modelo por fila.
 *   8. compras_importaciones → aplicada
 *   9. Paso 5, DESPUÉS de aplicar: las filas con cantidad van al Gestor de
 *      pedidos como nota en borrador, una por plataforma
 *      (lib/compras-import/borrador-gestor.ts: flujo_config `pedido_<id>`).
 *      Un borrador por lista; manda la última confirmación; una nota
 *      confirmada o enviada no se toca. Si falla, la importación queda
 *      aplicada, se avisa y la «repetida» lo completa. Al terminar bien se
 *      marca contadores.nota_ok.
 * En «repetida» (ya aplicada) no se escribe nada más que el paso 9, y solo
 * si esa importación nunca lo terminó (sin nota_ok) y es la última aplicada
 * de su lista.
 * Con el flag apagado no toca compras_precios ni compras_precios_historial.
 */
export async function confirmarImportacion(input: unknown): Promise<ResultadoConfirmacion | ErrorConfirmacion> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return { error: sinPermiso }
  const v = validarConfirmar(input)
  if (!v.ok) return { error: v.error }
  const { e, decisiones } = v
  // A qué depósito va la nota: lo elige quien confirma (no entra en la huella de la lista)
  const destinoPedido = (input as Record<string, unknown>).destino
  if (destinoPedido !== undefined && destinoPedido !== null && !esDestinoNota(destinoPedido)) return { error: 'Destino inválido' }
  const destino: DestinoNota | null = esDestinoNota(destinoPedido) ? destinoPedido : null
  if (e.perfil.moneda === 'USD' && e.cotizacion === null) return { error: 'Cargá la cotización del dólar: la lista es en dólares' }
  const supabase = createAdminClient()
  const conCostos = costosHabilitados(process.env.COMPRAS_IMPORT_APLICAR_COSTOS)

  try {
    // Idempotencia primero: un doble clic llega con la vista previa vieja y
    // tiene que devolver lo que ya quedó, no "la lista cambió".
    const huella = huellaLista(e)
    const hDecisiones = huellaDecisiones(decisiones)
    let idExacto = idImportacion(e.proveedorId, huella, hDecisiones)
    const previas = await leerPrevias(supabase, e.proveedorId, huella)
    if (previas.error) {
      if (esTablaFaltante(previas.error)) return { error: 'No se puede confirmar: faltan crear las tablas de importación en la base.' }
      throw new Error(`compras_importaciones: ${previas.error.message ?? 'error'}`)
    }
    // Transición (revisión I1): la misma lista con las mismas decisiones ya se
    // aplicó con el flag de costos apagado. No es «repetida»: sus costos nunca
    // se escribieron. Se confirma como otra importación (id propio, estable:
    // un doble clic sobre esta sí da «repetida»).
    if (conCostos) {
      const sinCostos = previas.data.find(p => p.id === idExacto)
      if (sinCostos?.estado === 'aplicada' && resumenDeContadores(sinCostos.contadores as Record<string, unknown> | null) === null) {
        idExacto = idImportacion(e.proveedorId, huella, `${hDecisiones}|costos`)
      }
    }
    const eleccion = elegirImportacion(previas.data, idExacto)
    if (eleccion.tipo === 'repetida') return repetida(eleccion.importacion, await borradoresDeRepetida(supabase, eleccion.importacion, previas.data, e.proveedorId, huella, e.filas.length, destino))
    if (eleccion.tipo === 'anulada') return { error: 'Esta importación fue anulada: no se puede volver a confirmar.' }
    const importacionId = eleccion.id

    const c = await cargarVistaPrevia(supabase, e, previas.data)
    if ('error' in c) return c
    if (c.faltantes.size) return { error: 'No se puede confirmar: faltan crear las tablas de importación en la base.' }

    // Una confirmación a medias con OTRAS decisiones que ya dio de alta algo:
    // no se reanuda (el plan nuevo no conoce lo que creó) ni se escribe al
    // lado (quedarían productos y altas sueltos). Se termina primero (C1, I1).
    for (const otra of eleccion.otrasAMedias) {
      const suyas = c.altasAMedias.filter(a => a.importacion_id === otra)
      if (!suyas.length) continue
      const previa = previas.data.find(p => p.id === otra) as ImportacionPrevia
      const guardadas = (previa.contadores as Record<string, unknown> | null)?.decisiones
      const dec = validarDecisiones(guardadas, e.filas.length)
      const aMedias: ConfirmacionAMedias = {
        importacionId: otra,
        createdAt: previa.created_at,
        decisiones: dec.ok ? dec.valor : null,
        skus: [...new Set(suyas.map(a => a.sku))].sort(),
      }
      return { error: mensajeAMedias(aMedias), aMedias }
    }

    // Con costos, la huella incluye el costo que se vio por modelo: si cambió en el medio, no se pisa
    if (huellaVista(c.vista.filas, conCostos ? c.vista.modelos : undefined) !== v.huella) return { error: VISTA_CAMBIO, vistaCambio: true }
    // Cada sí/no tiene que ser sobre el sugerido que calcula el servidor (I3)
    const sugeridos = new Map(c.vista.filas.map(f => [f.fila, f.cruce.sugeridoId]))
    if (decisiones.some(d => d.cruce && sugeridos.get(d.fila) !== d.sugeridoId)) return { error: VISTA_CAMBIO, vistaCambio: true }

    const [altasLeidas, prov, perfil] = await Promise.all([
      leerTodo<AltaExistente>((a, b) => supabase.from('compras_altas').select('plataforma, sku, producto_id, importacion_id').order('id').range(a, b)),
      supabase.from('compras_proveedores').select('nombre, notas').eq('id', e.proveedorId).maybeSingle(),
      v.perfilId
        ? supabase.from('compras_import_perfiles').select('id, plazo_default').eq('id', v.perfilId).eq('proveedor_id', e.proveedorId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    if (altasLeidas.error) throw new Error(`compras_altas: ${altasLeidas.error.message ?? 'error'}`)
    const idsCatalogo = new Set(c.catalogoProductos.map(p => p.id))
    const altasExistentes = enriquecerAltas(altasLeidas.data, importacionId, idsCatalogo)
    const plan = planConfirmacion({
      vista: c.vista,
      decisiones,
      codigosCatalogo: [...new Set(c.catalogoProductos.filter(p => p.codigo).map(p => claveSku(p.codigo as string)))],
      altasExistentes,
      importacionId,
      claveModeloDe: f => claveModelo(f.descripcion, f.color) || null,
      clavesModeloExistentes: new Map(c.clavesModelo.map(x => [x.clave_modelo, x.producto_id])),
    })
    if (!plan.puedeConfirmar) return { error: 'Todavía no se puede confirmar', bloqueos: plan.bloqueos }

    const usuario = await usuarioActual()
    const ahora = new Date().toISOString()
    const proveedorNombre = ((prov.data as { nombre?: string } | null)?.nombre ?? null) || null
    const contadores = contadoresConfirmacion(c.vista, plan, e.filas.length)
    // Con qué decisiones se hizo (para reanudar solo con las mismas y para
    // volver a ellas si quedó a medias)
    const contadoresDb: Record<string, unknown> = { ...contadores, huella_decisiones: hDecisiones, decisiones: decisionesUtiles(decisiones) }
    const productoIds = productoIdsPorSku(plan, importacionId)
    const ctxAlta = { importacionId, proveedorId: e.proveedorId, proveedorNombre, ahora }
    const avisos: string[] = []

    // Paso 3b: qué costos se escriben (sobre la vista y el plan del servidor)
    let costos: ResumenCostos | null = null
    let forzadas = new Set<number>()
    let frenadas = new Map<number, string>()
    let aEscribir: (CostoAEscribir & { productoId: string; plazo: string })[] = []
    if (conCostos) {
      const pc = planCostos({ vista: c.vista, plan, sinBonos: c.sinBonos, decisiones })
      if (pc.bloqueos.length) return { error: 'Todavía no se puede confirmar', bloqueos: pc.bloqueos }
      forzadas = new Set(pc.filasForzadas)
      frenadas = new Map(pc.filasFrenadas.map(x => [x.fila, x.motivo]))
      const nombreDe = new Map<string, string>([
        ...c.catalogoProductos.map(p => [p.id, p.nombre] as [string, string]),
        ...plan.productos.map(p => [productoIds.get(claveSku(p.sku)) as string, p.nombre] as [string, string]),
      ])
      const conId = pc.escribir.map(x => ({ ...x, productoId: x.productoId ?? (productoIds.get(claveSku(x.sku as string)) as string) }))
      // Reintento: lo que ya escribió un intento anterior de esta importación
      const previo = eleccion.tipo === 'reanudar' ? await historialDe(supabase, importacionId) : { data: new Map<string, number>(), error: null }
      if (previo.error) throw new Error(`compras_precios_historial: ${previo.error.message ?? 'error'}`)
      const planeados = new Set(conId.map(x => x.productoId))
      const yaHechos = [...previo.data.keys()].filter(pid => !planeados.has(pid)).length
      const distintos = conId.filter(x => previo.data.has(x.productoId) && previo.data.get(x.productoId) !== x.costoNuevo)
      for (const x of distintos) {
        avisos.push(`${nombreDe.get(x.productoId) ?? 'Un producto'}: un intento anterior de esta importación dejó otro costo; no se pisa con uno distinto. Revisalo en Modelos y Precios.`)
      }
      const sinDistintos = conId.filter(x => !distintos.includes(x))
      const plazos = await plazosActuales(supabase, e.proveedorId, sinDistintos.map(x => x.productoId))
      if (plazos.error) throw new Error(`compras_precios: ${plazos.error.message ?? 'error'}`)
      const provData = prov.data as { notas?: string | null } | null
      const defecto = plazoPorDefecto((perfil.data as { plazo_default?: string | null } | null)?.plazo_default, provData?.notas)
      aEscribir = sinDistintos.map(x => ({ ...x, plazo: plazos.data.get(x.productoId) || defecto }))
      costos = { ...pc.resumen, actualizados: aEscribir.length + yaHechos }
      Object.assign(contadores, contadoresCostos(costos))
      Object.assign(contadoresDb, contadoresCostos(costos))
    }
    const aMedias = (paso: string, err: ErrorDb | { message?: string }) => {
      console.error(`[compras-import] confirmar (${paso}):`, err?.message ?? 'error')
      return { error: ERROR_A_MEDIAS }
    }

    // 1. Cabecera: la importación existe (sin terminar) antes de tocar nada más
    const cab = await supabase
      .from('compras_importaciones')
      .upsert(
        filaCabecera({
          id: importacionId, proveedorId: e.proveedorId, perfilId: (perfil.data as { id?: string } | null)?.id ?? null, usuario,
          archivoNombre: v.archivoNombre, huella, moneda: e.perfil.moneda, cotizacion: e.cotizacion, contadores: contadoresDb,
        }),
        { onConflict: 'id', ignoreDuplicates: true },
      )
    if (cab.error) {
      console.error('[compras-import] confirmar (cabecera):', cab.error.message)
      return { error: 'No se pudo confirmar: no se guardó nada. Probá de nuevo.' }
    }

    // 2. Candado por SKU: el alta (plataforma + SKU es único) se toma antes de crear el producto
    if (plan.productos.length) {
      const claim = await supabase
        .from('compras_altas')
        .upsert(plan.productos.map(p => filaAlta(p, ctxAlta)), { onConflict: 'plataforma,sku', ignoreDuplicates: true })
      if (claim.error) return aMedias('altas de productos', claim.error)
      const ajenos: { sku: string }[] = []
      for (const plataforma of ['gocelular', 'gomarket']) {
        const skus = plan.productos.filter(p => p.plataforma === plataforma).map(p => p.sku)
        if (!skus.length) continue
        const duenos = await duenosDeAltas(supabase, plataforma, skus)
        if (duenos.error) return aMedias('altas de productos', duenos.error)
        ajenos.push(...duenos.data.filter(a => a.importacion_id !== importacionId))
      }
      if (ajenos.length) {
        return { error: `${ERROR_A_MEDIAS} Antes, revisá: ${ajenos.map(a => a.sku).join(', ')} lo está dando de alta otra importación.` }
      }

      // 3. Productos (mismos campos que el alta manual) y su extra, en tandas
      const prods = await enLotes(plan.productos, lote =>
        supabase
          .from('compras_productos')
          .upsert(lote.map(p => filaProductoNuevo(p, productoIds.get(claveSku(p.sku)) as string)), { onConflict: 'id', ignoreDuplicates: true }),
      )
      if (prods) return aMedias('productos', prods)
      const extra = (p: ProductoACrear) => filaExtra(p, productoIds.get(claveSku(p.sku)) as string, ahora)
      const errExtra = await enLotes(plan.productos, async lote => {
        const r = await supabase.from('compras_producto_extra').upsert(lote.map(extra), { onConflict: 'producto_id' })
        if (r.error?.code !== '23505') return r
        // Otro producto tomó una clave de modelo del lote en el medio (dos
        // confirmaciones a la vez): ese lote, de a uno, para saber cuál
        for (const p of lote) {
          let r1 = await supabase.from('compras_producto_extra').upsert(extra(p), { onConflict: 'producto_id' })
          if (r1.error?.code === '23505' && p.claveModelo) {
            avisos.push(`El modelo ${p.sku} parece el mismo que otro producto del catálogo: revisalo en Modelos.`)
            r1 = await supabase.from('compras_producto_extra').upsert({ ...extra(p), clave_modelo: null }, { onConflict: 'producto_id' })
          }
          if (r1.error) return r1
        }
        return { error: null }
      })
      if (errExtra) return aMedias('extra de productos', errExtra)
    }

    // 4. Alta ↔ producto (también las de un intento anterior que quedaron sin
    // ligar), en tandas. Es un upsert de solo estas columnas: actualiza
    // producto_id y nada más (estado y datos quedan como están). Todas las
    // altas son de esta importación (el candado de arriba lo verificó) y ya
    // existen, así que nunca inserta.
    const aLigar = new Map<string, { plataforma: string; sku: string; producto_id: string; updated_at: string }>()
    for (const p of plan.productos) {
      aLigar.set(`${p.plataforma}|${p.sku}`, { plataforma: p.plataforma, sku: p.sku, producto_id: productoIds.get(claveSku(p.sku)) as string, updated_at: ahora })
    }
    for (const a of altasExistentes) {
      const k = `${a.plataforma}|${a.sku}`
      const leida = altasLeidas.data.find(x => x.plataforma === a.plataforma && x.sku === a.sku)
      if (a.importacion_id === importacionId && a.producto_id && !leida?.producto_id && !aLigar.has(k)) {
        aLigar.set(k, { plataforma: a.plataforma, sku: a.sku, producto_id: a.producto_id, updated_at: ahora })
      }
    }
    const errLigar = await enLotes([...aLigar.values()], lote => supabase.from('compras_altas').upsert(lote, { onConflict: 'plataforma,sku' }))
    if (errLigar) return aMedias('ligar altas', errLigar)

    // 5. Equivalencias: cruces confirmados y claves de los productos creados
    const eqs = equivalenciasAEscribir(plan, productoIds, e.proveedorId)
    if (eqs.length) {
      const r = await supabase.from('compras_equivalencias').upsert(eqs, { onConflict: 'proveedor_id,clave_proveedor' })
      if (r.error) return aMedias('equivalencias', r.error)
    }

    // 6. Altas pendientes de los kits (no nacen en compras_productos, 5.4)
    let nuevas = plan.altas.filter(a => !a.yaPendiente)
    if (nuevas.length) {
      const r = await supabase.from('compras_altas').upsert(nuevas.map(a => filaAlta(a, ctxAlta)), { onConflict: 'plataforma,sku', ignoreDuplicates: true })
      if (r.error) return aMedias('altas pendientes', r.error)
      // ignoreDuplicates no dice cuáles ignoró: las que tomó otra importación
      // en el medio no son de esta (M2). Se releen los dueños, como arriba.
      const ajenas = new Set<string>()
      for (const plataforma of new Set(nuevas.map(a => a.plataforma))) {
        const duenos = await duenosDeAltas(supabase, plataforma, nuevas.filter(a => a.plataforma === plataforma).map(a => a.sku))
        if (duenos.error) return aMedias('altas pendientes', duenos.error)
        for (const a of duenos.data) if (a.importacion_id !== importacionId) ajenas.add(`${plataforma}|${a.sku}`)
      }
      if (ajenas.size) {
        const suyas = nuevas.filter(a => ajenas.has(`${a.plataforma}|${a.sku}`))
        nuevas = nuevas.filter(a => !ajenas.has(`${a.plataforma}|${a.sku}`))
        for (const a of suyas) avisos.push(`${a.sku} ya lo estaba dando de alta otra importación: queda esa alta pendiente.`)
        contadores.altas_pendientes -= suyas.length
        contadores.altas_ya_pendientes += suyas.length
        contadoresDb.altas_pendientes = contadores.altas_pendientes
        contadoresDb.altas_ya_pendientes = contadores.altas_ya_pendientes
      }
    }

    // 7. Toda la lista (nivel 1 de 5.4): la próxima lista se compara contra esta
    const filas = filasImportacion({ importacionId, proveedorId: e.proveedorId, crudas: e.filas, vista: c.vista, plan, productoIds, forzadas, frenadas })
    const errFilas = await enLotes(filas, lote =>
      supabase.from('compras_importacion_filas').upsert(lote, { onConflict: 'importacion_id,fila_numero' }),
    )
    if (errFilas) return aMedias('filas', errFilas)

    // 7b. Paso 3b (flag encendido): primero el historial (un cambio por
    // modelo, id determinístico: un reintento no lo duplica) y después el
    // costo, con el mismo upsert que setPrecio. Si se corta entre los dos, el
    // reintento ve el costo viejo, recalcula lo mismo y completa.
    if (aEscribir.length) {
      const hist = aEscribir.map(x =>
        filaHistorialCosto({
          importacionId, productoId: x.productoId, proveedorId: e.proveedorId, costoAnterior: x.costoAnterior, costoNuevo: x.costoNuevo,
          porcentaje: x.porcentaje, usuario, ahora,
        }),
      )
      const errHist = await enLotes(hist, lote => supabase.from('compras_precios_historial').upsert(lote, { onConflict: 'id', ignoreDuplicates: true }))
      if (errHist) return aMedias('historial de costos', errHist)
      const errCostos = await enLotes(aEscribir, lote =>
        supabase
          .from('compras_precios')
          .upsert(lote.map(x => filaPrecioCosto({ productoId: x.productoId, proveedorId: e.proveedorId, precio: x.costoNuevo, plazo: x.plazo, ahora })), {
            onConflict: 'producto_id,proveedor_id',
          }),
      )
      if (errCostos) return aMedias('costos', errCostos)
      revalidatePath('/compras')
    }

    // 8. Recién ahora la importación cuenta como "lista anterior"
    const fin = await supabase
      .from('compras_importaciones')
      .update({ estado: 'aplicada', aplicada_at: ahora, contadores: contadoresDb })
      .eq('id', importacionId)
      .eq('estado', 'previsualizada')
      .select('id, aplicada_at')
    if (fin.error) return aMedias('aplicar', fin.error)
    let aplicadaAt = ahora
    if (!((fin.data ?? []) as unknown[]).length) {
      // Otra confirmación IGUAL (mismo id = mismas decisiones; doble clic
      // simultáneo) la marcó primero. Esta petición también escribió (lo
      // mismo, con los mismos ids): no es "repetida", se informa lo hecho.
      const { data } = await supabase.from('compras_importaciones').select(COLUMNAS_PREVIA).eq('id', importacionId).maybeSingle()
      const hecha = data as ImportacionPrevia | null
      const misma = (hecha?.contadores as Record<string, unknown> | null)?.huella_decisiones === hDecisiones
      if (!hecha || hecha.estado !== 'aplicada' || !misma) return { error: ERROR_A_MEDIAS }
      aplicadaAt = hecha.aplicada_at ?? ahora
    }

    // 9. Paso 5: recién con la importación aplicada, sus filas con cantidad
    // van al Gestor como nota en borrador (reemplazan el borrador que esta
    // misma lista había dejado; un intento que no llegó a aplicarse no deja
    // nada). Si falla no es «a medias»: se avisa y la «repetida» lo completa.
    let borradores: ResultadoBorradores | null = null
    try {
      const creada = await supabase.from('compras_importaciones').select('created_at').eq('id', importacionId).maybeSingle()
      const r = await escribirBorradores(supabase, {
        proveedorId: e.proveedorId, huellaLista: huella, creadaAt: (creada.data as { created_at?: string } | null)?.created_at ?? ahora, ahora,
        plazoPerfil: (perfil.data as { plazo_default?: string | null } | null)?.plazo_default ?? null, filas, decisiones, destino,
      })
      if (r.error) {
        console.error('[compras-import] borrador:', r.error.message ?? 'error')
        avisos.push(AVISO_NOTA_REPETIDA)
      } else {
        borradores = r.data
        if (r.data) {
          avisos.push(...r.data.avisos)
          revalidatePath('/compras')
        }
        await marcarNotaHecha(supabase, importacionId, contadoresDb as Record<string, unknown>)
      }
    } catch (err) {
      console.error('[compras-import] borrador:', err instanceof Error ? err.message : 'error')
      avisos.push(AVISO_NOTA_REPETIDA)
    }

    const creados = plan.productos.filter(p => !p.productoExistente)
    const pendientesGomarket = creados.filter(p => p.plataforma === 'gomarket').map(p => ({ sku: p.sku, nombre: p.nombre }))
    if (pendientesGomarket.length) avisos.push(avisoPendientesGomarket(pendientesGomarket.length))
    return {
      ok: true,
      importacionId,
      repetida: false,
      aplicadaAt,
      contadores,
      productosCreados: creados.map(p => ({ sku: p.sku, nombre: p.nombre, plataforma: p.plataforma })),
      pendientesGomarket,
      altasPendientes: nuevas.map(a => ({ sku: a.sku, nombre: a.nombre, plataforma: a.plataforma, tipo: a.tipo })),
      costos,
      borradores,
      avisos,
    }
  } catch (err) {
    console.error('[compras-import] confirmar:', err instanceof Error ? err.message : 'error')
    return { error: ERROR_A_MEDIAS }
  }
}

// ---------------------------------------------------------------------------
// Historial de importaciones y altas pendientes (lectura)
// ---------------------------------------------------------------------------

export interface ImportacionHistorial {
  id: string
  created_at: string
  aplicada_at: string | null
  usuario: string | null
  archivo_nombre: string | null
  estado: string
  moneda: string | null
  tipo_cambio: number | null
  contadores: Record<string, number>
}

export async function getHistorialImportaciones(proveedorId: string): Promise<{ importaciones: ImportacionHistorial[] } | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  if (!esUuid(proveedorId)) return { error: 'Proveedor inválido' }
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('compras_importaciones')
    .select('id, created_at, aplicada_at, usuario, archivo_nombre, estado, moneda, tipo_cambio, contadores')
    .eq('proveedor_id', proveedorId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) {
    if (esTablaFaltante(error)) return { importaciones: [] }
    console.error('[compras-import] historial:', error.message)
    return { error: 'No se pudo leer el historial de importaciones' }
  }
  const filas = ((data ?? []) as ImportacionHistorial[]).map(i => ({ ...i, contadores: (i.contadores ?? {}) as Record<string, number> }))
  filas.sort((a, b) => b.created_at.localeCompare(a.created_at))
  return { importaciones: filas }
}

/** Altas pendientes o enviadas (todas las plataformas y proveedores), para la planilla "Descargar altas pendientes". */
export async function getAltasPendientes(): Promise<{ altas: AltaParaPlanilla[] } | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  const supabase = createAdminClient()
  const r = await leerTodo<AltaParaPlanilla & { producto_id: string | null }>((a, b) =>
    supabase
      .from('compras_altas')
      .select('plataforma, sku, color, ean, estado, created_at, datos, producto_id')
      .in('estado', ['pendiente', 'enviada'])
      .order('created_at')
      .range(a, b),
  )
  if (r.error) {
    if (esTablaFaltante(r.error)) return { altas: [] }
    console.error('[compras-import] altas pendientes:', r.error.message ?? 'error')
    return { error: 'No se pudieron leer las altas pendientes' }
  }
  // GoMarket: la línea lista para el endpoint de altas. El EAN cargado en el
  // producto (pantalla Modelos) gana, igual que en el informe de compra; si no
  // se puede leer, se sigue con el del alta o el provisorio.
  const idsGm = [...new Set(r.data.filter(a => a.plataforma === 'gomarket' && a.producto_id).map(a => a.producto_id as string))]
  const eanDe = new Map<string, string | null>()
  for (let i = 0; i < idsGm.length; i += 200) {
    const p = await supabase.from('compras_productos').select('id, ean').in('id', idsGm.slice(i, i + 200))
    if (p.error) { console.error('[compras-import] EAN de productos con alta:', p.error.message ?? 'error'); break }
    for (const x of (p.data ?? []) as { id: string; ean: string | null }[]) eanDe.set(x.id, x.ean)
  }
  return {
    altas: r.data.map(({ producto_id, ...a }) => {
      const datos = (a.datos ?? {}) as Record<string, unknown>
      if (a.plataforma !== 'gomarket') return { ...a, datos }
      const e = prepararAltaGomarket({ sku: a.sku, ean: a.ean, color: a.color, datos }, producto_id ? eanDe.get(producto_id) ?? null : null)
      return { ...a, datos, envio: { marca: e.marca, ean: e.ean, eanProvisorio: e.eanProvisorio, llevaSerie: e.llevaSerie, faltantes: e.faltantes } }
    }),
  }
}

// ---------------------------------------------------------------------------
// Correcciones de clasificación (paso 2a, 5.5)
// ---------------------------------------------------------------------------

/**
 * Guarda reglas sin pisar quién las creó: primero da de alta las que no
 * existen (con creada_por; las existentes no se tocan) y después actualiza
 * el destino de cada una por su clave única, sin creada_por.
 */
async function guardarReglas(supabase: Admin, reglas: FilaRegla[]): Promise<ErrorDb> {
  const alta = await supabase.from('compras_clasif_reglas').upsert(reglas, { onConflict: 'tipo,alcance,valor', ignoreDuplicates: true })
  if (alta.error) return alta.error
  for (const r of reglas) {
    const { error } = await supabase
      .from('compras_clasif_reglas')
      .update({ plataforma: r.plataforma, grupo: r.grupo, categoria: r.categoria, updated_at: r.updated_at })
      .eq('tipo', r.tipo)
      .eq('alcance', r.alcance)
      .eq('valor', r.valor)
    if (error) return error
  }
  return null
}

const ERROR_TABLAS_CLASIF = 'No se pudo guardar: faltan crear las tablas de importación en la base.'

/**
 * Corrección hecha en la vista previa: guarda la regla exacta (proveedor +
 * clave de la fila; la próxima lista la clasifica con 100), la regla por
 * patrón si se pidió y una fila de historial. Valida contra las categorías
 * reales de GoMarket. No toca compras_productos ni compras_precios.
 */
export async function guardarCorreccionClasificacion(input: unknown): Promise<{ ok: true } | { error: string }> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return { error: sinPermiso }
  const categorias = (await leerCategoriasGomarket()) ?? []
  const v = validarCorreccion(input, categorias)
  if (!v.ok) return { error: v.error }
  const supabase = createAdminClient()

  const { data: prov, error: errProv } = await supabase.from('compras_proveedores').select('id').eq('id', v.valor.proveedorId).maybeSingle()
  if (errProv || !prov) return { error: 'El proveedor no existe' }

  // El historial lleva el producto solo si existe (si no, va vacío)
  let productoId: string | null = null
  if (v.valor.productoId) {
    const { data: prod } = await supabase.from('compras_productos').select('id').eq('id', v.valor.productoId).maybeSingle()
    productoId = prod && (prod as { id?: string }).id === v.valor.productoId ? v.valor.productoId : null
  }

  const usuario = await usuarioActual()
  const { reglas, historial } = filasDeCorreccion({ ...v.valor, productoId }, usuario, new Date().toISOString(), categorias)
  const error = await guardarReglas(supabase, reglas)
  if (error) {
    if (esTablaFaltante(error)) return { error: ERROR_TABLAS_CLASIF }
    console.error('[compras-import] guardar corrección:', error.message)
    return { error: 'No se pudo guardar la corrección' }
  }
  // La regla ya quedó guardada: si falla el historial se avisa en el log, no se pierde la corrección
  const { error: errHist } = await supabase.from('compras_categoria_historial').insert(historial)
  if (errHist) console.error('[compras-import] historial de categoría:', errHist.message)
  return { ok: true }
}

/** "¿Todo lo que <proveedor> llama '<categoría>' es '<destino>'?" → regla por categoría del proveedor. */
export async function crearReglaCategoriaProveedor(input: unknown): Promise<{ ok: true } | { error: string }> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return { error: sinPermiso }
  const categorias = (await leerCategoriasGomarket()) ?? []
  const v = validarReglaCategoria(input, categorias)
  if (!v.ok) return { error: v.error }
  const supabase = createAdminClient()

  const { data: prov, error: errProv } = await supabase.from('compras_proveedores').select('id').eq('id', v.valor.proveedorId).maybeSingle()
  if (errProv || !prov) return { error: 'El proveedor no existe' }

  const fila = filaReglaCategoria(v.valor, await usuarioActual(), new Date().toISOString())
  const error = await guardarReglas(supabase, [fila])
  if (error) {
    if (esTablaFaltante(error)) return { error: ERROR_TABLAS_CLASIF }
    console.error('[compras-import] guardar regla:', error.message)
    return { error: 'No se pudo guardar la regla' }
  }
  return { ok: true }
}
