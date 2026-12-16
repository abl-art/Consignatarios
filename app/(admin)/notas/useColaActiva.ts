import { useEffect } from 'react'
import type { ColaGuardado } from '@/lib/cola-guardado'

/**
 * Guarda lo pendiente al ocultar la ventana, al volver a ella, al recuperar la
 * red y al salir de la pantalla. Va antes del efecto que relee la base, para
 * que el guardado salga primero.
 */
export function useColaActiva<T>(cola: ColaGuardado<T>) {
  useEffect(() => {
    cola.activa = true
    const guardarYa = () => cola.enviarTodo()
    document.addEventListener('visibilitychange', guardarYa)
    window.addEventListener('online', guardarYa)
    return () => {
      document.removeEventListener('visibilitychange', guardarYa)
      window.removeEventListener('online', guardarYa)
      cola.activa = false
      cola.enviarTodo()
    }
  }, [cola])
}
