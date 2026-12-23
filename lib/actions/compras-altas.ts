'use server'

// Panel «Altas en los catálogos» de Compras > Importar: prueba y envía a
// GoMarket y GoCelular los SKU de compras_altas. Primero se concilia contra el
// catálogo de Pedro (lectura en vivo), para no mandar lo que ya existe.

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUsuarioActual, requierePermiso } from '@/lib/permisos-server'
import { getPool } from '@/lib/db-pool'
import { enviarAltas, esApagado, type ModoAlta, type PlataformaAlta } from '@/lib/altas-webhook'
import { esTablaFaltante, esUuid } from '@/lib/compras-import/carga'
import { confirmarAltasExistentes } from '@/lib/compras-import/conciliar-altas'
import { leerTodo } from '@/lib/compras-import/leer-todo'
import { crearTareaYAvisar } from '@/lib/backlog-server'
import { tareaPublicaciones } from '@/lib/backlog-operaciones'
import { depositoDePerfil } from '@/lib/compras-import/destino-nota'
import {
  MAX_LINEAS_LOTE, hashLineas, lineaAddon, lineaGomarket, prepararAltaAddon, prepararAltaGomarket, referenciaLote, skuSugerido, skuValido, traducirRespuesta,
  type EnvioAlta, type ResultadoLinea,
} from '@/lib/compras-import/alta-envio'

type Admin = ReturnType<typeof createAdminClient>

interface AltaRow {
  id: string
  plataforma: PlataformaAlta
  sku: string
  color: string | null
  ean: string | null
  estado: string
  producto_id: string | null
  datos: Record<string, unknown> | null
  lote: string | null
  lote_n: number | null
  payload_hash: string | null
}
const COLUMNAS = 'id, plataforma, sku, color, ean, estado, producto_id, datos, lote, lote_n, payload_hash'

export interface AltaPanel {
  id: string
  plataforma: PlataformaAlta
  sku: string
  estado: string
  proveedor: string | null
  categoria: string | null
  envio: EnvioAlta
  /** Por qué no se puede mandar por el endpoint (celular nuevo, SKU con formato inválido); null = se puede */
  manual: string | null
  /** Código propuesto cuando el SKU no tiene el formato de GoMarket: se corrige desde el panel. null = no hace falta */
  codigoSugerido: string | null
}

async function permiso(nivel: 'ver' | 'operar'): Promise<string | null> {
  try {
    await requierePermiso('compras', 'importar', nivel)
    return null
  } catch {
    return 'No tenés permiso para importar listas de proveedores'
  }
}

/** SKU que ya están en cada catálogo. null = no se pudo leer (no se concilia). */
async function leerCatalogos(): Promise<{ gomarket: string[]; addons: string[] } | null> {
  const pool = getPool()
  if (!pool) return null
  try {
    const [gm, gc] = await Promise.all([
      pool.query<{ sku: string }>('SELECT sku FROM commerce_skus WHERE is_active = true AND sku IS NOT NULL'),
      pool.query<{ sku: string }>('SELECT sku FROM store_products WHERE is_addon = true AND sku IS NOT NULL'),
    ])
    return { gomarket: gm.rows.map(r => r.sku), addons: gc.rows.map(r => r.sku) }
  } catch (e) {
    console.error('[altas] catálogos:', e instanceof Error ? e.message : 'error')
    return null
  }
}

async function eansDeProductos(supabase: Admin, altas: AltaRow[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(altas.flatMap(a => (a.producto_id ? [a.producto_id] : [])))]
  const out = new Map<string, string | null>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('compras_productos').select('id, ean').in('id', ids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const p of (data ?? []) as { id: string; ean: string | null }[]) out.set(p.id, p.ean)
  }
  return out
}

const esEquipo = (a: AltaRow) => a.plataforma === 'gocelular' && a.datos?.grupo === 'Celulares'

function preparar(a: AltaRow, eans: Map<string, string | null>): EnvioAlta {
  const ean = a.producto_id ? eans.get(a.producto_id) ?? null : null
  return a.plataforma === 'gomarket' ? prepararAltaGomarket(a, ean) : prepararAltaAddon(a, ean)
}

