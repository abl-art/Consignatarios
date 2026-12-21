'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { hoyArgentina } from '@/lib/todos'
import { conPermisoNotas, soloError } from '@/lib/notas-permisos'
import {
  esAnio, esPeso, esTrimestre, periodoDe, pesoAsignado, pct,
  MAX_ENUNCIADO, MAX_TITULO, type ObjetivosAnio, type TareaObjetivo, type Trimestre,
} from '@/lib/objetivos'

type Resultado = { ok?: true; error?: string }
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function mapear(r: Record<string, unknown>): TareaObjetivo {
  return {
    id: r.id as string,
    trimestre: r.trimestre as Trimestre,
    titulo: r.titulo as string,
    peso: Number(r.peso),
    realizada: r.realizada === true,
  }
}

/** Enunciados y tareas de los cuatro trimestres de un año (el actual si no se indica uno válido). */
export async function getObjetivos(anio?: number): Promise<{ ok: true; objetivos: ObjetivosAnio } | { ok: false; error: string }> {
  return conPermisoNotas('ver', async () => {
    const a = esAnio(anio) ? anio : periodoDe(hoyArgentina()).anio
    const admin = createAdminClient()
    const [enun, tar] = await Promise.all([
      admin.from('objetivos_trimestre').select('trimestre, enunciado').eq('anio', a),
      admin.from('objetivos_tareas').select('*').eq('anio', a).order('created_at', { ascending: true }),
    ])
    const error = enun.error ?? tar.error
    if (error) return { ok: false as const, error: `No se pudieron leer los objetivos: ${error.message}` }
    const enunciados: ObjetivosAnio['enunciados'] = {}
    for (const r of enun.data ?? []) enunciados[r.trimestre as Trimestre] = r.enunciado as string
    return { ok: true as const, objetivos: { anio: a, enunciados, tareas: (tar.data ?? []).map(mapear) } }
  }, ({ error }) => ({ ok: false as const, error }))
}

export async function guardarEnunciado(anio: number, trimestre: number, enunciado: string): Promise<Resultado> {
  return conPermisoNotas('operar', async () => {
    if (!esAnio(anio) || !esTrimestre(trimestre) || typeof enunciado !== 'string') return { error: 'Datos inválidos.' }
    const texto = enunciado.trim()
    if (texto.length > MAX_ENUNCIADO) return { error: `El objetivo puede tener hasta ${MAX_ENUNCIADO} caracteres.` }
    const { error } = await createAdminClient()
      .from('objetivos_trimestre')
      .upsert({ anio, trimestre, enunciado: texto, updated_at: new Date().toISOString() })
    return error ? { error: `No se pudo guardar el objetivo: ${error.message}` } : { ok: true }
  }, soloError)
}

/** Error si con ese peso el trimestre pasaría de 100 %. `salvo` es la tarea que se está editando. */
async function errorDeCupo(anio: number, trimestre: Trimestre, peso: number, salvo?: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from('objetivos_tareas').select('*').eq('anio', anio).eq('trimestre', trimestre)
  if (error) return `No se pudo revisar los pesos: ${error.message}`
  const usado = pesoAsignado((data ?? []).map(mapear).filter(t => t.id !== salvo), trimestre)
  return usado + peso > 100.001 ? `Los pesos no pueden pasar de 100%. Ya hay ${pct(usado)} asignado: queda ${pct(100 - usado)}.` : null
}

const limpiarTitulo = (x: unknown) => (typeof x === 'string' && x.trim() && x.trim().length <= MAX_TITULO ? x.trim() : null)

export async function crearTareaObjetivo(anio: number, trimestre: number, titulo: string, peso: number): Promise<Resultado> {
  return conPermisoNotas('operar', async () => {
    const t = limpiarTitulo(titulo)
    if (!esAnio(anio) || !esTrimestre(trimestre)) return { error: 'Datos inválidos.' }
    if (!t) return { error: `Escribí la tarea (hasta ${MAX_TITULO} caracteres).` }
    if (!esPeso(peso)) return { error: 'El peso va de 0,01 a 100, con hasta dos decimales.' }
    const cupo = await errorDeCupo(anio, trimestre, peso)
    if (cupo) return { error: cupo }
    const { error } = await createAdminClient().from('objetivos_tareas').insert({ anio, trimestre, titulo: t, peso })
    return error ? { error: `No se pudo cargar la tarea: ${error.message}` } : { ok: true }
  }, soloError)
}

export async function editarTareaObjetivo(id: string, titulo: string, peso: number): Promise<Resultado> {
  return conPermisoNotas('operar', async () => {
    const t = limpiarTitulo(titulo)
    if (typeof id !== 'string' || !ID.test(id)) return { error: 'Tarea no encontrada.' }
    if (!t) return { error: `Escribí la tarea (hasta ${MAX_TITULO} caracteres).` }
    if (!esPeso(peso)) return { error: 'El peso va de 0,01 a 100, con hasta dos decimales.' }
    const admin = createAdminClient()
    const { data: fila } = await admin.from('objetivos_tareas').select('anio, trimestre').eq('id', id).maybeSingle()
    if (!fila) return { error: 'Tarea no encontrada.' }
    const cupo = await errorDeCupo(fila.anio as number, fila.trimestre as Trimestre, peso, id)
    if (cupo) return { error: cupo }
    const { error } = await admin.from('objetivos_tareas').update({ titulo: t, peso }).eq('id', id)
    return error ? { error: `No se pudo guardar la tarea: ${error.message}` } : { ok: true }
  }, soloError)
}

export async function tildarTareaObjetivo(id: string, realizada: boolean): Promise<Resultado> {
  return conPermisoNotas('operar', async () => {
    if (typeof id !== 'string' || !ID.test(id) || typeof realizada !== 'boolean') return { error: 'Tarea no encontrada.' }
    const { data, error } = await createAdminClient().from('objetivos_tareas').update({ realizada }).eq('id', id).select('id')
    if (error) return { error: `No se pudo guardar el tilde: ${error.message}` }
    return data?.length ? { ok: true } : { error: 'Tarea no encontrada.' }
  }, soloError)
}

export async function borrarTareaObjetivo(id: string): Promise<Resultado> {
  return conPermisoNotas('operar', async () => {
    if (typeof id !== 'string' || !ID.test(id)) return { error: 'Tarea no encontrada.' }
    const { error } = await createAdminClient().from('objetivos_tareas').delete().eq('id', id)
    return error ? { error: `No se pudo eliminar la tarea: ${error.message}` } : { ok: true }
  }, soloError)
}
