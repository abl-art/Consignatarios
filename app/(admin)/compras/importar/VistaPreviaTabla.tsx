'use client'

import { useId, useMemo, useState } from 'react'
import {
  confirmarImportacion,
  crearReglaCategoriaProveedor,
  type ErrorConfirmacion,
  type ResultadoConfirmacion,
  type ResultadoPrevisualizar,
} from '@/lib/actions/compras-import'
import type { EstadoFila, FilaVistaPrevia } from '@/lib/compras-import/vista-previa'
import {
  aplicarClasificaciones,
  bloqueosDeFila,
  clasificacionCorregida,
  decisionesDeUI,
  errorTamanoVistaPrevia,
  esParaRevisar,
  filasPorRegla,
  filtrarFilas,
  filtrarParaRevisar,
  leerCantidad,
  numeroAr,
  paginar,
  porcentajeAr,
  precioAr,
  type DecisionUI,
  type FiltroEstado,
} from '@/lib/compras-import/pantalla'
import {
  CATEGORIAS_GOCELULAR,
  categoriaSugerida,
  esKitSeguridad,
  huellaVista,
  nombreSugerido,
  planConfirmacion,
  skuSugerido,
  type PlanFila,
} from '@/lib/compras-import/confirmacion'
import { filasAplicarIgual, planCostos } from '@/lib/compras-import/costos'
import PanelConfirmar from './PanelConfirmar'
import { desajustesDestino, type DatosDestino, type DestinoNota } from '@/lib/compras-import/destino-nota'
import {
  etiquetaDestino,
  propuestasReglaCategoria,
  type ClasificacionFila,
  type DestinoCorreccion,
  type PropuestaReglaCategoria,
} from '@/lib/compras-import/clasificacion'
import CeldaCategoria, { type CorreccionGuardada } from './CeldaCategoria'

const ESTADOS: { id: EstadoFila; label: string; activo: string; inactivo: string; pill: string }[] = [
  { id: 'nuevo', label: 'Nuevos', activo: 'bg-blue-600 text-white', inactivo: 'bg-blue-50 text-blue-700 hover:bg-blue-100', pill: 'bg-blue-100 text-blue-700' },
  { id: 'cambiado', label: 'Precio cambiado', activo: 'bg-amber-500 text-white', inactivo: 'bg-amber-50 text-amber-800 hover:bg-amber-100', pill: 'bg-amber-100 text-amber-800' },
  { id: 'sin_cambios', label: 'Sin cambios', activo: 'bg-gray-700 text-white', inactivo: 'bg-gray-100 text-gray-700 hover:bg-gray-200', pill: 'bg-gray-100 text-gray-600' },
  { id: 'error', label: 'Con error', activo: 'bg-red-600 text-white', inactivo: 'bg-red-50 text-red-700 hover:bg-red-100', pill: 'bg-red-100 text-red-700' },
]
const ETIQUETA: Record<EstadoFila, string> = { nuevo: 'Nuevo', cambiado: 'Precio cambiado', sin_cambios: 'Sin cambios', error: 'Con error' }

function fecha(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-')
  return `${Number(d)}/${Number(m)}`
}

function Candado() {
  return (
    <span className="inline-flex items-center text-violet-700" title="Este modelo tiene bono: al cambiar su costo, el precio de la tienda puede actualizarse solo cuando el bono arranque o venza.">
      <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
      </svg>
      <span className="sr-only">Modelo con bono</span>
    </span>
  )
}

function Variacion({ pct }: { pct: number | null }) {
  if (pct === null) return null
  const cls = pct > 0 ? 'text-red-600' : pct < 0 ? 'text-emerald-700' : 'text-gray-500'
  return <span className={`font-medium ${cls}`}>{porcentajeAr(pct)}</span>
}

const DECISION_VACIA: DecisionUI = { cantidad: '', tildada: false, cruce: null, sugeridoId: null, sku: null, nombre: null, categoria: null }

const botonCruce = (activo: boolean, si: boolean) =>
  `px-2 py-0.5 text-xs font-medium rounded border focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 ${
    activo ? (si ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-gray-700 border-gray-700 text-white') : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
  }`

