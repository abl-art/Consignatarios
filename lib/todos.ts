// Lógica pura de los ToDo de /notas (flujo_config 'app_todos', por fecha).
// Sin I/O: la usan la pantalla y el servidor. Para escribir, lib/todos-server.ts.

export interface Todo {
  id: string
  text: string
  done: boolean
  prioridad?: 'normal' | 'negrita' | 'urgente'
  recordatorio?: boolean
  notaId?: string
}

export type TodosPorFecha = Record<string, Todo[]>

export type TodoOp =
  | { t: 'add'; fecha: string; item: Todo }
  | { t: 'set'; fecha: string; id: string; cambios: Partial<Omit<Todo, 'id'>> }
  | { t: 'del'; fecha: string; id: string }

/** Aplica cambios puntuales, para que dos dispositivos no se pisen la lista entera. */
export function aplicarOps(todos: TodosPorFecha, ops: TodoOp[]): TodosPorFecha {
  const out = { ...todos }
  for (const op of ops) {
    const dia = Array.isArray(out[op.fecha]) ? out[op.fecha] : []
    if (op.t === 'add') {
      if (!dia.some(t => t.id === op.item.id)) out[op.fecha] = [...dia, op.item]
    } else if (op.t === 'set') {
      if (dia.some(t => t.id === op.id)) {
        out[op.fecha] = dia.map(t => (t.id === op.id ? { ...t, ...op.cambios, id: t.id } : t))
      }
    } else if (dia.some(t => t.id === op.id)) {
      out[op.fecha] = dia.filter(t => t.id !== op.id)
    }
  }
  return out
}

/** ToDo muestra lunes a viernes: sábado y domingo pasan al lunes. */
export function diaHabil(fecha: string): string {
  const d = new Date(fecha + 'T00:00:00Z')
  const dia = d.getUTCDay()
  if (dia === 6) d.setUTCDate(d.getUTCDate() + 2)
  if (dia === 0) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Fecha de hoy en Argentina: en UTC, después de las 21 ya es mañana. */
export function hoyArgentina(ahora: Date = new Date()): string {
  return ahora.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
}

/** Recordatorios sin tildar de días anteriores, del más viejo al más nuevo. */
export function recordatoriosVencidos(todos: TodosPorFecha, hoy: string): { fecha: string; todo: Todo }[] {
  return Object.keys(todos)
    .filter(fecha => fecha < hoy && Array.isArray(todos[fecha]))
    .sort()
    .flatMap(fecha => todos[fecha].filter(t => t.recordatorio && !t.done).map(todo => ({ fecha, todo })))
}
