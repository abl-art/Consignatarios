// Lógica pura del árbol de notas de /notas. Sin I/O: la usan la pantalla y el
// servidor. La base vuelve a validar niveles y ciclos (scripts/notas-arbol.sql).

export const MAX_NIVELES = 5

export interface Nodo {
  id: string
  parentId: string | null
  titulo: string
  contenido: string
  orden: number
  version: number
}

/** Una nota leída de la base. Sin `contenido` cuando es el que la pantalla ya tiene. */
export type NodoLeido = Omit<Nodo, 'contenido'> & { contenido?: string }

/** Lo que alcanza para ubicar un nodo. */
type Posicion = Pick<Nodo, 'id' | 'parentId' | 'titulo'>

export interface NodoArbol extends Nodo {
  nivel: number
  hijos: NodoArbol[]
}

function porPadre(nodos: Nodo[]): Map<string | null, Nodo[]> {
  const mapa = new Map<string | null, Nodo[]>()
  for (const n of nodos) mapa.set(n.parentId, [...(mapa.get(n.parentId) ?? []), n])
  return mapa
}

/** Arma el árbol desde las raíces: lo que cuelga de un nodo ausente (eliminado) queda afuera. */
export function armarArbol(nodos: Nodo[]): NodoArbol[] {
  const hijosDe = porPadre(nodos)
  const armar = (parentId: string | null, nivel: number): NodoArbol[] =>
    [...(hijosDe.get(parentId) ?? [])]
      .sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id))
      .map(n => ({ ...n, nivel, hijos: armar(n.id, nivel + 1) }))
  return armar(null, 1)
}

/** Del nodo a la raíz. null si no existe o si falta algún padre (no se ve en el árbol). */
export function ancestros(nodos: Posicion[], id: string): Posicion[] | null {
  const porId = new Map(nodos.map(n => [n.id, n]))
  const camino: Posicion[] = []
  let actual: string | null = id
  while (actual !== null) {
    const nodo = porId.get(actual)
    if (!nodo || camino.includes(nodo)) return null
    camino.push(nodo)
    actual = nodo.parentId
  }
  return camino
}

/** 'Compras > Samsung > Negociación'. Vacía si el nodo no se ve en el árbol. */
export function rutaDe(nodos: Posicion[], id: string): string {
  return (ancestros(nodos, id) ?? []).reverse().map(n => n.titulo).join(' > ')
}

/** Orden para que un nodo quede último entre los hijos de `parentId`. */
export function ordenFinal(nodos: Nodo[], parentId: string | null): number {
  return Math.max(0, ...nodos.filter(n => n.parentId === parentId).map(n => n.orden)) + 1
}

/** Como se guarda un título: en una línea y sin espacios de más. */
export function normalizarTitulo(titulo: string): string {
  return titulo.trim().replace(/\s+/g, ' ')
}

/** Ids de toda la rama, sin el propio nodo. */
export function descendientes(nodos: Nodo[], id: string): string[] {
  const hijosDe = porPadre(nodos)
  const out: string[] = []
  const pendientes = [id]
  while (pendientes.length > 0) {
    for (const h of hijosDe.get(pendientes.pop()!) ?? []) {
      if (h.id === id || out.includes(h.id)) continue
      out.push(h.id)
      pendientes.push(h.id)
    }
  }
  return out
}

export function puedeMover(nodos: Nodo[], id: string, destino: string | null): boolean {
  const camino = ancestros(nodos, id)
  if (!camino) return false
  if (destino === null) return true
  const caminoDestino = ancestros(nodos, destino)
  if (!caminoDestino || caminoDestino.some(n => n.id === id)) return false
  const niveles = [id, ...descendientes(nodos, id)].map(d => ancestros(nodos, d)!.length)
  const altura = Math.max(...niveles) - camino.length + 1
  return caminoDestino.length + altura <= MAX_NIVELES
}
