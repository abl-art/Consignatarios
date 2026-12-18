// A qué depósito va la mercadería de la nota que deja Importar lista en el
// Gestor. Antes salía siempre a Andreani sin preguntar (17/12/2026: tres notas
// con mercadería del local quedaron mal). Lógica pura.

export type DestinoNota = 'andreani_wh' | 'andreani_wh2' | 'local'

export const DESTINOS_NOTA: { id: DestinoNota; label: string }[] = [
  { id: 'andreani_wh', label: 'Warehouse Andreani' },
  { id: 'andreani_wh2', label: 'Warehouse Andreani 2 (voluminosos)' },
  { id: 'local', label: 'Local' },
]

export const esDestinoNota = (v: unknown): v is DestinoNota => DESTINOS_NOTA.some(d => d.id === v)

/** Dónde cuenta el stock la tienda de GoMarket según el perfil logístico */
export type Deposito = 'andreani' | 'local'
export const depositoDePerfil = (kind: string | null | undefined): Deposito | null => (!kind ? null : kind === 'local' ? 'local' : 'andreani')
export const depositoDeDestino = (d: DestinoNota): Deposito => (d === 'local' ? 'local' : 'andreani')

export interface DatosDestino {
  /** Destino de la última nota de este proveedor (propuesta); null = nunca tuvo */
  ultimo: DestinoNota | null
  /** Depósito del perfil de cada SKU que ya existe en GoMarket (clave en mayúsculas) */
  porSku: Record<string, Deposito>
  /** Depósito que GoMarket le pone a un SKU nuevo de cada categoría (id de categoría) */
  porCategoria: Record<string, Deposito>
}

/** El destino de la nota más nueva (el id `NP-<ms>-…` trae la fecha de creación) */
export function ultimoDestino(pedidos: { id?: unknown; destino?: unknown }[]): DestinoNota | null {
  const ms = (p: { id?: unknown }) => Number(/^NP-(\d+)/.exec(typeof p.id === 'string' ? p.id : '')?.[1] ?? 0)
  const con = pedidos.filter(p => esDestinoNota(p.destino)).sort((a, b) => ms(b) - ms(a))
  return (con[0]?.destino as DestinoNota | undefined) ?? null
}

export interface ItemDestino {
  sku: string
  nombre?: string | null
  /** Solo en altas nuevas de GoMarket */
  categoriaId?: string | null
}

/** Productos de GoMarket que la tienda cuenta en OTRO depósito que el elegido: ese stock no se vería */
export function desajustesDestino(destino: DestinoNota, items: ItemDestino[], datos: Pick<DatosDestino, 'porSku' | 'porCategoria'>): string[] {
  const elegido = depositoDeDestino(destino)
  const nombre: Record<Deposito, string> = { andreani: 'Andreani', local: 'el local' }
  const vistos = new Set<string>()
  const out: string[] = []
  for (const i of items) {
    const clave = i.sku.trim().toUpperCase()
    if (!clave || vistos.has(clave)) continue
    vistos.add(clave)
    const dep = datos.porSku[clave] ?? (i.categoriaId ? datos.porCategoria[i.categoriaId] : undefined)
    if (dep && dep !== elegido) out.push(`${i.sku}${i.nombre ? ` (${i.nombre})` : ''}: GoMarket lo tiene configurado para ${nombre[dep]}`)
  }
  return out
}
