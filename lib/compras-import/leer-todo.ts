// Lectura paginada para Supabase/PostgREST, compartida por las acciones de
// Compras (Importar lista, Nota de pedido). No vive en un archivo 'use server':
// ahí cada función exportada sería una acción que el navegador puede llamar.

export type ErrorDb = { code?: string | null; message?: string | null } | null

/** PostgREST corta las lecturas en 1000 filas por defecto */
export const PAGINA = 1000

/**
 * Lee todas las filas de a PAGINA. La consulta tiene que tener un .order()
 * estable (una columna única, o terminar en una) para que las páginas no se
 * pisen ni salteen filas.
 */
export async function leerTodo<T>(
  pagina: (desde: number, hasta: number) => PromiseLike<{ data: unknown[] | null; error: ErrorDb }>,
): Promise<{ data: T[]; error: ErrorDb }> {
  const out: T[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await pagina(desde, desde + PAGINA - 1)
    if (error) return { data: out, error }
    const filas = (data ?? []) as T[]
    out.push(...filas)
    if (filas.length < PAGINA) return { data: out, error: null }
  }
}
