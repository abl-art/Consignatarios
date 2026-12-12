import { describe, it, expect } from 'vitest'
import { medirClasificacion } from '@/lib/compras-import/medicion'
import type { ClasificacionFila } from '@/lib/compras-import/clasificacion'

const c = (capa: ClasificacionFila['capa'], semaforo: ClasificacionFila['semaforo']) => ({ clasificacion: { capa, semaforo } as ClasificacionFila })

describe('medirClasificacion', () => {
  it('cuenta filas por capa y por color, sin datos de las filas', () => {
    const m = medirClasificacion([c(1, 'verde'), c(2, 'verde'), c(4, 'amarillo'), c(4, 'rojo'), c(null, 'rojo'), { clasificacion: null }])
    expect(m).toEqual({
      total: 6,
      porCapa: { correccion: 1, catalogo: 1, regla: 0, palabras_clave: 2, sin_senales: 1, sin_clasificar: 1 },
      porSemaforo: { verde: 2, amarillo: 1, rojo: 2 },
    })
  })
})
