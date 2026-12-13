// Compras > Proveedores: búsqueda y formato del listado (puro, lo usa la pantalla).

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const soloDigitos = (s: string) => s.replace(/\D/g, '')

/**
 * Filtra por nombre (sin distinguir mayúsculas ni acentos) o por CUIT (con o
 * sin guiones: "30-5036" encuentra 30503612891). Cada palabra tiene que estar.
 */
export function filtrarProveedores<T extends { nombre: string | null; cuit: string | null }>(lista: T[], busqueda: string): T[] {
  const palabras = busqueda.trim().split(/\s+/).filter(Boolean)
  if (!palabras.length) return lista
  return lista.filter(p => {
    const nombre = sinAcentos(p.nombre ?? '')
    const cuit = soloDigitos(p.cuit ?? '')
    return palabras.every(w => {
      const d = soloDigitos(w)
      // Una palabra hecha solo de números y guiones se busca en el CUIT
      const esNumero = d.length > 0 && /^[\d.\-\/]+$/.test(w)
      return nombre.includes(sinAcentos(w)) || (esNumero && cuit.includes(d))
    })
  })
}

/** "$ 50.000.000" (sin decimales); "—" si no hay valor */
export function pesosEnteros(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  const abs = Math.round(Math.abs(n)).toLocaleString('es-AR')
  return `${n < 0 ? '−' : ''}$ ${abs}`
}

/**
 * Link para escribirle por WhatsApp Web. Teléfono argentino: solo dígitos y
 * prefijo 549 (misma regla que waLink de lib/upselling.ts). null si el número
 * está vacío o incompleto (menos de 10 dígitos): se muestra sin link.
 */
export function waWebLink(telefono: string | null | undefined): string | null {
  let d = (telefono ?? '').replace(/\D/g, '')
  if (d.length < 10) return null
  if (d.startsWith('549')) { /* ya está completo */ }
  else if (d.startsWith('54')) d = '549' + d.slice(2)
  else d = '549' + d
  return `https://web.whatsapp.com/send?phone=${d}`
}
