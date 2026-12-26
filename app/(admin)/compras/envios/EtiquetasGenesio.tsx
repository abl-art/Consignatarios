'use client'

// Panel «Etiquetas de Genesio» (dentro de Warehouses locales). Provisorio,
// hasta que GOcelular nos dé la etiqueta por API: Yami sube todos los PDF
// juntos, se asignan solos por el tracking y quedan a la vista de Genesio.
// También: fecha de arranque del portal y cuentas de los operadores.

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import JSZip from 'jszip'
import { asignarEtiquetas, type CandidatoEtiqueta, type EtiquetaAsignada } from '@/lib/despacho-genesio'
import { estadoEtiquetas, guardarDesdeDespacho, type EstadoEtiquetas } from '@/lib/actions/despacho-etiquetas'
import { bajaUsuarioDespacho, invitarUsuarioDespacho, listarUsuariosDespacho, type UsuarioDespacho } from '@/lib/actions/despacho-usuarios'

interface Archivo { nombre: string; blob: Blob }
interface Analisis {
  archivos: Archivo[]
  asignadas: EtiquetaAsignada[]
  repetidas: EtiquetaAsignada[]
  noReconocidas: string[]
  invalidos: string[]
  sinPdf: CandidatoEtiqueta[]
}

const MAX_ARCHIVOS = 100
const MAX_BYTES = 2 * 1024 * 1024
const TANDA_BYTES = 3 * 1024 * 1024
const TANDA_ARCHIVOS = 25

/** PDFs sueltos y los que vengan dentro de un .zip, con nombres únicos. */
async function expandir(files: File[]): Promise<Archivo[]> {
  const out: Archivo[] = []
  const usados = new Set<string>()
  const sumar = (nombre: string, blob: Blob) => {
    let n = nombre.split('/').pop() || nombre
    for (let i = 2; usados.has(n); i++) n = `${nombre.replace(/\.pdf$/i, '')} (${i}).pdf`
    usados.add(n); out.push({ nombre: n, blob })
  }
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const zip = await JSZip.loadAsync(await f.arrayBuffer())
      for (const e of Object.values(zip.files)) {
        if (!e.dir && /\.pdf$/i.test(e.name)) sumar(e.name, new Blob([await e.async('arraybuffer')], { type: 'application/pdf' }))
      }
    } else sumar(f.name, f)
  }
  return out
}

function tandas(archivos: Archivo[]): Archivo[][] {
  const out: Archivo[][] = [[]]
  let peso = 0
  for (const a of archivos) {
    const actual = out[out.length - 1]
    if (actual.length > 0 && (peso + a.blob.size > TANDA_BYTES || actual.length >= TANDA_ARCHIVOS)) { out.push([]); peso = 0 }
    out[out.length - 1].push(a); peso += a.blob.size
  }
  return out.filter(t => t.length > 0)
}

async function enviar(paso: 'texto' | 'guardar', archivos: Archivo[], asignaciones?: Record<string, string>) {
  const form = new FormData()
  for (const a of archivos) form.append('archivos', a.blob, a.nombre)
  if (asignaciones) form.append('asignaciones', JSON.stringify(asignaciones))
  const res = await fetch(`/api/despacho/carga-etiquetas?paso=${paso}`, { method: 'POST', body: form })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
  return json
}

