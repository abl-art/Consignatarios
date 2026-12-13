// Compras > Importar lista: lógica pura de la pantalla (corre en el navegador).
// Solo importa tipos de vista-previa (que es de servidor) y lectura.ts (isomorfo).

import { detectarFilaEncabezado, elegirHoja, firmaEncabezados, type MapeoColumnas } from './lectura'
import type { EstadoFila, FilaVistaPrevia } from './vista-previa'
import {
  coincidePatron,
  normalizarCategoriaProveedor,
  resultadoDeRegla,
  type CategoriaGomarket,
  type ClasificacionFila,
  type DestinoCorreccion,
  type OpcionClasificacion,
} from './clasificacion'

import { MAX_CANTIDAD, type DecisionFila, type PlanConfirmacion, type PlanFila } from './confirmacion'
import type { ResumenCostos } from './costos'
// Solo tipos: borrador-gestor es de servidor
import type { BorradorTocado, ResultadoBorradores } from './borrador-gestor'

/** Hasta 500 filas se muestran todas; por encima, de a páginas (5.10). */
export const FILAS_POR_PAGINA = 500

export type FiltroEstado = EstadoFila | null

function plano(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * Filtra por estado (contador elegido) y por texto: busca en descripción,
 * código, código provisorio, marca, color, categoría del proveedor y en el
 * nombre del producto cruzado o sugerido. Todas las palabras tienen que estar.
 */
export function filtrarFilas(
  filas: FilaVistaPrevia[],
  estado: FiltroEstado,
  busqueda: string,
  nombreProducto: (id: string) => string | null = () => null,
): FilaVistaPrevia[] {
  const palabras = plano(busqueda).split(/\s+/).filter(Boolean)
  return filas.filter(f => {
    if (estado && f.estado !== estado) return false
    if (palabras.length === 0) return true
    const id = f.cruce.productoId ?? f.cruce.sugeridoId
    const texto = plano(
      [f.descripcion, f.codigo, f.codigoProvisorio, f.marca, f.color, f.categoriaProveedor, f.ean, id ? nombreProducto(id) : null]
        .filter(Boolean)
        .join(' '),
    )
    return palabras.every(p => texto.includes(p))
  })
}

export function paginar<T>(items: T[], pagina: number, porPagina = FILAS_POR_PAGINA): { items: T[]; pagina: number; paginas: number } {
  const paginas = Math.max(1, Math.ceil(items.length / porPagina))
  const p = Math.min(Math.max(1, Math.floor(pagina) || 1), paginas)
  return { items: items.slice((p - 1) * porPagina, p * porPagina), pagina: p, paginas }
}

/** 1234567.5 → "1.234.567,50"; sin decimales si es entero */
export function numeroAr(n: number, decimales = 2): string {
  const fijo = Math.abs(n).toFixed(decimales)
  const [ent, dec] = fijo.split('.')
  const conMiles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const signo = n < 0 ? '-' : ''
  return dec && !/^0+$/.test(dec) ? `${signo}${conMiles},${dec}` : `${signo}${conMiles}`
}

export function precioAr(n: number | null, moneda: 'ARS' | 'USD'): string {
  if (n === null || n === undefined) return '—'
  return `${moneda === 'USD' ? 'USD ' : '$ '}${numeroAr(n)}`
}

/** +0,73% / -5% */
export function porcentajeAr(pct: number): string {
  return `${pct > 0 ? '+' : ''}${numeroAr(pct)}%`
}

/**
 * Formato de número mirando los precios de muestra que vinieron como texto:
 * "1.234,56" → coma; "1,234.56" → punto. Sin señal clara (solo números de
 * Excel, enteros, "1,250" que puede ser 1,25 o 1.250, o empate) → null: el
 * usuario tiene que elegir antes de ver la vista previa. Las celdas numéricas
 * de Excel no dependen del formato.
 */
export function detectarFormatoNumero(muestras: unknown[]): 'coma' | 'punto' | null {
  let coma = 0
  let punto = 0
  for (const m of muestras) {
    if (typeof m !== 'string') continue
    const s = m.replace(/[^\d.,]/g, '')
    if (/,\d{1,2}$/.test(s) || /\.\d{3},/.test(s)) coma++
    else if (/\.\d{1,2}$/.test(s) || /,\d{3}\./.test(s)) punto++
  }
  if (punto > coma) return 'punto'
  if (coma > punto) return 'coma'
  return null
}

/** Igual a experimental.serverActions.bodySizeLimit de next.config.mjs (5 MB). */
export const LIMITE_CUERPO_VISTA_PREVIA = 5 * 1024 * 1024
/** Margen para la codificación de la server action sobre el JSON */
const MARGEN_CUERPO = 0.9

/**
 * Las filas viajan en una sola llamada: si el cuerpo pasa el límite de la
 * server action, Next corta con un error genérico. Llamar antes de enviar.
 */
export function errorTamanoVistaPrevia(cuerpo: unknown): string | null {
  const bytes = new TextEncoder().encode(JSON.stringify(cuerpo)).length
  if (bytes <= LIMITE_CUERPO_VISTA_PREVIA * MARGEN_CUERPO) return null
  const mb = (n: number) => numeroAr(n / (1024 * 1024), 1)
  return `La lista es demasiado grande para la vista previa: pesa ${mb(bytes)} MB y el máximo es ${mb(LIMITE_CUERPO_VISTA_PREVIA * MARGEN_CUERPO)} MB. Dividila en partes.`
}

export interface PerfilGuardado {
  id: string
  firma_encabezados: string
  hoja: string | null
  fila_encabezado: number | null
  columnas: MapeoColumnas
}

export interface DeteccionHoja {
  hoja: string
  filaEncabezado: number
  firma: string
  /** Perfil del proveedor con la misma firma (se aplica solo) */
  perfil: PerfilGuardado | null
}

/**
 * Qué hoja y fila de encabezado usar. Primero, un perfil guardado cuya hoja y
 * fila de encabezado den la misma firma (la firma tiene que coincidir: nunca
 * se aplica un perfil viejo a ciegas). Si no, la hoja propuesta (la de más
 * filas con precio) y su encabezado detectado, y un perfil con esa firma si hay.
 */
export function detectarHojaYPerfil(
  hojas: { nombre: string; matriz: unknown[][] }[],
  perfiles: PerfilGuardado[],
): DeteccionHoja | null {
  if (hojas.length === 0) return null
  for (const p of perfiles) {
    if (p.fila_encabezado === null) continue
    const candidatas = p.hoja ? hojas.filter(h => h.nombre === p.hoja) : hojas
    for (const h of candidatas) {
      const enc = h.matriz[p.fila_encabezado]
      if (enc && firmaEncabezados(enc) === p.firma_encabezados) {
        return { hoja: h.nombre, filaEncabezado: p.fila_encabezado, firma: p.firma_encabezados, perfil: p }
      }
    }
  }
  const nombre = elegirHoja(hojas) ?? hojas[0].nombre
  const hoja = hojas.find(h => h.nombre === nombre) ?? hojas[0]
  const filaEncabezado = detectarFilaEncabezado(hoja.matriz) ?? 0
  const firma = firmaEncabezados(hoja.matriz[filaEncabezado] ?? [])
  return { hoja: hoja.nombre, filaEncabezado, firma, perfil: perfiles.find(p => p.firma_encabezados === firma) ?? null }
}

/** Asigna un campo a una columna; si el campo ya estaba en otra, se la saca (cada campo, una vez). */
export function asignarCampo(mapeo: MapeoColumnas, columna: number, campo: keyof MapeoColumnas | ''): MapeoColumnas {
  const nuevo: MapeoColumnas = {}
  for (const [k, v] of Object.entries(mapeo) as [keyof MapeoColumnas, number][]) {
    if (v === columna) continue
    if (campo && k === campo) continue
    nuevo[k] = v
  }
  if (campo) nuevo[campo] = columna
  return nuevo
}

// ---------------------------------------------------------------------------
// Clasificación (paso 2a)
// ---------------------------------------------------------------------------

/** Amarilla o roja: la que hay que mirar (filtro "Para revisar", 5.5) */
export function esParaRevisar(f: FilaVistaPrevia): boolean {
  return f.clasificacion !== null && f.clasificacion.semaforo !== 'verde'
}

export function filtrarParaRevisar(filas: FilaVistaPrevia[], soloRevisar: boolean): FilaVistaPrevia[] {
  return soloRevisar ? filas.filter(esParaRevisar) : filas
}

/** La clasificación que queda al guardar una corrección exacta (igual a la capa 1 de la próxima vista previa) */
export function clasificacionCorregida(d: DestinoCorreccion, categorias: CategoriaGomarket[]): ClasificacionFila {
  const categoria = d.categoriaId ? categorias.find(c => c.id === d.categoriaId)?.name ?? null : null
  return {
    plataforma: d.plataforma,
    grupo: d.plataforma === 'gocelular' ? d.grupo : null,
    categoria: d.plataforma === 'gomarket' ? categoria : null,
    categoriaId: d.plataforma === 'gomarket' ? d.categoriaId : null,
    confianza: 100,
    semaforo: 'verde',
    origen: 'correccion',
    capa: 1,
    opciones: [],
    motivo: 'Corregida por vos (guardada para la próxima lista de este proveedor)',
  }
}

/** Aplica sobre la vista las clasificaciones cambiadas en esta pantalla (fila → clasificación). No modifica las originales. */
export function aplicarClasificaciones(filas: FilaVistaPrevia[], cambios: Record<number, ClasificacionFila>): FilaVistaPrevia[] {
  return filas.map(f => (cambios[f.fila] ? { ...f, clasificacion: cambios[f.fila] } : f))
}

/**
 * Una regla recién creada (patrón o categoría del proveedor) aplicada en la
 * pantalla, con la misma lógica de la capa 3: no toca las filas que resolvió
 * una corrección o el catálogo (capas 1 y 2), un patrón no pisa una regla por
 * categoría del proveedor, y un accesorio no sale en verde fuera de
 * GoCelular / Addons. Devuelve solo las filas que cambian.
 */
export function filasPorRegla(
  filas: FilaVistaPrevia[],
  regla: { tipo: 'patron' | 'categoria_proveedor'; valor: string; destino: DestinoCorreccion },
  categorias: CategoriaGomarket[],
): Record<number, ClasificacionFila> {
  const d = regla.destino
  let opcion: OpcionClasificacion
  if (d.plataforma === 'gomarket') {
    const cat = categorias.find(c => c.id === d.categoriaId)
    if (!cat) return {}
    opcion = { plataforma: 'gomarket', grupo: null, categoriaId: cat.id, categoria: cat.name }
  } else {
    if (!d.grupo) return {}
    opcion = { plataforma: 'gocelular', grupo: d.grupo, categoriaId: null, categoria: null }
  }
  const out: Record<number, ClasificacionFila> = {}
  for (const f of filas) {
    const c = f.clasificacion
    if (!c || c.capa === 1 || c.capa === 2) continue
    if (regla.tipo === 'patron' && c.origen === 'regla_categoria_proveedor') continue
    const toca = regla.tipo === 'patron'
      ? coincidePatron(f.descripcion, regla.valor)
      : normalizarCategoriaProveedor(f.categoriaProveedor) === regla.valor
    if (!toca) continue
    const motivo = regla.tipo === 'patron' ? `Regla: todo lo que contiene «${regla.valor}»` : `Regla: lo que este proveedor llama «${f.categoriaProveedor?.trim()}»`
    out[f.fila] = resultadoDeRegla(f, regla.tipo, opcion, motivo)
  }
  return out
}

// ---------------------------------------------------------------------------
// Confirmar (paso 3a)
// ---------------------------------------------------------------------------

/** Lo que el usuario cargó en una fila, tal como está en la pantalla */
export interface DecisionUI {
  cantidad: string
  tildada: boolean
  cruce: 'confirmar' | 'rechazar' | null
  /** El sugerido que se vio al decir sí/no (lo verifica el servidor) */
  sugeridoId: string | null
  sku: string | null
  nombre: string | null
  categoria: string | null
  /** Paso 3b: «Aplicar igual este costo» (fila frenada por el ±30%) */
  aplicarIgual?: boolean
}

/** "" = sin cargar; entero >= 0 (acepta "1.200"); cualquier otra cosa es inválida. */
export function leerCantidad(s: string): number | null | 'invalida' {
  const t = s.trim()
  if (!t) return null
  if (!/^\d{1,3}(\.\d{3})+$|^\d+$/.test(t)) return 'invalida'
  const n = Number(t.replace(/\./g, ''))
  return Number.isSafeInteger(n) && n <= MAX_CANTIDAD ? n : 'invalida'
}

/** Decisiones que viajan al servidor: solo las filas con algo decidido. */
export function decisionesDeUI(ui: Record<number, DecisionUI>): { decisiones: DecisionFila[]; errores: string[] } {
  const decisiones: DecisionFila[] = []
  const errores: string[] = []
  for (const [k, d] of Object.entries(ui).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const fila = Number(k)
    const c = leerCantidad(d.cantidad)
    if (c === 'invalida') {
      errores.push(`Fila ${fila}: la cantidad tiene que ser un número entero, sin decimales.`)
      continue
    }
    if (!c && !d.tildada && !d.cruce && d.sku === null && d.nombre === null && d.categoria === null && !d.aplicarIgual) continue
    decisiones.push({
      fila, cantidad: c, tildada: d.tildada, cruce: d.cruce, sugeridoId: d.cruce ? d.sugeridoId : null, sku: d.sku, nombre: d.nombre, categoria: d.categoria,
      ...(d.aplicarIgual ? { aplicarIgual: true } : {}),
    })
  }
  return { decisiones, errores }
}

/** Los bloqueos "Fila N: …" se muestran en su fila; el resto, arriba del botón. */
export function bloqueosDeFila(bloqueos: string[]): { porFila: Map<number, string[]>; generales: string[] } {
  const porFila = new Map<number, string[]>()
  const generales: string[] = []
  for (const b of bloqueos) {
    const m = /^Fila (\d+): (.*)$/.exec(b)
    if (!m) { generales.push(b); continue }
    const n = Number(m[1])
    porFila.set(n, [...(porFila.get(n) ?? []), m[2]])
  }
  return { porFila, generales }
}

const listaNumeros = (ns: number[]) => (ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}`)
const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-AR')} ${n === 1 ? uno : varios}`

/**
 * "Vas a: …" (4.3). Sin `costos` (flag apagado): los costos no cambian. Con
 * las `filas` del plan, agrega la línea de la nota de pedido (paso 5a).
 */
export function lineasResumen(plan: Pick<PlanConfirmacion, 'resumen'> & { filas?: Pick<PlanFila, 'elegida' | 'cantidad'>[] }, costos?: ResumenCostos | null): string[] {
  const r = plan.resumen
  const out: string[] = []
  out.push(
    r.filas === 1
      ? 'Registrar la fila de la lista: la próxima lista de este proveedor se compara contra esta.'
      : `Registrar las ${r.filas.toLocaleString('es-AR')} filas de la lista: la próxima lista de este proveedor se compara contra esta.`,
  )
  const gm = r.productosGomarket
  const gc = r.productosNuevos - gm
  if (gc) out.push(`Dar de alta ${plural(gc, 'producto nuevo', 'productos nuevos')} en el catálogo (GoCelular).`)
  // Cambio del 12/12/2026 (Emiliano): GoMarket se crea en 360 y queda pendiente allá (aviso, no freno)
  if (gm) {
    out.push(
      gm === 1
        ? 'Dar de alta 1 producto de GoMarket en 360 para poder pedirlo: queda pendiente de crear en GoMarket.'
        : `Dar de alta ${plural(gm, 'producto', 'productos')} de GoMarket en 360 para poder pedirlos: quedan pendientes de crear en GoMarket.`,
    )
  }
  if (r.altasPendientes) {
    out.push(
      `Dejar ${plural(r.altasPendientes, 'alta pendiente', 'altas pendientes')} de Kits de Seguridad: se crean en el catálogo cuando existan en GoCelular` +
        (r.altasYaPendientes ? ` (${plural(r.altasYaPendientes, 'ya estaba pendiente', 'ya estaban pendientes')}).` : '.'),
    )
  } else if (r.altasYaPendientes) {
    out.push(`${plural(r.altasYaPendientes, 'alta ya estaba pendiente', 'altas ya estaban pendientes')}: no se vuelven a crear.`)
  }
  if (r.equivalencias) out.push(`Guardar ${plural(r.equivalencias, 'cruce confirmado', 'cruces confirmados')}: la próxima lista los cruza sola.`)
  if (r.elegidas) {
    out.push(
      `${plural(r.elegidas, 'fila elegida', 'filas elegidas')} (${plural(r.unidades, 'unidad', 'unidades')})` +
        (r.existentes ? `; ${plural(r.existentes, 'ya estaba', 'ya estaban')} en el catálogo` : '') +
        '.',
    )
  }
  const nota = plan.filas ? lineaNotaResumen(plan.filas) : null
  if (nota) out.push(nota)
  if (r.noElegidas) out.push(`${plural(r.noElegidas, 'fila no se compra', 'filas no se compran')}: solo quedan registradas como lista del proveedor.`)
  if (costos) out.push(...lineasCostos(costos, 'antes'))
  else out.push('Los costos no cambian en este paso.')
  return out
}

// ---------------------------------------------------------------------------
// Costos (paso 3b, flag COMPRAS_IMPORT_APLICAR_COSTOS)
// ---------------------------------------------------------------------------

/** Cuántos costos se actualizan, cuáles se saltean y por qué; 'antes' = «Vas a:», 'despues' = resultado. */
export function lineasCostos(r: ResumenCostos, cuando: 'antes' | 'despues'): string[] {
  const antes = cuando === 'antes'
  const s = r.salteados
  const out: string[] = []
  if (r.actualizados) {
    const extra = [
      r.nuevos ? `${plural(r.nuevos, 'es el primer costo de un producto nuevo', 'son el primer costo de un producto nuevo')}` : null,
      r.porCotizacion ? `${r.porCotizacion.toLocaleString('es-AR')} solo por la nueva cotización` : null,
    ].filter(Boolean)
    const base = `${antes ? 'Actualizar' : 'Se actualizaron'} ${plural(r.actualizados, 'costo de modelo', 'costos de modelo')} en Modelos y Precios, con su historial`
    const pvp = r.actualizados === 1 ? 'ese modelo' : 'esos modelos'
    out.push(
      `${base}${extra.length ? ` (${extra.join('; ')})` : ''}.` +
        (antes ? ` Puede cambiar el PVP sugerido de ${pvp} en la Lista de Precios; no se publica nada en la tienda.` : ''),
    )
  } else {
    out.push(antes ? 'No cambia ningún costo.' : 'No cambió ningún costo.')
  }
  // [Cambio del 12/12/2026 a pedido de Emiliano] El bono no frena el costo: solo se avisa
  if (r.conBono) {
    out.push(
      r.conBono === 1
        ? '1 modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.'
        : `${r.conBono.toLocaleString('es-AR')} modelos tienen bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.`,
    )
  }
  if (r.bonosSinVerificar && r.actualizados) {
    out.push('No se pudieron leer las campañas de bono: no se pudo verificar qué modelos tienen bono. Si alguno tiene, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.')
  }
  // Revisión C1/I3: freno de ±30% y «Aplicar igual»
  if (r.forzados.length) {
    const detalle = r.forzados
      .map(x => `${x.filas.length === 1 ? 'fila' : 'filas'} ${listaNumeros(x.filas)}${x.porcentaje === null ? '' : ` (${porcentajeAr(x.porcentaje)})`}`)
      .join('; ')
    out.push(`${antes ? 'Aplicar igual' : 'Se aplicaron igual'} ${plural(r.forzados.length, 'costo frenado', 'costos frenados')} por el ±30% porque ${r.forzados.length === 1 ? 'lo' : 'los'} tildaste: ${detalle}.`)
  }
  if (s.freno) {
    out.push(
      `${plural(s.freno, 'costo frenado', 'costos frenados')} por el ±30% no se ${antes ? (s.freno === 1 ? 'aplica' : 'aplican') : (s.freno === 1 ? 'aplicó' : 'aplicaron')}: revisá la moneda o el costo actual, o tildá «Aplicar igual este costo».`,
    )
  }
  const verbo = (n: number) => (antes ? (n === 1 ? 'actualiza' : 'actualizan') : (n === 1 ? 'actualizó' : 'actualizaron'))
  const escribe = (n: number) => (antes ? (n === 1 ? 'escribe' : 'escriben') : (n === 1 ? 'escribió' : 'escribieron'))
  if (s.error) out.push(`${plural(s.error, 'fila con error', 'filas con error')} no ${verbo(s.error)} su costo.`)
  if (s.sin_cruce) out.push(`${plural(s.sin_cruce, 'fila sin cruzar', 'filas sin cruzar')} con el catálogo no ${escribe(s.sin_cruce)} costo.`)
  if (s.kit) {
    out.push(
      s.kit === 1
        ? `1 Kit de Seguridad no ${escribe(1)} costo: se escribe cuando exista en GoCelular.`
        : `${plural(s.kit, 'Kit de Seguridad', 'Kits de Seguridad')} no ${escribe(s.kit)} costo: se escribe cuando existan en GoCelular.`,
    )
  }
  if (s.cruce_confirmado) {
    out.push(
      `${plural(s.cruce_confirmado, 'fila con un cruce que', 'filas con un cruce que')} ${antes ? 'confirmás ahora' : 'confirmaste'} no ${verbo(s.cruce_confirmado)} su costo en esta importación: revisalo en Modelos y Precios.`,
    )
  }
  return out
}

// ---------------------------------------------------------------------------
// Nota de pedido (paso 5a)
// ---------------------------------------------------------------------------

const NOMBRE_PLATAFORMA: Record<BorradorTocado['plataforma'], string> = { gocelular: 'GoCelular', gomarket: 'GoMarket' }

/** "GoCelular" / "GoMarket" */
export function nombrePlataformaNota(p: BorradorTocado['plataforma']): string {
  return NOMBRE_PLATAFORMA[p] ?? p
}

/**
 * Línea de «Vas a:» para la nota de pedido: una fila con cantidad > 0 = un
 * ítem (una tildada sin cantidad no va). null si ninguna tiene cantidad.
 */
export function lineaNotaResumen(filas: Pick<PlanFila, 'elegida' | 'cantidad'>[]): string | null {
  const con = filas.filter(f => f.elegida && (f.cantidad ?? 0) > 0)
  if (!con.length) return null
  const unidades = con.reduce((s, f) => s + (f.cantidad ?? 0), 0)
  return `Dejar ${plural(con.length, 'ítem', 'ítems')} (${plural(unidades, 'unidad', 'unidades')}) en una nota de pedido en borrador del Gestor.`
}

/** Resultado de Confirmar, por borrador: "Se creó en el Gestor la nota en borrador NP-… de GoMarket: 4 productos (190 u.)." */
export function lineaBorrador(b: Pick<BorradorTocado, 'pedidoId' | 'plataforma' | 'items' | 'unidades' | 'accion'>): string | null {
  if (b.accion === 'eliminado') return null
  const que = `${plural(b.items, 'producto', 'productos')} (${b.unidades.toLocaleString('es-AR')} u.)`
  const nota = `la nota en borrador ${b.pedidoId} de ${nombrePlataformaNota(b.plataforma)}`
  if (b.accion === 'creado') return `Se creó en el Gestor ${nota}: ${que}.`
  if (b.accion === 'reemplazado') return `Se actualizó en el Gestor ${nota}: ${que}.`
  return `Ya estaba al día en el Gestor ${nota}: ${que}.`
}

/** Todas las líneas de los borradores (ResultadoConfirmacion.borradores); [] si no hay. Los avisos vienen en ResultadoConfirmacion.avisos. */
export function lineasBorradores(r: ResultadoBorradores | null | undefined): string[] {
  return r ? r.borradores.map(lineaBorrador).filter((l): l is string => l !== null) : []
}
