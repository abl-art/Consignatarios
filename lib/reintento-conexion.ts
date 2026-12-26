// Reintento de lecturas contra bases externas cuando la conexión del pool murió.
//
// En Vercel la función se congela entre requests y el servidor de la base corta
// las conexiones ociosas: la primera consulta al despertar falla con "Connection
// terminated unexpectedly". pg descarta esa conexión al fallar, así que repetir
// la consulta toma otra. Sin esto, la renovación en segundo plano de
// unstable_cache fallaba y la página seguía mostrando la copia vieja por días
// (caso ventilador KJH-FH1811, 26/12/2026: 15 en pantalla, 55 en la base).
// Solo para LECTURAS: repetir una escritura podría duplicarla.

const ERRORES_DE_CONEXION = /connection terminated|connection ended|econnreset|epipe|etimedout|client has encountered a connection error|timeout exceeded when trying to connect/i

export function esErrorDeConexion(e: unknown): boolean {
  for (let actual: unknown = e, i = 0; actual && i < 5; i++) {
    const err = actual as { message?: unknown; code?: unknown; cause?: unknown }
    if (ERRORES_DE_CONEXION.test(`${err.message ?? ''} ${err.code ?? ''}`)) return true
    actual = err.cause
  }
  return false
}

/** El pool tiene hasta 5 conexiones que pueden estar todas muertas: por eso más de un reintento. */
export function conReintento<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  intentos = 4,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    for (let i = 1; ; i++) {
      try {
        return await fn(...args)
      } catch (e) {
        if (i >= intentos || !esErrorDeConexion(e)) throw e
      }
    }
  }
}
