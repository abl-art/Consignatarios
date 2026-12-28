// Cliente de Supabase en memoria para tests de server actions: tablas como
// arreglos, claves únicas por tabla (las de la migración), upsert con
// onConflict / ignoreDuplicates, y fallas inyectadas. No es PostgREST: cubre
// solo los métodos que usan las acciones de Importar lista.
//
// Falla como Postgres en (revisión M4): onConflict sobre columnas sin clave
// única declarada (42P10), un upsert que actualiza con la misma clave dos veces
// en el mismo lote (21000) y claves únicas repetidas (23505).
// NO simula (anotado, no cubierto): claves foráneas (p. ej. compras_altas.
// producto_id → compras_productos), CHECK (p. ej. compras_producto_extra.grupo
// en Celulares/Addons, compras_altas.estado), NOT NULL, el largo máximo de la
// URL de PostgREST en un .in() grande (sí anota su largo en `inMax`), el corte
// en 1000 filas de una lectura sin .range(), ni el orden de .order() (devuelve las
// filas en el orden en que se insertaron). Un upsert parcial tampoco valida
// NOT NULL de las columnas que no manda. Las únicas parciales (clave_modelo
// "where not null") se tratan como únicas que ignoran los null; Postgres además
// no las acepta como destino de onConflict sin el predicado. Las únicas
// parciales con otro predicado (una nota abierta por proveedor + plataforma)
// van en `parciales` (segundo parámetro): cuentan solo entre filas que cumplen
// el predicado y nunca son destino válido de onConflict (como en Postgres).
//
// Identidad: compras_notas.numero (generated always as identity) se completa
// con un contador propio de la tabla si la fila no lo trae.
//
// Fechas (revisión M4 del paso 3b): created_at / aplicada_at salen del reloj
// (new Date()), sin desempate. Dos importaciones confirmadas en el mismo
// milisegundo empatan en aplicada_at y la «lista anterior» queda librada al
// orden de inserción, lo que esconde bugs de orden. Los tests de varias
// importaciones seguidas tienen que avanzar el reloj entre una y otra
// (vi.useFakeTimers({ toFake: ['Date'] }) + vi.setSystemTime), como
// compras-import-costos-revision.test.ts.

type Fila = Record<string, unknown>
type Resp = { data: unknown; error: { code?: string; message: string } | null }

export interface Llamada {
  tabla: string
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete'
  payload?: unknown
  opciones?: unknown
  /** Largo de la lista más larga de un .in() (la URL de PostgREST tiene un máximo) */
  inMax?: number
}

let contador = 0
function uuidFalso(): string {
  contador++
  return `00000000-0000-4000-8000-${String(contador).padStart(12, '0')}`
}

/** Única parcial: `columnas` únicas entre las filas que cumplen `donde` */
export interface UnicaParcial {
  columnas: string[]
  donde: (fila: Record<string, unknown>) => boolean
}

/** Columnas "generated always as identity" (fuera de id) */
const IDENTIDADES: Record<string, string> = {}