/** «LE06F12-BL» ya estaba como «LNV-LE06F12-BL» (17/12/2026): se avisa antes de crear el duplicado */
function parecido(sku: string, catalogo: string[]): string | null {
  const limpio = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const a = limpio(sku)
  if (a.length < 6) return null
  return catalogo.find(x => { const b = limpio(x); return b.length >= 6 && (a.includes(b) || b.includes(a)) }) ?? null
}

export async function getAltasPanel(): Promise<{ altas: AltaPanel[]; aviso: string | null } | { error: string }> {
  const sinPermiso = await permiso('ver')
  if (sinPermiso) return { error: sinPermiso }
  const supabase = createAdminClient()
  const catalogos = await leerCatalogos()
  if (catalogos) {
    await confirmarAltasExistentes(supabase, 'gomarket', catalogos.gomarket)
    await confirmarAltasExistentes(supabase, 'gocelular', catalogos.addons)
  }
  const r = await leerTodo<AltaRow>((a, b) =>
    supabase.from('compras_altas').select(COLUMNAS).in('estado', ['pendiente', 'enviada']).order('created_at').order('id').range(a, b),
  )
  if (r.error) {
    if (esTablaFaltante(r.error)) return { altas: [], aviso: null }
    console.error('[altas] leer:', r.error.message ?? 'error')
    return { error: 'No se pudieron leer las altas pendientes' }
  }
  let eans: Map<string, string | null>
  try {
    eans = await eansDeProductos(supabase, r.data)
  } catch {
    return { error: 'No se pudieron leer los EAN de los productos' }
  }
  const texto = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return {
    aviso: catalogos ? null : 'No se pudo leer el catálogo de GoCelular: puede haber productos que ya existan.',
    altas: r.data.map(a => {
      const envio = preparar(a, eans)
      const p = catalogos ? parecido(a.sku, a.plataforma === 'gomarket' ? catalogos.gomarket : catalogos.addons) : null
      if (p) envio.avisos.push(`Se parece a ${p}, que ya existe: fijate que no sea el mismo`)
      return {
        id: a.id, plataforma: a.plataforma, sku: a.sku, estado: a.estado, envio,
        proveedor: texto(a.datos?.proveedor_nombre), categoria: texto(a.datos?.categoria),
        codigoSugerido: a.plataforma === 'gomarket' && !esEquipo(a) && !skuValido(a.sku) ? skuSugerido(a.sku) : null,
        manual: esEquipo(a)
          ? 'Modelo de celular nuevo: lo tiene que crear un operador de GoCelular'
          : a.plataforma === 'gomarket' && !skuValido(a.sku)
            ? 'GoMarket no acepta espacios ni barras en el SKU: cambiale el código para poder darlo de alta'
            : null,
      }
    }),
  }
}

/**
 * Cambia el código de un alta pendiente cuyo SKU GoMarket no acepta. Lo cambia
 * en el alta, en el producto de 360 y en las notas de pedido sin informar, para
 * que la compra se informe con el mismo código que se da de alta.
 */
