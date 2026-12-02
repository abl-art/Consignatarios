// Descartes de tránsito: unidades que la fuente (GOcelular / commerce) tiene
// como "en tránsito a Andreani" pero que se sabe que NUNCA van a llegar
// (faltantes de ASN, inbounds que quedaron accepted sin recibir). La fuente es
// read-only para nosotros, así que el ajuste vive en la tabla propia
// transito_descartes (scripts/transito-descartes.sql) y se descuenta acá.
// Si la fuente se corrige después, el descarte queda en no-op (piso 0) y
// conviene borrar la fila para no tapar tránsito real futuro.

export interface DescarteTransito {
  sku: string
  cantidad: number
}

interface FilaTransito {
  sku: string
  enTransito: number
  enTransitoDesde: string | null
}

export function aplicarDescartesTransito<T extends FilaTransito>(
  rows: T[],
  descartes: DescarteTransito[],
): T[] {
  if (descartes.length === 0) return rows
  const porSku = new Map<string, number>()
  for (const d of descartes) porSku.set(d.sku, (porSku.get(d.sku) ?? 0) + d.cantidad)
  return rows.map(r => {
    const descarte = porSku.get(r.sku)
    if (!descarte || r.enTransito <= 0) return r
    const enTransito = Math.max(0, r.enTransito - descarte)
    return { ...r, enTransito, enTransitoDesde: enTransito > 0 ? r.enTransitoDesde : null }
  })
}
