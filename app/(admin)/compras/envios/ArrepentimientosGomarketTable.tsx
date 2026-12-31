'use client'

// Arrepentimientos de GOmarket: sin gestionar arriba (el pedido más viejo
// primero), gestionados en 360 que GOmarket todavía no cerró, y resueltos
// colapsados. «Marcar gestionado» solo anota en 360 qué se hizo, cuándo y
// quién: la anulación real se hace en la app de GOmarket. Muestra datos del
// cliente (nombre): no loguear.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { LABEL_ETAPA, type PedidoGomarket } from '@/lib/envios-gomarket'
import type { AvisoNoEntregar } from '@/lib/despacho-genesio'
import { textoRetiro, type DevolucionDePedido } from '@/lib/devoluciones'
import {
  ACCION_ANULADA_POR_API,
  ACCIONES_GESTION_ARREP_GOMARKET,
  NOTA_MAX_GESTION,
  puedeAnularOrdenGomarket,
  separarArrepGomarket,
  type GestionArrepGomarket,
} from '@/lib/arrepentimientos-gomarket'
import { anularOrdenArrepGomarket, marcarGestionadoArrepGomarket, reabrirArrepGomarket } from '@/lib/actions/arrepentimientos-gomarket'

function fechaCorta(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('es-AR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires',
  })
}

function Tracking({ tracking }: { tracking: string | null }) {
  if (!tracking) return <span className="text-gray-300">—</span>
  return (
    <a
      href={`https://www.andreani.com/envio/${tracking}`}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-xs text-blue-600 hover:underline"
    >
      {tracking}
    </a>
  )
}

/** Qué hay que hacer según dónde está el paquete. */
function situacion(p: PedidoGomarket): string {
  if (p.estadoCrudo === 'cancel_requested') return 'Cancelación pedida: falta que GOmarket la cierre'
  if (p.etapa === 'expedido' || p.etapa === 'en_transito') return 'En viaje: corresponde rescate'
  if (p.etapa === 'entregado') return 'Entregado: corresponde devolución'
  if (p.deposito === 'Local') return p.tracking ? 'En el local con etiqueta: frenar el despacho' : 'En el local: frenar el despacho'
  return 'En depósito Andreani: frenar el despacho'
}

/** Genesio ya había preparado el paquete: ¿confirmaron en su portal que lo apartaron? */
function MarcaGenesio({ aviso }: { aviso: AvisoNoEntregar | undefined }) {
  if (!aviso) return null
  return aviso.apartadoAt ? (
    <span className="mt-1 inline-block px-1.5 py-0.5 rounded-full border text-[11px] bg-emerald-50 text-emerald-800 border-emerald-200" title="El operador de Genesio confirmó en su portal que apartó el paquete.">
      Genesio lo apartó · {fechaCorta(aviso.apartadoAt)}{aviso.apartadoPor ? ` · ${aviso.apartadoPor}` : ''}
    </span>
  ) : (
    <span className="mt-1 inline-block px-1.5 py-0.5 rounded-full border text-[11px] font-medium bg-red-50 text-red-700 border-red-200" title="Genesio ya había preparado el paquete. En su portal figura como «NO ENTREGAR» y todavía no confirmaron que lo apartaron.">
      Genesio: NO ENTREGAR sin confirmar
    </span>
  )
}

/** La devolución ya se pidió en GOmarket: su seguimiento y cuándo retira Andreani. */
function MarcaDevolucion({ d }: { d: DevolucionDePedido | undefined }) {
  if (!d) return null
  return (
    <span className="mt-1 block text-[11px] text-emerald-700">
      <span className="font-medium">Devolución pedida</span> · {fechaCorta(d.pedidaAt)}
      {d.tracking && <span className="block">Vuelve con <Tracking tracking={d.tracking} /></span>}
      {d.retiro && <span className="block text-gray-500">{textoRetiro(d.retiro)}</span>}
    </span>
  )
}

