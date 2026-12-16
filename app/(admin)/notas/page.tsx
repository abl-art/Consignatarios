export const dynamic = 'force-dynamic'
// Redactar un boceto de mail con Claude puede tardar (lib/actions/mail-borradores.ts)
export const maxDuration = 120

import { createAdminClient } from '@/lib/supabase/admin'
import NotasClient from './NotasClient'

async function getData() {
  const sb = createAdminClient()
  const [{ data: todosRow }, { data: notasEvRow }] = await Promise.all([
    sb.from('flujo_config').select('value').eq('key', 'app_todos').single(),
    sb.from('flujo_config').select('value').eq('key', 'app_notas_eventos').single(),
  ])
  const todosRaw = todosRow?.value ? JSON.parse(todosRow.value) : {}
  const todos = Array.isArray(todosRaw) ? {} : todosRaw
  const notasEvRaw = notasEvRow?.value ? JSON.parse(notasEvRow.value) : {}
  // Compatibilidad: si los valores son strings (formato viejo), convertir a objeto
  const notasEventos: Record<string, { texto?: string; color?: string; done?: boolean }> = {}
  for (const [k, v] of Object.entries(notasEvRaw)) {
    notasEventos[k] = typeof v === 'string' ? { texto: v } : (v as { texto?: string; color?: string; done?: boolean })
  }
  return { todos, notasEventos }
}

export default async function NotasPage() {
  const { todos, notasEventos } = await getData()
  return <NotasClient initialTodos={todos} initialNotasEventos={notasEventos} />
}
