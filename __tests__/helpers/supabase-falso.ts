// Cliente de Supabase en memoria para tests de server actions: tablas como
// arreglos, claves únicas por tabla (las de la migración), upsert con
// onConflict / ignoreDuplicates, y fallas inyectadas. No es PostgREST: cubre
// solo los métodos que usan las acciones de Importar lista.

type Fila = Record<string, unknown>
type Resp = { data: unknown; error: { code?: string; message: string } | null }

export interface Llamada {
  tabla: string
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete'
  payload?: unknown
  opciones?: unknown
}

let contador = 0
function uuidFalso(): string {
  contador++
  return `00000000-0000-4000-8000-${String(contador).padStart(12, '0')}`
}

export function crearSupabaseFalso(unicas: Record<string, string[][]> = {}) {
  const db: Record<string, Fila[]> = {}
  const llamadas: Llamada[] = []
  const fallas: { tabla: string; op: Llamada['op']; error: { code?: string; message: string } }[] = []
  /** Respuestas fijas por tabla para lecturas (gana sobre db) */
  const fijas: Record<string, Resp> = {}

  const tabla = (t: string) => (db[t] ??= [])
  const clavesDe = (t: string, onConflict?: string): string[][] => {
    const pk = t === 'compras_producto_extra' ? [['producto_id']] : [['id']]
    return [...pk, ...(unicas[t] ?? [])].concat(onConflict ? [onConflict.split(',').map(s => s.trim())] : [])
  }
  const coincide = (a: Fila, b: Fila, cols: string[]) => cols.every(c => a[c] !== undefined && a[c] !== null && a[c] === b[c])

  function violacion(t: string, fila: Fila, excepto?: Fila): boolean {
    return clavesDe(t).some(cols => tabla(t).some(r => r !== excepto && coincide(r, fila, cols)))
  }

  function completar(t: string, f: Fila): Fila {
    const out = { ...f }
    if (t !== 'compras_producto_extra' && out.id === undefined) out.id = uuidFalso()
    if (out.created_at === undefined) out.created_at = new Date().toISOString()
    return out
  }

  function from(t: string) {
    const st: {
      op: Llamada['op'] | null
      payload?: unknown
      opciones?: { onConflict?: string; ignoreDuplicates?: boolean }
      filtros: ((r: Fila) => boolean)[]
      devolver: boolean
      uno: 'single' | 'maybe' | null
      rango: [number, number] | null
      limite: number | null
    } = { op: null, filtros: [], devolver: false, uno: null, rango: null, limite: null }

    const b: Record<string, unknown> = {
      select: () => { if (st.op === null) st.op = 'select'; else st.devolver = true; return b },
      insert: (p: unknown) => { st.op = 'insert'; st.payload = p; return b },
      upsert: (p: unknown, o?: { onConflict?: string; ignoreDuplicates?: boolean }) => { st.op = 'upsert'; st.payload = p; st.opciones = o; return b },
      update: (p: unknown) => { st.op = 'update'; st.payload = p; return b },
      delete: () => { st.op = 'delete'; return b },
      eq: (c: string, v: unknown) => { st.filtros.push(r => r[c] === v); return b },
      neq: (c: string, v: unknown) => { st.filtros.push(r => r[c] !== v); return b },
      in: (c: string, v: unknown[]) => { st.filtros.push(r => v.includes(r[c])); return b },
      is: (c: string, v: unknown) => { st.filtros.push(r => (r[c] ?? null) === v); return b },
      not: (c: string, op: string, v: unknown) => { st.filtros.push(r => (op === 'is' ? (r[c] ?? null) !== v : true)); return b },
      order: () => b,
      limit: (n: number) => { st.limite = n; return b },
      range: (a: number, z: number) => { st.rango = [a, z]; return b },
      single: () => { st.uno = 'single'; return b },
      maybeSingle: () => { st.uno = 'maybe'; return b },
      then: (ok: (r: Resp) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(ejecutar).then(ok, ko),
    }

    function ejecutar(): Resp {
      const op = st.op ?? 'select'
      llamadas.push({ tabla: t, op, payload: st.payload, opciones: st.opciones })
      const i = fallas.findIndex(f => f.tabla === t && f.op === op)
      if (i >= 0) {
        const [f] = fallas.splice(i, 1)
        return { data: null, error: f.error }
      }
      const pasa = (r: Fila) => st.filtros.every(f => f(r))
      const salida = (filas: Fila[]): Resp => {
        let d = filas.map(r => ({ ...r }))
        if (st.rango) d = d.slice(st.rango[0], st.rango[1] + 1)
        if (st.limite !== null) d = d.slice(0, st.limite)
        if (st.uno) {
          if (d.length > 1) return { data: null, error: { message: 'más de una fila' } }
          if (d.length === 0 && st.uno === 'single') return { data: null, error: { code: 'PGRST116', message: 'sin filas' } }
          return { data: d[0] ?? null, error: null }
        }
        return { data: d, error: null }
      }

      if (op === 'select') {
        if (fijas[t]) return fijas[t]
        return salida(tabla(t).filter(pasa))
      }
      if (op === 'delete') {
        db[t] = tabla(t).filter(r => !pasa(r))
        return { data: null, error: null }
      }
      if (op === 'update') {
        const tocadas: Fila[] = []
        for (const r of tabla(t).filter(pasa)) {
          const nuevo = { ...r, ...(st.payload as Fila) }
          if (violacion(t, nuevo, r)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
          Object.assign(r, st.payload as Fila)
          tocadas.push(r)
        }
        return st.devolver ? salida(tocadas) : { data: null, error: null }
      }
      const filas = (Array.isArray(st.payload) ? st.payload : [st.payload]) as Fila[]
      // Todo o nada dentro de una misma sentencia (como Postgres)
      const copia = tabla(t).map(r => ({ ...r }))
      const devueltas: Fila[] = []
      for (const f of filas) {
        if (op === 'upsert') {
          const cols = (st.opciones?.onConflict ?? 'id').split(',').map(s => s.trim())
          const existente = tabla(t).find(r => coincide(r, f, cols))
          if (existente) {
            if (st.opciones?.ignoreDuplicates) continue
            const nuevo = { ...existente, ...f }
            if (violacion(t, nuevo, existente)) { db[t] = copia; return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } } }
            Object.assign(existente, f)
            devueltas.push(existente)
            continue
          }
        }
        const nueva = completar(t, f)
        if (violacion(t, nueva)) { db[t] = copia; return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } } }
        tabla(t).push(nueva)
        devueltas.push(nueva)
      }
      return st.devolver ? salida(devueltas) : { data: null, error: null }
    }
    return b
  }

  return {
    cliente: { from },
    db,
    llamadas,
    fijas,
    /** La próxima operación `op` sobre `tabla` falla (sin escribir nada) */
    fallarUnaVez(t: string, op: Llamada['op'], error = { message: 'fallo simulado' }) {
      fallas.push({ tabla: t, op, error })
    },
    reiniciar() {
      for (const k of Object.keys(db)) delete db[k]
      for (const k of Object.keys(fijas)) delete fijas[k]
      llamadas.length = 0
      fallas.length = 0
    },
  }
}

/** Claves únicas de supabase/migrations/20261212_compras_importar_lista.sql que toca Confirmar */
export const UNICAS_IMPORTAR = {
  compras_importacion_filas: [['importacion_id', 'fila_numero']],
  compras_equivalencias: [['proveedor_id', 'clave_proveedor']],
  compras_producto_extra: [['clave_modelo']],
  compras_altas: [['plataforma', 'sku']],
  compras_import_perfiles: [['proveedor_id', 'firma_encabezados']],
}