export async function cambiarCodigoAlta(id: string, codigo: string): Promise<{ ok: true; codigo: string; notas: number } | { error: string }> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return { error: sinPermiso }
  if (!esUuid(id) || typeof codigo !== 'string') return { error: 'Datos inválidos' }
  const nuevo = codigo.trim()
  if (!skuValido(nuevo)) return { error: 'El código puede tener hasta 50 letras, números, punto, guion o guion bajo, sin espacios ni barras.' }
  const supabase = createAdminClient()
  const leida = await supabase.from('compras_altas').select(COLUMNAS).eq('id', id).maybeSingle()
  const alta = leida.data as AltaRow | null
  if (leida.error || !alta) return { error: 'No se encontró el alta. Actualizá la lista.' }
  if (alta.estado !== 'pendiente') return { error: 'Esta alta ya no está pendiente: no se le puede cambiar el código.' }
  if (alta.sku === nuevo) return { error: 'Es el mismo código.' }

  // Que el código nuevo no sea de otro producto: en 360, en otra alta o en el catálogo
  // (en ilike el guion bajo es comodín: la igualdad exacta se controla acá)
  const clave = (x: string) => x.trim().toUpperCase()
  const enUso = await supabase.from('compras_productos').select('id, codigo').ilike('codigo', nuevo).limit(20)
  if (enUso.error) return { error: 'No se pudo controlar el código. Probá de nuevo.' }
  if (((enUso.data ?? []) as { id: string; codigo: string | null }[]).some(p => p.id !== alta.producto_id && clave(p.codigo ?? '') === clave(nuevo))) return { error: `Ya hay otro producto en 360 con el código ${nuevo}.` }
  const otraAlta = await supabase.from('compras_altas').select('id, sku').eq('plataforma', alta.plataforma).ilike('sku', nuevo).limit(20)
  if (otraAlta.error) return { error: 'No se pudo controlar el código. Probá de nuevo.' }
  if (((otraAlta.data ?? []) as { id: string; sku: string }[]).some(a => a.id !== id && clave(a.sku) === clave(nuevo))) return { error: `Ya hay otra alta con el código ${nuevo}.` }
  const catalogos = await leerCatalogos()
  const catalogo = catalogos ? (alta.plataforma === 'gomarket' ? catalogos.gomarket : catalogos.addons) : []
  if (catalogo.some(x => clave(x) === clave(nuevo))) return { error: `El código ${nuevo} ya existe en el catálogo.` }

  // Notas de pedido con este producto. Una ya informada no se toca: del otro lado quedó con el código viejo
  const notas: { key: string; updated_at: string | null; valor: string }[] = []
  if (alta.producto_id) {
    const r = await supabase.from('flujo_config').select('key, value, updated_at').like('key', 'pedido_NP-%').like('value', `%${alta.producto_id}%`)
    if (r.error) return { error: 'No se pudieron leer las notas de pedido. No se cambió nada.' }
    for (const f of (r.data ?? []) as { key: string; value: string; updated_at: string | null }[]) {
      try {
        const p = JSON.parse(f.value) as { gocelular?: { estado?: string }; items?: { productoId?: string; productoCodigo?: string }[] }
        const suyos = (p.items ?? []).filter(i => i.productoId === alta.producto_id && i.productoCodigo === alta.sku)
        if (!suyos.length || p.gocelular?.estado === 'informado') continue
        for (const i of suyos) i.productoCodigo = nuevo
        notas.push({ key: f.key, updated_at: f.updated_at, valor: JSON.stringify(p) })
      } catch {
        // Un valor que no es un pedido no se toca
      }
    }
  }

  const ahora = new Date().toISOString()
  // Primero el alta: si el código choca con la clave única, no se tocó nada más
  const a = await supabase.from('compras_altas').update({ sku: nuevo, updated_at: ahora }).eq('id', id).eq('estado', 'pendiente').eq('sku', alta.sku).select('id')
  if (a.error || !((a.data ?? []) as unknown[]).length) return { error: 'No se pudo cambiar el código del alta. No se cambió nada.' }
  const pendientes: string[] = []
  if (alta.producto_id) {
    const p = await supabase.from('compras_productos').update({ codigo: nuevo }).eq('id', alta.producto_id)
    if (p.error) pendientes.push('el producto en 360')
  }
  for (const n of notas) {
    const q = supabase.from('flujo_config').update({ value: n.valor, updated_at: ahora }).eq('key', n.key)
    const u = await (n.updated_at === null ? q.is('updated_at', null) : q.eq('updated_at', n.updated_at)).select('key')
    if (u.error || !((u.data ?? []) as unknown[]).length) pendientes.push(`la nota ${n.key.replace('pedido_', '')}`)
  }
  revalidatePath('/compras')
  if (pendientes.length) return { error: `El alta quedó con el código ${nuevo}, pero no se pudo cambiar en ${pendientes.join(' ni en ')}. Avisá para corregirlo antes de informar la compra.` }
  return { ok: true, codigo: nuevo, notas: notas.length }
}

export interface EdicionAlta {
  id: string
  nombre: string
  marca: string
  variante: string
}

export interface ResultadoAltas {
  ok: boolean
  mensaje: string
  lineas: ResultadoLinea[]
}

const falla = (mensaje: string, lineas: ResultadoLinea[] = []): ResultadoAltas => ({ ok: false, mensaje, lineas })

