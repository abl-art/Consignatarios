'use client'

import { useState } from 'react'
import BacklogTab from './BacklogTab'
import MailsTab from './MailsTab'
import NotasTab from './NotasTab'
import ObjetivosPanel from './ObjetivosPanel'
import TodoTab from './TodoTab'
import type { MailBorrador } from '@/lib/mail-borradores'
import type { TodosPorFecha } from '@/lib/todos'

interface Props {
  initialTodos: TodosPorFecha
  initialNotasEventos: Record<string, { texto?: string; color?: string; done?: boolean }>
}

const TABS = [
  { id: 'todo', label: 'ToDo' },
  { id: 'backlog', label: 'Backlog Operaciones' },
  { id: 'objetivos', label: 'Objetivos' },
  { id: 'notas', label: 'Notas' },
  { id: 'mails', label: 'Mails' },
] as const

export default function NotasClient({ initialTodos, initialNotasEventos }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('todo')
  // Pedidos entre pestañas: cada uno es un objeto nuevo, así se puede repetir
  const [notaPedida, setNotaPedida] = useState<{ id: string } | null>(null)
  const [borradorPedido, setBorradorPedido] = useState<{ borrador: MailBorrador } | null>(null)
  const [refrescoTodos, setRefrescoTodos] = useState(0)

  return (
    <div className="p-4 md:p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Notas y Pendientes</h1>
      <p className="text-sm text-gray-500 mb-4">Tu espacio de trabajo personal</p>

      <div className="flex border-b border-gray-200 mb-4 overflow-x-auto">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`px-3 md:px-4 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
              tab === t.id
                ? 'border-magenta-600 text-magenta-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Siempre montadas y ocultas con CSS: cambiar de pestaña no pierde lo que se está escribiendo */}
      <div style={{ display: tab === 'todo' ? 'block' : 'none' }}>
        <TodoTab
          initialData={initialTodos}
          initialNotasEventos={initialNotasEventos}
          refresco={refrescoTodos}
          onAbrirNota={id => { setNotaPedida({ id }); setTab('notas') }}
        />
      </div>
      <div style={{ display: tab === 'backlog' ? 'block' : 'none' }}>
        <BacklogTab />
      </div>
      <div style={{ display: tab === 'objetivos' ? 'block' : 'none' }}>
        <ObjetivosPanel />
      </div>
      <div style={{ display: tab === 'notas' ? 'block' : 'none' }}>
        <NotasTab
          pedido={notaPedida}
          onRecordatorio={() => setRefrescoTodos(n => n + 1)}
          onBorrador={borrador => { setBorradorPedido({ borrador }); setTab('mails') }}
        />
      </div>
      <div style={{ display: tab === 'mails' ? 'block' : 'none' }}>
        <MailsTab active={tab === 'mails'} pedido={borradorPedido} />
      </div>
    </div>
  )
}
