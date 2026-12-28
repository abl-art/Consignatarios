'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { agregarProveedor, editarProveedor, eliminarProveedor } from '@/lib/actions/compras'
import { plazoADias } from '@/lib/comprobantes/plazos'
import { filtrarProveedores, pesosEnteros, waWebLink } from '@/lib/proveedores-lista'

interface Proveedor {
  id: string
  nombre: string
  contacto: string
  cuit: string
  whatsapp: string
  email: string
  direccion: string // reused for tipo_producto
  notas: string // JSON: { marcas: string[], plazos: string, observaciones: string }
  limite_cuenta_corriente: number | null
}

// Mantener en sync con CATEGORIAS de ModelosClient: un tipo que falte acá no se
// puede asignar al proveedor y lo deja fuera de la grilla de precios de Modelos
const TIPOS_PRODUCTO = ['Celulares', 'Tablets', 'Smartwatches', 'Parlantes', 'Auriculares', 'Accesorios', 'Kits de Seguridad']
const MARCAS_CELULARES = ['Motorola', 'Samsung', 'Nubia', 'Xiaomi', 'Honor']
const PLAZOS_OPTIONS = [
  '30 días',
  '60 días',
  '90 días',
  '30 y 60 días',
  '30, 60 y 90 días',
  '30, 60, 90 y 120 días',
]

function parseNotas(notas: string): { marcas: string[]; plazos: string; observaciones: string } {
  try {
    const parsed = JSON.parse(notas)
    return { marcas: parsed.marcas || [], plazos: parsed.plazos || '', observaciones: parsed.observaciones || '' }
  } catch {
    return { marcas: [], plazos: '', observaciones: notas || '' }
  }
}

function buildNotas(marcas: string[], plazos: string, observaciones: string): string {
  return JSON.stringify({ marcas, plazos, observaciones })
}

