// Compras > Importar lista: medición de la clasificación (5.11, paso 2a).
// Solo cuenta: no devuelve ni registra datos de las filas.

import type { ClasificacionFila } from './clasificacion'

export interface MedicionClasificacion {
  total: number
  porCapa: { correccion: number; catalogo: number; regla: number; palabras_clave: number; sin_senales: number; sin_clasificar: number }
  porSemaforo: { verde: number; amarillo: number; rojo: number }
}

const CAPA = { 1: 'correccion', 2: 'catalogo', 3: 'regla', 4: 'palabras_clave' } as const

export function medirClasificacion(filas: { clasificacion: ClasificacionFila | null }[]): MedicionClasificacion {
  const m: MedicionClasificacion = {
    total: filas.length,
    porCapa: { correccion: 0, catalogo: 0, regla: 0, palabras_clave: 0, sin_senales: 0, sin_clasificar: 0 },
    porSemaforo: { verde: 0, amarillo: 0, rojo: 0 },
  }
  for (const f of filas) {
    const c = f.clasificacion
    if (!c) { m.porCapa.sin_clasificar++; continue }
    m.porCapa[c.capa === null ? 'sin_senales' : CAPA[c.capa]]++
    m.porSemaforo[c.semaforo]++
  }
  return m
}
