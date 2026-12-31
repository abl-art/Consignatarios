'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { FilaDevolucion, SeguimientoAndreani } from '@/lib/actions/devoluciones'
import { setRecibidoWhGo, setDevolucionResuelta, eliminarDevolucionManual, refrescarFilaDevolucion } from '@/lib/actions/devoluciones'
import { formatearDuracion, separarResueltos, etiquetaCircuitoDevolucion, detalleCircuitoDevolucion, promedioHorasDevolucion, textoRetiro, ETIQUETA_MOTIVO_CIERRE, type MotivoCierre } from '@/lib/devoluciones'
import { etiquetaDevolucion, claseDevolucion } from '@/lib/estados-andreani'
import BotonAnularOrden from './BotonAnularOrden'
import BotonCargarDevolucion from './BotonCargarDevolucion'

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

// "hace 3 h" / "hace 2 d" — cuándo se consultó Andreani por última vez.
function haceCuanto(iso: string): string {
  const horas = (Date.now() - new Date(iso).getTime()) / 3_600_000
  if (horas < 1) return 'hace minutos'
  if (horas < 24) return `hace ${Math.floor(horas)} h`
  return `hace ${Math.floor(horas / 24)} d`
}

// Color del estado actual según dónde está en el circuito. Lo malo ("No
// retirado") se chequea antes que lo bueno: "retirado" es substring de ambos.
function colorEstado(estado: string | null): string {
  if (!estado) return 'bg-gray-100 text-gray-500 border-gray-200'
  const e = estado.toLowerCase()
  if (e.includes('no retirado') || e.includes('rezago')) return 'bg-red-50 text-red-700 border-red-200'
  if (e.includes('entregado') || e.includes('devuelto') || e.includes('retirado')) return 'bg-green-50 text-green-700 border-green-200'
  if (e.includes('pendiente')) return 'bg-amber-50 text-amber-700 border-amber-200'
  return 'bg-blue-50 text-blue-700 border-blue-200'
}

const BANDERAS: Record<string, { label: string; title: string }> = {
  stock_sin_retorno: { label: '⚠️ Stock sin retorno', title: 'El equipo se entregó al cliente pero ya figura DISPONIBLE en stock — riesgo de doble venta si no volvió físicamente.' },
  trustonic_activo_anulada: { label: '⚠️ Trustonic activo', title: 'La orden está anulada pero el equipo sigue ACTIVE en Trustonic — en manos del cliente sin bloquear.' },
  devolucion_sin_movimiento: { label: '⚠️ Sin movimiento', title: 'La etiqueta de devolución se generó pero Andreani no registra ningún evento — el circuito nunca arrancó.' },
  rendicion_fallida: { label: '⚠️ Rendición fallida', title: 'Andreani intentó entregar el equipo en nuestra oficina y no pudo (ver motivo en la columna Devolución) — suele ser la dirección de rendición mal cargada.' },
}

