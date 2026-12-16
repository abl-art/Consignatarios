// Respaldo en este dispositivo del texto que la base todavía no confirmó.

const VIVO = 'notas_respaldo:' // lo que se está escribiendo, uno por nota
const RECUPERABLE = 'notas_recuperar:' // lo que quedó de una visita anterior

export interface Respaldo {
  clave: string
  id: string
  titulo: string
  html: string
  version: number
  ts: number
}

export function guardarRespaldo(id: string, datos: { titulo: string; html: string; version: number }) {
  try {
    localStorage.setItem(VIVO + id, JSON.stringify({ ...datos, id, ts: Date.now() }))
  } catch { /* sin espacio: queda el guardado normal */ }
}

export function borrarRespaldo(id: string) {
  borrarClave(VIVO + id)
}

export function borrarClave(clave: string) {
  try { localStorage.removeItem(clave) } catch { /* sin acceso a localStorage */ }
}

/** El navegador y el servidor escriben distinto el mismo HTML (<br> y <br />). */
function normalizar(html: string): string {
  const t = document.createElement('template')
  t.innerHTML = html
  return t.innerHTML
}

/**
 * Textos de una visita anterior que no llegaron a la base. Los pasa a otra
 * clave, para que escribir de nuevo en la misma nota no los pise.
 */
export function tomarRecuperables(contenidoDe: (id: string) => string | undefined): Respaldo[] {
  const out: Respaldo[] = []
  try {
    for (const clave of Object.keys(localStorage).filter(k => k.startsWith(VIVO) || k.startsWith(RECUPERABLE))) {
      const r = JSON.parse(localStorage.getItem(clave) ?? 'null')
      const enBase = r && contenidoDe(r.id)
      if (!r || (enBase !== undefined && normalizar(enBase) === normalizar(r.html))) {
        localStorage.removeItem(clave)
        continue
      }
      let destino = clave
      if (clave.startsWith(VIVO)) {
        destino = `${RECUPERABLE}${r.id}:${r.ts}`
        localStorage.setItem(destino, JSON.stringify(r))
        localStorage.removeItem(clave)
      }
      out.push({ ...r, clave: destino })
    }
  } catch { /* sin acceso a localStorage */ }
  return out.sort((a, b) => a.ts - b.ts)
}