function CeldaProducto({
  f,
  nombre,
  cruce,
  onCruce,
  soloLectura,
}: {
  f: FilaVistaPrevia
  nombre: (id: string) => string
  cruce: DecisionUI['cruce']
  onCruce: (v: DecisionUI['cruce']) => void
  soloLectura: boolean
}) {
  const c = f.cruce
  const detalle = [f.codigo ?? (f.codigoProvisorio ? `${f.codigoProvisorio} (provisorio)` : null), f.color, f.categoriaProveedor].filter(Boolean)
  return (
    <div className="min-w-[220px] max-w-md">
      <p className="font-medium text-gray-900 break-words">{f.descripcion || '(sin descripción)'}</p>
      {detalle.length > 0 && <p className="text-xs text-gray-500 break-words">{detalle.join(' · ')}</p>}
      {c.nivel === 'seguro' && c.productoId && (
        <p className="text-xs text-emerald-700 mt-0.5" title={c.motivo}>Se cruzó con {nombre(c.productoId)}</p>
      )}
      {(c.nivel === 'sugerido' || c.nivel === 'es_este') && (
        <>
          <p className="text-xs text-amber-800 bg-amber-50 rounded px-1.5 py-0.5 mt-1 inline-block">{c.motivo}</p>
          {c.sugeridoId && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5" role="group" aria-label={`¿La fila ${f.fila} es ${nombre(c.sugeridoId)}?`}>
              <button type="button" disabled={soloLectura} aria-pressed={cruce === 'confirmar'} onClick={() => onCruce(cruce === 'confirmar' ? null : 'confirmar')} className={botonCruce(cruce === 'confirmar', true)}>
                Sí, es este
              </button>
              <button type="button" disabled={soloLectura} aria-pressed={cruce === 'rechazar'} onClick={() => onCruce(cruce === 'rechazar' ? null : 'rechazar')} className={botonCruce(cruce === 'rechazar', false)}>
                No, es otro
              </button>
              {cruce === 'confirmar' && <span className="text-xs text-emerald-700">Se guarda el cruce al confirmar</span>}
            </div>
          )}
        </>
      )}
      {c.nivel === 'ambiguo' && (
        <p className="text-xs text-red-700 mt-0.5">Coincide con: {c.candidatos.map(nombre).join(', ')}</p>
      )}
      {c.nivel === 'nuevo' && <p className="text-xs text-gray-400 mt-0.5">Sin cruzar con el catálogo</p>}
    </div>
  )
}

function CeldaPrecio({ f }: { f: FilaVistaPrevia }) {
  const p = f.precio
  return (
    <div className="text-right whitespace-nowrap">
      {f.comparadoContra === 'lista_anterior' && f.precioAnterior !== null ? (
        <p>
          <span className="text-gray-500">{precioAr(f.precioAnterior, p.moneda)}</span> → <span className="text-gray-900 font-medium">{precioAr(p.neto, p.moneda)}</span>{' '}
          <Variacion pct={f.variacionPct} />
        </p>
      ) : f.comparadoContra === 'costo_pesos' && f.precioAnterior !== null ? (
        <p title="No hay lista anterior de este proveedor para este SKU: se compara contra el costo en pesos cargado">
          <span className="text-gray-500">{precioAr(f.precioAnterior, 'ARS')}</span> → <span className="text-gray-900 font-medium">{precioAr(p.costoPesos, 'ARS')}</span>{' '}
          <Variacion pct={f.variacionPct} />
        </p>
      ) : (
        <p className="text-gray-900 font-medium">{precioAr(p.neto, p.moneda)}</p>
      )}
      {p.incluyeIva && p.original !== null && (
        <p className="text-xs text-gray-400">lista {precioAr(p.original, p.moneda)} con IVA {numeroAr(p.alicuotaIva)}%</p>
      )}
      {p.costoPesos !== null && (p.moneda === 'USD' || f.comparadoContra !== 'costo_pesos') && (
        <p className="text-xs text-gray-500">costo en pesos {precioAr(p.costoPesos, 'ARS')}</p>
      )}
      {f.comparadoContra === 'costo_pesos' && <p className="text-xs text-gray-400">contra el costo en pesos</p>}
      {f.vistoEl && f.estado === 'nuevo' && <p className="text-xs text-gray-400">visto el {fecha(f.vistoEl)}</p>}
    </div>
  )
}

