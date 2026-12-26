import { describe, expect, it } from 'vitest'
import { esOperadorExterno, inicioDeRol, redireccionDespacho } from '@/lib/despacho-acceso'

describe('acceso del rol despacho', () => {
  it('el operador de un proveedor solo entra a su portal', () => {
    expect(redireccionDespacho('despacho', '/despacho')).toBeNull()
    expect(redireccionDespacho('despacho', '/despacho/tablero')).toBeNull()
    for (const ruta of ['/dashboard', '/compras/envios', '/novedades', '/canales', '/seguros', '/mi-dashboard', '/stock', '/sin-acceso', '/', '/despachos', '/despacho-x'])
      expect(redireccionDespacho('despacho', ruta)).toBe('/despacho')
  })
  it('al portal solo entran el rol despacho y los admin', () => {
    expect(redireccionDespacho('admin', '/despacho')).toBeNull()
    expect(redireccionDespacho('restringido', '/despacho')).toBe('/dashboard')
    expect(redireccionDespacho('consignatario', '/despacho/x')).toBe('/mi-dashboard')
    expect(redireccionDespacho(undefined, '/despacho')).toBe('/mi-dashboard')
  })
  it('no toca las demás rutas de los demás roles', () => {
    expect(redireccionDespacho('admin', '/compras/envios')).toBeNull()
    expect(redireccionDespacho('consignatario', '/stock')).toBeNull()
    expect(redireccionDespacho('restringido', '/despachos')).toBeNull()
  })
  it('cada rol tiene su inicio', () => {
    expect([inicioDeRol('admin'), inicioDeRol('restringido'), inicioDeRol('despacho'), inicioDeRol('consignatario'), inicioDeRol(undefined)])
      .toEqual(['/dashboard', '/dashboard', '/despacho', '/mi-dashboard', '/mi-dashboard'])
  })
  it('reconoce al operador externo para cerrarle las rutas de /api, que el middleware no cubre', () => {
    expect(esOperadorExterno({ app_metadata: { rol: 'despacho' } })).toBe(true)
    expect(esOperadorExterno({ app_metadata: { rol: 'admin' } })).toBe(false)
    expect(esOperadorExterno({ app_metadata: {} })).toBe(false)
    expect(esOperadorExterno({ user_metadata: { rol: 'despacho' } } as never)).toBe(false)
  })
})
