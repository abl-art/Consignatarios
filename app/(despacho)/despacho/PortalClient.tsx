'use client'

// Pantalla del operador de Genesio: qué preparar, generar e imprimir la etiqueta,
// y el tilde de «preparado». Pensada para no equivocarse: una tarjeta por pedido,
// botones grandes, y «Preparado» recién después de imprimir la etiqueta.
// Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md y
// 2026-12-29-genesio-genera-etiquetas-design.md

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import FiltroProducto from './FiltroProducto'
import {
  accionAvisoVisto, accionDeshacer, accionEraCorrecta, accionErrorEtiqueta, accionGenerar, accionPreparado, accionSinStock, accionYaLoTengo,
} from '@/lib/actions/despacho-portal'
import { productosPortal, type DatosPortal, type MotivoAnulado, type PedidoPortal, type TableroDeposito } from '@/lib/despacho-genesio'

type Pestana = 'preparar' | 'listos' | 'tablero'
type Resultado = { ok: true; aviso?: string } | { error: string }

const MOTIVO: Record<MotivoAnulado, string> = {
  cancelado: 'el pedido se canceló',
  arrepentimiento: 'el cliente se arrepintió de la compra',
  etiqueta_regenerada: 'la etiqueta cambió: hay que reimprimirla',
  ya_no_corresponde: 'el pedido ya no sale de este depósito',
}
const REFRESCO_MS = 3 * 60_000