// Seguimiento de un tracking: estado actual + secuencia de estados con su duración,
// y link al seguimiento público de Andreani para verificar. En el circuito de
// devolución los estados crudos de Andreani se traducen a la semántica real:
// "Ingresado" = el cliente despachó en SU sucursal, "Retirado" = la RENDICIÓN
// en nuestra oficina (el "domicilio" de los textos de Andreani es el nuestro).
function Seguimiento({ s, circuito }: { s: SeguimientoAndreani; circuito?: 'entrega' | 'devolucion' }) {
  if (!s.tracking) return <span className="text-gray-400 text-xs">— sin envío</span>
  const esDevolucion = circuito === 'devolucion'
  const etiqueta = (estado: string) => (esDevolucion ? etiquetaCircuitoDevolucion(estado) : estado)
  const detalle = (estado: string) => (esDevolucion ? detalleCircuitoDevolucion(estado) ?? undefined : undefined)
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span
          className={`inline-block px-1.5 py-0.5 rounded-full border text-[11px] font-medium ${colorEstado(s.estadoActual)}`}
          title={s.estadoActual ? detalle(s.estadoActual) : undefined}
        >
          {s.consultado ? (s.estadoActual ? etiqueta(s.estadoActual) : 'sin datos') : 'no consultado'}
        </span>
        <a
          href={`https://www.andreani.com/envio/${s.tracking}`}
          target="_blank"
          rel="noreferrer"
          className="text-[11px] text-blue-600 hover:underline font-mono"
          title="Ver seguimiento oficial en Andreani"
        >
          {s.tracking} ↗
        </a>
      </div>
      {esDevolucion && s.sucursalDespacho && (
        <div className="text-[10px] text-gray-500" title="Sucursal Andreani donde el cliente entregó el paquete">
          📦 despachada por el cliente en {s.sucursalDespacho}
        </div>
      )}
      {esDevolucion && s.rendicionFallida && (
        <div
          className="text-[10px] text-red-700"
          title="Andreani intentó entregar el equipo en nuestra oficina y no pudo — revisar la dirección de rendición"
        >
          ⚠️ rendición fallida {fecha(s.rendicionFallida.fecha)}{s.rendicionFallida.motivo ? `: ${s.rendicionFallida.motivo}` : ''}
        </div>
      )}
      {s.tramos.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] text-gray-600">
          {s.tramos.map((t, i) => (
            <span key={i} className="whitespace-nowrap" title={detalle(t.estado)}>
              <span className={t.enCurso ? 'font-semibold text-gray-900' : ''}>{etiqueta(t.estado)}</span>
              <span className="text-gray-400"> {formatearDuracion(t.horas)}{t.enCurso ? '…' : ''}</span>
              {i < s.tramos.length - 1 && <span className="text-gray-300"> →</span>}
            </span>
          ))}
        </div>
      )}
      {s.totalHoras > 0 && (
        <div className="text-[10px] text-gray-400">
          total {formatearDuracion(s.totalHoras)}
          {s.consultadoAt && <span title="Última consulta a Andreani (el cron refresca a diario; ⟳ Actualizar consulta en vivo)"> · consultado {haceCuanto(s.consultadoAt)}</span>}
        </div>
      )}
    </div>
  )
}

// Refresco en vivo de UNA fila contra Andreani y Pedro (la pestaña lee de un
// cache que el cron refresca a diario — este botón es para mirar un caso al
// segundo sin esperar la próxima corrida).
function BotonActualizar({ d }: { d: FilaDevolucion }) {
  const router = useRouter()
  const [enviando, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const actualizar = () => {
    setError(null)
    startTransition(async () => {
      const res = await refrescarFilaDevolucion({
        outTracking: d.entrega.tracking,
        retTracking: d.devolucion.tracking,
        orderNumber: d.orderNumber,
      })
      if (res.error) setError(res.error)
      else router.refresh()
    })
  }

  return (
    <div>
      <button
        disabled={enviando}
        onClick={actualizar}
        className="px-2 py-0.5 rounded border border-gray-300 text-xs text-gray-600 hover:bg-gray-100 whitespace-nowrap disabled:opacity-40"
        title="Consultar Andreani y Pedro en vivo para esta fila (sin esperar la corrida diaria)"
      >
        {enviando ? '…' : '⟳ Actualizar'}
      </button>
      {error && <div className="text-[10px] text-red-600 max-w-[140px]">{error}</div>}
    </div>
  )
}

// Tilde manual (devoluciones_seguimiento en Supabase, clave = tracking del
// retorno): el equipo entró físicamente al depósito de GOcuotas.
function RecibidoWhCheck({ tracking, recibido }: { tracking: string | null; recibido: boolean }) {
  const [checked, setChecked] = useState(recibido)
  const [pending, startTransition] = useTransition()
  if (!tracking) return <span className="text-gray-400" title="Sin tracking de devolución no se puede guardar el tilde">—</span>
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={pending}
      onChange={(e) => {
        const valor = e.target.checked
        setChecked(valor)
        startTransition(async () => {
          const res = await setRecibidoWhGo(tracking, valor)
          if (res.error) setChecked(!valor)
        })
      }}
      className="w-4 h-4 accent-green-600 cursor-pointer"
      title="Tildar cuando el equipo se recibió físicamente en el depósito de GOcuotas"
    />
  )
}

