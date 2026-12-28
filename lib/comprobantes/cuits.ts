// Un mismo proveedor puede facturar con más de una razón social: los cheques
// emitidos a estos CUITs extra consumen la línea del proveedor titular, y sus
// facturas valen como del proveedor del pedido.
// Vive acá (y no en lib/actions/compras.ts) porque un archivo 'use server'
// solo puede exportar funciones async.
export const CUITS_EXTRA: Record<string, string[]> = {
  '30709453250': ['33569389009'], // SOLNIK SA ← ETERCRO
}