function FilaBase({ p, aviso, devolucion }: { p: PedidoGomarket; aviso?: AvisoNoEntregar; devolucion?: DevolucionDePedido }) {
  return (
    <>
      <td className="px-4 py-2.5 text-xs whitespace-nowrap">{fechaCorta(p.arrepPedidoAt)}</td>
      <td className="px-4 py-2.5 font-mono text-xs text-gray-900 whitespace-nowrap">{p.orderNumber}</td>
      <td className="px-4 py-2.5 text-gray-900">{p.cliente}</td>
      <td className="px-4 py-2.5 text-xs text-gray-600">{p.productos}</td>
      <td className="px-4 py-2.5 text-xs text-gray-600">
        {LABEL_ETAPA[p.etapa]} · {p.deposito}
        <span className="block text-[11px] text-gray-400">{situacion(p)}</span>
        <MarcaGenesio aviso={aviso} />
        <MarcaDevolucion d={devolucion} />
      </td>
      <td className="px-4 py-2.5"><Tracking tracking={p.tracking} /></td>
    </>
  )
}

const TH = 'text-left px-4 py-3'

export default function ArrepentimientosGomarketTable({
  pedidos,
  gestiones,
  avisosGenesio = {},
  devoluciones = {},
  anularHabilitado,
}: {
  /** Devolución ya pedida en GOmarket, por pedido: lo saca de «Sin gestionar» */
  devoluciones?: Record<string, DevolucionDePedido>
  /** Paquetes que Genesio ya había preparado: si confirmaron o no que los apartaron */
  avisosGenesio?: Record<string, AvisoNoEntregar>
  pedidos: PedidoGomarket[]
  gestiones: Record<string, GestionArrepGomarket>
  /** false mientras no estén cargadas las credenciales de GOcuotas para GOmarket */
  anularHabilitado: boolean
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [abierto, setAbierto] = useState<string | null>(null)
  const [accion, setAccion] = useState<string>(ACCIONES_GESTION_ARREP_GOMARKET[0])
  const [nota, setNota] = useState('')
  const [reabrir, setReabrir] = useState<string | null>(null)
  const [anular, setAnular] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [verResueltos, setVerResueltos] = useState(false)

  if (pedidos.length === 0) return null
  const { sinGestionar, gestionados, resueltos } = separarArrepGomarket(pedidos, gestiones, new Set(Object.keys(devoluciones)))

  const abrir = (orderNumber: string) => {
    setAbierto(orderNumber)
    setAccion(ACCIONES_GESTION_ARREP_GOMARKET[0])
    setNota('')
    setReabrir(null)
    setAnular(null)
    setError(null)
  }

  const guardar = (orderNumber: string) => {
    startTransition(async () => {
      const res = await marcarGestionadoArrepGomarket(orderNumber, accion, nota)
      if (res.error) setError(res.error)
      else {
        setAbierto(null)
        setError(null)
        router.refresh()
      }
    })
  }

  const ejecutarReabrir = (orderNumber: string) => {
    if (reabrir !== orderNumber) {
      setReabrir(orderNumber)
      setAnular(null)
      setAbierto(null)
      setError(null)
      return
    }
    startTransition(async () => {
      const res = await reabrirArrepGomarket(orderNumber)
      if (res.error) setError(res.error)
      else {
        setReabrir(null)
        router.refresh()
      }
    })
  }

  const botonAnular = (p: PedidoGomarket) => {
    const guard = puedeAnularOrdenGomarket(p)
    const motivo = !anularHabilitado
      ? 'Falta cargar las credenciales de la API de GOcuotas para GOmarket'
      : guard.ok ? 'Reembolso TOTAL de la orden por API GOcuotas (no se puede deshacer)' : guard.error
    const armado = anular === p.orderNumber
    return (
      <button
        onClick={() => {
          if (!armado) {
            setAnular(p.orderNumber)
            setAbierto(null)
            setReabrir(null)
            setError(null)
            return
          }
          startTransition(async () => {
            const res = await anularOrdenArrepGomarket(p.orderNumber)
            if (res.error) setError(res.error)
            else setError(null)
            setAnular(null)
            router.refresh()
          })
        }}
        disabled={!anularHabilitado || !guard.ok || isPending}
        title={motivo}
        className={`text-xs font-medium rounded-lg px-2.5 py-1 mr-1.5 whitespace-nowrap border transition-colors ${
          armado ? 'bg-rose-600 text-white border-rose-600' : 'text-rose-700 bg-rose-50 border-rose-200 hover:bg-rose-100 disabled:opacity-40'
        }`}
      >
        {armado ? '¿Reembolsar TOTAL?' : 'Anular orden'}
      </button>
    )
  }

  const encabezado = (ultima: string) => (
    <thead className="bg-gray-50 border-b border-gray-200 text-xs uppercase tracking-wide text-gray-600">
      <tr>
        <th className={TH}>Solicitud</th>
        <th className={TH}>Pedido</th>
        <th className={TH}>Cliente</th>
        <th className={TH}>Productos</th>
        <th className={TH}>Etapa</th>
        <th className={TH}>Envío</th>
        <th className={ultima === 'Acciones' ? 'text-right px-4 py-3' : TH}>{ultima}</th>
        {ultima !== 'Acciones' && <th className="text-right px-4 py-3">Acciones</th>}
      </tr>
    </thead>
  )

  return (
    <div className="mt-8 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-gray-700">GOmarket ({pedidos.length})</h3>
        <p className="text-xs text-gray-400">
          {sinGestionar.length} sin gestionar · {gestionados.length} gestionados esperando cierre · {resueltos.length} resueltos.
          {anularHabilitado
            ? '«Anular orden» reembolsa el total por la API de GOcuotas; «Marcar gestionado» deja anotado qué se hizo, cuándo y quién.'
            : '«Anular orden» se habilita cuando estén cargadas las credenciales de GOcuotas para GOmarket; mientras tanto la anulación se hace en la app de GOmarket y «Marcar gestionado» deja anotado qué se hizo, cuándo y quién.'}
        </p>
      </div>
      {error && <p className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <h4 className="px-4 pt-4 pb-2 text-sm font-semibold text-gray-900">Sin gestionar ({sinGestionar.length})</h4>
        {sinGestionar.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-6">No queda ninguno sin gestionar</p>
        ) : (
          <table className="w-full text-sm min-w-[860px]">
            {encabezado('Acciones')}
            <tbody className="divide-y divide-gray-100">
              {sinGestionar.map(p => (
                <tr key={p.groupId ?? p.orderNumber} className="hover:bg-gray-50 align-top">
                  <FilaBase p={p} aviso={avisosGenesio[p.orderNumber]} devolucion={devoluciones[p.orderNumber]} />
                  <td className="px-4 py-2.5 text-right">
                    {abierto === p.orderNumber ? (
                      <div className="flex flex-col items-end gap-1.5">
                        <select
                          aria-label="Qué se hizo"
                          value={accion}
                          onChange={e => setAccion(e.target.value)}
                          className="text-xs border border-gray-200 rounded-lg px-1.5 py-1 max-w-[240px]"
                        >
                          {ACCIONES_GESTION_ARREP_GOMARKET.map(a => <option key={a} value={a}>{a}</option>)}
                        </select>
                        <input
                          aria-label="Nota"
                          value={nota}
                          onChange={e => setNota(e.target.value)}
                          maxLength={NOTA_MAX_GESTION}
                          placeholder={accion === 'Otro' ? 'Nota (obligatoria)' : 'Nota (opcional)'}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1 w-[240px]"
                        />
                        <div className="whitespace-nowrap">
                          <button
                            onClick={() => guardar(p.orderNumber)}
                            disabled={isPending}
                            className="text-xs font-medium rounded-lg px-2.5 py-1 mr-1.5 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                          >
                            {isPending ? 'Guardando…' : 'Guardar'}
                          </button>
                          <button
                            onClick={() => setAbierto(null)}
                            disabled={isPending}
                            className="text-xs font-medium rounded-lg px-2.5 py-1 bg-gray-100 text-gray-600 hover:bg-gray-200"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-nowrap">
                      {botonAnular(p)}
                      <button
                        onClick={() => abrir(p.orderNumber)}
                        disabled={isPending}
                        className="text-xs font-medium rounded-lg px-2.5 py-1 whitespace-nowrap bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                      >
                        Marcar gestionado
                      </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {gestionados.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <h4 className="px-4 pt-4 text-sm font-semibold text-gray-900">Gestionados, esperando cierre en GOmarket ({gestionados.length})</h4>
          <p className="px-4 pb-2 text-xs text-gray-400">Pasan solos a Resueltos cuando GOmarket cancela la orden.</p>
          <table className="w-full text-sm min-w-[980px]">
            {encabezado('Gestión')}
            <tbody className="divide-y divide-gray-100">
              {gestionados.map(p => {
                // Sin gestión anotada = entró acá sola porque la devolución ya está pedida
                const g: GestionArrepGomarket | undefined = gestiones[p.orderNumber]
                return (
                  <tr key={p.groupId ?? p.orderNumber} className="hover:bg-gray-50 align-top">
                    <FilaBase p={p} aviso={avisosGenesio[p.orderNumber]} devolucion={devoluciones[p.orderNumber]} />
                    <td className="px-4 py-2.5 text-xs text-gray-700">
                      {g ? (
                        <>
                          <span className="font-medium text-emerald-700">✓ {g.accion}</span>
                          {g.nota && <span className="block text-gray-600">{g.nota}</span>}
                          <span className="block text-[11px] text-gray-400">{fechaCorta(g.gestionadoAt)} · {g.gestionadoPor}</span>
                        </>
                      ) : (
                        <>
                          <span className="font-medium text-emerald-700">✓ Devolución pedida en GOmarket</span>
                          <span className="block text-[11px] text-gray-400">Se sigue en la pestaña Devoluciones</span>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {g?.accion !== ACCION_ANULADA_POR_API && botonAnular(p)}
                      {g && <button
                        onClick={() => ejecutarReabrir(p.orderNumber)}
                        disabled={isPending}
                        className={`text-xs font-medium rounded-lg px-2.5 py-1 transition-colors ${
                          reabrir === p.orderNumber ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        {reabrir === p.orderNumber ? '¿Reabrir?' : 'Reabrir'}
                      </button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <button
          onClick={() => setVerResueltos(v => !v)}
          aria-expanded={verResueltos}
          className="w-full text-left px-4 py-3 text-sm font-medium text-gray-600 hover:bg-gray-50"
        >
          {verResueltos ? '▾' : '▸'} Resueltos ({resueltos.length})
        </button>
        {verResueltos && resueltos.length > 0 && (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-y border-gray-200 text-xs uppercase tracking-wide text-gray-600">
              <tr>
                <th className={TH}>Solicitud</th>
                <th className={TH}>Pedido</th>
                <th className={TH}>Cliente</th>
                <th className={TH}>Resuelto</th>
                <th className={TH}>Cómo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {resueltos.map(p => {
                const g = gestiones[p.orderNumber]
                return (
                  <tr key={p.groupId ?? p.orderNumber} className="text-gray-500">
                    <td className="px-4 py-2 text-xs whitespace-nowrap">{fechaCorta(p.arrepPedidoAt)}</td>
                    <td className="px-4 py-2 font-mono text-xs whitespace-nowrap">{p.orderNumber}</td>
                    <td className="px-4 py-2 text-xs">{p.cliente}</td>
                    <td className="px-4 py-2 text-xs whitespace-nowrap">{fechaCorta(p.arrepResueltoAt)}</td>
                    <td className="px-4 py-2 text-xs">
                      {p.arrepResolucion === 'cancelado' ? 'Orden cancelada en GOmarket' : 'Arrepentimiento levantado en GOmarket'}
                      {g && (
                        <span className="block text-[11px] text-gray-400">
                          Gestionado en 360: {g.accion} · {fechaCorta(g.gestionadoAt)} · {g.gestionadoPor}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
