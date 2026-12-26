// Quién entra a dónde con el rol `despacho` (operadores de un proveedor
// externo, hoy Genesio). Puro: lo usan el middleware y el login.

export const ROL_DESPACHO = 'despacho'
export const RUTA_DESPACHO = '/despacho'

/**
 * ¿Es un operador externo? El middleware no cubre /api: los route handlers
 * que solo piden «estar logueado» lo usan para dejarlo afuera.
 */
export function esOperadorExterno(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): boolean {
  return user?.app_metadata?.rol === ROL_DESPACHO
}

const esDelPortal = (pathname: string) => pathname === RUTA_DESPACHO || pathname.startsWith(`${RUTA_DESPACHO}/`)

/** A dónde va cada rol después de iniciar sesión. */
export function inicioDeRol(rol: string | undefined): string {
  if (rol === 'admin' || rol === 'restringido') return '/dashboard'
  if (rol === ROL_DESPACHO) return RUTA_DESPACHO
  return '/mi-dashboard'
}

/**
 * Regla de acceso del portal de despacho. Devuelve a dónde redirigir, o null
 * si puede seguir. El rol `despacho` no entra a NADA fuera de /despacho; al
 * portal solo entran ese rol y los admin (que lo ven en modo lectura).
 */
export function redireccionDespacho(rol: string | undefined, pathname: string): string | null {
  if (rol === ROL_DESPACHO) return esDelPortal(pathname) ? null : RUTA_DESPACHO
  if (esDelPortal(pathname) && rol !== 'admin') return inicioDeRol(rol)
  return null
}