// Estado reportado por Pedro (webhook de GOcelular) para la orden: segunda
// fuente de control, independiente de lo que diga Andreani. Nada se muestra
// si no hay dato.
function PedroChip({ estado }: { estado: string | null }) {
  const etiqueta = etiquetaDevolucion(estado)
  if (!etiqueta) return null
  const clase = claseDevolucion(estado)
  const cls =
    clase === 'ok' ? 'bg-green-50 text-green-700 border-green-200'
    : clase === 'mal' ? 'bg-red-50 text-red-700 border-red-200'
    : 'bg-gray-50 text-gray-600 border-gray-200'
  return (
    <span
      className={`inline-block px-1.5 py-0.5 rounded-full border text-[11px] font-medium ${cls}`}
      title="Estado reportado por Pedro (GOcelular) — segunda fuente de control, solo informativo (no condiciona Anular orden)"
    >
      {clase === 'mal' ? '⚠️ ' : ''}{etiqueta}
    </span>
  )
}

// Devolución disparada desde el 360 por el webhook: chip de modalidad + link a
// la etiqueta PDF (en sucursal se la manda al cliente para pegar en el paquete).
function PedidaWebhookChip({ orderNumber, pedida }: { orderNumber: string; pedida: { modalidad: string; estado: string | null } | null }) {
  if (!pedida) return null
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className="inline-block px-1.5 py-0.5 rounded-full border text-[11px] font-medium bg-indigo-50 text-indigo-700 border-indigo-200"
        title="Devolución pedida desde el 360 por el webhook de GOcelular"
      >
        360 · {pedida.modalidad}
      </span>
      <a
        href={`/compras/envios/etiqueta-devolucion?order=${encodeURIComponent(orderNumber)}`}
        target="_blank"
        rel="noreferrer"
        className="text-[11px] text-indigo-700 hover:underline whitespace-nowrap"
        title="Descargar la etiqueta PDF de la devolución (para mandarle al cliente)"
      >
        🏷 etiqueta
      </a>
    </span>
  )
}

// Chip de las devoluciones cargadas a mano (botón "Cargar devolución") con su
// baja en dos pasos, por si se cargó con un pedido o tracking equivocado.
function ChipCargaExterna({ tracking }: { tracking: string | null }) {
  const router = useRouter()
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, startTransition] = useTransition()

  const quitar = () => {
    if (!tracking) return
    startTransition(async () => {
      const res = await eliminarDevolucionManual(tracking)
      if (!res.error) router.refresh()
      setConfirmando(false)
    })
  }

  return (
    <span className="inline-flex items-center gap-1 mt-1">
      <span
        className="inline-block px-1.5 py-0.5 rounded-full border text-[11px] font-medium bg-purple-50 text-purple-700 border-purple-200"
        title="Devolución generada por fuera de GOcelular, cargada a mano con el botón «Cargar devolución»"
      >
        ✍ carga externa
      </span>
      {tracking && (confirmando ? (
        <>
          <button
            disabled={enviando}
            onClick={quitar}
            className="text-[11px] font-bold text-red-700 hover:text-red-800 disabled:opacity-40"
            title="Confirmar: quitar esta devolución cargada a mano"
          >
            {enviando ? '…' : '¿quitar?'}
          </button>
          {!enviando && (
            <button onClick={() => setConfirmando(false)} className="text-[11px] text-gray-400 hover:text-gray-600" title="Cancelar">
              ✕
            </button>
          )}
        </>
      ) : (
        <button
          onClick={() => setConfirmando(true)}
          className="text-[11px] text-gray-400 hover:text-red-600"
          title="Quitar esta devolución cargada a mano (p. ej. por error de tipeo)"
        >
          ✕
        </button>
      ))}
    </span>
  )
}

