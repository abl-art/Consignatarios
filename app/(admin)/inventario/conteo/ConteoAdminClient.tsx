'use client'

// Vista de comparación de un conteo: por SKU, Nosotros / Andreani / Contado,
// con subtotal por modelo (un cruce de color no es faltante), explicación de
// cada diferencia, avance de la muestra de seriales y cierre.

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import {
  actualizarDesdeAndreani, cerrarConteo, eliminarConteo, guardarAndreaniManual, guardarExplicacion, guardarObjetivo,
  pegarAndreani, regenerarFoto, type ConteoAdmin,
} from '@/lib/actions/conteo-inventario'
import { agruparPorModelo, lecturaVieja, type Deposito, type GrupoModelo, type LineaConteo, type Negocio } from '@/lib/conteo-inventario'

const LABEL_DEPOSITO: Record<Deposito, string> = { andreani: 'Andreani', go: 'Depósito Go', genesio: 'Depósito Genesio' }
const LABEL_TIPO = { celular: 'Celulares y tablets', accesorio: 'Accesorios', gomarket: 'GOmarket' } as const
const ORDEN_TIPO = ['celular', 'accesorio', 'gomarket'] as const
const LABEL_NEGOCIO = { total: 'Total', gocelular: 'GOcelular', gomarket: 'GOmarket' } as const
const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const nf = new Intl.NumberFormat('es-AR')
const conSigno = (n: number) => (n > 0 ? `+${nf.format(n)}` : nf.format(n))

function Dif({ n }: { n: number | null }) {
  if (n === null) return <span className="text-gray-300">—</span>
  if (n === 0) return <span className="text-gray-400">0</span>
  return <span className={`font-semibold ${n < 0 ? 'text-red-600' : 'text-amber-600'}`}>{conSigno(n)}</span>
}

