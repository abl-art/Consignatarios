'use client'

import { useId } from 'react'
import type { CampoColumna, MapeoColumnas as Mapeo } from '@/lib/compras-import/lectura'
import { asignarCampo } from '@/lib/compras-import/pantalla'
import type { HojaLeida } from './leer-archivo'

export interface ConfigLista {
  moneda: 'ARS' | 'USD'
  incluyeIva: boolean
  alicuotaIva: number
  /** null = todavía sin elegir (no hay señal clara en los precios) */
  formatoNumero: 'coma' | 'punto' | null
  plataformaDefault: 'gocelular' | 'gomarket' | null
}

const OPCIONES: { valor: CampoColumna | ''; label: string }[] = [
  { valor: '', label: 'Ignorar' },
  { valor: 'codigo', label: 'Código' },
  { valor: 'descripcion', label: 'Descripción' },
  { valor: 'precio', label: 'Precio' },
  { valor: 'marca', label: 'Marca' },
  { valor: 'categoria_proveedor', label: 'Categoría del proveedor' },
  { valor: 'ean', label: 'EAN' },
  { valor: 'color', label: 'Color' },
  { valor: 'alicuota_iva', label: 'Alícuota de IVA' },
]

const MAX_COLUMNAS = 40
const FILAS_MUESTRA = 10

const inputCls = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500'
const labelCls = 'block text-xs font-medium text-gray-600 mb-1'

function textoCelda(c: unknown): string {
  if (c === null || c === undefined) return ''
  return String(c).slice(0, 80)
}