const enAR = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3_600_000)
const hora = (iso: string) => enAR(iso).toISOString().slice(11, 16)
const diaMes = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`
function cuando(iso: string, ahoraISO: string): string {
  const d = enAR(iso).toISOString().slice(0, 10)
  const hoy = enAR(ahoraISO).toISOString().slice(0, 10)
  return d === hoy ? `hoy ${hora(iso)}` : `${diaMes(d)} ${hora(iso)}`
}
const numero = (n: number) => String(n).replace('.', ',')

function Productos({ p }: { p: PedidoPortal }) {
  return (
    <ul className="space-y-0.5">
      {p.items.map((i, n) => (
        <li key={n} className="text-sm text-gray-900">
          <span className={`inline-block min-w-[2.5rem] font-bold tabular-nums ${i.cantidad > 1 ? 'text-base text-magenta-700' : ''}`}>{i.cantidad} ×</span>
          <span className="font-medium">{i.titulo}</span>
          {i.sku && <span className="ml-2 text-xs text-gray-500 font-mono">{i.sku}</span>}
        </li>
      ))}
    </ul>
  )
}

export default function PortalClient({ datos, tablero, error, soloLectura, ahoraISO }: {
  datos: DatosPortal | null; tablero: TableroDeposito | null; error: string | null; soloLectura: boolean; ahoraISO: string
}) {
  const router = useRouter()
  const [pestana, setPestana] = useState<Pestana>('preparar')
  const [pendiente, iniciar] = useTransition()
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [impresas, setImpresas] = useState<Set<string>>(new Set())
  const [confirmando, setConfirmando] = useState<string | null>(null)
  const [sinStock, setSinStock] = useState<{ id: string; motivo: string } | null>(null)
  const [porError, setPorError] = useState<{ id: string; motivo: string } | null>(null)
  const [avisos, setAvisos] = useState<Record<string, string>>({})
  // Tanda de etiquetas: null = sin tanda; `total` 0 = pidiendo confirmación
  const [tanda, setTanda] = useState<{ hechas: number; total: number; fallidas: number; corriendo: boolean } | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const [producto, setProducto] = useState<string | null>(null)

  // La lista se pone al día sola: cada 3 minutos y al volver a la pestaña del navegador
  useEffect(() => {
    const refrescar = () => { if (document.visibilityState === 'visible') router.refresh() }
    const reloj = setInterval(refrescar, REFRESCO_MS)
    document.addEventListener('visibilitychange', refrescar)
    return () => { clearInterval(reloj); document.removeEventListener('visibilitychange', refrescar) }
  }, [router])

  async function ejecutar(id: string, accion: () => Promise<Resultado>) {
    setOcupado(id)
    setErrores(e => { const { [id]: _quitado, ...resto } = e; return resto })
    try {
      const r = await accion()
      if ('error' in r) setErrores(e => ({ ...e, [id]: r.error }))
      else {
        setConfirmando(null); setSinStock(null); setPorError(null)
        if (r.aviso) setAvisos(a => ({ ...a, [id]: r.aviso! }))
      }
    } catch {
      setErrores(e => ({ ...e, [id]: 'No se pudo guardar. Revisá la conexión y probá de nuevo.' }))
    } finally {
      setOcupado(null)
      iniciar(() => router.refresh())
    }
  }

  // Genera de a un pedido: uno que se traba no frena al resto y cada uno queda en un estado claro
  async function generarTanda(ids: string[]) {
    setTanda({ hechas: 0, total: ids.length, fallidas: 0, corriendo: true })
    let fallidas = 0
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]
      try {
        const r = await accionGenerar(id)
        if ('error' in r) { fallidas++; setErrores(e => ({ ...e, [id]: r.error })) }
        else if (r.aviso) setAvisos(a => ({ ...a, [id]: r.aviso! }))
      } catch {
        fallidas++
        setErrores(e => ({ ...e, [id]: 'No se pudo generar. Revisá la conexión y probá de nuevo.' }))
      }
      setTanda({ hechas: i + 1, total: ids.length, fallidas, corriendo: i + 1 < ids.length })
    }
    iniciar(() => router.refresh())
  }

  const tab = (id: Pestana, label: string) => (
    <button
      key={id} role="tab" type="button" aria-selected={pestana === id} onClick={() => setPestana(id)}
      className={`px-4 py-2.5 text-sm font-medium rounded-t-lg border-b-2 ${pestana === id ? 'border-magenta-600 text-magenta-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
    >{label}</button>
  )

  const d = datos
  // Filtro por producto: para preparar juntos los pedidos del mismo SKU
  const productos = productosPortal(d?.paraPreparar ?? [])
  const elegido = productos.find(x => x.clave === producto) ?? null
  const visibles = (d?.paraPreparar ?? []).filter(p => !elegido || elegido.grupos.includes(p.groupId))
  const coincide = (p: PedidoPortal) => {
    const q = busqueda.trim().toLowerCase()
    return !q || p.orderNumber.toLowerCase().includes(q) || (p.tracking ?? '').includes(q)
  }
  const conEtiqueta = visibles.filter(p => p.conEtiqueta)
  const porGenerar = visibles.filter(p => !p.conEtiqueta && !p.generando)
  const enTanda = Boolean(tanda?.corriendo)

  return (
    <div>
      {error && (
        <p role="alert" className="mb-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error} Mientras tanto no marques pedidos: la lista puede estar desactualizada.
        </p>
      )}

      {d && (
        <div role="group" aria-label="Resumen" className="grid grid-cols-3 gap-3 mb-4">
          {([
            [d.paraPreparar.length, 'Para preparar', 'text-amber-700'],
            [d.listos.length, 'Listos, esperan a Andreani', 'text-blue-700'],
            [tablero?.hoy.preparados ?? 0, 'Preparados hoy', 'text-green-700'],
          ] as const).map(([n, titulo, color]) => (
            <div key={titulo} className="bg-white border border-gray-200 rounded-xl px-4 py-3">
              <p className={`text-3xl font-semibold tabular-nums ${color}`}>{n}</p>
              <p className="text-xs text-gray-500">{titulo}</p>
            </div>
          ))}
        </div>
      )}

      {d && d.noEntregar.length > 0 && (
        <div role="alert" className="mb-4 bg-red-50 border-2 border-red-400 rounded-xl p-4">
          <p className="text-sm font-bold text-red-800 mb-2">NO ENTREGAR ({d.noEntregar.length}) — apartá estos paquetes, no se los des a Andreani</p>
          <ul className="space-y-2">
            {d.noEntregar.map(p => (
              <li key={p.groupId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-red-900">
                <span className="font-semibold">{p.orderNumber}</span>
                <span>{p.items.map(i => `${i.cantidad}× ${i.titulo}`).join(' · ')}</span>
                <span className="text-red-700">— {p.motivo ? MOTIVO[p.motivo] : 'ya no se envía'}</span>
                {!soloLectura && (
                  <button type="button" disabled={ocupado === p.groupId} onClick={() => ejecutar(p.groupId, () => accionAvisoVisto(p.groupId))}
                    className="ml-auto px-3 py-1.5 text-sm font-medium rounded-lg bg-red-700 text-white hover:bg-red-800 disabled:opacity-50">
                    Ya lo aparté
                  </button>
                )}
                {errores[p.groupId] && <span className="w-full text-xs text-red-700">{errores[p.groupId]}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div role="tablist" className="flex gap-1 border-b border-gray-200 mb-4">
        {tab('preparar', `Para preparar${d ? ` (${d.paraPreparar.length})` : ''}`)}
        {tab('listos', 'Listos y despachados')}
        {tab('tablero', 'Tablero del depósito')}
      </div>

      <div role="tabpanel" className={pendiente ? 'opacity-70 transition-opacity' : ''}>
        {pestana === 'preparar' && d && (
          <>
            {d.paraPreparar.length === 0 ? (
              <p className="text-sm text-gray-500 bg-white border border-gray-200 rounded-xl px-4 py-10 text-center">No hay pedidos para preparar en este momento.</p>
            ) : (
              <>
                {productos.length > 1 && (
                  <FiltroProducto productos={productos} total={d.paraPreparar.length} elegido={elegido} onElegir={setProducto} />
                )}
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <p className="text-xs text-gray-500">El más viejo arriba. Generá la etiqueta cuando vayas a armar el paquete, pegala y recién ahí marcá «Preparado».</p>
                  {!soloLectura && porGenerar.length > 1 && !tanda && (
                    <button type="button" onClick={() => setTanda({ hechas: 0, total: 0, fallidas: 0, corriendo: false })}
                      className="ml-auto shrink-0 px-3 py-2 text-sm font-medium rounded-lg border border-magenta-600 text-magenta-700 bg-white hover:bg-magenta-50">
                      {elegido ? `Generar las ${porGenerar.length} etiquetas de este producto` : `Generar las ${porGenerar.length} etiquetas`}
                    </button>
                  )}
                  {!soloLectura && conEtiqueta.length > 1 && (
                    <a href={elegido ? `/api/despacho/etiquetas?sku=${encodeURIComponent(elegido.clave)}` : '/api/despacho/etiquetas'} onClick={() => setImpresas(prev => new Set([...Array.from(prev), ...conEtiqueta.map(p => p.groupId)]))}
                      className={`${porGenerar.length > 1 && !tanda ? '' : 'ml-auto '}shrink-0 px-3 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-50`}>
                      {elegido ? `Descargar las ${conEtiqueta.length} etiquetas de este producto` : 'Descargar todas las etiquetas'}
                    </a>
                  )}
                </div>
                {!soloLectura && tanda && tanda.total === 0 && (
                  <div role="alertdialog" aria-label="Confirmar la tanda" className="mb-3 flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3">
                    <p className="flex-1 min-w-[14rem] text-sm text-amber-900">Vas a generar <b>{porGenerar.length} etiquetas</b>. Generalas solo si vas a armar esos paquetes ahora: al generarlas los pedidos se facturan.</p>
                    <button type="button" onClick={() => generarTanda(porGenerar.map(p => p.groupId))} className="px-4 py-2 text-sm font-semibold rounded-lg bg-magenta-600 text-white hover:bg-magenta-700">Sí, generarlas</button>
                    <button type="button" onClick={() => setTanda(null)} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancelar</button>
                  </div>
                )}
                {tanda && tanda.total > 0 && (
                  <div role="status" className="mb-3 flex flex-wrap items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-800">
                    <span className="flex-1">
                      {tanda.corriendo ? `Generando etiquetas: ${tanda.hechas} de ${tanda.total}…` : `Listo: ${tanda.hechas - tanda.fallidas} de ${tanda.total} etiquetas generadas.`}
                      {tanda.fallidas > 0 && <span className="text-red-700"> {tanda.fallidas} no se {tanda.fallidas === 1 ? 'pudo' : 'pudieron'} generar: mirá el motivo en cada pedido.</span>}
                    </span>
                    {!tanda.corriendo && <button type="button" onClick={() => setTanda(null)} className="px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700">Cerrar</button>}
                  </div>
                )}
                <div className="space-y-3">
                  {visibles.map(p => {
                    const impresa = p.impresa || impresas.has(p.groupId)
                    const trabajando = ocupado === p.groupId
                    return (
                      <article key={p.groupId} className="bg-white border border-gray-200 rounded-xl p-4">
                        <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                          <div className="w-32 shrink-0">
                            <p className="text-base font-semibold text-gray-900">{p.orderNumber}</p>
                            {p.cajas > 1 && <p className="my-0.5"><span className="inline-block px-2 py-0.5 text-xs font-bold rounded-full bg-magenta-50 text-magenta-700 border border-magenta-200">{p.cajas} cajas</span></p>}
                            <p className="text-xs text-gray-500">{p.conEtiqueta && p.etiquetaAt ? `etiqueta de ${cuando(p.etiquetaAt, ahoraISO)}` : `listo desde ${cuando(p.listoAt, ahoraISO)}`}</p>
                          </div>
                          <div className="flex-1 min-w-[14rem]">
                            <Productos p={p} />
                            <p className="mt-1 text-xs text-gray-500">{p.cliente} · {p.entrega} · {!p.tracking ? 'sin etiqueta' : p.trackingCaja2 ? <span className="font-mono">caja 1: {p.tracking} · caja 2: {p.trackingCaja2}</span> : <span className="font-mono">{p.tracking}</span>}</p>
                          </div>
                        </div>

                        {!soloLectura && !p.conEtiqueta && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button type="button" disabled={trabajando || p.generando || enTanda} onClick={() => ejecutar(p.groupId, () => accionGenerar(p.groupId))}
                              className="px-4 py-2.5 text-sm font-medium rounded-lg border border-magenta-600 bg-magenta-600 text-white hover:bg-magenta-700 disabled:bg-gray-200 disabled:border-gray-200 disabled:text-gray-400">
                              {trabajando || p.generando ? 'Generando la etiqueta…' : 'Generar etiqueta'}
                            </button>
                            {sinStock?.id !== p.groupId && (
                              <button type="button" onClick={() => setSinStock({ id: p.groupId, motivo: '' })} className="ml-auto px-3 py-2.5 text-sm text-gray-500 underline hover:text-gray-700">No lo tengo</button>
                            )}
                          </div>
                        )}
                        {!soloLectura && !p.conEtiqueta && !avisos[p.groupId] && sinStock?.id !== p.groupId && <p className="mt-2 text-xs text-gray-500">Falta generar la etiqueta. Generala cuando vayas a armar el paquete.</p>}

                        {!soloLectura && p.conEtiqueta && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <a href={`/api/despacho/etiqueta/${p.groupId}`} target="_blank" rel="noopener noreferrer"
                              onClick={() => setImpresas(s => new Set(s).add(p.groupId))}
                              className={`px-4 py-2.5 text-sm font-medium rounded-lg border ${impresa ? 'border-gray-300 text-gray-700 bg-white hover:bg-gray-50' : 'border-magenta-600 bg-magenta-600 text-white hover:bg-magenta-700'}`}>
                              {impresa ? 'Imprimir etiqueta de nuevo' : 'Imprimir etiqueta'}
                            </a>
                            {confirmando === p.groupId ? (
                              <>
                                <button type="button" disabled={trabajando} onClick={() => ejecutar(p.groupId, () => accionPreparado(p.groupId))}
                                  className="px-4 py-2.5 text-sm font-semibold rounded-lg bg-green-700 text-white hover:bg-green-800 disabled:opacity-50">
                                  {p.cajas > 1 ? `Sí, están las ${p.cajas} cajas` : `Sí, están los ${p.unidades}`}
                                </button>
                                <button type="button" onClick={() => setConfirmando(null)} className="px-3 py-2.5 text-sm text-gray-500 hover:text-gray-700">Cancelar</button>
                              </>
                            ) : (
                              <button type="button" disabled={!impresa || trabajando}
                                title={impresa ? undefined : 'Primero imprimí la etiqueta'}
                                onClick={() => (p.unidades > 1 || p.cajas > 1 ? setConfirmando(p.groupId) : ejecutar(p.groupId, () => accionPreparado(p.groupId)))}
                                className="px-4 py-2.5 text-sm font-semibold rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:bg-gray-200 disabled:text-gray-400">
                                Marcar como preparado
                              </button>
                            )}
                            {sinStock?.id !== p.groupId && (
                              <button type="button" onClick={() => setSinStock({ id: p.groupId, motivo: '' })} className="ml-auto px-3 py-2.5 text-sm text-gray-500 underline hover:text-gray-700">No lo tengo</button>
                            )}
                            {porError?.id !== p.groupId && (
                              <button type="button" onClick={() => setPorError({ id: p.groupId, motivo: '' })} className="px-3 py-2.5 text-sm text-gray-500 underline hover:text-gray-700">La generé por error</button>
                            )}
                          </div>
                        )}

                        {!soloLectura && porError?.id === p.groupId && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 bg-red-50 border border-red-200 rounded-lg p-3">
                            <input type="text" autoFocus maxLength={300} value={porError.motivo} placeholder="Qué pasó: me equivoqué de pedido, no era para hoy…"
                              onChange={e => setPorError({ id: p.groupId, motivo: e.target.value })}
                              className="flex-1 min-w-[14rem] px-3 py-2 text-sm border border-gray-300 rounded-lg" />
                            <button type="button" disabled={trabajando || !porError.motivo.trim()} onClick={() => ejecutar(p.groupId, () => accionErrorEtiqueta(p.groupId, porError.motivo))}
                              className="px-4 py-2 text-sm font-medium rounded-lg bg-red-700 text-white hover:bg-red-800 disabled:opacity-50">Avisar a GOcelular</button>
                            <button type="button" onClick={() => setPorError(null)} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancelar</button>
                          </div>
                        )}

                        {!soloLectura && sinStock?.id === p.groupId && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3">
                            <input type="text" autoFocus maxLength={300} value={sinStock.motivo} placeholder="Qué pasó: sin stock, llegó roto, modelo distinto…"
                              onChange={e => setSinStock({ id: p.groupId, motivo: e.target.value })}
                              className="flex-1 min-w-[14rem] px-3 py-2 text-sm border border-gray-300 rounded-lg" />
                            <button type="button" disabled={trabajando || !sinStock.motivo.trim()} onClick={() => ejecutar(p.groupId, () => accionSinStock(p.groupId, sinStock.motivo))}
                              className="px-4 py-2 text-sm font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50">Avisar</button>
                            <button type="button" onClick={() => setSinStock(null)} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancelar</button>
                          </div>
                        )}
                        {avisos[p.groupId] && <p className="mt-2 text-sm text-blue-800">{avisos[p.groupId]}</p>}
                        {!soloLectura && p.conEtiqueta && p.faltaPdf && <p className="mt-2 text-xs text-gray-500">La etiqueta ya está generada; si el PDF no abre, probá de nuevo en un minuto.</p>}
                        {!soloLectura && p.conEtiqueta && impresa && confirmando !== p.groupId && <p className="mt-2 text-xs text-amber-800">Etiqueta impresa. Cuando el paquete esté listo, marcalo como preparado.</p>}
                        {confirmando === p.groupId && (p.cajas > 1
                          ? <p className="mt-2 text-sm text-gray-700">Este pedido sale en <b>{p.cajas} cajas</b>. ¿Están las {p.cajas} cajas, cada una con su etiqueta?</p>
                          : <p className="mt-2 text-sm text-gray-700">Este pedido lleva <b>{p.unidades} productos</b>. ¿Están todos en el paquete?</p>)}
                        {p.cajas > 1 && confirmando !== p.groupId && <p className="mt-2 text-xs font-medium text-magenta-700">{p.conEtiqueta ? `Sale en ${p.cajas} cajas: la etiqueta trae una hoja por caja. Pegá una hoja en cada caja.` : `Sale en ${p.cajas} cajas: la etiqueta va a traer dos hojas, una para cada caja.`}</p>}
                        {errores[p.groupId] && <p className="mt-2 text-sm text-red-700">{errores[p.groupId]}</p>}
                      </article>
                    )
                  })}
                </div>
              </>
            )}

            {d.trabados.length > 0 && (
              <section className="mt-6">
                <h2 className="text-sm font-semibold text-gray-700 mb-1">Trabados ({d.trabados.length})</h2>
                <p className="text-xs text-gray-500 mb-2">Todavía no se les puede generar la etiqueta. Ya avisamos a GOcelular: no hace falta que hagas nada.</p>
                <div className="space-y-3">
                  {d.trabados.map(p => (
                    <article key={p.groupId} className="bg-gray-50 border border-gray-300 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                      <p className="w-32 shrink-0 text-base font-semibold text-gray-900">{p.orderNumber}</p>
                      <div className="flex-1 min-w-[14rem]">
                        <Productos p={p} />
                        <p className="mt-1 text-xs text-gray-700">{p.trabadoMotivo}</p>
                      </div>
                      {!soloLectura && p.puedeReintentar && (
                        <button type="button" disabled={ocupado === p.groupId || enTanda} onClick={() => ejecutar(p.groupId, () => accionGenerar(p.groupId))}
                          className="px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50">{ocupado === p.groupId ? 'Generando…' : 'Reintentar'}</button>
                      )}
                      {avisos[p.groupId] && <p className="w-full text-sm text-blue-800">{avisos[p.groupId]}</p>}
                      {errores[p.groupId] && <p className="w-full text-sm text-red-700">{errores[p.groupId]}</p>}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {d.porError.length > 0 && (
              <section className="mt-6">
                <h2 className="text-sm font-semibold text-gray-700 mb-1">Etiquetas avisadas por error ({d.porError.length})</h2>
                <p className="text-xs text-gray-500 mb-2">No las prepares: GOcelular las está revisando.</p>
                <div className="space-y-3">
                  {d.porError.map(p => (
                    <article key={p.groupId} className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                      <p className="w-32 shrink-0 text-base font-semibold text-gray-900">{p.orderNumber}</p>
                      <div className="flex-1 min-w-[14rem]">
                        <Productos p={p} />
                        <p className="mt-1 text-xs text-red-800">Avisaste: {p.errorMotivo || 'sin detalle'} · <span className="font-mono">{p.tracking}</span></p>
                      </div>
                      {!soloLectura && (
                        <button type="button" disabled={ocupado === p.groupId} onClick={() => ejecutar(p.groupId, () => accionEraCorrecta(p.groupId))}
                          className="px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50">Era correcta, la preparo</button>
                      )}
                      {errores[p.groupId] && <p className="w-full text-sm text-red-700">{errores[p.groupId]}</p>}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {d.sinStock.length > 0 && (
              <section className="mt-6">
                <h2 className="text-sm font-semibold text-gray-700 mb-2">Avisados sin stock ({d.sinStock.length})</h2>
                <div className="space-y-3">
                  {d.sinStock.map(p => (
                    <article key={p.groupId} className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                      <p className="w-32 shrink-0 text-base font-semibold text-gray-900">{p.orderNumber}</p>
                      <div className="flex-1 min-w-[14rem]">
                        <Productos p={p} />
                        <p className="mt-1 text-xs text-amber-800">Avisaste: {p.sinStockMotivo || 'sin detalle'}</p>
                      </div>
                      {!soloLectura && (
                        <button type="button" disabled={ocupado === p.groupId} onClick={() => ejecutar(p.groupId, () => accionYaLoTengo(p.groupId))}
                          className="px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50">Ya lo tengo</button>
                      )}
                      {errores[p.groupId] && <p className="w-full text-sm text-red-700">{errores[p.groupId]}</p>}
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {pestana === 'listos' && d && (
          <>
            <input type="search" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar por pedido o tracking"
              className="w-full sm:w-72 mb-3 px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white" />
            <h2 className="text-sm font-semibold text-gray-700 mb-2">Listos, esperan a Andreani ({d.listos.length})</h2>
            {d.listos.filter(coincide).length === 0 ? <p className="text-sm text-gray-400 mb-6">Nada esperando el retiro.</p> : (
              <div className="space-y-2 mb-6">
                {d.listos.filter(coincide).map(p => (
                  <article key={p.groupId} className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-1">
                    <p className="w-32 shrink-0 text-sm font-semibold text-gray-900">{p.orderNumber}</p>
                    <p className="flex-1 min-w-[14rem] text-sm text-gray-700">{p.items.map(i => `${i.cantidad}× ${i.titulo}`).join(' · ')}</p>
                    <p className="text-xs text-gray-500">{p.preparadoNombre ?? '—'} · {p.preparadoAt ? cuando(p.preparadoAt, ahoraISO) : ''} · <span className="font-mono">{p.tracking}</span></p>
                    {!soloLectura && p.puedeDeshacer && (
                      <button type="button" disabled={ocupado === p.groupId} onClick={() => ejecutar(p.groupId, () => accionDeshacer(p.groupId))}
                        className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50">Deshacer</button>
                    )}
                    {errores[p.groupId] && <p className="w-full text-sm text-red-700">{errores[p.groupId]}</p>}
                  </article>
                ))}
              </div>
            )}
            <h2 className="text-sm font-semibold text-gray-700 mb-2">Retirados por Andreani, últimos 30 días ({d.despachados.length})</h2>
            {d.despachados.filter(coincide).length === 0 ? <p className="text-sm text-gray-400">Todavía no hay retiros.</p> : (
              <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
                {d.despachados.filter(coincide).map(p => (
                  <div key={p.groupId} className="px-4 py-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                    <span className="w-32 shrink-0 font-medium text-gray-800">{p.orderNumber}</span>
                    <span className="flex-1 min-w-[14rem] text-gray-600">{p.items.map(i => `${i.cantidad}× ${i.titulo}`).join(' · ')}</span>
                    <span className="text-xs text-gray-500">{p.despachadoAt ? `retirado ${cuando(p.despachadoAt, ahoraISO)}` : ''}{p.preparadoAt ? '' : ' · sin marcar'} · <span className="font-mono">{p.tracking ?? 'sin etiqueta'}</span></span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {pestana === 'tablero' && (tablero ? <Tablero t={tablero} /> : <p className="text-sm text-gray-500">No pudimos cargar el tablero.</p>)}
      </div>
    </div>
  )
}

function Dato({ titulo, valor, nota, color = 'text-gray-900' }: { titulo: string; valor: string; nota?: string; color?: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
      <p className="text-xs text-gray-500">{titulo}</p>
      <p className={`text-2xl font-semibold tabular-nums ${color}`}>{valor}</p>
      {nota && <p className="text-[11px] text-gray-400">{nota}</p>}
    </div>
  )
}

function Tablero({ t }: { t: TableroDeposito }) {
  const tope = Math.max(1, ...t.serie.map(s => Math.max(s.recibidos, s.preparados)))
  const pct = (r: { pct: number | null }) => (r.pct === null ? '—' : `${r.pct} %`)
  const sube = t.enElDia.semana.pct !== null && t.enElDia.anterior.pct !== null ? t.enElDia.semana.pct - t.enElDia.anterior.pct : null
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">Números de todo el depósito. Un pedido cuenta para el día hábil en que quedó listo para preparar (después de las 18 hs, para el día siguiente).</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Dato titulo="Recibidos hoy" valor={String(t.hoy.recibidos)} nota={`día ${diaMes(t.hoy.dia)}`} />
        <Dato titulo="Preparados hoy" valor={String(t.hoy.preparados)} nota="tildados hoy, de cualquier día" color="text-green-700" />
        <Dato titulo="Pendientes de hoy" valor={String(t.hoy.pendientes)} color="text-amber-700" />
        <Dato titulo="De días anteriores" valor={String(t.hoy.anteriores)} nota="siguen sin preparar" color={t.hoy.anteriores > 0 ? 'text-red-700' : 'text-gray-900'} />
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4">
        <p className="text-sm font-semibold text-gray-800">Preparados el mismo día</p>
        <p className="text-xs text-gray-500 mb-3">De los pedidos recibidos, cuántos se marcaron preparados antes de terminar ese día.</p>
        <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
          <div>
            <p className="text-4xl font-semibold tabular-nums text-gray-900">{pct(t.enElDia.semana)}</p>
            <p className="text-xs text-gray-500">esta semana · {t.enElDia.semana.enElDia} de {t.enElDia.semana.total}</p>
          </div>
          <div>
            <p className="text-2xl font-semibold tabular-nums text-gray-500">{pct(t.enElDia.anterior)}</p>
            <p className="text-xs text-gray-500">semana anterior · {t.enElDia.anterior.enElDia} de {t.enElDia.anterior.total}</p>
          </div>
          {sube !== null && sube !== 0 && (
            <p className={`text-sm font-medium ${sube > 0 ? 'text-green-700' : 'text-amber-700'}`}>{sube > 0 ? `▲ ${sube} puntos mejor que la semana anterior` : `▼ ${-sube} puntos por debajo de la semana anterior`}</p>
          )}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4">
        <p className="text-sm font-semibold text-gray-800 mb-1">Últimos 14 días hábiles</p>
        <p className="text-xs text-gray-500 mb-3"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-gray-300 mr-1 align-middle" />recibidos <span className="inline-block w-2.5 h-2.5 rounded-sm bg-green-600 ml-3 mr-1 align-middle" />preparados</p>
        <div className="flex items-end gap-1.5 h-32">
          {t.serie.map(s => (
            <div key={s.dia} className="flex-1 flex flex-col items-center justify-end h-full" title={`${diaMes(s.dia)}: ${s.recibidos} recibidos, ${s.preparados} preparados`}>
              <div className="w-full flex items-end justify-center gap-0.5 flex-1">
                <div className="w-1/2 bg-gray-300 rounded-t-sm" style={{ height: `${(s.recibidos / tope) * 100}%` }} />
                <div className="w-1/2 bg-green-600 rounded-t-sm" style={{ height: `${(s.preparados / tope) * 100}%` }} />
              </div>
              <span className="mt-1 text-[10px] text-gray-400 tabular-nums">{diaMes(s.dia)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Dato titulo="Tiempo de listo a preparado" valor={t.medianaHorasSemana === null ? '—' : `${numero(t.medianaHorasSemana)} h`} nota="mediana de la semana, en horas hábiles (lun a vie, 8 a 18)" />
        <Dato titulo="Retirados sin marcar" valor={String(t.retiradosSinMarcar)} nota="Andreani se los llevó sin el tilde · últimos 30 días" />
        <Dato titulo="Avisos de «no lo tengo»" valor={String(t.sinStockMes)} nota="este mes" />
        <Dato titulo="Etiquetas por error" valor={String(t.erroresMes)} nota="este mes" />
      </div>
    </div>
  )
}
