'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { cambiarCodigoAlta, getAltasPanel, procesarAltas, type AltaPanel, type EdicionAlta } from '@/lib/actions/compras-altas'

type Plataforma = AltaPanel['plataforma']
const CATALOGOS: { plataforma: Plataforma; nombre: string; despues: string }[] = [
  { plataforma: 'gomarket', nombre: 'GoMarket', despues: 'Después, el precio, las fotos y la publicación se cargan en el admin de GoMarket.' },
  { plataforma: 'gocelular', nombre: 'GoCelular', despues: 'Nacen en borrador y con precio 0: no se venden hasta que se les ponga precio y se publiquen.' },
]
const ENTRADA = 'w-full rounded-md border border-gray-300 px-2 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500'

/** Altas pendientes de todos los proveedores: se corrigen, se prueban y se crean en el catálogo. */
export default function PanelAltas({ recarga }: { recarga: number }) {
  const id = useId()
  const [altas, setAltas] = useState<AltaPanel[] | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const r = await getAltasPanel()
      if ('error' in r) { setError(r.error); return }
      setError(null)
      setAviso(r.aviso)
      setAltas(r.altas)
    } catch {
      setError('No se pudieron leer las altas pendientes')
    }
  }, [])
  useEffect(() => { void cargar() }, [cargar, recarga])

  return (
    <section aria-labelledby={`${id}-titulo`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6">
      <h2 id={`${id}-titulo`} className="text-lg font-semibold text-gray-900">Altas en los catálogos</h2>
      <p className="text-xs text-gray-500 mb-4">Productos de todos los proveedores que ya están en 360 y faltan crear en GoMarket o GoCelular.</p>
      {aviso && <p className="text-xs text-amber-800 mb-3">{aviso}</p>}
      {error ? (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      ) : altas === null ? (
        <p className="text-sm text-gray-400" aria-live="polite">Cargando…</p>
      ) : altas.length === 0 ? (
        <p className="text-sm text-gray-500">No hay altas pendientes.</p>
      ) : null}
      <div className="space-y-6">
        {CATALOGOS.map(c => {
          const suyas = (altas ?? []).filter(a => a.plataforma === c.plataforma)
          // Se mantiene montada aunque quede vacía, para que el resultado del envío no desaparezca
          return altas && <TablaAltas key={c.plataforma} catalogo={c} altas={suyas} onCambio={cargar} />
        })}
      </div>
    </section>
  )
}

