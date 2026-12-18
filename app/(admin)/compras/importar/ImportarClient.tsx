'use client'

import { useId, useRef, useState } from 'react'
import {
  getContextoProveedor,
  guardarPerfilImport,
  previsualizarLista,
  type ContextoProveedor,
  type PerfilImport,
  type ProveedorImport,
  type ResultadoPrevisualizar,
} from '@/lib/actions/compras-import'
import { extraerFilas, firmaEncabezados, proponerMapeo, normalizarTitulo, type MapeoColumnas as Mapeo } from '@/lib/compras-import/lectura'
import { detectarHojaYPerfil, numeroAr, detectarFormatoNumero, errorTamanoVistaPrevia, type DecisionUI } from '@/lib/compras-import/pantalla'
import { EXTENSIONES, leerArchivo, type HojaLeida } from './leer-archivo'
import MapeoColumnas, { type ConfigLista } from './MapeoColumnas'
import VistaPreviaTabla from './VistaPreviaTabla'
import HistorialImportaciones from './HistorialImportaciones'
import PanelAltas from './PanelAltas'

type Paso = 'archivo' | 'columnas' | 'vista'

const CONFIG_INICIAL: ConfigLista = { moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, formatoNumero: null, plataformaDefault: null }

const inputCls = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500'
const labelCls = 'block text-xs font-medium text-gray-600 mb-1'

function configDePerfil(p: PerfilImport): ConfigLista {
  return {
    moneda: p.moneda,
    incluyeIva: p.incluye_iva,
    alicuotaIva: p.alicuota_iva,
    formatoNumero: p.formato_numero,
    plataformaDefault: p.plataforma_default,
  }
}

/** Propuesta inicial para la pantalla de columnas a partir de los títulos y las primeras filas */
function propuesta(matriz: unknown[][], filaEncabezado: number): { mapeo: Mapeo; config: ConfigLista } {
  const encabezado = matriz[filaEncabezado] ?? []
  const mapeo = proponerMapeo(encabezado)
  const muestras = mapeo.precio !== undefined ? matriz.slice(filaEncabezado + 1, filaEncabezado + 51).map(f => f?.[mapeo.precio as number]) : []
  const tituloPrecio = mapeo.precio !== undefined ? normalizarTitulo(encabezado[mapeo.precio]) : ''
  const enDolares = /\b(usd|u\$s|us\$|dolar|dolares)\b/.test(tituloPrecio) || muestras.some(m => typeof m === 'string' && /usd|u\$s/i.test(m))
  const conIva = /c\/ ?iva|con iva|iva incl|final/.test(tituloPrecio)
  return {
    mapeo,
    config: { ...CONFIG_INICIAL, moneda: enDolares ? 'USD' : 'ARS', incluyeIva: conIva, formatoNumero: detectarFormatoNumero(muestras) },
  }
}

