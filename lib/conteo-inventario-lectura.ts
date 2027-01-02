import type { createAdminClient } from '@/lib/supabase/admin'
import {
  agruparPorModelo, resumirConteo, sugerirExplicaciones,
  type Deposito, type LineaConteo, type Negocio, type Planilla, type TipoLinea,
} from '@/lib/conteo-inventario'
import type { EquipoAVerificar } from '@/lib/conteo-inventario-datos'
import type { ConteoAdmin } from '@/lib/actions/conteo-inventario'

// Lectura de un conteo desde Supabase. Vive fuera de lib/actions porque ahí todo
// lo exportado es un endpoint público: estas funciones NO validan permisos, eso
// lo hace quien las llama.

type Admin = ReturnType<typeof createAdminClient>
export type Fila = Record<string, unknown>

const PAGINA = 1000

const aLinea = (r: Fila): LineaConteo => ({
  id: r.id as string,
  deposito: r.deposito as Deposito,
  negocio: r.negocio as Negocio,
  tipo: r.tipo as TipoLinea,
  sku: r.sku as string,
  modelo: r.modelo as string,
  nombre: r.nombre as string,
  nosotros: Number(r.nosotros ?? 0),
  compartido: !!r.compartido,
  andreani: r.andreani === null || r.andreani === undefined ? null : Number(r.andreani),
  andreaniTotal: r.andreani_total === null || r.andreani_total === undefined ? null : Number(r.andreani_total),
  andreaniOrigen: (r.andreani_origen as LineaConteo['andreaniOrigen']) ?? null,
  andreaniLeidoAt: (r.andreani_leido_at as string | null) ?? null,
  contado: r.contado === null || r.contado === undefined ? null : Number(r.contado),
  explicacion: (r.explicacion as string | null) ?? '',
  contadoPor: (r.contado_por as string | null) ?? null,
  contadoAt: (r.contado_at as string | null) ?? null,
  agregadaAMano: !!r.agregada_a_mano,
})

export async function leerTodo(sb: Admin, tabla: string, conteoId: string, orden: string, columnas = '*'): Promise<Fila[]> {
  const out: Fila[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await sb.from(tabla).select(columnas).eq('conteo_id', conteoId).order(orden).order('id').range(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as unknown as Fila[]))
    if (!data || data.length < PAGINA) break
  }
  return out
}

export function progresoDe(seriales: Fila[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const s of seriales) {
    if (s.resultado !== 'validado' || !s.modelo) continue
    out[s.modelo as string] = (out[s.modelo as string] ?? 0) + 1
  }
  return out
}

/** El conteo completo, con la comparación. Sin chequeo de permisos. */
export async function leerConteoAdmin(sb: Admin, conteoId: string): Promise<ConteoAdmin | null> {
  const { data: conteo } = await sb.from('conteos_inventario').select('*').eq('id', conteoId).maybeSingle()
  if (!conteo) return null
  const [filas, seriales, { data: ajustes }] = await Promise.all([
    leerTodo(sb, 'conteos_inventario_lineas', conteoId, 'sku'),
    leerTodo(sb, 'conteos_inventario_seriales', conteoId, 'leido_at'),
    sb.from('control_stock_ajustes').select('sku, unidades').eq('vigente', true),
  ])
  const lineas = filas.map(aLinea)
  const fantasmasPorSku = new Map<string, number>()
  for (const a of (ajustes ?? []) as { sku: string; unidades: number }[]) {
    fantasmasPorSku.set(a.sku, (fantasmasPorSku.get(a.sku) ?? 0) + Number(a.unidades))
  }
  const transitoPorSku = new Map(Object.entries((conteo.transito as Record<string, number> | null) ?? {}))
  const sugerencias: Record<string, string[]> = {}
  for (const g of agruparPorModelo(lineas)) {
    for (const [id, s] of sugerirExplicaciones(g, { fantasmasPorSku, transitoPorSku })) sugerencias[id] = s
  }
  return {
    id: conteo.id as string,
    planilla: conteo.planilla as Planilla,
    estado: conteo.estado as 'abierto' | 'cerrado',
    token: conteo.token as string,
    fotoAt: conteo.foto_at as string,
    lineas,
    objetivos: (conteo.objetivos as Record<string, number> | null) ?? {},
    progreso: progresoDe(seriales),
    sugerencias,
    seriales: seriales.map(s => ({
      codigo: s.codigo as string, resultado: s.resultado as string, modelo: (s.modelo as string | null) ?? null,
      motivo: (s.motivo as string | null) ?? null, leidoPor: (s.leido_por as string | null) ?? null, leidoAt: s.leido_at as string,
    })),
    aVerificar: (conteo.a_verificar as EquipoAVerificar[] | null) ?? [],
    resumen: resumirConteo(lineas),
  }
}