export default function EtiquetasGenesio() {
  const [estado, setEstado] = useState<EstadoEtiquetas | null>(null)
  const [analisis, setAnalisis] = useState<Analisis | null>(null)
  const [manual, setManual] = useState<Record<string, string>>({})
  const [reemplazar, setReemplazar] = useState<Set<string>>(new Set())
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [fecha, setFecha] = useState('')
  const [usuarios, setUsuarios] = useState<UsuarioDespacho[] | null>(null)
  const [nuevo, setNuevo] = useState({ email: '', nombre: '' })

  const router = useRouter()
  const cargar = useCallback(async () => {
    const e = await estadoEtiquetas()
    setEstado(e)
    if (e.desde) setFecha(new Date(new Date(e.desde).getTime() - 3 * 3_600_000).toISOString().slice(0, 10))
    if (e.superAdmin) setUsuarios((await listarUsuariosDespacho()).usuarios)
  }, [])
  useEffect(() => { cargar().catch(() => setMensaje({ tipo: 'error', texto: 'No se pudo cargar el panel de etiquetas.' })) }, [cargar])

  async function analizar(files: File[]) {
    if (!estado || files.length === 0) return
    setMensaje(null); setAnalisis(null); setManual({}); setReemplazar(new Set())
    setTrabajando('Leyendo los PDF…')
    try {
      const archivos = await expandir(files)
      if (archivos.length === 0) throw new Error('No encontré ningún PDF en lo que subiste.')
      if (archivos.length > MAX_ARCHIVOS) throw new Error(`Son ${archivos.length} archivos: subí hasta ${MAX_ARCHIVOS} por vez.`)
      const grandes = archivos.filter(a => a.blob.size > MAX_BYTES).map(a => a.nombre)
      const livianos = archivos.filter(a => a.blob.size <= MAX_BYTES)
      const textos: { nombre: string; texto: string }[] = []
      const invalidos = [...grandes]
      for (const t of tandas(livianos)) {
        const r = await enviar('texto', t) as { textos: { nombre: string; valido: boolean; texto: string }[] }
        for (const x of r.textos) { if (x.valido) textos.push({ nombre: x.nombre, texto: x.texto }); else invalidos.push(x.nombre) }
      }
      // La lista de pedidos se vuelve a leer: la etiqueta pudo generarse después de abrir la pantalla
      const fresco = await estadoEtiquetas()
      if (fresco.error) throw new Error(fresco.error)
      setEstado(fresco)
      const reparto = asignarEtiquetas(textos, fresco.candidatos)
      setAnalisis({ archivos: livianos, ...reparto, invalidos })
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudieron leer los PDF.' })
    } finally { setTrabajando(null) }
  }

  // archivo → pedido: lo reconocido, lo elegido a mano y los reemplazos aceptados
  const asignaciones = (): Record<string, string> => {
    if (!analisis) return {}
    const out: Record<string, string> = {}
    const tomados = new Set<string>()
    for (const a of analisis.asignadas) { out[a.nombre] = a.groupId; tomados.add(a.groupId) }
    for (const r of analisis.repetidas) if (reemplazar.has(r.nombre) && !tomados.has(r.groupId)) { out[r.nombre] = r.groupId; tomados.add(r.groupId) }
    for (const [nombre, groupId] of Object.entries(manual)) if (groupId && !tomados.has(groupId)) { out[nombre] = groupId; tomados.add(groupId) }
    return out
  }

  async function confirmar() {
    if (!analisis) return
    const mapa = asignaciones()
    const aSubir = analisis.archivos.filter(a => mapa[a.nombre])
    if (aSubir.length === 0) return
    setTrabajando('Guardando las etiquetas…'); setMensaje(null)
    try {
      let guardadas = 0
      const rechazadas: string[] = []
      const sinApartar: string[] = []
      for (const t of tandas(aSubir)) {
        const r = await enviar('guardar', t, Object.fromEntries(t.map(a => [a.nombre, mapa[a.nombre]]))) as { guardadas: number; rechazadas: string[]; sinApartar?: string[] }
        guardadas += r.guardadas; rechazadas.push(...r.rechazadas); sinApartar.push(...(r.sinApartar ?? []))
      }
      setAnalisis(null)
      setMensaje({ tipo: rechazadas.length || sinApartar.length ? 'error' : 'ok', texto: `${guardadas} etiqueta${guardadas === 1 ? '' : 's'} publicada${guardadas === 1 ? '' : 's'} en el portal de Genesio.${rechazadas.length ? ` ${rechazadas.length} no se guardaron porque el pedido ya no espera etiqueta.` : ''}${sinApartar.length ? ` No se publicó la de ${sinApartar.join(', ')}: Genesio ya lo había preparado con la etiqueta anterior y todavía no confirmó que apartó ese paquete. Pediles que toquen «Ya lo aparté» y volvé a subirla.` : ''}` })
      await cargar()
      // Vuelve a pedir la lista de abajo: los pedidos publicados pasan a «En preparación» sin recargar
      router.refresh()
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudieron guardar las etiquetas.' })
    } finally { setTrabajando(null) }
  }

  if (!estado) return <p className="text-xs text-gray-400">Cargando etiquetas de Genesio…</p>

  const faltan = estado.candidatos.filter(c => !c.tieneEtiqueta)
  const mapa = asignaciones()
  const libres = (analisis?.sinPdf ?? []).filter(c => !Object.values(manual).includes(c.groupId))

  return (
    <details className="border border-gray-200 rounded-xl mb-4 group" open={faltan.length > 0}>
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-gray-800 flex items-center gap-2">
        Etiquetas de Genesio
        {estado.desde && (
          <span className={`px-2 py-0.5 text-xs rounded-full ${faltan.length ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
            {faltan.length ? `${faltan.length} pedido${faltan.length === 1 ? '' : 's'} sin etiqueta cargada` : 'todas cargadas'}
          </span>
        )}
      </summary>
      <div className="px-4 pb-4 space-y-4">
        <p className="text-xs text-gray-500">
          Genesio ve en su portal (<span className="font-mono">/despacho</span>) solo los pedidos que tienen la etiqueta cargada acá. Generá las etiquetas en GoMarket, descargalas y subilas todas juntas: se asignan solas por el número de tracking.
        </p>

        {estado.error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{estado.error}</p>}

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="desde-despacho" className="text-gray-600">El portal toma pedidos con etiqueta generada desde el</label>
          <input id="desde-despacho" type="date" value={fecha} onChange={e => setFecha(e.target.value)} className="px-2 py-1 border border-gray-300 rounded-lg text-sm" />
          <button type="button" disabled={!fecha} onClick={async () => {
            const r = await guardarDesdeDespacho(fecha)
            setMensaje('error' in r ? { tipo: 'error', texto: r.error } : { tipo: 'ok', texto: 'Fecha de arranque guardada.' })
            await cargar()
          }} className="px-3 py-1 text-xs font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40">Guardar</button>
          {!estado.desde && <span className="text-amber-700 text-xs">Sin esta fecha el portal está vacío.</span>}
        </div>

        {estado.desde && (
          <>
            <label className="block border-2 border-dashed border-gray-300 rounded-xl px-4 py-6 text-center text-sm text-gray-600 cursor-pointer hover:bg-gray-50"
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); analizar(Array.from(e.dataTransfer.files)) }}>
              <input type="file" multiple accept="application/pdf,.pdf,.zip" className="sr-only" aria-label="Subir etiquetas"
                onChange={e => { analizar(Array.from(e.target.files ?? [])); e.target.value = '' }} />
              {trabajando ?? 'Arrastrá acá todos los PDF de las etiquetas (o un .zip), o hacé clic para elegirlos'}
            </label>

            {analisis && (
              <div className="space-y-3 text-sm">
                <p className="font-medium text-gray-800">
                  {analisis.asignadas.length} reconocida{analisis.asignadas.length === 1 ? '' : 's'} de {analisis.archivos.length + analisis.invalidos.filter(n => !analisis.archivos.some(a => a.nombre === n)).length} archivo{analisis.archivos.length === 1 ? '' : 's'}
                </p>

                {analisis.asignadas.length > 0 && (
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-gray-500 border-b border-gray-200"><th className="py-1 pr-2 font-medium">Archivo</th><th className="py-1 pr-2 font-medium">Pedido</th><th className="py-1 font-medium">Tracking</th></tr></thead>
                    <tbody>{analisis.asignadas.map(a => (
                      <tr key={a.nombre} className="border-b border-gray-100"><td className="py-1 pr-2 text-gray-600">{a.nombre}</td><td className="py-1 pr-2 font-medium text-gray-800">{a.orderNumber}</td><td className="py-1 font-mono text-gray-600">{a.tracking}</td></tr>
                    ))}</tbody>
                  </table>
                )}

                {analisis.noReconocidas.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                    <p className="font-medium text-amber-900 mb-2">No pude reconocer {analisis.noReconocidas.length}: elegí a qué pedido corresponde cada una, o dejala sin asignar</p>
                    <ul className="space-y-1">
                      {analisis.noReconocidas.map(nombre => (
                        <li key={nombre} className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-gray-700">{nombre}</span>
                          <select aria-label={`Pedido de ${nombre}`} value={manual[nombre] ?? ''} onChange={e => setManual(m => ({ ...m, [nombre]: e.target.value }))} className="px-2 py-1 border border-gray-300 rounded-lg">
                            <option value="">Sin asignar</option>
                            {analisis.sinPdf.filter(c => c.groupId === manual[nombre] || libres.some(l => l.groupId === c.groupId)).map(c => <option key={c.groupId} value={c.groupId}>{c.orderNumber} · {c.tracking}</option>)}
                          </select>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {analisis.repetidas.length > 0 && (
                  <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                    <p className="font-medium text-gray-800 mb-2">{analisis.repetidas.length} de pedidos que ya tenían etiqueta (o repetidas en esta carga)</p>
                    <ul className="space-y-1">
                      {analisis.repetidas.map(r => (
                        <li key={r.nombre} className="text-xs text-gray-700">
                          <label className="inline-flex items-center gap-2">
                            <input type="checkbox" checked={reemplazar.has(r.nombre)} onChange={e => setReemplazar(s => { const n = new Set(s); if (e.target.checked) n.add(r.nombre); else n.delete(r.nombre); return n })} />
                            Reemplazar la de {r.orderNumber} con {r.nombre}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {analisis.invalidos.length > 0 && <p className="text-xs text-red-700">No son PDF válidos o pesan más de 2 MB: {analisis.invalidos.join(', ')}</p>}

                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" disabled={Object.keys(mapa).length === 0 || Boolean(trabajando)} onClick={confirmar}
                    className="px-4 py-2 text-sm font-medium rounded-lg bg-magenta-600 text-white hover:bg-magenta-700 disabled:opacity-40">
                    Publicar {Object.keys(mapa).length} en el portal de Genesio
                  </button>
                  <button type="button" onClick={() => setAnalisis(null)} className="text-sm text-gray-500 hover:text-gray-700">Descartar</button>
                </div>
              </div>
            )}

            {!analisis && faltan.length > 0 && (
              <div>
                <p className="text-xs font-medium text-gray-700 mb-1">Pedidos de Genesio con etiqueta generada que todavía no tienen el PDF cargado</p>
                <p className="text-xs text-gray-600">{faltan.map(c => `${c.orderNumber} (${c.tracking})`).join(' · ')}</p>
              </div>
            )}
          </>
        )}

        {mensaje && <p role="status" className={`text-sm rounded-lg px-3 py-2 ${mensaje.tipo === 'ok' ? 'text-green-800 bg-green-50 border border-green-200' : 'text-red-700 bg-red-50 border border-red-200'}`}>{mensaje.texto}</p>}

        {estado.superAdmin && usuarios && (
          <div className="border-t border-gray-200 pt-3">
            <p className="text-xs font-medium text-gray-700 mb-2">Cuentas de operadores de Genesio ({usuarios.length})</p>
            {usuarios.length > 0 && (
              <ul className="mb-2 space-y-1">
                {usuarios.map(u => (
                  <li key={u.id} className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
                    <span className="font-medium">{u.nombre || '(sin nombre)'}</span><span className="text-gray-500">{u.email}</span>
                    <span className="text-gray-400">{u.ultimoIngresoAt ? `último ingreso ${u.ultimoIngresoAt.slice(0, 10)}` : 'todavía no entró'}</span>
                    <button type="button" className="text-red-600 hover:underline" onClick={async () => {
                      if (!window.confirm(`¿Dar de baja la cuenta de ${u.nombre || u.email}? No va a poder entrar más al portal.`)) return
                      const r = await bajaUsuarioDespacho(u.id)
                      setMensaje(r.ok ? { tipo: 'ok', texto: 'Cuenta dada de baja.' } : { tipo: 'error', texto: r.error })
                      await cargar()
                    }}>Dar de baja</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input type="text" placeholder="Nombre y apellido" value={nuevo.nombre} onChange={e => setNuevo(n => ({ ...n, nombre: e.target.value }))} className="px-2 py-1 text-xs border border-gray-300 rounded-lg" />
              <input type="email" placeholder="mail@genesio…" value={nuevo.email} onChange={e => setNuevo(n => ({ ...n, email: e.target.value }))} className="px-2 py-1 text-xs border border-gray-300 rounded-lg" />
              <button type="button" disabled={!nuevo.email || !nuevo.nombre} onClick={async () => {
                if (!window.confirm(`Se le va a mandar a ${nuevo.email} un mail de invitación para entrar al portal de despachos. ¿Seguimos?`)) return
                const r = await invitarUsuarioDespacho(nuevo.email, nuevo.nombre)
                setMensaje(r.ok ? { tipo: 'ok', texto: `Invitación enviada a ${nuevo.email}.` } : { tipo: 'error', texto: r.error })
                if (r.ok) setNuevo({ email: '', nombre: '' })
                await cargar()
              }} className="px-3 py-1 text-xs font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40">Invitar</button>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}