function clavePropuesta(p: PropuestaReglaCategoria): string {
  return `${p.categoriaProveedor}|${p.destino.plataforma}|${p.destino.grupo ?? ''}|${p.destino.categoriaId ?? ''}`
}

function fechaHora(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return fecha(iso)
  const dia = d.toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' })
  const hora = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
  return `${dia} a las ${hora}`
}

const campoCls = 'w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-50'

/** Fila nueva elegida: qué se va a crear y con qué SKU, nombre y categoría (5.4: siempre se ven y se editan). */
function DetalleAlta({
  f,
  u,
  idBase,
  soloLectura,
  onCambio,
}: {
  f: FilaVistaPrevia
  u: DecisionUI
  idBase: string
  soloLectura: boolean
  onCambio: (p: Partial<DecisionUI>) => void
}) {
  const cl = f.clasificacion
  const grupo = cl?.plataforma === 'gocelular' ? cl.grupo : null
  const sku = u.sku ?? skuSugerido(f, grupo) ?? ''
  const tipo = cl?.plataforma === 'gomarket' ? 'gomarket' : esKitSeguridad(f.codigo, f.descripcion) || esKitSeguridad(sku, '') ? 'kit' : 'producto'
  const texto =
    tipo === 'gomarket'
      ? 'GoMarket: se crea en 360 al confirmar, para poder pedirlo; queda pendiente de crear en GoMarket.'
      : tipo === 'kit'
        ? 'Kit de Seguridad: queda como alta pendiente; el producto se crea cuando exista en GoCelular.'
        : 'Se crea en el catálogo (GoCelular) al confirmar.'
  return (
    <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
      <p className="md:col-span-4 text-xs text-gray-600">{texto}</p>
      <div>
        <label htmlFor={`${idBase}-sku`} className="block text-xs font-medium text-gray-600 mb-0.5">SKU</label>
        <input id={`${idBase}-sku`} value={sku} disabled={soloLectura} onChange={e => onCambio({ sku: e.target.value })} placeholder="Escribí el SKU" className={`${campoCls} font-mono`} />
      </div>
      <div className="md:col-span-2">
        <label htmlFor={`${idBase}-nombre`} className="block text-xs font-medium text-gray-600 mb-0.5">Nombre</label>
        <input id={`${idBase}-nombre`} value={u.nombre ?? nombreSugerido(f, grupo)} disabled={soloLectura} onChange={e => onCambio({ nombre: e.target.value })} className={campoCls} />
      </div>
      {tipo === 'producto' && grupo && (
        <div>
          <label htmlFor={`${idBase}-cat`} className="block text-xs font-medium text-gray-600 mb-0.5">Categoría</label>
          <select id={`${idBase}-cat`} value={u.categoria ?? categoriaSugerida(grupo, f.descripcion)} disabled={soloLectura} onChange={e => onCambio({ categoria: e.target.value })} className={campoCls}>
            {CATEGORIAS_GOCELULAR.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}

/** La fila de la tabla y, debajo, el detalle del alta si la fila nueva se compra */
function FilaConAlta({ children, mostrar, columnas, detalle }: { children: React.ReactNode; mostrar: boolean; columnas: number; detalle: React.ReactNode }) {
  return (
    <>
      {children}
      {mostrar && (
        <tr className="border-b border-gray-100 bg-emerald-50/40">
          <td aria-hidden="true" />
          <td colSpan={columnas - 1} className="px-4 pb-3 pt-1">{detalle}</td>
        </tr>
      )}
    </>
  )
}

export interface PropsConfirmar {
  /** El mismo cuerpo con el que se armó la vista previa (filas, perfil, cotización) */
  cuerpo: Record<string, unknown>
  archivoNombre: string
  perfilId: string | null
  desactualizada: boolean
  ui: Record<number, DecisionUI>
  setUi: (f: (u: Record<number, DecisionUI>) => Record<number, DecisionUI>) => void
  onActualizar: () => void
  onConfirmada: () => void
  /** Último destino del proveedor y perfiles de GoMarket; null = no se pudieron leer */
  destino: DatosDestino | null
}

export default function VistaPreviaTabla({
  resultado,
  onRevisarColumnas,
  proveedorId,
  proveedorNombre,
  confirmar,
}: {
  resultado: ResultadoPrevisualizar
  onRevisarColumnas: () => void
  proveedorId: string
  proveedorNombre: string
  confirmar: PropsConfirmar
}) {
  const id = useId()
  const { vista, productos, categoriasGomarket } = resultado
  const { ui, setUi } = confirmar
  const [confirmando, setConfirmando] = useState(false)
  const [resultadoConf, setResultadoConf] = useState<ResultadoConfirmacion | null>(null)
  const [errorConf, setErrorConf] = useState<ErrorConfirmacion | null>(null)
  // A qué depósito va la nota: se propone el último del proveedor, pero se elige siempre
  const [destino, setDestino] = useState<DestinoNota | ''>(confirmar.destino?.ultimo ?? '')
  const soloLectura = confirmando || resultadoConf !== null
  const [estado, setEstado] = useState<FiltroEstado>(null)
  const [busqueda, setBusqueda] = useState('')
  const [pagina, setPagina] = useState(1)
  const [soloRevisar, setSoloRevisar] = useState(false)
  // Clasificaciones cambiadas en esta pantalla (correcciones y reglas nuevas): se
  // actualizan en el estado local, sin volver a pedir la vista previa
  const [cambios, setCambios] = useState<Record<number, ClasificacionFila>>({})
  const [enSesion, setEnSesion] = useState<{ categoriaProveedor: string | null; destino: DestinoCorreccion }[]>([])
  const [propuestasHechas, setPropuestasHechas] = useState<string[]>([])
  const [guardandoRegla, setGuardandoRegla] = useState(false)
  const [errorRegla, setErrorRegla] = useState<string | null>(null)

  const filasVista = useMemo(() => aplicarClasificaciones(vista.filas, cambios), [vista.filas, cambios])
  const paraRevisar = filasVista.filter(esParaRevisar).length
  const hayClasificacion = filasVista.some(f => f.clasificacion !== null)
  const propuestas = propuestasReglaCategoria(enSesion).filter(p => !propuestasHechas.includes(clavePropuesta(p)))

  const nombre = (pid: string) => productos[pid]?.nombre ?? 'producto sin nombre'
  const filtradas = useMemo(
    () => filtrarParaRevisar(filtrarFilas(filasVista, estado, busqueda, pid => productos[pid]?.nombre ?? null), soloRevisar),
    [filasVista, estado, busqueda, productos, soloRevisar],
  )

  function corregida(c: CorreccionGuardada) {
    const propia = { [c.fila]: clasificacionCorregida(c.destino, categoriasGomarket) }
    // Una regla por patrón cambia otras filas: se aplica acá con la misma lógica de la capa 3
    const otras = c.patron
      ? filasPorRegla(aplicarClasificaciones(filasVista, propia), { tipo: 'patron', valor: c.patron, destino: c.destino }, categoriasGomarket)
      : {}
    setCambios(actual => ({ ...actual, ...otras, ...propia }))
    setEnSesion(actual => [...actual, { categoriaProveedor: c.categoriaProveedor, destino: c.destino }])
  }

  async function aceptarPropuesta(p: PropuestaReglaCategoria) {
    setGuardandoRegla(true)
    setErrorRegla(null)
    try {
      const r = await crearReglaCategoriaProveedor({ proveedorId, categoriaProveedor: p.categoriaProveedor, destino: p.destino })
      if ('error' in r) { setErrorRegla(r.error); return }
      const otras = filasPorRegla(filasVista, { tipo: 'categoria_proveedor', valor: p.categoriaProveedor, destino: p.destino }, categoriasGomarket)
      setCambios(actual => ({ ...actual, ...otras }))
      setPropuestasHechas(a => [...a, clavePropuesta(p)])
    } catch {
      setErrorRegla('No se pudo guardar la regla. Probá de nuevo.')
    } finally {
      setGuardandoRegla(false)
    }
  }
  const pag = paginar(filtradas, pagina)

  // Confirmar (paso 3a): el mismo plan que aplica el servidor, sobre lo que se ve
  const { decisiones, errores: erroresUI } = useMemo(() => decisionesDeUI(ui), [ui])
  const plan = useMemo(
    () =>
      planConfirmacion({
        vista: { filas: filasVista, avisos: vista.avisos, bloqueaConfirmar: vista.bloqueaConfirmar, errorGeneral: vista.errorGeneral },
        decisiones,
        codigosCatalogo: resultado.codigosCatalogo ?? [],
      }),
    [filasVista, vista.avisos, vista.bloqueaConfirmar, vista.errorGeneral, decisiones, resultado.codigosCatalogo],
  )
  // Paso 3b (flag): los mismos costos que escribe el servidor, para «Vas a:»
  const conCostos = !!resultado.costos?.habilitado
  const costos = useMemo(
    () => (conCostos ? planCostos({ vista: { filas: filasVista, modelos: vista.modelos }, plan, sinBonos: !!resultado.costos?.sinBonos, decisiones }).resumen : null),
    [conCostos, filasVista, vista.modelos, plan, resultado.costos?.sinBonos, decisiones],
  )
  // «Aplicar igual este costo»: solo en filas frenadas por el ±30% (lo vuelve a validar el servidor)
  const aplicarIgualPosible = useMemo(
    () => (conCostos ? filasAplicarIgual({ filas: filasVista, modelos: vista.modelos }) : new Set<number>()),
    [conCostos, filasVista, vista.modelos],
  )
  const bloqueos = useMemo(() => bloqueosDeFila(plan.bloqueos), [plan.bloqueos])
  const planPorFila = useMemo(() => new Map<number, PlanFila>(plan.filas.map(p => [p.fila, p])), [plan.filas])
  const cambiar = (fila: number, p: Partial<DecisionUI>) => {
    setErrorConf(null)
    setUi(u => ({ ...u, [fila]: { ...(u[fila] ?? DECISION_VACIA), ...p } }))
  }

  // Solo hay nota de pedido si alguna fila lleva cantidad
  const conCantidad = useMemo(() => plan.filas.filter(f => (f.cantidad ?? 0) > 0), [plan.filas])
  const hayNota = conCantidad.length > 0
  const avisosDestino = useMemo(() => {
    if (!hayNota || !destino || !confirmar.destino) return []
    const altas = new Map(plan.altas.map(a => [a.sku, a]))
    return desajustesDestino(
      destino,
      conCantidad.flatMap(f => (f.sku ? [{ sku: f.sku, nombre: altas.get(f.sku)?.nombre ?? null, categoriaId: altas.get(f.sku)?.plataforma === 'gomarket' ? altas.get(f.sku)?.categoriaId ?? null : null }] : [])),
      confirmar.destino,
    )
  }, [hayNota, destino, confirmar.destino, plan.altas, conCantidad])

  async function confirmarLista() {
    if (!plan.puedeConfirmar || erroresUI.length || confirmar.desactualizada) return
    if (hayNota && !destino) return
    const input = { ...confirmar.cuerpo, ...(hayNota && destino ? { destino } : {}), archivoNombre: confirmar.archivoNombre, perfilId: confirmar.perfilId, decisiones, huellaVista: huellaVista(filasVista, conCostos ? vista.modelos : undefined) }
    const tam = errorTamanoVistaPrevia(input)
    if (tam) { setErrorConf({ error: tam }); return }
    setConfirmando(true)
    setErrorConf(null)
    try {
      const r = await confirmarImportacion(input)
      if ('error' in r) setErrorConf(r)
      else {
        setResultadoConf(r)
        confirmar.onConfirmada()
      }
    } catch {
      setErrorConf({ error: 'No se pudo confirmar (se cortó la conexión). Volvé a apretar Confirmar: no se duplica nada.' })
    } finally {
      setConfirmando(false)
    }
  }

  const cambian = vista.modelos.filter(m => m.cambia)
  const porCotizacion = cambian.filter(m => m.porCotizacion).length

  function elegirEstado(e: EstadoFila) {
    setEstado(actual => (actual === e ? null : e))
    setPagina(1)
  }

  return (
    <section aria-labelledby={`${id}-titulo`} className="space-y-4">
      <h2 id={`${id}-titulo`} className="sr-only">Vista previa de la lista</h2>

      {resultado.yaImportada && !resultadoConf && (
        <p className="rounded-lg p-3 text-sm bg-amber-50 border border-amber-200 text-amber-900">
          Esta lista ya la importaste el {fechaHora(resultado.yaImportada)}. Si seguís, no se duplica nada: lo que ya diste de alta cruza solo.
        </p>
      )}
      {resultado.sinTerminar && !resultadoConf && (
        <p className="rounded-lg p-3 text-sm bg-amber-50 border border-amber-200 text-amber-900">
          Una confirmación anterior de esta misma lista quedó sin terminar. Al confirmar se completa esa, sin duplicar lo que ya se había guardado.
        </p>
      )}

      {vista.avisos.map(a => (
        <div
          key={a.tipo}
          role="alert"
          className={`rounded-lg p-3 text-sm flex flex-wrap items-center gap-3 ${
            a.bloqueaConfirmar ? 'bg-red-50 border border-red-200 text-red-800' : 'bg-amber-50 border border-amber-200 text-amber-800'
          }`}
        >
          <p className="flex-1 min-w-[240px]">{a.mensaje}</p>
          {a.tipo === 'mapeo_sospechoso' && (
            <button
              type="button"
              onClick={onRevisarColumnas}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
            >
              Revisar columnas
            </button>
          )}
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por estado">
        {ESTADOS.map(e => (
          <button
            key={e.id}
            type="button"
            onClick={() => elegirEstado(e.id)}
            aria-pressed={estado === e.id}
            className={`px-3 py-1.5 text-xs font-medium rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-500 ${
              estado === e.id ? e.activo : e.inactivo
            }`}
          >
            {e.label} <span className="font-semibold">{vista.contadores[e.id].toLocaleString('es-AR')}</span>
          </button>
        ))}
        {estado && (
          <button type="button" onClick={() => { setEstado(null); setPagina(1) }} className="px-2 py-1 text-xs text-gray-500 hover:text-gray-800 underline">
            Ver todas
          </button>
        )}
      </div>

      {hayClasificacion && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por categoría">
          <button
            type="button"
            onClick={() => { setSoloRevisar(v => !v); setPagina(1) }}
            aria-pressed={soloRevisar}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-500 ${
              soloRevisar ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <span aria-hidden="true" className={`w-2 h-2 rounded-full ${soloRevisar ? 'bg-white' : 'bg-amber-400'}`} />
            Categoría para revisar <span className="font-semibold">{paraRevisar.toLocaleString('es-AR')}</span>
          </button>
          <span className="text-xs text-gray-500">
            Amarillo: mirá la sugerencia. Rojo: elegila solo si lo vas a dar de alta. Lo que corregís se guarda para la próxima lista.
          </span>
        </div>
      )}

      {propuestas.map(p => (
        <div key={clavePropuesta(p)} className="rounded-lg p-3 text-sm flex flex-wrap items-center gap-3 bg-emerald-50 border border-emerald-200 text-emerald-900">
          <p className="flex-1 min-w-[240px]">
            ¿Todo lo que {proveedorNombre || 'este proveedor'} llama «{p.texto}» es «{etiquetaDestino({ ...p.destino, categoria: categoriasGomarket.find(c => c.id === p.destino.categoriaId)?.name ?? null })}»?
            <span className="text-emerald-800"> (lo corregiste en {p.cantidad} filas)</span>
          </p>
          <button
            type="button"
            disabled={guardandoRegla}
            onClick={() => aceptarPropuesta(p)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Sí, crear la regla
          </button>
          <button
            type="button"
            onClick={() => setPropuestasHechas(a => [...a, clavePropuesta(p)])}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            No
          </button>
        </div>
      ))}
      {errorRegla && <div role="alert" className="rounded-lg p-3 text-sm bg-red-50 border border-red-200 text-red-700">{errorRegla}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <label htmlFor={`${id}-buscar`} className="sr-only">Buscar en la lista</label>
          <svg aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
          </svg>
          <input
            id={`${id}-buscar`}
            type="search"
            value={busqueda}
            onChange={e => { setBusqueda(e.target.value); setPagina(1) }}
            placeholder="Buscar por descripción, SKU o producto…"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <span className="text-xs text-gray-500" aria-live="polite">
          {filtradas.length.toLocaleString('es-AR')} de {filasVista.length.toLocaleString('es-AR')} filas
        </span>
      </div>

      {!conCostos && cambian.length > 0 && (
        <p className="text-xs text-gray-500">
          Confirmar todavía no toca costos. Cuando se habilite aplicar costos: {cambian.length} costos de modelo cambiarían
          {porCotizacion > 0 ? `, ${porCotizacion} solo por la cotización` : ''}.
        </p>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Filas de la lista con su estado, producto, precio, categoría y motivos</caption>
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th scope="col" className="px-4 py-3 font-medium text-gray-600 w-12">Fila</th>
              <th scope="col" className="px-4 py-3 font-medium text-gray-600">Estado</th>
              <th scope="col" className="px-4 py-3 font-medium text-gray-600">Producto</th>
              <th scope="col" className="px-4 py-3 font-medium text-gray-600 text-right">Precio</th>
              {hayClasificacion && <th scope="col" className="px-4 py-3 font-medium text-gray-600">Categoría</th>}
              <th scope="col" className="px-4 py-3 font-medium text-gray-600">Cantidad</th>
              <th scope="col" className="px-4 py-3 font-medium text-gray-600">Motivos y avisos</th>
            </tr>
          </thead>
          <tbody>
            {pag.items.length === 0 ? (
              <tr>
                <td colSpan={hayClasificacion ? 7 : 6} className="px-4 py-8 text-center text-gray-400">
                  {vista.filas.length === 0 ? 'La lista no tiene filas para mostrar' : 'No hay filas que coincidan con el filtro'}
                </td>
              </tr>
            ) : (
              pag.items.map(f => {
                const e = ESTADOS.find(x => x.id === f.estado)!
                const sem = f.clasificacion?.semaforo
                const fondo = f.estado === 'error' ? 'bg-red-50/40' : sem === 'amarillo' ? 'bg-amber-50/50' : ''
                // Marca visible de baja confianza: borde izquierdo del color del semáforo
                const borde = sem === 'amarillo' ? 'border-l-4 border-l-amber-400' : sem === 'rojo' ? 'border-l-4 border-l-red-400' : 'border-l-4 border-l-transparent'
                const u = ui[f.fila] ?? DECISION_VACIA
                const pf = planPorFila.get(f.fila)
                const cant = leerCantidad(u.cantidad)
                const yaEnCatalogo = f.cruce.nivel === 'seguro' && !!f.cruce.productoId
                const conSugerido = (f.cruce.nivel === 'sugerido' || f.cruce.nivel === 'es_este') && !!f.cruce.sugeridoId
                const puedeAlta = !yaEnCatalogo && f.estado !== 'error' && !(conSugerido && u.cruce === 'confirmar')
                const bloqueosFila = bloqueos.porFila.get(f.fila) ?? []
                const mostrarAlta = !!pf?.elegida && puedeAlta && (!conSugerido || u.cruce === 'rechazar')
                const columnas = hayClasificacion ? 7 : 6
                return (
                  <FilaConAlta key={f.fila} mostrar={mostrarAlta} columnas={columnas} detalle={
                    <DetalleAlta f={f} u={u} idBase={`${id}-alta-${f.fila}`} soloLectura={soloLectura} onCambio={p => cambiar(f.fila, p)} />
                  }>
                  <tr className={`border-b border-gray-50 align-top ${fondo} ${bloqueosFila.length ? 'outline outline-1 -outline-offset-1 outline-red-300' : ''}`}>
                    <td className={`px-4 py-2.5 text-xs text-gray-400 whitespace-nowrap ${hayClasificacion ? borde : ''}`}>
                      {f.fila}
                      {f.filasFusionadas.length > 0 && <span className="block">+{f.filasFusionadas.join(', ')}</span>}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${e.pill}`}>{ETIQUETA[f.estado]}</span>
                        {f.conBono && <Candado />}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <CeldaProducto f={f} nombre={nombre} cruce={u.cruce} onCruce={v => cambiar(f.fila, { cruce: v, sugeridoId: v ? f.cruce.sugeridoId : null })} soloLectura={soloLectura} />
                    </td>
                    <td className="px-4 py-2.5"><CeldaPrecio f={f} /></td>
                    {hayClasificacion && (
                      <td className="px-4 py-2.5">
                        <CeldaCategoria
                          key={`${f.fila}-${cambios[f.fila]?.origen ?? 'a'}-${cambios[f.fila]?.categoriaId ?? cambios[f.fila]?.grupo ?? ''}`}
                          f={f}
                          proveedorId={proveedorId}
                          categorias={categoriasGomarket}
                          onGuardada={corregida}
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <label htmlFor={`${id}-cant-${f.fila}`} className="sr-only">Cantidad a comprar de la fila {f.fila}</label>
                      <input
                        id={`${id}-cant-${f.fila}`}
                        inputMode="numeric"
                        value={u.cantidad}
                        disabled={soloLectura}
                        onChange={e => cambiar(f.fila, { cantidad: e.target.value })}
                        aria-invalid={cant === 'invalida'}
                        placeholder="—"
                        className={`w-20 px-2 py-1 border rounded-lg text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-50 ${cant === 'invalida' ? 'border-red-400' : 'border-gray-300'}`}
                      />
                      {puedeAlta && (
                        <label className="mt-1 flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer" title={typeof cant === 'number' && cant > 0 ? 'Se da de alta porque tiene cantidad' : 'Dar de alta aunque no lo compres ahora'}>
                          <input
                            type="checkbox"
                            checked={!!pf?.elegida}
                            disabled={soloLectura || (typeof cant === 'number' && cant > 0)}
                            onChange={e => cambiar(f.fila, { tildada: e.target.checked })}
                            className="w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          Alta
                        </label>
                      )}
                      {bloqueosFila.map(b => <p key={b} className="mt-1 text-xs text-red-700 whitespace-normal max-w-[14rem]">{b}</p>)}
                    </td>
                    <td className="px-4 py-2.5 min-w-[200px] max-w-sm">
                      {f.motivos.length === 0 && f.avisos.length === 0 ? (
                        <span className="text-xs text-gray-300">—</span>
                      ) : (
                        <ul className="space-y-0.5 text-xs">
                          {f.motivos.map((m, i) => <li key={`m${i}`} className="text-red-700">{m}</li>)}
                          {f.avisos.map((a, i) => <li key={`a${i}`} className="text-amber-800">{a}</li>)}
                        </ul>
                      )}
                      {aplicarIgualPosible.has(f.fila) && (
                        <label className="mt-1 flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!ui[f.fila]?.aplicarIgual}
                            disabled={soloLectura}
                            onChange={e => cambiar(f.fila, { aplicarIgual: e.target.checked })}
                            className="w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          Aplicar igual este costo
                        </label>
                      )}
                    </td>
                  </tr>
                  </FilaConAlta>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {pag.paginas > 1 && (
        <nav aria-label="Páginas de la vista previa" className="flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            onClick={() => setPagina(pag.pagina - 1)}
            disabled={pag.pagina === 1}
            className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Anterior
          </button>
          <span className="text-gray-500">Página {pag.pagina} de {pag.paginas}</span>
          <button
            type="button"
            onClick={() => setPagina(pag.pagina + 1)}
            disabled={pag.pagina === pag.paginas}
            className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            Siguiente
          </button>
        </nav>
      )}

      <PanelConfirmar
        plan={plan}
        costos={costos}
        bloqueosGenerales={bloqueos.generales}
        filasConBloqueo={bloqueos.porFila.size}
        erroresUI={erroresUI}
        deshabilitadoPor={confirmar.desactualizada ? 'Actualizá la vista previa antes de confirmar: cambiaste la cotización o el interruptor.' : null}
        confirmando={confirmando}
        resultado={resultadoConf}
        error={errorConf}
        onConfirmar={confirmarLista}
        destino={hayNota ? { valor: destino, onCambio: d => { setErrorConf(null); setDestino(d) }, propuesto: confirmar.destino?.ultimo ?? null, avisos: avisosDestino, proveedorNombre } : null}
        onActualizar={confirmar.onActualizar}
      />
    </section>
  )
}
