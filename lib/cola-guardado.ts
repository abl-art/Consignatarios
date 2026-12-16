// Autoguardado con una cola por clave (una nota, un boceto). Sin React ni I/O
// propia: la usan las pantallas de /notas.

export type ResultadoGuardado = { ok: true } | { ok: false; error: string }

export type EstadoGuardado = { tipo: 'guardado' | 'pendiente' | 'guardando' } | { tipo: 'error'; error: string }

export const SIN_CONEXION = 'Sin conexión. Lo que escribiste sigue acá.'

// Las server actions aceptan hasta 5 MB por pedido (next.config.mjs) y Vercel
// corta en 4,5 MB. Pasado eso el pedido ni llega y parece un corte de red.
const MAX_BYTES = 4 * 1024 * 1024

export const DEMASIADO_PESADO =
  'Es demasiado pesado para guardarse: el máximo son 4 MB. Sacá alguna imagen o pasá una parte a otro lado y se guarda solo.'

/** Mide lo que viaja: UTF-8, con las comillas y saltos escapados. */
export function pesaDemasiado(texto: string): boolean {
  return new TextEncoder().encode(JSON.stringify(texto)).length > MAX_BYTES
}

/** El servidor termina así las fallas pasajeras. Repetir el resto (permiso, dato inválido) no cambia nada. */
export function esPasajero(error: string): boolean {
  return error.endsWith('Probá de nuevo.')
}

/** Llama a una server action y convierte un corte de red en un resultado con error. */
export async function sinExcepcion<T>(accion: () => Promise<T>): Promise<T | { ok: false; error: string; corte: true }> {
  try {
    return await accion()
  } catch {
    return { ok: false, error: SIN_CONEXION, corte: true }
  }
}

interface Entrada<T> {
  valor: T
  rev: number
  revGuardada: number
  fallos: number
  timer?: ReturnType<typeof setTimeout>
  enVuelo: Promise<boolean> | null
}

const MAX_REINTENTOS = 3
const ESPERA_MAXIMA = 30_000

export class ColaGuardado<T> {
  /** Con la pantalla cerrada no se programan más reintentos. */
  activa = true
  private entradas = new Map<string, Entrada<T>>()

  constructor(
    private opciones: {
      guardar: (id: string, valor: T) => Promise<ResultadoGuardado>
      alCambiar?: (id: string, estado: EstadoGuardado) => void
      espera?: number
    },
  ) {}

  editar(id: string, valor: T) {
    const e = this.entradas.get(id) ?? { valor, rev: 0, revGuardada: 0, fallos: 0, enVuelo: null }
    e.valor = valor
    e.rev++
    e.fallos = 0
    this.entradas.set(id, e)
    if (!e.enVuelo) this.opciones.alCambiar?.(id, { tipo: 'pendiente' })
    this.programar(id, e, this.opciones.espera ?? 1000)
  }

  /** Hay cambios que la base todavía no confirmó. */
  sucio(id: string): boolean {
    const e = this.entradas.get(id)
    return !!e && e.rev !== e.revGuardada
  }

  /** Guarda ya, incluido lo que se escriba mientras tanto. Devuelve si quedó todo guardado. */
  enviar(id: string): Promise<boolean> {
    const e = this.entradas.get(id)
    if (!e) return Promise.resolve(true)
    clearTimeout(e.timer)
    e.enVuelo ??= this.correr(id, e).finally(() => { e.enVuelo = null })
    return e.enVuelo
  }

  enviarTodo() {
    for (const id of Array.from(this.entradas.keys())) if (this.sucio(id)) void this.enviar(id)
  }

  /** Cancela lo pendiente y espera al guardado que ya salió. */
  async descartar(id: string): Promise<void> {
    const e = this.entradas.get(id)
    if (!e) return
    clearTimeout(e.timer)
    this.entradas.delete(id)
    await e.enVuelo
  }

  private programar(id: string, e: Entrada<T>, ms: number) {
    clearTimeout(e.timer)
    if (this.activa) e.timer = setTimeout(() => { void this.enviar(id) }, ms)
  }

  private async correr(id: string, e: Entrada<T>): Promise<boolean> {
    while (e.rev !== e.revGuardada) {
      const rev = e.rev
      this.opciones.alCambiar?.(id, { tipo: 'guardando' })
      const r = await sinExcepcion(() => this.opciones.guardar(id, e.valor))
      if (this.entradas.get(id) !== e) return true
      if (!r.ok) {
        e.fallos++
        this.opciones.alCambiar?.(id, { tipo: 'error', error: r.error })
        // Un corte de red se reintenta hasta que vuelva; un error del servidor, pocas veces
        if ('corte' in r || (esPasajero(r.error) && e.fallos <= MAX_REINTENTOS)) {
          this.programar(id, e, Math.min(ESPERA_MAXIMA, 1000 * 2 ** e.fallos))
        }
        return false
      }
      e.revGuardada = rev
      e.fallos = 0
    }
    this.opciones.alCambiar?.(id, { tipo: 'guardado' })
    return true
  }
}
