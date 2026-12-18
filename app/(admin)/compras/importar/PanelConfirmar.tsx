'use client'

import { useId } from 'react'
import Link from 'next/link'
import type { ErrorConfirmacion, ResultadoConfirmacion } from '@/lib/actions/compras-import'
import type { PlanConfirmacion } from '@/lib/compras-import/confirmacion'
import { lineasBorradores, lineasCostos, lineasResumen } from '@/lib/compras-import/pantalla'
import type { ResumenCostos } from '@/lib/compras-import/costos'
import { DESTINOS_NOTA, type DestinoNota } from '@/lib/compras-import/destino-nota'

function fechaHora(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
}

const TIPO: Record<string, string> = { gomarket: 'GoMarket', kit: 'Kit de Seguridad' }

/** Resumen antes de confirmar (4.3), botón Confirmar y resultado. */
export default function PanelConfirmar({
  plan,
  costos,
  bloqueosGenerales,
  filasConBloqueo,
  erroresUI,
  deshabilitadoPor,
  confirmando,
  resultado,
  error,
  onConfirmar,
  onActualizar,
  destino,
}: {
  plan: PlanConfirmacion
  /** Paso 3b: costos que se aplican al confirmar; null = flag apagado */
  costos: ResumenCostos | null
  bloqueosGenerales: string[]
  filasConBloqueo: number
  erroresUI: string[]
  /** Motivo por el que no se puede confirmar ahora (vista desactualizada) */
  deshabilitadoPor: string | null
  confirmando: boolean
  resultado: ResultadoConfirmacion | null
  error: ErrorConfirmacion | null
  onConfirmar: () => void
  onActualizar: () => void
  /** Depósito de la nota de pedido; null = esta confirmación no deja nota (ninguna fila con cantidad) */
  destino: { valor: DestinoNota | ''; onCambio: (d: DestinoNota | '') => void; propuesto: DestinoNota | null; avisos: string[]; proveedorNombre: string } | null
}) {
  const id = useId()

  if (resultado) {
    const c = resultado.contadores
    const lineasNota = lineasBorradores(resultado.borradores)
    return (
      <section aria-labelledby={`${id}-titulo`} className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 md:p-6 text-sm text-emerald-900" role="status">
        <h2 id={`${id}-titulo`} className="text-base font-semibold mb-2">
          {resultado.repetida ? 'Esta confirmación ya estaba aplicada' : 'Lista confirmada'}
        </h2>
        {resultado.repetida ? (
          <p>Ya se había aplicado {fechaHora(resultado.aplicadaAt) ? `el ${fechaHora(resultado.aplicadaAt)}` : 'antes'}: no se escribió nada de nuevo.</p>
        ) : (
          <ul className="list-disc pl-5 space-y-0.5">
            <li>Quedaron registradas {(c.filas ?? 0).toLocaleString('es-AR')} filas de la lista.</li>
            <li>Productos nuevos en el catálogo: {(c.productos_nuevos ?? 0).toLocaleString('es-AR')}.</li>
            <li>Altas pendientes de GoMarket y Kits de Seguridad: {(c.altas_pendientes ?? 0).toLocaleString('es-AR')}.</li>
            <li>Cruces confirmados guardados: {(c.equivalencias ?? 0).toLocaleString('es-AR')}.</li>
            {resultado.costos ? lineasCostos(resultado.costos, 'despues').map(l => <li key={l}>{l}</li>) : <li>Los costos no cambiaron.</li>}
          </ul>
        )}
        {lineasNota.length > 0 && (
          <div className="mt-2">
            <ul className="list-disc pl-5 space-y-0.5">
              {lineasNota.map(l => <li key={l}>{l}</li>)}
            </ul>
            <Link
              href="/compras/gestor?tab=notas"
              className="mt-2 inline-block px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-900 text-white hover:bg-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-2"
            >
              Ver en el Gestor
            </Link>
          </div>
        )}
        {resultado.productosCreados.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer font-medium">Productos creados</summary>
            <ul className="mt-1 text-xs space-y-0.5">
              {resultado.productosCreados.map(p => <li key={p.sku}><span className="font-mono">{p.sku}</span> · {p.nombre}</li>)}
            </ul>
          </details>
        )}
        {resultado.altasPendientes.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer font-medium">Altas pendientes</summary>
            <ul className="mt-1 text-xs space-y-0.5">
              {resultado.altasPendientes.map(a => <li key={`${a.plataforma}|${a.sku}`}><span className="font-mono">{a.sku}</span> · {a.nombre} · {TIPO[a.tipo] ?? a.tipo}</li>)}
            </ul>
          </details>
        )}
        {resultado.avisos.map(a => <p key={a} className="mt-2 text-amber-800">{a}</p>)}
        <p className="mt-3 text-xs text-emerald-800">Las altas pendientes se bajan con «Descargar altas pendientes», en el historial de abajo.</p>
      </section>
    )
  }

  const faltaDestino = !!destino && !destino.valor
  const bloqueado = !plan.puedeConfirmar || erroresUI.length > 0 || !!deshabilitadoPor || confirmando || faltaDestino
  return (
    <section aria-labelledby={`${id}-titulo`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6 space-y-3">
      <div>
        <h2 id={`${id}-titulo`} className="text-base font-semibold text-gray-900">Confirmar</h2>
        <p className="text-xs text-gray-500">
          Escribí la cantidad en lo que comprás, o tildá «Alta» para dar de alta algo sin comprarlo. Solo se crea lo elegido.
        </p>
      </div>

      <div className="text-sm text-gray-800">
        <p className="font-medium">Vas a:</p>
        <ul className="list-disc pl-5 space-y-0.5">
          {lineasResumen(plan, costos).map(l => <li key={l}>{l}</li>)}
        </ul>
      </div>

      {plan.productos.length > 0 && (
        <details className="text-xs text-gray-700">
          <summary className="cursor-pointer font-medium rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">Productos que se crean ({plan.productos.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {plan.productos.map(p => (
              <li key={p.sku}><span className="font-mono">{p.sku}</span> · {p.nombre} · {p.categoria}{p.filas.length > 1 ? ` · filas ${p.filas.join(', ')}` : ''}{p.productoExistente ? ' (ya creado en un intento anterior)' : ''}</li>
            ))}
          </ul>
        </details>
      )}
      {plan.altas.length > 0 && (
        <details className="text-xs text-gray-700">
          <summary className="cursor-pointer font-medium rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">Altas pendientes ({plan.altas.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {plan.altas.map(a => (
              <li key={`${a.plataforma}|${a.sku}`}><span className="font-mono">{a.sku}</span> · {a.nombre} · {TIPO[a.tipo]}{a.categoria ? ` / ${a.categoria}` : ''}{a.yaPendiente ? ' (ya estaba pendiente)' : ''}</li>
            ))}
          </ul>
        </details>
      )}

      {(bloqueosGenerales.length > 0 || filasConBloqueo > 0 || erroresUI.length > 0) && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 space-y-1">
          <p className="font-medium">Antes de confirmar:</p>
          <ul className="list-disc pl-5 space-y-0.5">
            {bloqueosGenerales.map(b => <li key={b}>{b}</li>)}
            {erroresUI.map(b => <li key={b}>{b}</li>)}
            {filasConBloqueo > 0 && (
              <li>{filasConBloqueo === 1 ? 'Una fila elegida tiene algo para resolver' : `${filasConBloqueo} filas elegidas tienen algo para resolver`}: está marcado en rojo en la tabla.</li>
            )}
          </ul>
          {filasConBloqueo > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer">Ver cuáles</summary>
              <ul className="mt-1 list-disc pl-5">
                {plan.bloqueos.filter(b => b.startsWith('Fila ')).map(b => <li key={b}>{b}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700 space-y-2">
          <p>{error.error}</p>
          {error.bloqueos && error.bloqueos.length > 0 && (
            <ul className="list-disc pl-5 text-xs">{error.bloqueos.map(b => <li key={b}>{b}</li>)}</ul>
          )}
          {error.vistaCambio && (
            <button
              type="button"
              onClick={onActualizar}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
            >
              Actualizar vista previa
            </button>
          )}
        </div>
      )}

      {destino && (
        <div className="space-y-2">
          <div>
            <label htmlFor={`${id}-destino`} className="block text-sm font-medium text-gray-900">¿A dónde va la mercadería?</label>
            <select
              id={`${id}-destino`}
              value={destino.valor}
              disabled={confirmando}
              onChange={e => destino.onCambio(e.target.value as DestinoNota | '')}
              aria-describedby={`${id}-destino-ayuda`}
              className="mt-1 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <option value="">Elegí el depósito…</option>
              {DESTINOS_NOTA.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
            <p id={`${id}-destino-ayuda`} className="mt-1 text-xs text-gray-500">
              {faltaDestino
                ? 'Elegilo para poder confirmar: la nota de pedido sale con este destino.'
                : destino.propuesto && destino.propuesto === destino.valor
                  ? `Es el destino de la última nota de ${destino.proveedorNombre || 'este proveedor'}. Cambialo si esta compra va a otro lado.`
                  : 'La nota de pedido sale con este destino. Después se puede cambiar en el Gestor.'}
            </p>
          </div>
          {destino.avisos.length > 0 && (
            <div role="status" className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
              <p className="font-medium">
                {destino.avisos.length === 1 ? 'Un producto no coincide' : `${destino.avisos.length} productos no coinciden`} con el destino elegido. Si no se corrige, la tienda no va a contar ese stock.
              </p>
              <ul className="mt-1 list-disc pl-5 text-xs space-y-0.5">
                {destino.avisos.slice(0, 15).map(a => <li key={a}>{a}</li>)}
                {destino.avisos.length > 15 && <li>y {destino.avisos.length - 15} más</li>}
              </ul>
              <p className="mt-1 text-xs">Podés confirmar igual: cambiá el destino, o corregí la configuración de esos productos en GoMarket antes de informar la compra.</p>
            </div>
          )}
        </div>
      )}

      {deshabilitadoPor && <p className="text-xs text-amber-800">{deshabilitadoPor}</p>}

      <button
        type="button"
        onClick={onConfirmar}
        disabled={bloqueado}
        className="px-5 py-2.5 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
      >
        {confirmando ? 'Confirmando…' : 'Confirmar'}
      </button>
    </section>
  )
}