// Resolver con confirmación en dos pasos (mismo patrón que Rescates): ninguna
// devolución se archiva sola por su estado de Andreani — Yami la cierra a
// mano cuando el equipo apareció en el depósito (o el caso quedó gestionado
// por otra vía). En la lista de resueltos el mismo botón reabre sin
// confirmación (acción inocua). Clave = tracking del envío de retorno.
function AccionResuelto({ tracking, resueltoAt, motivo }: { tracking: string | null; resueltoAt: string | null; motivo: MotivoCierre | null }) {
  const router = useRouter()
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  if (!tracking) return <span className="text-gray-400" title="Sin tracking de devolución no se puede guardar el estado">—</span>

  const ejecutar = (resuelto: boolean, conMotivo: MotivoCierre | null = null) => {
    startTransition(async () => {
      const res = await setDevolucionResuelta(tracking, resuelto, conMotivo)
      if (res.error) {
        setError(res.error)
        setConfirmando(false)
      } else {
        router.refresh()
      }
    })
  }

  if (resueltoAt) {
    return (
      <>
      {motivo && (
        <span
          className="block mb-1 px-1.5 py-0.5 rounded-full border text-[11px] font-medium bg-amber-50 text-amber-800 border-amber-200 whitespace-nowrap w-fit"
          title="Andreani fue al domicilio y no se llevó el equipo. El cliente se queda con el producto: no vuelve al depósito ni cambia el stock o la orden."
        >
          {ETIQUETA_MOTIVO_CIERRE[motivo]}
        </span>
      )}
      <button
        disabled={enviando}
        onClick={() => ejecutar(false)}
        className="px-2 py-0.5 rounded border border-gray-300 text-xs text-gray-600 hover:bg-gray-100 whitespace-nowrap disabled:opacity-40"
        title={`Resuelto el ${fecha(resueltoAt)} — volver a gestión`}
      >
        {enviando ? '…' : '↩ Reabrir'}
      </button>
      </>
    )
  }

  return (
    <div className={confirmando ? 'flex flex-col items-start gap-1' : 'flex items-center gap-1'}>
      {confirmando ? (
        <>
          <button
            disabled={enviando}
            onClick={() => ejecutar(true)}
            className="px-2 py-0.5 rounded text-xs font-bold text-white whitespace-nowrap bg-green-600 hover:bg-green-700 disabled:opacity-50"
            title="Confirmar: el equipo apareció en el depósito (o el caso quedó gestionado) — pasa a la lista de resueltos"
          >
            {enviando ? '…' : 'Equipo recibido / caso cerrado'}
          </button>
          <button
            disabled={enviando}
            onClick={() => ejecutar(true, 'retiro_no_realizado')}
            className="px-2 py-0.5 rounded text-xs font-bold text-white whitespace-nowrap bg-amber-600 hover:bg-amber-700 disabled:opacity-50"
            title="Andreani fue y no se llevó el equipo. Pasa a resueltos con ese motivo; no lo marca como recibido ni cambia el stock o la orden."
          >
            {enviando ? '…' : 'Retiro no realizado'}
          </button>
          {!enviando && (
            <button onClick={() => setConfirmando(false)} className="text-xs text-gray-400 hover:text-gray-600 px-0.5" title="Cancelar">
              ✕
            </button>
          )}
        </>
      ) : (
        <button
          onClick={() => { setConfirmando(true); setError(null) }}
          className="px-2 py-0.5 rounded border border-gray-300 text-xs text-gray-600 hover:bg-gray-100 whitespace-nowrap"
          title="Marcar como resuelto: el equipo apareció en el depósito (o el caso quedó gestionado por otra vía)"
        >
          ✓ Resolver
        </button>
      )}
      {error && <span className="text-[10px] text-red-600 max-w-[140px]">{error}</span>}
    </div>
  )
}