/** Prueba (no escribe nada en el catálogo) o da de alta un lote de una sola plataforma. */
export async function procesarAltas(plataforma: PlataformaAlta, modo: ModoAlta, ediciones: EdicionAlta[]): Promise<ResultadoAltas> {
  const sinPermiso = await permiso('operar')
  if (sinPermiso) return falla(sinPermiso)
  if (plataforma !== 'gomarket' && plataforma !== 'gocelular') return falla('Catálogo inválido')
  if (modo !== 'probar' && modo !== 'aplicar') return falla('Acción inválida')
  if (!Array.isArray(ediciones) || ediciones.length === 0) return falla('Elegí al menos un producto')
  if (ediciones.length > MAX_LINEAS_LOTE) return falla(`Se pueden enviar hasta ${MAX_LINEAS_LOTE} productos por vez`)
  const porId = new Map<string, EdicionAlta>()
  for (const e of ediciones) {
    if (!e || !esUuid(e.id) || [e.nombre, e.marca, e.variante].some(x => typeof x !== 'string' || x.length > 300)) return falla('Datos inválidos')
    porId.set(e.id, e)
  }

  const supabase = createAdminClient()
  const leidas = await supabase.from('compras_altas').select(COLUMNAS).eq('plataforma', plataforma).in('estado', ['pendiente', 'enviada']).in('id', [...porId.keys()])
  if (leidas.error) return falla('No se pudieron leer las altas')
  // Orden fijo: el mismo lote da siempre el mismo contenido y la misma referencia
  const altas = ((leidas.data ?? []) as AltaRow[]).sort((a, b) => a.id.localeCompare(b.id))
  if (altas.length !== porId.size) return falla('Alguna de las altas ya no está pendiente. Actualizá la lista.')
  if (altas.some(esEquipo)) return falla('Los modelos de celular nuevos los tiene que crear un operador de GoCelular.')

  for (const a of altas) {
    const e = porId.get(a.id) as EdicionAlta
    const limpio = (s: string) => s.replace(/\s+/g, ' ').trim()
    const envio = { nombre: limpio(e.nombre), marca: limpio(e.marca), variante: limpio(e.variante) }
    a.datos = { ...(a.datos ?? {}), envio }
    const { error } = await supabase.from('compras_altas').update({ datos: a.datos }).eq('id', a.id)
    if (error) return falla('No se pudieron guardar los cambios')
  }

  let envios: EnvioAlta[]
  try {
    const eans = await eansDeProductos(supabase, altas)
    envios = altas.map(a => preparar(a, eans))
  } catch {
    return falla('No se pudieron leer los EAN de los productos')
  }
  const incompletas = altas.flatMap((a, i) => (envios[i].faltantes.length ? [{ id: a.id, ok: false, texto: `Falta: ${envios[i].faltantes.join('; ')}` }] : []))
  if (incompletas.length) return falla('Completá los datos que faltan antes de enviar.', incompletas)

  const lineas = altas.map((a, i) => (plataforma === 'gomarket' ? lineaGomarket(a.id, envios[i]) : lineaAddon(a.id, envios[i])))
  const hash = hashLineas(lineas)
  const { lote, n } = referenciaLote(plataforma, hash, altas)
  const ids = altas.map(a => a.id)

  if (modo === 'aplicar') {
    // Antes de enviar: si se corta la respuesta, queda la referencia para repetirla
    const { error } = await supabase
      .from('compras_altas')
      .update({ estado: 'enviada', lote, lote_n: n, payload_hash: hash, updated_at: new Date().toISOString() })
      .in('id', ids)
    if (error) return falla('No se pudo registrar el envío. No se mandó nada.')
  }

  const res = await enviarAltas(plataforma, modo, lote, lineas)
  const t = traducirRespuesta(ids, res.ok, res.status, res.body)
  if (modo === 'probar') {
    return res.ok ? { ok: true, mensaje: 'La prueba salió bien. Todavía no se creó nada.', lineas: t.lineas } : falla(t.mensaje, t.lineas)
  }

  const usuario = await getUsuarioActual().then(u => u?.email ?? null).catch(() => null)
  const registro = { at: new Date().toISOString(), usuario, http: res.status, request_id: res.body?.request_id ?? null, code: res.body?.code ?? null }
  // Dudoso = pudo haberse aplicado: queda enviada y el reintento repite la referencia
  const dudoso = !res.ok && !esApagado(res.body?.code) && res.body?.code !== 'secret_no_configurado' &&
    (res.status === 0 || res.status >= 500 || res.body?.code === 'idempotency_in_progress')
  let guardado = true
  for (const id of ids) {
    const linea = res.body?.lines?.find(l => l.line_reference === id) ?? null
    const { error } = await supabase
      .from('compras_altas')
      .update({
        estado: res.ok ? 'confirmada' : dudoso ? 'enviada' : 'pendiente',
        respuesta: { ...registro, linea, detalle: t.lineas.find(l => l.id === id)?.texto ?? t.mensaje },
        updated_at: registro.at,
      })
      .eq('id', id)
    if (error) { guardado = false; console.error('[altas] guardar respuesta:', error.message) }
  }
  revalidatePath('/compras/importar')
  // Con Andreani caído Pedro no escribe nada: queda enviada para repetir la misma referencia, sin sembrar la duda
  if (!res.ok && res.body?.code === 'andreani_unavailable') return falla(t.mensaje, t.lineas)
  if (!res.ok) return falla(dudoso ? `${t.mensaje} No sabemos si se crearon: volvé a apretar «Dar de alta», no se duplica nada.` : t.mensaje, t.lineas)
  // Lo creado en GoMarket hay que publicarlo: se le carga la tarea a Yami. Si falla, el alta vale igual.
  let aviso = ''
  if (plataforma === 'gomarket') {
    // El nombre completo de la lista, salvo que lo hayan corregido en el panel (lo enviado va cortado para Andreani)
    const completo = (a: AltaRow, enviado: string) => {
      const lista = typeof a.datos?.nombre === 'string' ? a.datos.nombre.replace(/\s+/g, ' ').trim() : ''
      return lista.toLowerCase().startsWith(enviado.toLowerCase()) ? lista : enviado
    }
    // Dónde cuenta el stock la tienda: el perfil logístico con que GoMarket creó cada SKU
    const perfiles = new Map<string, string>()
    try {
      const r = await getPool()?.query<{ id: string; kind: string }>('SELECT id, kind FROM commerce_fulfillment_profiles')
      for (const f of r?.rows ?? []) if (f.id) perfiles.set(f.id, f.kind)
    } catch (e) {
      console.error('[altas] perfiles:', e instanceof Error ? e.message : 'error')
    }
    const stock = (id: string) => {
      const perfil = res.body?.lines?.find(l => l.line_reference === id)?.fulfillment_profile_id
      const dep = depositoDePerfil(typeof perfil === 'string' ? perfiles.get(perfil) : null)
      return dep === 'local' ? 'Local' : dep === 'andreani' ? 'Andreani' : null
    }
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
    const tarea = tareaPublicaciones(altas.map((a, i) => ({
      sku: a.sku, nombre: completo(a, envios[i].nombre), marca: envios[i].marca ?? '',
      categoria: texto(a.datos?.categoria), proveedor: texto(a.datos?.proveedor_nombre), stock: stock(a.id),
    })))
    const r = await crearTareaYAvisar(tarea.titulo, tarea.detalle, tarea.prioridad).catch(() => ({ error: 'error' } as { ok?: true; mailError?: string; error?: string }))
    aviso = r.error
      ? ' No se pudo cargar la tarea de publicación en el Backlog de Operaciones: cargala a mano.'
      : r.mailError ? ' La tarea de publicación quedó en el Backlog de Operaciones, pero falló el mail a Yami.' : ' Yami ya tiene la tarea de publicación en el Backlog de Operaciones.'
  }
  return {
    ok: true,
    lineas: t.lineas,
    mensaje: `${ids.length === 1 ? 'Se dio de alta 1 producto' : `Se dieron de alta ${ids.length} productos`}.${guardado ? '' : ' No se pudo anotar en 360: se corrige solo al volver a abrir la pantalla.'}${aviso}`,
  }
}