export default function ConteoAdminClient({ conteo }: { conteo: ConteoAdmin }) {
  const router = useRouter()
  const abierto = conteo.estado === 'abierto'
  const esAndreani = conteo.planilla === 'andreani'
  const [filtro, setFiltro] = useState<'total' | Negocio>('total')
  const [soloDif, setSoloDif] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [pegando, setPegando] = useState(false)
  const [textoPegado, setTextoPegado] = useState('')
  const [copiado, setCopiado] = useState(false)
  const [editando, setEditando] = useState(false)
  const [origen, setOrigen] = useState('')

  useEffect(() => { setOrigen(window.location.origin) }, [])
  // Sigue el avance de las tablets sin pisar lo que se está escribiendo
  useEffect(() => {
    if (!abierto) return
    const t = setInterval(() => { if (!editando && !pegando) router.refresh() }, 30000)
    return () => clearInterval(t)
  }, [abierto, editando, pegando, router])

  const link = `${origen}/share/conteo?token=${conteo.token}`

  async function correr(nombre: string, fn: () => Promise<{ ok: true } | { error: string }>, ok?: (r: Record<string, unknown>) => string) {
    setOcupado(nombre); setAviso(null)
    const r = await fn().catch(() => ({ error: 'Falló la operación, reintentá' }))
    setOcupado(null)
    if ('error' in r) { setAviso({ tipo: 'error', texto: r.error }); return false }
    if (ok) setAviso({ tipo: 'ok', texto: ok(r as Record<string, unknown>) })
    router.refresh()
    return true
  }

  const lineas = useMemo(
    () => conteo.lineas.filter(l => filtro === 'total' || l.negocio === filtro),
    [conteo.lineas, filtro],
  )
  const sinContar = conteo.lineas.filter(l => l.contado === null).length
  const aMano = esAndreani
    ? conteo.lineas.filter(l => l.andreani === null || (l.andreaniOrigen === 'lectura' && !!l.andreaniLeidoAt && lecturaVieja(l.andreaniLeidoAt, conteo.fotoAt))).length
    : 0
  const alertas = conteo.seriales.filter(s => s.resultado === 'alerta')
  const noReconocidos = conteo.seriales.filter(s => s.resultado === 'no_reconocido')
  const depositos = (esAndreani ? ['andreani'] : ['go', 'genesio']) as Deposito[]

  function exportar() {
    const filas = conteo.lineas.map(l => ({
      Depósito: LABEL_DEPOSITO[l.deposito], Negocio: LABEL_NEGOCIO[l.negocio], Tipo: LABEL_TIPO[l.tipo], Modelo: l.modelo, SKU: l.sku, Producto: l.nombre,
      Nosotros: l.nosotros,
      ...(esAndreani ? { Andreani: l.andreani ?? '', 'Andreani total': l.andreaniTotal ?? '', 'Origen Andreani': l.andreaniOrigen ?? '', 'Lectura Andreani': l.andreaniLeidoAt ? fecha(l.andreaniLeidoAt) : '' } : {}),
      Contado: l.contado ?? '',
      'Dif vs nosotros': l.contado === null ? '' : l.contado - l.nosotros,
      ...(esAndreani ? { 'Dif vs Andreani': l.contado === null || l.andreani === null ? '' : l.contado - l.andreani } : {}),
      Explicación: l.explicacion, 'Contó': l.contadoPor ?? '', 'Cuándo': l.contadoAt ? fecha(l.contadoAt) : '',
      'Compartido Go/Genesio': l.compartido ? 'sí' : '', 'Agregada a mano': l.agregadaAMano ? 'sí' : '',
    }))
    const modelos = agruparPorModelo(conteo.lineas).map(g => ({
      Modelo: g.modelo, Nosotros: g.nosotros, ...(esAndreani ? { Andreani: g.andreani ?? '' } : {}), Contado: g.contado ?? '',
      'Dif vs nosotros': g.difNosotros ?? '', ...(esAndreani ? { 'Dif vs Andreani': g.difAndreani ?? '' } : {}),
      'Seriales validados': conteo.progreso[g.modelo] ?? 0, 'Objetivo de seriales': conteo.objetivos[g.modelo] ?? 0,
    }))
    const libro = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), 'Por SKU')
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(modelos), 'Por modelo')
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(conteo.seriales.map(s => ({
      Código: s.codigo, Resultado: s.resultado, Modelo: s.modelo ?? '', Motivo: s.motivo ?? '', 'Leyó': s.leidoPor ?? '', 'Cuándo': fecha(s.leidoAt),
    }))), 'Seriales')
    if (esAndreani) {
      XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(conteo.aVerificar.map(a => ({
        IMEI: a.imei, Modelo: a.modelo, Pedido: a.pedido, 'Estado del pedido': a.estado,
      }))), 'A verificar')
    }
    XLSX.writeFile(libro, `conteo-${conteo.planilla}-${conteo.fotoAt.slice(0, 10)}.xlsx`)
  }

  async function cerrar() {
    if (sinContar > 0 && !window.confirm(`Quedan ${sinContar} filas sin contar. ¿Cerrar igual? Después no se puede cargar nada más.`)) return
    if (sinContar === 0 && !window.confirm('¿Cerrar el conteo? Después no se puede cargar nada más.')) return
    await correr('cerrar', () => cerrarConteo(conteo.id, true), () => 'Conteo cerrado')
  }

  async function eliminar() {
    if (!window.confirm('¿Borrar este conteo con todo lo cargado? No se puede deshacer.')) return
    setOcupado('eliminar')
    const r = await eliminarConteo(conteo.id).catch(() => ({ error: 'No se pudo borrar, reintentá' }))
    setOcupado(null)
    if ('error' in r) { setAviso({ tipo: 'error', texto: r.error }); return }
    router.push('/inventario/conteo')
  }

  const boton = 'text-sm font-medium rounded-lg px-3 py-2 border border-gray-300 bg-white text-gray-800 hover:bg-gray-50 disabled:opacity-50'

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Conteo · {esAndreani ? 'Andreani' : 'Depósitos locales (Go y Genesio)'}</h1>
        <p className="text-sm text-gray-500">
          Foto de nuestro stock: {fecha(conteo.fotoAt)} · {abierto ? 'Abierto' : 'Cerrado'}
        </p>
      </div>

      {abierto && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
          <p className="text-sm font-semibold text-gray-900">Link para las tablets y computadoras del depósito</p>
          <div className="flex flex-wrap gap-2">
            <input readOnly value={link} aria-label="Link del conteo" onFocus={e => e.target.select()} className="flex-1 min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono bg-gray-50" />
            <button className={boton} onClick={async () => { await navigator.clipboard.writeText(link); setCopiado(true); setTimeout(() => setCopiado(false), 2000) }}>
              {copiado ? 'Copiado' : 'Copiar link'}
            </button>
          </div>
          <p className="text-xs text-gray-500">Quien entra por el link cuenta a ciegas: no ve lo que decimos nosotros ni lo que dice Andreani.</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {abierto && esAndreani && (
          <>
            <button className={boton} disabled={ocupado !== null}
              onClick={() => correr('andreani', () => actualizarDesdeAndreani(conteo.id), r => `Lectura de Andreani: ${r.actualizadas} filas actualizadas, ${r.sinLectura} sin lectura`)}>
              {ocupado === 'andreani' ? 'Leyendo…' : 'Actualizar desde Andreani'}
            </button>
            <button className={boton} onClick={() => setPegando(p => !p)}>Pegar de Andreani</button>
          </>
        )}
        {abierto && (
          <button className={boton} disabled={ocupado !== null}
            onClick={() => { if (window.confirm('Se vuelve a leer nuestro stock y se rehacen las filas. Solo se puede si todavía no se cargó nada. ¿Seguir?')) correr('foto', () => regenerarFoto(conteo.id), () => 'Foto actualizada') }}>
            {ocupado === 'foto' ? 'Leyendo…' : 'Regenerar foto'}
          </button>
        )}
        <button className={boton} onClick={exportar}>Exportar a Excel</button>
        {abierto && (
          <>
            <button className="text-sm font-semibold rounded-lg px-3 py-2 bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-50" disabled={ocupado !== null} onClick={cerrar}>
              {ocupado === 'cerrar' ? 'Cerrando…' : 'Cerrar conteo'}
            </button>
            <button className="text-sm font-medium rounded-lg px-3 py-2 text-red-700 hover:bg-red-50 ml-auto disabled:opacity-50" disabled={ocupado !== null} onClick={eliminar}>
              Borrar conteo
            </button>
          </>
        )}
      </div>

      {aviso && (
        <p role="status" className={`text-sm rounded-lg px-3 py-2 border ${aviso.tipo === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>{aviso.texto}</p>
      )}

      {pegando && abierto && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
          <p className="text-sm font-semibold text-gray-900">Pegar de Andreani</p>
          <p className="text-xs text-gray-500">Copiá del Excel de su portal dos columnas, SKU y cantidad disponible, y pegalas acá. Lo pegado no lo pisa una lectura posterior.</p>
          <textarea value={textoPegado} onChange={e => setTextoPegado(e.target.value)} rows={6} aria-label="SKU y cantidad"
            placeholder={'853496\t1250\nNM2L15G\t104'} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono" />
          <div className="flex gap-2">
            <button className="text-sm font-semibold rounded-lg px-3 py-2 bg-emerald-600 text-white disabled:opacity-50" disabled={!textoPegado.trim() || ocupado !== null}
              onClick={async () => {
                const ok = await correr('pegar', () => pegarAndreani(conteo.id, textoPegado), r => {
                  const ign = (r.ignoradas as string[]) ?? []
                  return `${r.cargadas} filas cargadas, ${r.agregadas} nuevas${ign.length ? `. No entendí: ${ign.slice(0, 5).join(' | ')}` : ''}`
                })
                if (ok) { setTextoPegado(''); setPegando(false) }
              }}>
              {ocupado === 'pegar' ? 'Cargando…' : 'Cargar'}
            </button>
            <button className={boton} onClick={() => setPegando(false)}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {conteo.resumen.map(r => (
          <div key={r.negocio} className="bg-white border border-gray-200 rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{LABEL_NEGOCIO[r.negocio]}</p>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div><dt className="text-[11px] text-gray-500">Nosotros</dt><dd className="text-lg font-bold text-gray-900">{nf.format(r.nosotros)}</dd></div>
              {esAndreani && <div><dt className="text-[11px] text-gray-500">Andreani</dt><dd className="text-lg font-bold text-gray-900">{nf.format(r.andreani)}</dd></div>}
              <div><dt className="text-[11px] text-gray-500">Contado</dt><dd className="text-lg font-bold text-gray-900">{nf.format(r.contado)}</dd></div>
            </dl>
            <p className="text-xs text-gray-500 mt-2">
              {r.filas} filas · <span className={r.filasConDiferencia ? 'text-red-600 font-semibold' : ''}>{r.filasConDiferencia} con diferencia</span> · {r.filasSinContar} sin contar
            </p>
          </div>
        ))}
      </div>

      {esAndreani && aMano > 0 && abierto && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {aMano} {aMano === 1 ? 'fila no tiene' : 'filas no tienen'} una lectura reciente de Andreani. Están marcadas «cargar a mano»: completalas mirando su sistema.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['total', 'gocelular', 'gomarket'] as const).map(f => (
          <button key={f} onClick={() => setFiltro(f)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium border ${filtro === f ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300'}`}>
            {LABEL_NEGOCIO[f]}
          </button>
        ))}
        <label className="flex items-center gap-2 text-sm text-gray-700 ml-2">
          <input type="checkbox" checked={soloDif} onChange={e => setSoloDif(e.target.checked)} /> Solo con diferencia
        </label>
      </div>

      {depositos.map(dep => (
        <section key={dep} className="space-y-3">
          {depositos.length > 1 && <h2 className="text-base font-bold text-gray-900 pt-2">{LABEL_DEPOSITO[dep]}</h2>}
          {ORDEN_TIPO.map(tipo => {
            const delTipo = lineas.filter(l => l.deposito === dep && l.tipo === tipo)
            if (delTipo.length === 0) return null
            const grupos = agruparPorModelo(delTipo).filter(g => !soloDif || g.lineas.some(l => l.contado !== null && (l.contado !== l.nosotros || (l.andreani !== null && l.contado !== l.andreani))))
            if (grupos.length === 0) return null
            return (
              <div key={tipo} className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
                <table className="w-full text-sm min-w-[760px]">
                  <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                    <tr>
                      <th className="text-left px-3 py-2">{LABEL_TIPO[tipo]}</th>
                      <th className="text-right px-3 py-2 w-24">Nosotros</th>
                      {esAndreani && <th className="text-right px-3 py-2 w-36">Andreani</th>}
                      <th className="text-right px-3 py-2 w-24">Contado</th>
                      <th className="text-right px-3 py-2 w-24">Dif vs nos.</th>
                      {esAndreani && <th className="text-right px-3 py-2 w-24">Dif vs And.</th>}
                      <th className="text-left px-3 py-2 w-72">Explicación</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grupos.map(g => (
                      <Grupo key={g.modelo} g={g} conteo={conteo} esAndreani={esAndreani} abierto={abierto}
                        conSubtotal={tipo === 'celular' || g.lineas.length > 1} setEditando={setEditando} alGuardar={() => router.refresh()} />
                    ))}
                  </tbody>
                </table>
              </div>
            )
          })}
        </section>
      ))}

      {Object.keys(conteo.objetivos).length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-bold text-gray-900 pt-2">Muestra de seriales</h2>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <tr>
                  <th className="text-left px-3 py-2">Modelo</th>
                  <th className="text-right px-3 py-2 w-28">Validados</th>
                  <th className="text-right px-3 py-2 w-28">Objetivo</th>
                  <th className="text-left px-3 py-2 w-40">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {Object.entries(conteo.objetivos).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([modelo, objetivo]) => {
                  const n = conteo.progreso[modelo] ?? 0
                  const conAlerta = alertas.some(a => a.modelo === modelo)
                  return (
                    <tr key={modelo}>
                      <td className="px-3 py-2 text-gray-900">{modelo}</td>
                      <td className="px-3 py-2 text-right font-mono">{n}</td>
                      <td className="px-3 py-2 text-right">
                        {abierto
                          ? <Objetivo conteoId={conteo.id} modelo={modelo} valor={objetivo} setEditando={setEditando} alGuardar={() => router.refresh()} />
                          : <span className="font-mono">{objetivo}</span>}
                      </td>
                      <td className="px-3 py-2">
                        {conAlerta ? <span className="text-red-600 font-semibold">Con alertas: revisar</span>
                          : n >= objetivo ? <span className="text-emerald-700 font-semibold">Validado</span>
                            : <span className="text-gray-500">Faltan {objetivo - n}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {alertas.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4">
              <p className="text-sm font-semibold text-red-800 mb-2">Alertas: seriales nuestros que no deberían estar en este depósito ({alertas.length})</p>
              <ul className="text-sm text-red-900 space-y-1">
                {alertas.map(a => <li key={a.codigo}><span className="font-mono">{a.codigo}</span> · {a.modelo} · {a.motivo} · leyó {a.leidoPor}</li>)}
              </ul>
            </div>
          )}
          {noReconocidos.length > 0 && (
            <details className="bg-white border border-gray-200 rounded-xl p-4">
              <summary className="text-sm font-medium text-gray-700 cursor-pointer">
                {noReconocidos.length} {noReconocidos.length === 1 ? 'código no reconocido' : 'códigos no reconocidos'} (casi siempre el IMEI 2 de la caja; no cuentan como error)
              </summary>
              <p className="text-xs font-mono text-gray-600 mt-2 break-all">{noReconocidos.map(s => s.codigo).join(' · ')}</p>
            </details>
          )}
        </section>
      )}

      {esAndreani && conteo.aVerificar.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-bold text-gray-900 pt-2">A verificar con Andreani ({conteo.aVerificar.length})</h2>
          <p className="text-sm text-gray-500">
            Equipos asignados a un pedido que no figura despachado ni cancelado. No entran en el conteo: hay que preguntar dónde están.
          </p>
          <details className="bg-white border border-gray-200 rounded-xl p-4">
            <summary className="text-sm font-medium text-gray-700 cursor-pointer">Ver la lista</summary>
            <table className="w-full text-sm mt-3">
              <thead className="text-xs text-gray-500 uppercase tracking-wide">
                <tr><th className="text-left py-1">IMEI</th><th className="text-left py-1">Modelo</th><th className="text-left py-1">Pedido</th><th className="text-left py-1">Estado del pedido</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {conteo.aVerificar.map(a => (
                  <tr key={a.imei}><td className="py-1 font-mono">{a.imei}</td><td className="py-1">{a.modelo}</td><td className="py-1 font-mono">{a.pedido}</td><td className="py-1">{a.estado}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>
      )}
    </div>
  )
}

// ─── Filas ────────────────────────────────────────────────────────────────

function Grupo({ g, conteo, esAndreani, abierto, conSubtotal, setEditando, alGuardar }: {
  g: GrupoModelo; conteo: ConteoAdmin; esAndreani: boolean; abierto: boolean; conSubtotal: boolean
  setEditando: (v: boolean) => void; alGuardar: () => void
}) {
  const objetivo = conteo.objetivos[g.modelo]
  return (
    <>
      {conSubtotal && (
        <tr className="bg-gray-50 border-t border-gray-200 font-semibold text-gray-900">
          <td className="px-3 py-2">
            {g.modelo}
            {objetivo ? <span className="ml-2 text-xs font-normal text-gray-500">seriales {conteo.progreso[g.modelo] ?? 0}/{objetivo}</span> : null}
          </td>
          <td className="px-3 py-2 text-right">{nf.format(g.nosotros)}</td>
          {esAndreani && <td className="px-3 py-2 text-right">{g.andreani === null ? <span className="text-gray-300">—</span> : nf.format(g.andreani)}</td>}
          <td className="px-3 py-2 text-right">{g.contado === null ? <span className="text-gray-300">—</span> : nf.format(g.contado)}</td>
          <td className="px-3 py-2 text-right"><Dif n={g.difNosotros} /></td>
          {esAndreani && <td className="px-3 py-2 text-right"><Dif n={g.difAndreani} /></td>}
          <td className="px-3 py-2 text-xs font-normal text-gray-500">{g.lineas.length > 1 ? 'Subtotal del modelo' : ''}</td>
        </tr>
      )}
      {g.lineas.map(l => (
        <Fila key={l.id} l={l} conteo={conteo} esAndreani={esAndreani} abierto={abierto} indentada={conSubtotal} setEditando={setEditando} alGuardar={alGuardar} />
      ))}
    </>
  )
}

function Fila({ l, conteo, esAndreani, abierto, indentada, setEditando, alGuardar }: {
  l: LineaConteo; conteo: ConteoAdmin; esAndreani: boolean; abierto: boolean; indentada: boolean
  setEditando: (v: boolean) => void; alGuardar: () => void
}) {
  const [andreani, setAndreani] = useState<string | null>(null)
  const [explicacion, setExplicacion] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const vieja = l.andreaniOrigen === 'lectura' && !!l.andreaniLeidoAt && lecturaVieja(l.andreaniLeidoAt, conteo.fotoAt)
  const aMano = l.andreani === null || vieja
  const sugerencias = conteo.sugerencias[l.id] ?? []

  async function guardarAndreani() {
    setEditando(false)
    if (andreani === null) return
    const t = andreani.trim()
    const valor = t === '' ? null : Number(t)
    if (valor === l.andreani) { setAndreani(null); return }
    const r = await guardarAndreaniManual(l.id, valor).catch(() => ({ error: 'No se pudo guardar' }))
    if ('error' in r) { setErr(r.error); return }
    setErr(null); setAndreani(null); alGuardar()
  }
  async function guardarTexto(texto: string) {
    setEditando(false)
    if (texto === l.explicacion) { setExplicacion(null); return }
    const r = await guardarExplicacion(l.id, texto).catch(() => ({ error: 'No se pudo guardar' }))
    if ('error' in r) { setErr(r.error); return }
    setErr(null); setExplicacion(null); alGuardar()
  }

  return (
    <tr className="border-t border-gray-100 align-top">
      <td className={`px-3 py-2 ${indentada ? 'pl-7' : ''}`}>
        <p className="text-gray-800">{l.nombre}</p>
        <p className="text-xs text-gray-500 font-mono">
          {l.sku}
          {l.compartido && <span className="ml-2 font-sans text-amber-700">compartido Go/Genesio: la diferencia va sobre la suma</span>}
          {l.agregadaAMano && <span className="ml-2 font-sans text-amber-700">agregada en el depósito</span>}
        </p>
        {err && <p className="text-xs text-red-600">{err}</p>}
      </td>
      <td className="px-3 py-2 text-right">{nf.format(l.nosotros)}</td>
      {esAndreani && (
        <td className="px-3 py-2 text-right">
          {abierto ? (
            <input type="number" min={0} step={1} aria-label={`Andreani para ${l.sku}`}
              value={andreani ?? (l.andreani === null ? '' : String(l.andreani))}
              onFocus={() => setEditando(true)} onChange={e => setAndreani(e.target.value)} onBlur={guardarAndreani}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              className={`w-24 text-right border rounded px-2 py-1 ${aMano ? 'border-amber-400 bg-amber-50' : 'border-gray-200'}`} />
          ) : (l.andreani === null ? <span className="text-gray-300">—</span> : nf.format(l.andreani))}
          <p className={`text-[11px] mt-0.5 ${aMano ? 'text-amber-700 font-medium' : 'text-gray-400'}`}>
            {l.andreani === null ? 'cargar a mano'
              : l.andreaniOrigen === 'lectura' ? `${vieja ? 'lectura vieja' : 'lectura'} ${l.andreaniLeidoAt ? fecha(l.andreaniLeidoAt) : ''}`
                : l.andreaniOrigen === 'manual' ? 'a mano' : 'pegado'}
            {l.andreaniTotal !== null && l.andreaniTotal !== l.andreani ? ` · total ${nf.format(l.andreaniTotal)}` : ''}
          </p>
        </td>
      )}
      <td className="px-3 py-2 text-right">
        {l.contado === null ? <span className="text-gray-300">sin contar</span> : <span className="font-semibold text-gray-900">{nf.format(l.contado)}</span>}
        {l.contadoPor && <p className="text-[11px] text-gray-400">{l.contadoPor}</p>}
      </td>
      <td className="px-3 py-2 text-right">{l.compartido ? <span className="text-gray-300">—</span> : <Dif n={l.contado === null ? null : l.contado - l.nosotros} />}</td>
      {esAndreani && <td className="px-3 py-2 text-right"><Dif n={l.contado === null || l.andreani === null ? null : l.contado - l.andreani} /></td>}
      <td className="px-3 py-2">
        {abierto ? (
          <textarea rows={1} aria-label={`Explicación para ${l.sku}`} value={explicacion ?? l.explicacion}
            onFocus={() => setEditando(true)} onChange={e => setExplicacion(e.target.value)} onBlur={e => guardarTexto(e.target.value)}
            placeholder={l.contado !== null && l.contado !== l.nosotros && !l.compartido ? '¿Cómo se explica?' : ''}
            className="w-full border border-gray-200 rounded px-2 py-1 text-sm resize-y" />
        ) : <span className="text-gray-700">{l.explicacion}</span>}
        {abierto && sugerencias.map(s => (
          <button key={s} onClick={() => guardarTexto(l.explicacion ? `${l.explicacion}. ${s}` : s)}
            className="mt-1 mr-1 text-[11px] text-left border border-emerald-300 text-emerald-800 bg-emerald-50 rounded px-1.5 py-0.5 hover:bg-emerald-100">
            + {s}
          </button>
        ))}
      </td>
    </tr>
  )
}

function Objetivo({ conteoId, modelo, valor, setEditando, alGuardar }: {
  conteoId: string; modelo: string; valor: number; setEditando: (v: boolean) => void; alGuardar: () => void
}) {
  const [v, setV] = useState<string | null>(null)
  return (
    <input type="number" min={0} step={1} aria-label={`Objetivo de seriales de ${modelo}`} value={v ?? String(valor)}
      onFocus={() => setEditando(true)} onChange={e => setV(e.target.value)}
      onBlur={async () => {
        setEditando(false)
        if (v === null || Number(v) === valor || v.trim() === '') { setV(null); return }
        const r = await guardarObjetivo(conteoId, modelo, Number(v)).catch(() => ({ error: 'x' }))
        setV(null)
        if (!('error' in r)) alGuardar()
      }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="w-20 text-right border border-gray-200 rounded px-2 py-1 font-mono" />
  )
}
