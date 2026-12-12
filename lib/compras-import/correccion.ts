// Compras > Importar lista: correcciones de clasificación hechas en la vista
// previa (diseño 5.5, "Cómo aprende"). Funciones puras: validan el input del
// navegador contra las categorías reales y arman las filas a escribir. La
// server action (guardarCorreccionClasificacion) solo consulta y escribe.
//
// Escriben SOLO tablas nuevas de clasificación:
//   compras_clasif_reglas       regla exacta (proveedor + clave) y, si se pide,
//                               regla por patrón o por categoría del proveedor
//   compras_categoria_historial auditoría de la corrección (antes → después)

import {
  etiquetaDestino,
  normalizarCategoriaProveedor,
  normalizarPatron,
  type CategoriaGomarket,
  type DestinoCorreccion,
  type Grupo,
} from './clasificacion'
import type { ClasifReglaRow, Plataforma } from './tipos'

type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** claveFila: código (o código|COLOR) o DESC:<descripción hasta 300> */
const MAX_CLAVE = 600

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function validarDestino(d: unknown, categorias: CategoriaGomarket[]): Resultado<DestinoCorreccion> {
  if (!esObjeto(d)) return { ok: false, error: 'Elegí la plataforma y la categoría' }
  if (d.plataforma === 'gocelular') {
    if (d.grupo !== 'Celulares' && d.grupo !== 'Addons') return { ok: false, error: 'Elegí Celulares o Addons' }
    return { ok: true, valor: { plataforma: 'gocelular', grupo: d.grupo, categoriaId: null } }
  }
  if (d.plataforma === 'gomarket') {
    if (categorias.length === 0) {
      return { ok: false, error: 'No se pudieron leer las categorías de GoMarket: probá de nuevo en un rato' }
    }
    if (typeof d.categoriaId !== 'string' || !categorias.some(c => c.id === d.categoriaId)) {
      return { ok: false, error: 'Elegí una categoría de GoMarket de la lista' }
    }
    return { ok: true, valor: { plataforma: 'gomarket', grupo: null, categoriaId: d.categoriaId } }
  }
  return { ok: false, error: 'Elegí GoCelular o GoMarket' }
}

export interface AnteriorCorreccion {
  plataforma: Plataforma | null
  grupo: Grupo | null
  categoriaId: string | null
  confianza: number | null
}

export interface CorreccionInput {
  proveedorId: string
  /** claveFila de la fila corregida */
  clave: string
  categoriaProveedor: string | null
  /** Producto cruzado (para el historial); null si la fila es nueva */
  productoId: string | null
  destino: DestinoCorreccion
  /** Clasificación automática que se corrige (solo para el historial) */
  anterior: AnteriorCorreccion | null
  /** "Aplicar a todo lo que contenga…" (normalizado), o null */
  patron: string | null
}

function validarAnterior(a: unknown): AnteriorCorreccion | null {
  if (!esObjeto(a)) return null
  const plataforma = a.plataforma === 'gocelular' || a.plataforma === 'gomarket' ? a.plataforma : null
  const grupo = a.grupo === 'Celulares' || a.grupo === 'Addons' ? a.grupo : null
  const categoriaId = typeof a.categoriaId === 'string' && a.categoriaId.length <= 100 ? a.categoriaId : null
  const confianza = typeof a.confianza === 'number' && Number.isInteger(a.confianza) && a.confianza >= 0 && a.confianza <= 100 ? a.confianza : null
  return { plataforma, grupo, categoriaId, confianza }
}

/** Valida la corrección contra las categorías reales de GoMarket. */
export function validarCorreccion(input: unknown, categorias: CategoriaGomarket[]): Resultado<CorreccionInput> {
  if (!esObjeto(input)) return { ok: false, error: 'Datos inválidos' }
  if (typeof input.proveedorId !== 'string' || !UUID.test(input.proveedorId)) return { ok: false, error: 'Proveedor inválido' }
  const clave = input.clave
  if (typeof clave !== 'string' || clave.trim() === '' || clave.length > MAX_CLAVE || /[\u0000-\u001f]/.test(clave)) {
    return { ok: false, error: 'Fila inválida' }
  }
  const pid = input.productoId
  if (pid !== null && pid !== undefined && (typeof pid !== 'string' || !UUID.test(pid))) return { ok: false, error: 'Producto inválido' }
  const cp = input.categoriaProveedor
  if (cp !== null && cp !== undefined && typeof cp !== 'string') return { ok: false, error: 'Categoría del proveedor inválida' }
  const destino = validarDestino(input.destino, categorias)
  if (!destino.ok) return destino
  let patron: string | null = null
  if (input.patron !== null && input.patron !== undefined) {
    patron = typeof input.patron === 'string' ? normalizarPatron(input.patron) : null
    if (!patron) return { ok: false, error: 'La palabra para la regla tiene que tener entre 3 y 40 letras' }
  }
  return {
    ok: true,
    valor: {
      proveedorId: input.proveedorId,
      clave,
      categoriaProveedor: typeof cp === 'string' ? cp.slice(0, 500) : null,
      productoId: typeof pid === 'string' ? pid : null,
      destino: destino.valor,
      anterior: validarAnterior(input.anterior),
      patron,
    },
  }
}