export default function DevolucionesTable({ devoluciones }: { devoluciones: FilaDevolucion[] }) {
  const { pendientes, resueltas, resumen } = useMemo(() => {
    const { pendientes, resueltas } = separarResueltos(devoluciones)
    // Tiempo promedio punta a punta de las devoluciones ya cerradas a mano en
    // las que el equipo volvió (los «retiro no realizado» no cuentan)
    const promedioHoras = promedioHorasDevolucion(resueltas)
    return {
      pendientes,
      resueltas,
      resumen: {
        pendientes: pendientes.length,
        conAlerta: devoluciones.filter(d => d.banderas.length > 0).length,
        sinMovimiento: devoluciones.filter(d => d.banderas.includes('devolucion_sin_movimiento')).length,
        promedioHoras,
      },
    }
  }, [devoluciones])

  if (devoluciones.length === 0) {
    return (
      <div className="space-y-3">
        <div className="flex justify-end"><BotonCargarDevolucion /></div>
        <p className="text-sm text-gray-500">No hay devoluciones registradas.</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end"><BotonCargarDevolucion /></div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tarjeta label="Pendientes / gestión" valor={String(resumen.pendientes)} />
        <Tarjeta label="Con alerta" valor={String(resumen.conAlerta)} color={resumen.conAlerta > 0 ? 'text-red-600' : undefined} />
        <Tarjeta label="Sin movimiento" valor={String(resumen.sinMovimiento)} color={resumen.sinMovimiento > 0 ? 'text-amber-600' : undefined} />
        <Tarjeta label="Tiempo prom. devolución" valor={resumen.promedioHoras > 0 ? formatearDuracion(resumen.promedioHoras) : '—'} />
      </div>

      <p className="text-xs text-gray-500">
        Los dos seguimientos salen de un cache que se refresca a diario contra la API pública de Andreani (los circuitos ya terminados no se
        re-consultan); el botón «⟳ Actualizar» de cada fila consulta en vivo al momento. El circuito de devolución se lee así: el cliente despacha el
        paquete en SU sucursal Andreani («Despachada por el cliente») y Andreani lo entrega en nuestra oficina («Rendida en oficina» = ya lo tenemos).
        El estado de Pedro es una segunda fuente de control. Ninguna devolución se archiva sola: marcá «✓ Resolver» recién cuando el caso quedó cerrado.
        Si Andreani fue y no se llevó el equipo, cerrala con «Retiro no realizado»: queda en Resueltos con ese motivo y no cambia stock ni orden.
        Las devoluciones pedidas desde el admin de GOmarket entran solas. Las generadas por fuera (lado GOcuotas) no: cargalas con «+ Cargar devolución».
      </p>

      {pendientes.length > 0 ? (
        <TablaDevoluciones filas={pendientes} />
      ) : (
        <p className="text-sm text-green-700">✓ No hay devoluciones pendientes de gestión.</p>
      )}

      {resueltas.length > 0 && (
        <details className="border border-gray-200 rounded-lg">
          <summary className="cursor-pointer px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 select-none">
            ✓ Resueltos ({resueltas.length})
          </summary>
          <div className="px-3 pb-3">
            <TablaDevoluciones filas={resueltas} />
          </div>
        </details>
      )}
    </div>
  )
}

function TablaDevoluciones({ filas }: { filas: FilaDevolucion[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="text-left text-gray-500 border-b">
            <th className="py-2 pr-3 font-medium">Orden / Cliente</th>
            <th className="py-2 pr-3 font-medium">Producto / IMEI</th>
            <th className="py-2 pr-3 font-medium">🚚 Entrega</th>
            <th className="py-2 pr-3 font-medium">↩️ Devolución</th>
            <th className="py-2 pr-3 font-medium" title="Estado reportado por Pedro (GOcelular) — segunda fuente de control">Pedro</th>
            <th className="py-2 pr-3 font-medium text-center" title="El producto se recibió físicamente en el depósito">Recibido en depósito</th>
            <th className="py-2 pr-3 font-medium">Alertas</th>
            <th className="py-2 pr-3 font-medium" title="Marcar como resuelto cuando el caso quedó cerrado">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((d, i) => (
            <tr key={i} className="border-b align-top hover:bg-gray-50">
              <td className="py-2 pr-3">
                <div className="font-mono text-gray-900">
                  {d.orderNumber}
                  {d.origen === 'gomarket' && <span className="ml-1.5 px-1.5 py-0.5 rounded-full border font-sans text-[10px] font-medium bg-violet-50 text-violet-700 border-violet-200">GOmarket</span>}
                </div>
                {d.gocuotasOrderId && (
                  <div className="text-[11px] text-gray-500">GO #{d.gocuotasOrderId}{d.ordenAnulada && <span className="ml-1 text-red-600 font-medium">anulada</span>}</div>
                )}
                <div className="text-[11px] text-gray-600">{d.cliente}</div>
                {(d.ciudad || d.provincia) && <div className="text-[10px] text-gray-400">{[d.ciudad, d.provincia].filter(Boolean).join(', ')}</div>}
                <div className="text-[10px] text-gray-400">dev. {fecha(d.returnCreadoAt)}</div>
              </td>
              <td className="py-2 pr-3">
                <div className="text-gray-800">{d.producto}</div>
                {d.imei && <div className="font-mono text-[10px] text-gray-400">{d.imei}</div>}
                {d.inventarioStatus && <div className="text-[10px] text-gray-400">stock: {d.inventarioStatus}</div>}
              </td>
              <td className="py-2 pr-3 min-w-[220px]"><Seguimiento s={d.entrega} /></td>
              <td className="py-2 pr-3 min-w-[220px]">
                <Seguimiento s={d.devolucion} circuito="devolucion" />
                {d.trackingCaja2 && <div className="text-[10px] text-gray-500">Caja 2: <span className="font-mono">{d.trackingCaja2}</span></div>}
                {d.retiro && (
                  <div className="mt-1 text-[11px] text-gray-600">
                    {textoRetiro(d.retiro)}
                    {d.retiro.error && <span className="block text-red-700">GOmarket informó un error al pedirla: {d.retiro.error}</span>}
                  </div>
                )}
                {d.trackingManual && (
                  <span
                    className="inline-block mt-1 px-1.5 py-0.5 rounded-full border text-[11px] font-medium bg-amber-50 text-amber-700 border-amber-200"
                    title="Tracking recargado A MANO en andreani.com (op. 1172302) — el envío generado por el circuito falló y este es el seguimiento vigente"
                  >
                    ✍ recarga manual
                  </span>
                )}
                {d.origenManual && <ChipCargaExterna tracking={d.devolucion.tracking} />}
              </td>
              <td className="py-2 pr-3">
                {d.origen === 'gomarket' ? (
                  <span className="text-gray-400" title="El control de Pedro es solo para pedidos de GOcelular">—</span>
                ) : (
                  <div className="space-y-1">
                    <PedroChip estado={d.pedroEstado} />
                    <PedidaWebhookChip orderNumber={d.orderNumber} pedida={d.pedidaWebhook} />
                  </div>
                )}
              </td>
              <td className="py-2 pr-3 text-center"><RecibidoWhCheck tracking={d.devolucion.tracking} recibido={d.recibidoWhGo} /></td>
              <td className="py-2 pr-3">
                {d.banderas.length === 0 && !d.banderaPedro ? (
                  <span className="text-green-600 text-[11px]">✓ ok</span>
                ) : (
                  <div className="space-y-1">
                    {d.banderas.map(b => (
                      <span
                        key={b}
                        className="block text-[11px] text-red-700 cursor-help"
                        title={BANDERAS[b]?.title ?? b}
                      >
                        {BANDERAS[b]?.label ?? b}
                      </span>
                    ))}
                    {d.banderaPedro && (
                      <span
                        className="block text-[11px] text-red-700 cursor-help"
                        title="Discrepancia entre el estado de Andreani y el reportado por Pedro"
                      >
                        ⚠️ {d.banderaPedro}
                      </span>
                    )}
                  </div>
                )}
              </td>
              <td className="py-2 pr-3">
                <div className="space-y-1">
                  <AccionResuelto tracking={d.devolucion.tracking} resueltoAt={d.resueltoAt} motivo={d.resueltoMotivo ?? null} />
                  <BotonActualizar d={d} />
                  {/* La anulación de GOmarket se hace desde Arrepentimientos, con sus credenciales */}
                  {!d.ordenAnulada && d.origen !== 'gomarket' && (
                    <BotonAnularOrden
                      gocuotasOrderId={d.gocuotasOrderId}
                      gocuotasStatus={d.gocuotasStatus}
                      orderNumber={d.orderNumber}
                      devolucionEstado={d.pedroEstado}
                    />
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Tarjeta({ label, valor, color }: { label: string; valor: string; color?: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-3">
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className={`text-xl font-bold ${color ?? 'text-gray-900'}`}>{valor}</div>
    </div>
  )
}
