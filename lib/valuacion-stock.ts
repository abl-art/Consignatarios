// Valuación de una categoría con varios productos: cada uno a SU precio.
export interface ItemValuable {
  stock: number
  precio: number
}

/** `precioPromedio` es el ponderado por stock: stock × precioPromedio = valuacion. */
export function valuarStock(items: ItemValuable[]): { stock: number; valuacion: number; precioPromedio: number } {
  const stock = items.reduce((s, i) => s + i.stock, 0)
  const valuacion = items.reduce((s, i) => s + i.stock * i.precio, 0)
  return { stock, valuacion, precioPromedio: stock > 0 ? valuacion / stock : 0 }
}
