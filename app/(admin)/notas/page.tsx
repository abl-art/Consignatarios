export const dynamic = 'force-dynamic'
// Redactar un boceto de mail con Claude puede tardar (lib/actions/mail-borradores.ts)
export const maxDuration = 120

import { fetchNotasEventos, fetchTodos } from './actions'
import NotasClient from './NotasClient'

export default async function NotasPage() {
  // Las actions controlan el permiso. El layout no alcanza: en una navegación
  // del cliente Next puede pedir solo la página, sin volver a correrlo.
  const [todos, eventos] = await Promise.all([fetchTodos(), fetchNotasEventos()])
  // Si algo falló arranca vacío: al montarse, la pantalla vuelve a leer y avisa
  return <NotasClient initialTodos={todos.ok ? todos.todos : {}} initialNotasEventos={eventos.ok ? eventos.eventos : {}} />
}
