// Tipos de fila de las tablas nuevas de "Importar lista de proveedor"
// (supabase/migrations/20261212_compras_importar_lista.sql). Solo tipos.
// Los uuid y timestamps llegan como string desde supabase-js.

export type Plataforma = 'gocelular' | 'gomarket'
export type Moneda = 'ARS' | 'USD'

export interface ImportPerfilRow {
  id: string
  proveedor_id: string
  nombre: string | null
  firma_encabezados: string
  hoja: string | null
  fila_encabezado: number | null
  columnas: Record<string, unknown>
  moneda: Moneda
  incluye_iva: boolean
  alicuota_iva: number
  formato_numero: 'coma' | 'punto' | null
  plataforma_default: Plataforma | null
  plazo_default: string | null
  created_at: string
  updated_at: string
}

export type ImportacionEstado = 'previsualizada' | 'aplicada' | 'anulada'

export interface ImportacionRow {
  id: string
  proveedor_id: string
  perfil_id: string | null
  usuario: string | null
  archivo_nombre: string | null
  archivo_huella: string | null
  moneda: string | null
  tipo_cambio: number | null
  estado: ImportacionEstado
  contadores: Record<string, number>
  aplicada_at: string | null
  created_at: string
}

export interface ImportacionFilaRow {
  id: string
  importacion_id: string
  proveedor_id: string
  fila_numero: number
  codigo: string | null
  clave_comparacion: string | null
  descripcion: string | null
  fila_original: Record<string, unknown> | null
  precio_original: number | null
  moneda: string | null
  incluye_iva: boolean | null
  alicuota_iva: number | null
  cotizacion: number | null
  costo_pesos: number | null
  resultado: string | null
  motivo: string | null
  categoria_proveedor: string | null
  clasificacion: Record<string, unknown> | null
  producto_id: string | null
  created_at: string
}

/**
 * Fila de la "lista anterior" de un proveedor (5.3): filas de
 * compras_importacion_filas de importaciones con estado 'aplicada' de ESE
 * proveedor, más la fecha de aplicación de su importación (para quedarse con
 * la más reciente por clave). precio_original = el número leído de la lista,
 * antes de quitar IVA; incluye_iva/alicuota_iva = cómo se leyó.
 */
export type FilaAnterior = Pick<
  ImportacionFilaRow,
  | 'clave_comparacion'
  | 'producto_id'
  | 'precio_original'
  | 'moneda'
  | 'incluye_iva'
  | 'alicuota_iva'
  | 'cotizacion'
  | 'costo_pesos'
> & {
  aplicada_at: string
  /**
   * La importación de esta fila escribió costos (paso 3b: tiene los contadores
   * de costos). false = se aplicó con el flag apagado: su costo en pesos nunca
   * llegó a compras_precios, así que no sirve de base para decidir si un costo
   * se escribe (transición, revisión I1). undefined = no se sabe (se trata como sí).
   */
  aplico_costos?: boolean
}

export interface EquivalenciaRow {
  id: string
  proveedor_id: string
  clave_proveedor: string
  producto_id: string
  sku_color: string | null
  created_at: string
}

export interface ProductoExtraRow {
  producto_id: string
  grupo: 'Celulares' | 'Addons' | null
  categoria_gomarket_id: string | null
  confianza: number | null
  origen: string | null
  clave_modelo: string | null
  created_at: string
  updated_at: string
}

export type ClasifReglaTipo = 'exacta' | 'categoria_proveedor' | 'patron'

export interface ClasifReglaRow {
  id: string
  tipo: ClasifReglaTipo
  alcance: string
  valor: string
  plataforma: Plataforma | null
  grupo: string | null
  categoria: string | null
  usos: number
  creada_por: string | null
  created_at: string
  updated_at: string
}

export type AltaEstado = 'pendiente' | 'enviada' | 'confirmada'

export interface AltaRow {
  id: string
  plataforma: Plataforma
  sku: string
  importacion_id: string | null
  producto_id: string | null
  color: string | null
  ean: string | null
  datos: Record<string, unknown>
  estado: AltaEstado
  lote: string | null
  lote_n: number | null
  payload_hash: string | null
  respuesta: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export interface PrecioHistorialRow {
  id: string
  producto_id: string | null
  proveedor_id: string
  costo_anterior: number | null
  costo_nuevo: number
  porcentaje: number | null
  importacion_id: string | null
  origen: string
  usuario: string | null
  created_at: string
}

export interface CategoriaHistorialRow {
  id: string
  producto_id: string | null
  valor_anterior: string | null
  valor_nuevo: string | null
  origen: string
  confianza: number | null
  usuario: string | null
  created_at: string
}

export type NotaEstado = 'abierta' | 'cerrada' | 'enviada' | 'recibida' | 'anulada'

export interface NotaRow {
  id: string
  numero: number
  proveedor_id: string
  plataforma: Plataforma
  estado: NotaEstado
  destino: string
  pedido_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface NotaItemRow {
  id: string
  nota_id: string
  clave_item: string
  producto_id: string | null
  alta_id: string | null
  importacion_id: string | null
  fila_numero: number | null
  codigo: string | null
  nombre: string | null
  color: string | null
  cantidad: number
  precio: number | null
  created_at: string
  updated_at: string
}

export interface NotaEventoRow {
  id: string
  nota_id: string
  tipo: string
  detalle: Record<string, unknown>
  usuario: string | null
  created_at: string
}