function parsearCotizacion(s: string): number | null {
  const limpio = s.trim().replace(/\s/g, '')
  if (!limpio) return null
  // "1.150" y "1.150,50" (formato argentino) o "1150.5"
  const n = /,/.test(limpio) ? Number(limpio.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(limpio) ? Number(limpio.replace(/\./g, '')) : Number(limpio)
  return Number.isFinite(n) && n > 0 ? n : null
}

export default function ImportarClient({ proveedores }: { proveedores: ProveedorImport[] }) {
  const id = useId()
  const fileRef = useRef<HTMLInputElement>(null)

  const [proveedorId, setProveedorId] = useState('')
  const [contexto, setContexto] = useState<ContextoProveedor | null>(null)
  const [cargandoContexto, setCargandoContexto] = useState(false)

  const [archivo, setArchivo] = useState<{ nombre: string; hojas: HojaLeida[] } | null>(null)
  const [leyendo, setLeyendo] = useState(false)
  const [arrastrando, setArrastrando] = useState(false)
  const [paso, setPaso] = useState<Paso>('archivo')

  const [hoja, setHoja] = useState('')
  const [filaEncabezado, setFilaEncabezado] = useState(0)
  const [mapeo, setMapeo] = useState<Mapeo>({})
  const [config, setConfig] = useState<ConfigLista>(CONFIG_INICIAL)
  const [perfilAplicado, setPerfilAplicado] = useState<PerfilImport | null>(null)
  const [formatoCambio, setFormatoCambio] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [errorPerfil, setErrorPerfil] = useState<string | null>(null)
  const [perfilGuardado, setPerfilGuardado] = useState<string | null>(null)

  const [cotizacionTexto, setCotizacionTexto] = useState('')
  const [recalcular, setRecalcular] = useState(false)
  const [resultado, setResultado] = useState<ResultadoPrevisualizar | null>(null)
  const [previsualizando, setPrevisualizando] = useState(false)
  const [desactualizada, setDesactualizada] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ignoradas, setIgnoradas] = useState(0)
  const [secciones, setSecciones] = useState<string[]>([])
  // Confirmar (paso 3a): el cuerpo exacto de la última vista previa y lo que el
  // usuario decidió por fila (sobrevive a "Actualizar vista previa")
  const [cuerpoVista, setCuerpoVista] = useState<Record<string, unknown> | null>(null)
  const [decisionesUI, setDecisionesUI] = useState<Record<number, DecisionUI>>({})
  const [recargaHistorial, setRecargaHistorial] = useState(0)

  const cotizacion = parsearCotizacion(cotizacionTexto)
  const cotAnterior = contexto?.cotizacionAnterior ?? null
  const difCotizacion = cotizacion !== null && cotAnterior ? (Math.abs(cotizacion - cotAnterior.valor) / cotAnterior.valor) * 100 : null

  function reiniciarArchivo() {
    setArchivo(null)
    setPaso('archivo')
    setResultado(null)
    setError(null)
    setErrorPerfil(null)
    setPerfilGuardado(null)
    setPerfilAplicado(null)
    setDesactualizada(false)
    setCuerpoVista(null)
    setDecisionesUI({})
    if (fileRef.current) fileRef.current.value = ''
  }

  async function elegirProveedor(pid: string) {
    setProveedorId(pid)
    reiniciarArchivo()
    setContexto(null)
    setCotizacionTexto('')
    setRecalcular(false)
    if (!pid) return
    setCargandoContexto(true)
    try {
      const r = await getContextoProveedor(pid)
      if ('error' in r) setError(r.error)
      else setContexto(r)
    } catch {
      setError('No se pudieron leer los perfiles del proveedor')
    } finally {
      setCargandoContexto(false)
    }
  }

  async function previsualizar(p: { hojas: HojaLeida[]; hoja: string; filaEncabezado: number; mapeo: Mapeo; config: ConfigLista; cot: number | null; recalc: boolean }) {
    setError(null)
    const matriz = p.hojas.find(h => h.nombre === p.hoja)?.matriz ?? []
    const ext = extraerFilas(matriz, p.filaEncabezado, p.mapeo)
    if (ext.error) { setError(ext.error); return }
    if (ext.filas.length === 0) { setError('No hay filas con datos debajo de los títulos. Revisá la fila de los títulos.'); return }
    const formatoNumero = p.config.formatoNumero
    if (formatoNumero === null) { setError('Elegí cómo vienen escritos los números para seguir.'); setPaso('columnas'); return }
    setIgnoradas(ext.ignoradas.length)
    setSecciones(ext.secciones.map(s => s.texto))
    setPaso('vista')
    if (p.config.moneda === 'USD' && p.cot === null) { setResultado(null); return }
    // Las filas viajan en una sola llamada: si no entran, no se llama al servidor
    const cuerpo = {
      proveedorId,
      // Solo las columnas mapeadas: la fila completa (original) no viaja en la vista previa
      filas: ext.filas.map(f => ({ ...f, original: {} })),
      perfil: { moneda: p.config.moneda, incluyeIva: p.config.incluyeIva, alicuotaIva: p.config.alicuotaIva, formatoNumero, plataformaDefault: p.config.plataformaDefault },
      cotizacion: p.config.moneda === 'USD' ? p.cot : null,
      recalcularPorCotizacion: p.recalc,
    }
    const errorTamano = errorTamanoVistaPrevia(cuerpo)
    if (errorTamano) { setError(errorTamano); setResultado(null); return }
    setPrevisualizando(true)
    try {
      const r = await previsualizarLista(cuerpo)
      if ('error' in r) { setError(r.error); setResultado(null) }
      else {
        setResultado(r)
        setCuerpoVista(cuerpo)
        setDesactualizada(false)
        // Un sí/no dicho sobre una sugerencia que ya no es la de la fila se descarta: hay que volver a contestarlo
        const sugeridos = new Map(r.vista.filas.map(f => [f.fila, f.cruce.sugeridoId]))
        setDecisionesUI(prev => Object.fromEntries(Object.entries(prev).map(([fila, d]) =>
          [fila, d.cruce && d.sugeridoId !== sugeridos.get(Number(fila)) ? { ...d, cruce: null, sugeridoId: null } : d])))
      }
    } catch {
      setError('No se pudo armar la vista previa. Probá de nuevo.')
    } finally {
      setPrevisualizando(false)
    }
  }

  async function procesarArchivo(file: File) {
    if (!proveedorId) { setError('Primero elegí el proveedor'); return }
    reiniciarArchivo()
    setLeyendo(true)
    try {
      const r = await leerArchivo(file)
      if ('error' in r) { setError(r.error); return }
      setArchivo({ nombre: file.name, hojas: r.hojas })
      const perfiles = contexto?.perfiles ?? []
      const det = detectarHojaYPerfil(r.hojas, perfiles)
      if (!det) { setError('El archivo no tiene hojas con datos'); return }
      setHoja(det.hoja)
      setFilaEncabezado(det.filaEncabezado)
      const perfilDet = det.perfil ? perfiles.find(p => p.id === det.perfil!.id)! : null
      if (perfilDet && perfilDet.formato_numero === null) {
        // Perfil sin formato de número guardado: no se adivina, se pregunta
        setMapeo(perfilDet.columnas)
        setConfig(configDePerfil(perfilDet))
        setFormatoCambio(false)
        setPaso('columnas')
      } else if (det.perfil) {
        const perfil = perfilDet!
        const cfg = configDePerfil(perfil)
        setPerfilAplicado(perfil)
        setMapeo(perfil.columnas)
        setConfig(cfg)
        await previsualizar({ hojas: r.hojas, hoja: det.hoja, filaEncabezado: det.filaEncabezado, mapeo: perfil.columnas, config: cfg, cot: cotizacion, recalc: recalcular })
      } else {
        const matriz = r.hojas.find(h => h.nombre === det.hoja)?.matriz ?? []
        const prop = propuesta(matriz, det.filaEncabezado)
        setMapeo(prop.mapeo)
        setConfig(prop.config)
        setFormatoCambio(perfiles.length > 0)
        setPaso('columnas')
      }
    } finally {
      setLeyendo(false)
    }
  }

  function cambiarHoja(nueva: string) {
    if (!archivo) return
    const matriz = archivo.hojas.find(h => h.nombre === nueva)?.matriz ?? []
    const enc = Math.min(filaEncabezado, Math.max(0, matriz.length - 1))
    setHoja(nueva)
    setDecisionesUI({}) // las decisiones van por número de fila: otra hoja son otros productos
    setFilaEncabezado(enc)
    setMapeo(propuesta(matriz, enc).mapeo)
  }

  function cambiarFilaEncabezado(n: number) {
    if (!archivo) return
    const matriz = archivo.hojas.find(h => h.nombre === hoja)?.matriz ?? []
    setFilaEncabezado(n)
    setMapeo(propuesta(matriz, n).mapeo)
    setDecisionesUI({})
  }

  async function guardarYVer(guardar: boolean) {
    if (!archivo || (guardar && config.formatoNumero === null)) return
    setErrorPerfil(null)
    setPerfilGuardado(null)
    setDecisionesUI({}) // pueden haber cambiado las columnas
    if (guardar) {
      setGuardando(true)
      try {
        const matriz = archivo.hojas.find(h => h.nombre === hoja)?.matriz ?? []
        const r = await guardarPerfilImport({
          proveedorId,
          nombre: null,
          firmaEncabezados: firmaEncabezados(matriz[filaEncabezado] ?? []) || 'sin-titulos',
          hoja: archivo.hojas.length > 1 ? hoja : null,
          filaEncabezado,
          columnas: mapeo,
          moneda: config.moneda,
          incluyeIva: config.incluyeIva,
          alicuotaIva: config.alicuotaIva,
          formatoNumero: config.formatoNumero as 'coma' | 'punto',
          plataformaDefault: config.plataformaDefault,
          plazoDefault: null,
        })
        if ('error' in r) { setErrorPerfil(r.error); return }
        setPerfilGuardado('Perfil de columnas guardado: la próxima lista de este proveedor con este formato pasa directo.')
        const ctx = await getContextoProveedor(proveedorId)
        if (!('error' in ctx)) setContexto(ctx)
      } catch {
        setErrorPerfil('No se pudo guardar el perfil de columnas')
        return
      } finally {
        setGuardando(false)
      }
    }
    setPerfilAplicado(null)
    await previsualizar({ hojas: archivo.hojas, hoja, filaEncabezado, mapeo, config, cot: cotizacion, recalc: recalcular })
  }

  function actualizarVista() {
    if (!archivo) return
    previsualizar({ hojas: archivo.hojas, hoja, filaEncabezado, mapeo, config, cot: cotizacion, recalc: recalcular })
  }

  const proveedorNombre = proveedores.find(p => p.id === proveedorId)?.nombre ?? ''

  return (
    <div className="space-y-6">
      {/* Proveedor y archivo */}
      <section aria-labelledby={`${id}-subir`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6">
        <h2 id={`${id}-subir`} className="text-lg font-semibold text-gray-900 mb-4">Subir la lista</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor={`${id}-prov`} className={labelCls}>Proveedor</label>
            <select id={`${id}-prov`} value={proveedorId} onChange={e => elegirProveedor(e.target.value)} className={inputCls}>
              <option value="">Elegí un proveedor…</option>
              {proveedores.map(p => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
            {cargandoContexto && <p className="text-xs text-gray-400 mt-1" aria-live="polite">Buscando perfiles guardados…</p>}
            {contexto && !cargandoContexto && (
              <p className="text-xs text-gray-500 mt-1">
                {contexto.perfiles.length === 0
                  ? 'Sin perfil de columnas guardado: la primera vez te vamos a preguntar qué es cada columna.'
                  : `${contexto.perfiles.length === 1 ? 'Un perfil guardado' : `${contexto.perfiles.length} perfiles guardados`}: si los títulos coinciden, pasa directo a la vista previa.`}
              </p>
            )}
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor={`${id}-archivo`}
              onDragOver={e => { e.preventDefault(); if (proveedorId) setArrastrando(true) }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={e => {
                e.preventDefault()
                setArrastrando(false)
                const f = e.dataTransfer.files?.[0]
                if (f) procesarArchivo(f)
              }}
              className={`flex flex-col items-center justify-center gap-1 h-full min-h-[96px] px-4 py-4 border-2 border-dashed rounded-xl text-center transition-colors focus-within:ring-2 focus-within:ring-emerald-500 ${
                !proveedorId
                  ? 'border-gray-200 bg-gray-50 text-gray-400 cursor-not-allowed'
                  : arrastrando
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800 cursor-copy'
                    : 'border-gray-300 text-gray-600 hover:border-emerald-400 hover:bg-emerald-50/40 cursor-pointer'
              }`}
            >
              <span className="text-sm font-medium">
                {leyendo ? 'Leyendo el archivo…' : archivo ? archivo.nombre : proveedorId ? 'Soltá el archivo acá o hacé clic para elegirlo' : 'Elegí el proveedor para subir su lista'}
              </span>
              <span className="text-xs text-gray-400">Excel (.xlsx, .xls) o CSV · hasta 5 MB y 5.000 filas · se lee en tu navegador, el archivo no se sube</span>
              <input
                ref={fileRef}
                id={`${id}-archivo`}
                type="file"
                accept={EXTENSIONES.join(',')}
                disabled={!proveedorId || leyendo}
                onChange={e => { const f = e.target.files?.[0]; if (f) procesarArchivo(f) }}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {contexto?.avisoTablas && (
          <p className="mt-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-xs text-amber-800">{contexto.avisoTablas}</p>
        )}
        {error && (
          <div role="alert" className="mt-4 bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{error}</div>
        )}
      </section>

      {paso === 'columnas' && archivo && (
        <MapeoColumnas
          hojas={archivo.hojas}
          hoja={hoja}
          filaEncabezado={filaEncabezado}
          mapeo={mapeo}
          config={config}
          formatoCambio={formatoCambio}
          guardando={guardando || previsualizando}
          error={errorPerfil}
          onHoja={cambiarHoja}
          onFilaEncabezado={cambiarFilaEncabezado}
          onMapeo={setMapeo}
          onConfig={setConfig}
          onGuardar={() => guardarYVer(true)}
          onSinGuardar={() => guardarYVer(false)}
          onCancelar={reiniciarArchivo}
        />
      )}

      {paso === 'vista' && archivo && (
        <>
          <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-sm text-blue-900">
            <p className="font-semibold">Vista previa: el catálogo y los precios no cambian</p>
            <p className="text-blue-800">
              Estás viendo cómo quedaría la lista de {proveedorNombre}. Hasta que apretás Confirmar solo se guardan las categorías
              que corregís. Confirmar registra la lista y da de alta lo que comprás; los costos no cambian en este paso.
            </p>
          </div>

          <section aria-labelledby={`${id}-param`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <h2 id={`${id}-param`} className="text-sm font-semibold text-gray-900">{archivo.nombre}</h2>
                <p className="text-xs text-gray-500">
                  {archivo.hojas.length > 1 ? `Hoja ${hoja} · ` : ''}títulos en la fila {filaEncabezado + 1} ·{' '}
                  {config.moneda === 'USD' ? 'dólares' : 'pesos'}, {config.incluyeIva ? `con IVA ${numeroAr(config.alicuotaIva)}%` : 'sin IVA'}
                  {perfilAplicado ? ' · perfil guardado aplicado' : ''}
                  {ignoradas > 0 ? ` · ${ignoradas} filas de sección o totales no se importan` : ''}
                </p>
                {perfilGuardado && <p className="text-xs text-emerald-700 mt-1">{perfilGuardado}</p>}
              </div>
              <button
                type="button"
                onClick={() => setPaso('columnas')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Cambiar columnas
              </button>
            </div>

            {secciones.length > 0 && (
              <details className="text-xs text-gray-500 mb-3">
                <summary className="cursor-pointer rounded hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                  {secciones.length} {secciones.length === 1 ? 'fila tomada' : 'filas tomadas'} como título de sección
                </summary>
                <p className="mt-1 break-words">
                  {secciones.length === 1 ? 'Fila tomada' : 'Filas tomadas'} como título de sección: {secciones.join(' · ')}. Si alguna era un producto, revisá las columnas.
                </p>
              </details>
            )}

            {config.moneda === 'USD' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end border-t border-gray-100 pt-4">
                <div>
                  <label htmlFor={`${id}-cot`} className={labelCls}>Cotización del dólar</label>
                  <input
                    id={`${id}-cot`}
                    inputMode="decimal"
                    value={cotizacionTexto}
                    onChange={e => { setCotizacionTexto(e.target.value); setDesactualizada(true) }}
                    placeholder="Ej. 1.150"
                    aria-describedby={`${id}-cot-ref`}
                    className={inputCls}
                  />
                  <p id={`${id}-cot-ref`} className="text-xs text-gray-500 mt-1">
                    {cotAnterior
                      ? `Lista anterior: ${numeroAr(cotAnterior.valor)} (${cotAnterior.fecha.slice(8, 10)}/${cotAnterior.fecha.slice(5, 7)})`
                      : 'No hay una lista anterior en dólares de este proveedor.'}
                    {difCotizacion !== null && difCotizacion > 10 && (
                      <span className="block text-red-700 font-medium">
                        ¿{numeroAr(cotizacion as number)} y no {numeroAr(cotAnterior!.valor)}? Es {numeroAr(difCotizacion, 1)}% distinta de la anterior.
                      </span>
                    )}
                  </p>
                </div>
                <div className="md:col-span-2 flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recalcular}
                      onChange={e => { setRecalcular(e.target.checked); setDesactualizada(true) }}
                      className="w-4 h-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    Actualizar costos en pesos por la nueva cotización
                  </label>
                  <button
                    type="button"
                    onClick={actualizarVista}
                    disabled={cotizacion === null || previsualizando}
                    className="px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
                  >
                    {resultado ? 'Actualizar vista previa' : 'Ver vista previa'}
                  </button>
                </div>
                <p className="md:col-span-3 text-xs text-gray-400">
                  Apagado (recomendado): solo se recalcula el costo en pesos de los productos a los que el proveedor les cambió el precio.
                  Prendido: también los que siguen igual en dólares.
                </p>
              </div>
            )}
          </section>

          {config.moneda === 'USD' && cotizacion === null && !resultado && (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500">
              La lista es en dólares: cargá la cotización para ver los costos en pesos y la vista previa.
            </div>
          )}

          {previsualizando && (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500" aria-live="polite">
              Cruzando la lista contra el catálogo…
            </div>
          )}

          {resultado && !previsualizando && (
            <>
              {desactualizada && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Cambiaste la cotización o el interruptor: apretá «Actualizar vista previa» para recalcular.
                </p>
              )}
              {resultado.avisosCarga.map(a => (
                <p key={a} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{a}</p>
              ))}
              {resultado.vista.errorGeneral ? (
                <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{resultado.vista.errorGeneral}</div>
              ) : cuerpoVista ? (
                <VistaPreviaTabla
                  resultado={resultado}
                  onRevisarColumnas={() => setPaso('columnas')}
                  proveedorId={proveedorId}
                  proveedorNombre={proveedorNombre}
                  confirmar={{
                    cuerpo: cuerpoVista,
                    archivoNombre: archivo.nombre,
                    perfilId: perfilAplicado?.id ?? null,
                    desactualizada,
                    ui: decisionesUI,
                    setUi: setDecisionesUI,
                    onActualizar: actualizarVista,
                    onConfirmada: () => setRecargaHistorial(n => n + 1),
                    destino: contexto?.destino ?? null,
                  }}
                />
              ) : null}
            </>
          )}
        </>
      )}

      <PanelAltas recarga={recargaHistorial} />

      {proveedorId && <HistorialImportaciones proveedorId={proveedorId} proveedorNombre={proveedorNombre} recarga={recargaHistorial} />}
    </div>
  )
}