export default function ProveedoresClient({
  proveedores,
  gomarketCategorias,
  disponibles,
  tomados,
}: {
  proveedores: Proveedor[]
  /** Límite disponible por proveedor (id → pesos), solo de los que tienen límite cargado */
  disponibles: Record<string, number>
  /** Límite tomado por proveedor (id → pesos): los cheques pendientes de pago */
  tomados: Record<string, number>
  // Categorías activas de GOmarket: se suman como tipos de producto elegibles,
  // así el proveedor queda marcado como proveedor de esa categoría y aparece
  // en la grilla de precios de Modelos para esos productos
  gomarketCategorias: string[]
}) {
  const router = useRouter()
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [contacto, setContacto] = useState('')
  const [cuit, setCuit] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [email, setEmail] = useState('')
  const [tiposProducto, setTiposProducto] = useState<string[]>([])
  const [marcas, setMarcas] = useState<string[]>([])
  const [plazos, setPlazos] = useState('')
  const [observaciones, setObservaciones] = useState('')
  const [limiteCta, setLimiteCta] = useState('')
  const [loading, setLoading] = useState(false)
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const formRef = useRef<HTMLDivElement>(null)
  const visibles = useMemo(() => filtrarProveedores(proveedores, busqueda), [proveedores, busqueda])
  const mostrarForm = () => {
    setShowForm(true)
    // El formulario está arriba del listado: con una lista larga hay que llevarlo a la vista
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  // Tipos elegibles: los fijos de GOcelular + las categorías de GOmarket + lo que
  // el proveedor ya tenga marcado (para no esconder selecciones viejas al editar)
  const tiposDisponibles = Array.from(new Set([...TIPOS_PRODUCTO, ...gomarketCategorias, ...tiposProducto]))

  function resetForm() {
    setNombre(''); setContacto(''); setCuit(''); setWhatsapp(''); setEmail('')
    setTiposProducto([]); setMarcas([]); setPlazos(''); setObservaciones(''); setLimiteCta('')
  }

  function startCreate() {
    setEditingId(null)
    resetForm()
    mostrarForm()
  }

  function startEdit(p: Proveedor) {
    setEditingId(p.id)
    setNombre(p.nombre || '')
    setContacto(p.contacto || '')
    setCuit(p.cuit || '')
    setWhatsapp(p.whatsapp || '')
    setEmail(p.email || '')
    // Soportar formato viejo (string simple) y nuevo (JSON array)
    try {
      const parsed = JSON.parse(p.direccion || '[]')
      setTiposProducto(Array.isArray(parsed) ? parsed : [p.direccion].filter(Boolean))
    } catch {
      setTiposProducto(p.direccion ? [p.direccion] : [])
    }
    const parsed = parseNotas(p.notas)
    setMarcas(parsed.marcas)
    setPlazos(parsed.plazos)
    setObservaciones(parsed.observaciones)
    setLimiteCta(p.limite_cuenta_corriente ? String(p.limite_cuenta_corriente) : '')
    mostrarForm()
  }

  function cancelForm() {
    setErrorGuardar(null)
    setShowForm(false)
    setEditingId(null)
    resetForm()
  }

  function toggleTipo(t: string) {
    setTiposProducto(prev => {
      const next = prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]
      if (!next.includes('Celulares')) setMarcas([])
      return next
    })
  }

  function toggleMarca(m: string) {
    setMarcas(prev => prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m])
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!nombre.trim()) return
    setErrorGuardar(null)
    setLoading(true)
    const data = {
      nombre, contacto, cuit, whatsapp, email,
      direccion: JSON.stringify(tiposProducto),
      notas: buildNotas(marcas, plazos, observaciones),
      limite_cuenta_corriente: limiteCta ? Number(limiteCta) : null,
      // Los días salen del mismo texto de plazos; sin plazo (o texto desconocido) queda sin cargar
      plazo_dias: plazoADias(plazos),
    }
    const r = editingId ? await editarProveedor(editingId, data) : await agregarProveedor(data)
    setLoading(false)
    // Si falló, el formulario queda abierto con lo cargado para poder reintentar
    if (r && 'error' in r && r.error) {
      setErrorGuardar(`No se pudo guardar el proveedor: ${r.error}`)
      return
    }
    cancelForm()
    router.refresh()
  }

  async function handleDelete(id: string) {
    if (!confirm('¿Eliminar este proveedor?')) return
    setLoading(true)
    await eliminarProveedor(id)
    setLoading(false)
    cancelForm()
    router.refresh()
  }

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <div className="flex items-center gap-4 mb-5">
        <Link href="/compras" className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          Compras
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Proveedores</h1>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 mb-5">
        <div className="relative flex-1">
          <svg className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" /></svg>
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por nombre o CUIT"
            aria-label="Buscar proveedor por nombre o CUIT"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          />
        </div>
        <button onClick={startCreate} className="px-5 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
          + Nuevo
        </button>
      </div>

      {showForm && (
        <div ref={formRef} className="bg-white rounded-xl border border-gray-200 p-6 mb-6 scroll-mt-4">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">{editingId ? 'Editar Proveedor' : 'Nuevo Proveedor'}</h3>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Nombre *</label>
                <input type="text" value={nombre} onChange={(e) => setNombre(e.target.value)} required className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="Nombre del proveedor" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Contacto</label>
                <input type="text" value={contacto} onChange={(e) => setContacto(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="Persona de contacto" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">CUIT</label>
                <input type="text" value={cuit} onChange={(e) => setCuit(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="XX-XXXXXXXX-X" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">WhatsApp</label>
                <input type="text" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="+54 9 XXX XXX XXXX" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Email</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="email@ejemplo.com" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Límite cuenta corriente</label>
                <input type="number" value={limiteCta} onChange={(e) => setLimiteCta(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="Ej: 50000000" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-2">Tipos de producto</label>
              <div className="flex flex-wrap gap-2">
                {tiposDisponibles.map(t => {
                  const esGomarket = gomarketCategorias.includes(t)
                  const activo = tiposProducto.includes(t)
                  return (
                    <button key={t} type="button" onClick={() => toggleTipo(t)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                        activo
                          ? esGomarket ? 'bg-violet-600 text-white border-violet-600' : 'bg-indigo-600 text-white border-indigo-600'
                          : esGomarket ? 'bg-white text-violet-600 border-violet-300 hover:border-violet-500' : 'bg-white text-gray-600 border-gray-300 hover:border-indigo-300'
                      }`}>
                      {t}
                    </button>
                  )
                })}
              </div>
              {gomarketCategorias.length > 0 && (
                <p className="text-[10px] text-gray-400 mt-1.5">Las categorías en violeta son de GOmarket — un mismo proveedor puede proveer categorías de ambas plataformas</p>
              )}
            </div>

            {tiposProducto.includes('Celulares') && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-2">Marcas</label>
                <div className="flex flex-wrap gap-2">
                  {MARCAS_CELULARES.map(m => (
                    <button key={m} type="button" onClick={() => toggleMarca(m)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${marcas.includes(m) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-300 hover:border-indigo-300'}`}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Plazos de pago</label>
                <select value={plazos} onChange={(e) => setPlazos(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                  <option value="">Seleccionar...</option>
                  {PLAZOS_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Observaciones</label>
                <input type="text" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="Notas adicionales..." />
              </div>
            </div>

            {errorGuardar && (
              <p role="alert" className="mb-3 px-3 py-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">{errorGuardar}</p>
            )}
            <div className="flex gap-3 justify-end items-center">
              {editingId && (
                <button type="button" onClick={() => handleDelete(editingId)} disabled={loading} className="mr-auto px-3 py-2 text-sm text-red-600 border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50">
                  Eliminar proveedor
                </button>
              )}
              <button type="button" onClick={cancelForm} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancelar</button>
              <button type="submit" disabled={loading} className="px-5 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50">{loading ? 'Guardando...' : 'Guardar'}</button>
            </div>
          </form>
        </div>
      )}

      {proveedores.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <p className="text-gray-400 text-sm">No hay proveedores registrados</p>
        </div>
      ) : visibles.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <p className="text-gray-500 text-sm">Ningún proveedor coincide con «{busqueda.trim()}».</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
                <th scope="col" className="text-left font-medium px-4 py-2.5">Nombre</th>
                <th scope="col" className="text-left font-medium px-4 py-2.5">CUIT</th>
                <th scope="col" className="text-left font-medium px-4 py-2.5">Mail</th>
                <th scope="col" className="text-left font-medium px-4 py-2.5">WhatsApp</th>
                <th scope="col" className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Límite otorgado</th>
                <th scope="col" className="text-right font-semibold px-4 py-2.5 whitespace-nowrap text-red-700">Límite tomado</th>
                <th scope="col" className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Límite disponible</th>
                <th scope="col" className="px-2 py-2.5 w-10"><span className="sr-only">Editar</span></th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((p) => {
                const disponible = p.limite_cuenta_corriente ? disponibles[p.id] : undefined
                const wa = waWebLink(p.whatsapp)
                const tomado = p.limite_cuenta_corriente ? tomados[p.id] : undefined
                return (
                  <tr key={p.id} className={`border-b border-gray-100 last:border-0 hover:bg-gray-50 ${editingId === p.id ? 'bg-indigo-50/60' : ''}`}>
                    <td className="px-4 py-2.5 font-medium text-gray-900">{p.nombre}</td>
                    <td className="px-4 py-2.5 text-gray-600 font-mono text-xs whitespace-nowrap">{p.cuit || '—'}</td>
                    <td className="px-4 py-2.5 text-gray-600">{p.email || '—'}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {wa ? (
                        <a
                          href={wa}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Escribirle a ${p.nombre} por WhatsApp Web`}
                          className="inline-flex items-center gap-1.5 text-emerald-700 hover:text-emerald-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 004.74 1.21h.004c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm0 1.67c2.2 0 4.27.86 5.82 2.42a8.2 8.2 0 012.42 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.4-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.32a8.19 8.19 0 01-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24zM8.53 7.33c-.16 0-.43.06-.66.31-.22.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.07-.1-.23-.16-.48-.29-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.78.97-.15.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.13-.56-1.35-.77-1.84-.2-.48-.41-.42-.56-.43h-.48z" /></svg>
                          <span className="font-mono text-xs">{p.whatsapp}</span>
                        </a>
                      ) : (
                        <span className="text-gray-400 font-mono text-xs">{p.whatsapp || '—'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-700 whitespace-nowrap">{pesosEnteros(p.limite_cuenta_corriente || null)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap font-semibold text-red-600">{pesosEnteros(tomado ?? null)}</td>
                    <td className={`px-4 py-2.5 text-right tabular-nums whitespace-nowrap ${disponible !== undefined && disponible < 0 ? 'text-red-600 font-semibold' : 'text-gray-900'}`}>
                      {pesosEnteros(disponible ?? null)}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        onClick={() => startEdit(p)}
                        title={`Editar ${p.nombre}`}
                        aria-label={`Editar ${p.nombre}`}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536M4 20h4l10.5-10.5a2.5 2.5 0 00-3.536-3.536L4.5 16.5 4 20z" /></svg>
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="px-4 py-2 text-xs text-gray-400 border-t border-gray-100">
            {visibles.length === proveedores.length ? `${proveedores.length} proveedores` : `${visibles.length} de ${proveedores.length} proveedores`}
            {' · '}Límite tomado = cheques pendientes de pago; disponible = otorgado menos tomado, igual que en Compras.
          </p>
        </div>
      )}
    </div>
  )
}