export type FilaRegla = Pick<ClasifReglaRow, 'tipo' | 'alcance' | 'valor' | 'plataforma' | 'grupo' | 'categoria' | 'creada_por' | 'updated_at'>

export interface FilaHistorialCategoria {
  producto_id: string | null
  valor_anterior: string | null
  valor_nuevo: string
  origen: 'manual'
  confianza: number | null
  usuario: string | null
}

function regla(tipo: FilaRegla['tipo'], alcance: string, valor: string, d: DestinoCorreccion, usuario: string | null, ahora: string): FilaRegla {
  return {
    tipo,
    alcance,
    valor,
    plataforma: d.plataforma,
    grupo: d.plataforma === 'gocelular' ? d.grupo : null,
    // GoMarket: el id de commerce_categories (la pantalla muestra el nombre)
    categoria: d.plataforma === 'gomarket' ? d.categoriaId : null,
    creada_por: usuario,
    updated_at: ahora,
  }
}

function etiqueta(d: { plataforma: Plataforma | null; grupo: Grupo | null; categoriaId: string | null }, categorias: CategoriaGomarket[]): string {
  const categoria = d.categoriaId ? categorias.find(c => c.id === d.categoriaId)?.name ?? d.categoriaId : null
  return etiquetaDestino({ plataforma: d.plataforma, grupo: d.grupo, categoria })
}

/** Filas a escribir: la regla exacta siempre (+ el patrón si se pidió) y una fila de historial. */
export function filasDeCorreccion(
  v: CorreccionInput,
  usuario: string | null,
  ahora: string,
  categorias: CategoriaGomarket[],
): { reglas: FilaRegla[]; historial: FilaHistorialCategoria } {
  const reglas = [regla('exacta', v.proveedorId, v.clave, v.destino, usuario, ahora)]
  if (v.patron) reglas.push(regla('patron', '', v.patron, v.destino, usuario, ahora))
  return {
    reglas,
    historial: {
      producto_id: v.productoId,
      valor_anterior: v.anterior ? etiqueta(v.anterior, categorias) : null,
      valor_nuevo: etiqueta(v.destino, categorias),
      origen: 'manual',
      confianza: v.anterior?.confianza ?? null,
      usuario,
    },
  }
}

export interface ReglaCategoriaInput {
  proveedorId: string
  /** Normalizada (valor de la regla) */
  categoriaProveedor: string
  destino: DestinoCorreccion
}

/** "¿Todo lo que <proveedor> llama 'Audio' es '…'?" */
export function validarReglaCategoria(input: unknown, categorias: CategoriaGomarket[]): Resultado<ReglaCategoriaInput> {
  if (!esObjeto(input)) return { ok: false, error: 'Datos inválidos' }
  if (typeof input.proveedorId !== 'string' || !UUID.test(input.proveedorId)) return { ok: false, error: 'Proveedor inválido' }
  const cp = typeof input.categoriaProveedor === 'string' && input.categoriaProveedor.length <= 500
    ? normalizarCategoriaProveedor(input.categoriaProveedor)
    : null
  if (!cp) return { ok: false, error: 'Falta la categoría del proveedor' }
  const destino = validarDestino(input.destino, categorias)
  if (!destino.ok) return destino
  return { ok: true, valor: { proveedorId: input.proveedorId, categoriaProveedor: cp, destino: destino.valor } }
}

export function filaReglaCategoria(v: ReglaCategoriaInput, usuario: string | null, ahora: string): FilaRegla {
  return regla('categoria_proveedor', v.proveedorId, v.categoriaProveedor, v.destino, usuario, ahora)
}