export function crearSupabaseFalso(unicas: Record<string, string[][]> = {}, parciales: Record<string, UnicaParcial[]> = {}) {
  const db: Record<string, Fila[]> = {}
  const secuencias: Record<string, number> = {}
  const llamadas: Llamada[] = []
  const fallas: { tabla: string; op: Llamada['op']; error: { code?: string; message: string }; si?: (payload: unknown) => boolean }[] = []
  /** Respuestas fijas por tabla para lecturas (gana sobre db) */
  const fijas: Record<string, Resp> = {}

  const tabla = (t: string) => (db[t] ??= [])
  const clavesDe = (t: string): string[][] => {
    const pk = t === 'compras_producto_extra' ? [['producto_id']] : [['id']]
    return [...pk, ...(unicas[t] ?? [])]
  }
  const columnas = (s: string) => s.split(',').map(x => x.trim())
  /** onConflict tiene que nombrar una clave única declarada (en cualquier orden), si no Postgres responde 42P10 */
  const claveDeclarada = (t: string, cols: string[]) =>
    clavesDe(t).some(k => k.length === cols.length && k.every(c => cols.includes(c)))
  const coincide = (a: Fila, b: Fila, cols: string[]) => cols.every(c => a[c] !== undefined && a[c] !== null && a[c] === b[c])

  function violacion(t: string, fila: Fila, excepto?: Fila): boolean {
    if (clavesDe(t).some(cols => tabla(t).some(r => r !== excepto && coincide(r, fila, cols)))) return true
    return (parciales[t] ?? []).some(
      p => p.donde(fila) && tabla(t).some(r => r !== excepto && p.donde(r) && coincide(r, fila, p.columnas)),
    )
  }

  function completar(t: string, f: Fila): Fila {
    const out = { ...f }
    if (t !== 'compras_producto_extra' && out.id === undefined) out.id = uuidFalso()
    if (out.created_at === undefined) out.created_at = new Date().toISOString()
    const ident = IDENTIDADES[t]
    if (ident && out[ident] === undefined) out[ident] = secuencias[t] = (secuencias[t] ?? 0) + 1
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
      inMax: number
    } = { op: null, filtros: [], devolver: false, uno: null, rango: null, limite: null, inMax: 0 }

    const b: Record<string, unknown> = {
      select: () => { if (st.op === null) st.op = 'select'; else st.devolver = true; return b },
      insert: (p: unknown) => { st.op = 'insert'; st.payload = p; return b },
      upsert: (p: unknown, o?: { onConflict?: string; ignoreDuplicates?: boolean }) => { st.op = 'upsert'; st.payload = p; st.opciones = o; return b },
      update: (p: unknown) => { st.op = 'update'; st.payload = p; return b },
      delete: () => { st.op = 'delete'; return b },
      eq: (c: string, v: unknown) => { st.filtros.push(r => r[c] === v); return b },
      like: (c: string, patron: string) => {
        const re = new RegExp(`^${patron.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`)
        st.filtros.push(r => typeof r[c] === 'string' && re.test(r[c] as string))
        return b
      },
      ilike: (c: string, patron: string) => {
        const re = new RegExp(`^${patron.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i')
        st.filtros.push(r => typeof r[c] === 'string' && re.test(r[c] as string))
        return b
      },
      neq: (c: string, v: unknown) => { st.filtros.push(r => r[c] !== v); return b },
      gte: (c: string, v: string | number) => { st.filtros.push(r => r[c] !== null && r[c] !== undefined && (r[c] as string | number) >= v); return b },
      in: (c: string, v: unknown[]) => { st.inMax = Math.max(st.inMax, v.length); st.filtros.push(r => v.includes(r[c])); return b },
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
      llamadas.push({ tabla: t, op, payload: st.payload, opciones: st.opciones, ...(st.inMax ? { inMax: st.inMax } : {}) })
      const i = fallas.findIndex(f => f.tabla === t && f.op === op && (!f.si || f.si(st.payload)))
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
      if (op === 'upsert') {
        const cols = columnas(st.opciones?.onConflict ?? 'id')
        if (!claveDeclarada(t, cols)) {
          return { data: null, error: { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } }
        }
        // ON CONFLICT DO UPDATE no puede tocar dos veces la misma fila en una sentencia
        if (!st.opciones?.ignoreDuplicates) {
          const vistas = new Set<string>()
          for (const f of filas) {
            if (cols.some(c => f[c] === undefined || f[c] === null)) continue
            const k = JSON.stringify(cols.map(c => f[c]))
            if (vistas.has(k)) return { data: null, error: { code: '21000', message: 'ON CONFLICT DO UPDATE command cannot affect row a second time' } }
            vistas.add(k)
          }
        }
      }
      // Todo o nada dentro de una misma sentencia (como Postgres)
      const copia = tabla(t).map(r => ({ ...r }))
      const devueltas: Fila[] = []
      for (const f of filas) {
        if (op === 'upsert') {
          const cols = columnas(st.opciones?.onConflict ?? 'id')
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
    /** La próxima operación `op` sobre `tabla` (que cumpla `si`, si se pasa) falla (sin escribir nada) */
    fallarUnaVez(t: string, op: Llamada['op'], error: { code?: string; message: string } = { message: 'fallo simulado' }, si?: (payload: unknown) => boolean) {
      fallas.push({ tabla: t, op, error, si })
    },
    reiniciar() {
      for (const k of Object.keys(db)) delete db[k]
      for (const k of Object.keys(fijas)) delete fijas[k]
      for (const k of Object.keys(secuencias)) delete secuencias[k]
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
  compras_clasif_reglas: [['tipo', 'alcance', 'valor']],
  // Clave primaria de flujo_config (los pedidos del Gestor: pedido_<id>)
  flujo_config: [['key']],
}