export default function MapeoColumnas(props: {
  hojas: HojaLeida[]
  hoja: string
  filaEncabezado: number
  mapeo: Mapeo
  config: ConfigLista
  /** Hay un perfil guardado para este proveedor, pero con otros encabezados */
  formatoCambio: boolean
  guardando: boolean
  error: string | null
  onHoja: (hoja: string) => void
  onFilaEncabezado: (fila: number) => void
  onMapeo: (m: Mapeo) => void
  onConfig: (c: ConfigLista) => void
  onGuardar: () => void
  onSinGuardar: () => void
  onCancelar: () => void
}) {
  const id = useId()
  const { hojas, hoja, filaEncabezado, mapeo, config } = props
  const matriz = hojas.find(h => h.nombre === hoja)?.matriz ?? []
  const encabezado = matriz[filaEncabezado] ?? []
  const muestra: unknown[][] = []
  for (let i = filaEncabezado + 1; i < matriz.length && muestra.length < FILAS_MUESTRA; i++) {
    const fila = matriz[i] ?? []
    if (fila.some(c => c !== null && c !== undefined && String(c).trim() !== '')) muestra.push(fila)
  }
  const ancho = Math.min(MAX_COLUMNAS, Math.max(encabezado.length, ...muestra.map(f => f.length), 1))
  const columnas = Array.from({ length: ancho }, (_, j) => j)
  const campoDe = (j: number): CampoColumna | '' =>
    ((Object.entries(mapeo) as [CampoColumna, number][]).find(([, v]) => v === j)?.[0] ?? '')
  const sinFormato = config.formatoNumero === null
  const faltan = [mapeo.descripcion === undefined && 'la descripción', mapeo.precio === undefined && 'el precio'].filter(Boolean)

  return (
    <section aria-labelledby={`${id}-titulo`} className="bg-white rounded-xl border border-gray-200 p-4 md:p-6 space-y-5">
      <div>
        <h2 id={`${id}-titulo`} className="text-lg font-semibold text-gray-900">Decime qué es cada columna</h2>
        <p className="text-sm text-gray-500 mt-1">
          {props.formatoCambio
            ? 'Los encabezados de esta lista no coinciden con el perfil guardado del proveedor. Revisá lo que pudimos adivinar.'
            : 'Es la primera lista de este proveedor con este formato. Propusimos cada columna según su título: confirmalas o corregilas.'}{' '}
          Queda guardado y la próxima vez no pregunta.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl">
        {hojas.length > 1 && (
          <div>
            <label htmlFor={`${id}-hoja`} className={labelCls}>Hoja</label>
            <select id={`${id}-hoja`} value={hoja} onChange={e => props.onHoja(e.target.value)} className={inputCls}>
              {hojas.map(h => (
                <option key={h.nombre} value={h.nombre}>{h.nombre}</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-enc`} className={labelCls}>Fila de los títulos</label>
          <input
            id={`${id}-enc`}
            type="number"
            min={1}
            max={Math.max(1, matriz.length)}
            value={filaEncabezado + 1}
            onChange={e => {
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 1 && n <= matriz.length) props.onFilaEncabezado(n - 1)
            }}
            className={inputCls}
          />
        </div>
      </div>

      <div className="overflow-x-auto border border-gray-200 rounded-lg">
        <table className="w-full text-sm">
          <caption className="sr-only">Primeras {FILAS_MUESTRA} filas de la lista, con qué es cada columna</caption>
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              {columnas.map(j => (
                <th key={j} scope="col" className="px-2 py-2 text-left align-bottom min-w-[150px]">
                  <label htmlFor={`${id}-col-${j}`} className="block text-xs font-medium text-gray-500 mb-1 truncate" title={textoCelda(encabezado[j])}>
                    {textoCelda(encabezado[j]) || `Columna ${j + 1}`}
                  </label>
                  <select
                    id={`${id}-col-${j}`}
                    value={campoDe(j)}
                    onChange={e => props.onMapeo(asignarCampo(mapeo, j, e.target.value as CampoColumna | ''))}
                    className={`w-full px-2 py-1.5 border rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                      campoDe(j) ? 'border-emerald-300 bg-emerald-50 text-emerald-800 font-medium' : 'border-gray-300 bg-white text-gray-600'
                    }`}
                  >
                    {OPCIONES.map(o => (
                      <option key={o.valor || 'ignorar'} value={o.valor}>{o.label}</option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {muestra.length === 0 ? (
              <tr>
                <td colSpan={ancho} className="px-4 py-6 text-center text-gray-400">No hay filas con datos debajo de los títulos</td>
              </tr>
            ) : (
              muestra.map((fila, i) => (
                <tr key={i} className="border-b border-gray-50">
                  {columnas.map(j => (
                    <td key={j} className={`px-3 py-1.5 whitespace-nowrap ${campoDe(j) ? 'text-gray-900' : 'text-gray-400'}`}>
                      {textoCelda(fila[j])}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {encabezado.length > MAX_COLUMNAS && (
        <p className="text-xs text-gray-500">Se muestran las primeras {MAX_COLUMNAS} columnas.</p>
      )}

      <fieldset className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <legend className="sr-only">Cómo leer los precios</legend>
        <div>
          <label htmlFor={`${id}-moneda`} className={labelCls}>Moneda</label>
          <select id={`${id}-moneda`} value={config.moneda} onChange={e => props.onConfig({ ...config, moneda: e.target.value as 'ARS' | 'USD' })} className={inputCls}>
            <option value="ARS">Pesos</option>
            <option value="USD">Dólares</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-iva`} className={labelCls}>¿El precio incluye IVA?</label>
          <select
            id={`${id}-iva`}
            value={config.incluyeIva ? 'si' : 'no'}
            onChange={e => props.onConfig({ ...config, incluyeIva: e.target.value === 'si' })}
            className={inputCls}
          >
            <option value="no">No, es neto</option>
            <option value="si">Sí, incluye IVA</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-alic`} className={labelCls}>Alícuota de IVA</label>
          <select
            id={`${id}-alic`}
            value={String(config.alicuotaIva)}
            onChange={e => props.onConfig({ ...config, alicuotaIva: Number(e.target.value) })}
            className={inputCls}
            disabled={!config.incluyeIva}
            aria-describedby={`${id}-alic-ayuda`}
          >
            <option value="21">21%</option>
            <option value="10.5">10,5%</option>
          </select>
          <p id={`${id}-alic-ayuda`} className="text-xs text-gray-400 mt-1">
            {mapeo.alicuota_iva !== undefined ? 'Si la fila trae su alícuota, manda la de la fila.' : 'Solo si el precio incluye IVA.'}
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-formato`} className={labelCls}>Formato de los números</label>
          <select
            id={`${id}-formato`}
            value={config.formatoNumero ?? ''}
            onChange={e => props.onConfig({ ...config, formatoNumero: (e.target.value || null) as ConfigLista['formatoNumero'] })}
            aria-describedby={sinFormato ? `${id}-formato-ayuda` : undefined}
            className={inputCls}
          >
            {config.formatoNumero === null && <option value="">Elegí…</option>}
            <option value="coma">1.234,56 (coma decimal)</option>
            <option value="punto">1,234.56 (punto decimal)</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-plat`} className={labelCls}>Plataforma por defecto</label>
          <select
            id={`${id}-plat`}
            value={config.plataformaDefault ?? ''}
            onChange={e => props.onConfig({ ...config, plataformaDefault: (e.target.value || null) as ConfigLista['plataformaDefault'] })}
            className={inputCls}
          >
            <option value="">Sin definir</option>
            <option value="gocelular">GOcelular</option>
            <option value="gomarket">GOmarket</option>
          </select>
        </div>
      </fieldset>

      {props.error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{props.error}</div>
      )}
      {faltan.length > 0 && (
        <p className="text-sm text-amber-700">Falta indicar qué columna es {faltan.join(' y ')}.</p>
      )}
      {sinFormato && (
        <p id={`${id}-formato-ayuda`} className="text-sm text-amber-700">
          Elegí cómo vienen escritos los números para seguir.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <button type="button" onClick={props.onCancelar} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
          Elegir otro archivo
        </button>
        <button
          type="button"
          onClick={props.onSinGuardar}
          disabled={faltan.length > 0 || sinFormato || props.guardando}
          aria-describedby={sinFormato ? `${id}-formato-ayuda` : undefined}
          className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          Ver la vista previa sin guardar
        </button>
        <button
          type="button"
          onClick={props.onGuardar}
          disabled={faltan.length > 0 || sinFormato || props.guardando}
          aria-describedby={sinFormato ? `${id}-formato-ayuda` : undefined}
          className="px-5 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
        >
          {props.guardando ? 'Guardando…' : 'Guardar y ver la vista previa'}
        </button>
      </div>
    </section>
  )
}