function TablaAltas({ catalogo, altas, onCambio }: { catalogo: (typeof CATALOGOS)[number]; altas: AltaPanel[]; onCambio: () => Promise<void> }) {
  const [ediciones, setEdiciones] = useState<Record<string, Partial<EdicionAlta>>>({})
  const [excluidas, setExcluidas] = useState<Set<string>>(new Set())
  const [ocupado, setOcupado] = useState<'probar' | 'aplicar' | null>(null)
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null)
  const [porLinea, setPorLinea] = useState<Record<string, { ok: boolean; texto: string }>>({})
  /** Contenido exacto de la última prueba que salió bien: solo eso se puede dar de alta */
  const [probado, setProbado] = useState<string | null>(null)
  const [codigos, setCodigos] = useState<Record<string, string>>({})
  const [cambiando, setCambiando] = useState<string | null>(null)

  const gomarket = catalogo.plataforma === 'gomarket'
  const enviables = altas.filter(a => !a.manual)
  const elegidas = enviables.filter(a => !excluidas.has(a.id))
  const datos = (a: AltaPanel): EdicionAlta => ({
    id: a.id,
    nombre: ediciones[a.id]?.nombre ?? a.envio.nombre,
    marca: ediciones[a.id]?.marca ?? a.envio.marca ?? '',
    variante: ediciones[a.id]?.variante ?? a.envio.variante,
  })
  const lote = elegidas.map(datos)
  const huella = JSON.stringify(lote)
  // Una que quedó enviada sin respuesta ya pasó por una prueba: se puede repetir directo
  const sinRespuesta = elegidas.length > 0 && elegidas.every(a => a.estado === 'enviada')
  const puedeAplicar = elegidas.length > 0 && (probado === huella || sinRespuesta)

  function editar(id: string, campo: 'nombre' | 'marca' | 'variante', valor: string) {
    setEdiciones(e => ({ ...e, [id]: { ...e[id], [campo]: valor } }))
    setPorLinea(({ [id]: _, ...resto }) => resto)
  }

  async function procesar(modo: 'probar' | 'aplicar') {
    const cuantos = lote.length === 1 ? '1 producto' : `${lote.length} productos`
    if (modo === 'aplicar' && !confirm(`¿Dar de alta ${cuantos} en ${catalogo.nombre}? Se crean en el catálogo y en el maestro de Andreani.`)) return
    setOcupado(modo)
    setMensaje(null)
    setPorLinea({})
    try {
      const r = await procesarAltas(catalogo.plataforma, modo, lote)
      setMensaje({ ok: r.ok, texto: r.mensaje })
      setPorLinea(Object.fromEntries(r.lineas.map(l => [l.id, l])))
      if (modo === 'probar') setProbado(r.ok ? huella : null)
      else await onCambio()
    } catch {
      setMensaje({ ok: false, texto: modo === 'probar' ? 'No se pudo hacer la prueba. Intentá de nuevo.' : 'Se cortó la conexión y no sabemos si se crearon. Actualizá la página para ver cuáles quedaron pendientes.' })
    } finally {
      setOcupado(null)
    }
  }

  async function cambiarCodigo(a: AltaPanel) {
    const nuevo = (codigos[a.id] ?? a.codigoSugerido ?? '').trim()
    setCambiando(a.id)
    setMensaje(null)
    try {
      const r = await cambiarCodigoAlta(a.id, nuevo)
      if ('error' in r) { setPorLinea(p => ({ ...p, [a.id]: { ok: false, texto: r.error } })); return }
      setPorLinea(({ [a.id]: _, ...resto }) => resto)
      setMensaje({ ok: true, texto: `${a.sku} ahora es ${r.codigo}${r.notas ? (r.notas === 1 ? ', también en su nota de pedido' : `, también en sus ${r.notas} notas de pedido`) : ''}. Ya lo podés probar y dar de alta.` })
      await onCambio()
    } catch {
      setPorLinea(p => ({ ...p, [a.id]: { ok: false, texto: 'No se pudo cambiar el código. Intentá de nuevo.' } }))
    } finally {
      setCambiando(null)
    }
  }

  if (altas.length === 0 && !mensaje) return null
  return (
    <div>
      <h3 className="text-sm font-semibold text-gray-800 mb-2">{catalogo.nombre}</h3>
      {altas.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Productos pendientes de crear en {catalogo.nombre}</caption>
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left">
                <th scope="col" className="px-2 py-2"><span className="sr-only">Elegir</span></th>
                <th scope="col" className="px-2 py-2 font-medium text-gray-600">SKU</th>
                <th scope="col" className="px-2 py-2 font-medium text-gray-600">Nombre</th>
                <th scope="col" className="px-2 py-2 font-medium text-gray-600">Marca</th>
                {gomarket && <th scope="col" className="px-2 py-2 font-medium text-gray-600">Color o variante</th>}
                {gomarket && <th scope="col" className="px-2 py-2 font-medium text-gray-600">Categoría</th>}
                <th scope="col" className="px-2 py-2 font-medium text-gray-600">EAN</th>
                <th scope="col" className="px-2 py-2 font-medium text-gray-600">Estado</th>
              </tr>
            </thead>
            <tbody>
              {altas.map(a => {
                const d = datos(a)
                const l = porLinea[a.id]
                const fijo = !!a.manual || ocupado !== null || cambiando !== null
                const campo = (c: 'nombre' | 'marca' | 'variante', etiqueta: string, max: number, ancho: string) => (
                  <td className={`px-2 py-2 ${ancho}`}>
                    <input aria-label={`${etiqueta} de ${a.sku}`} value={d[c]} maxLength={max} disabled={fijo} onChange={e => editar(a.id, c, e.target.value)} className={ENTRADA} />
                  </td>
                )
                return (
                  <tr key={a.id} className="border-b border-gray-50 align-top">
                    <td className="px-2 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Incluir ${a.sku}`}
                        checked={!a.manual && !excluidas.has(a.id)}
                        disabled={fijo}
                        onChange={() => setExcluidas(s => { const n = new Set(s); if (!n.delete(a.id)) n.add(a.id); return n })}
                      />
                    </td>
                    <td className="px-2 py-3 whitespace-nowrap font-medium text-gray-800">
                      {a.sku}
                      {a.codigoSugerido !== null && (
                        <span className="mt-1 flex items-center gap-1 font-normal">
                          <input
                            aria-label={`Código nuevo para ${a.sku}`}
                            value={codigos[a.id] ?? a.codigoSugerido}
                            maxLength={50}
                            disabled={ocupado !== null || cambiando !== null}
                            onChange={e => setCodigos(c => ({ ...c, [a.id]: e.target.value }))}
                            className={`${ENTRADA} w-32`}
                          />
                          <button
                            type="button"
                            onClick={() => cambiarCodigo(a)}
                            disabled={ocupado !== null || cambiando !== null || !(codigos[a.id] ?? a.codigoSugerido).trim()}
                            className="px-2 py-1 text-xs font-semibold rounded-md bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            {cambiando === a.id ? 'Cambiando…' : 'Cambiar código'}
                          </button>
                        </span>
                      )}
                      {a.proveedor && <span className="block text-xs font-normal text-gray-500">{a.proveedor}</span>}
                    </td>
                    {campo('nombre', 'Nombre', 60, 'min-w-[18rem]')}
                    {campo('marca', 'Marca', 100, 'min-w-[7rem]')}
                    {gomarket && campo('variante', 'Color o variante', 100, 'min-w-[7rem]')}
                    {gomarket && <td className="px-2 py-3 text-gray-600">{a.categoria ?? '—'}</td>}
                    <td className="px-2 py-3 text-gray-600 whitespace-nowrap">{a.envio.ean ?? 'Provisorio'}</td>
                    <td className="px-2 py-3 text-xs min-w-[12rem]">
                      {l ? (
                        <span className={l.ok ? 'text-emerald-700' : 'text-red-700'}>{l.texto}</span>
                      ) : (
                        <span className="text-gray-500">{a.manual ?? (a.estado === 'enviada' ? 'Enviada, sin respuesta' : 'Pendiente')}</span>
                      )}
                      {!l && a.envio.faltantes.length > 0 && !ediciones[a.id] && <span className="block text-red-700">Falta: {a.envio.faltantes.join('; ')}</span>}
                      {a.envio.avisos.map(x => <span key={x} className="block text-amber-800">{x}</span>)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {mensaje && (
        <p role={mensaje.ok ? 'status' : 'alert'} className={`mt-3 text-sm ${mensaje.ok ? 'text-emerald-700' : 'text-red-700'}`}>{mensaje.texto}</p>
      )}
      {enviables.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => procesar('probar')}
            disabled={ocupado !== null || elegidas.length === 0}
            className="px-3 py-1.5 text-sm font-semibold rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {ocupado === 'probar' ? 'Probando…' : `Probar (${elegidas.length})`}
          </button>
          <button
            type="button"
            onClick={() => procesar('aplicar')}
            disabled={ocupado !== null || !puedeAplicar}
            className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
          >
            {ocupado === 'aplicar' ? 'Dando de alta…' : `Dar de alta (${elegidas.length})`}
          </button>
          <p className="text-xs text-gray-500">{puedeAplicar ? catalogo.despues : 'Primero probá: revisa todo sin crear nada.'}</p>
        </div>
      )}
    </div>
  )
}
