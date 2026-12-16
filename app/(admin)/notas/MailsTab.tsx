'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import {
  listarMails,
  leerMail,
  eliminarMail,
  ocultarMailApp,
  pasarAPendiente,
  archivarSpsAutomatico,
  descargarAdjunto,
  marcarImportante,
  marcarNoLeido,
  enviarMailNuevo,
  responderMail,
  getContactos,
  getConteosVistas,
  marcarTodosLeidos,
  quitarImportante,
  type MailResumen,
  type MailDetalle,
  type VistaMails,
  type AdjuntoInfo,
  type Contacto,
} from '@/lib/actions/gmail'
import BorradoresMail from './BorradoresMail'
import { Estado } from './EditorNota'
import { duplicarBorrador, enviarBorrador, guardarBorrador, leerBorrador, listarBorradores } from '@/lib/actions/mail-borradores'
import { ColaGuardado, DEMASIADO_PESADO, pesaDemasiado, sinExcepcion, type EstadoGuardado, type ResultadoGuardado } from '@/lib/cola-guardado'
import type { AdjuntoNuevo } from '@/lib/gmail-api'
import type { MailBorrador } from '@/lib/mail-borradores'

const VISTAS: { id: VistaMails; label: string; desc: string }[] = [
  { id: 'inbox', label: 'Bandeja', desc: 'Mails sin leer — al leerlos desaparecen (el buscador rastrea toda la bandeja)' },
  { id: 'importantes', label: 'Importantes', desc: 'Mails marcados con ★ (para trackear después)' },
  { id: 'basecamp', label: 'Basecamp', desc: 'Asignaciones, menciones y conversaciones de Basecamp' },
  { id: 'cristian', label: 'Cristian', desc: 'Mails donde el remitente es cristian@gocuotas.com' },
  { id: 'soporte', label: 'Soporte GOcelular', desc: 'Mails de gocuotasprod@cloud.trustonic.com (incluye borrados)' },
  { id: 'pedidos', label: 'Pedidos', desc: 'Pedidos enviados a proveedores desde el gestor' },
  { id: 'enviados', label: 'Enviados', desc: 'Todos los mails enviados' },
]

const VISTAS_ENVIADOS: VistaMails[] = ['pedidos', 'enviados']
const MAX_ADJUNTOS_MB = 3
const COLORES = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#E91E7B']

type ComposeModo =
  | { tipo: 'nuevo' }
  | { tipo: 'responder'; mail: MailDetalle; todos: boolean }
  | { tipo: 'borrador'; borrador: MailBorrador }

type ContenidoBorrador = Pick<MailBorrador, 'para' | 'asunto' | 'cuerpo'>

/** El boceto abierto y sobre qué versión de la base se está escribiendo. */
interface BocetoAbierto {
  id: string
  updatedAt: string
  /** Envío sin respuesta: pudo haber entrado, así que se repite igual antes de mandar algo nuevo. */
  enDuda?: ContenidoBorrador
}

const ITEM_VISTA =
  'shrink-0 md:w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium whitespace-nowrap border-l-2 transition-colors'
const VISTA_ACTIVA = 'border-magenta-600 text-magenta-600 bg-magenta-50/50'
const VISTA_INACTIVA = 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'

function fmtFecha(rfc: string): string {
  const d = new Date(rfc)
  if (isNaN(d.getTime())) return ''
  const hoy = new Date()
  if (d.toDateString() === hoy.toDateString()) {
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })
}

function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

function ordenar(mails: MailResumen[]): MailResumen[] {
  return [...mails].sort((a, b) => {
    if (a.noLeido !== b.noLeido) return a.noLeido ? -1 : 1
    return new Date(b.fecha).getTime() - new Date(a.fecha).getTime()
  })
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Cita del mail original para armar la cadena al responder
function armarCita(mail: MailDetalle): string {
  const original = mail.html
    ? mail.html.replace(/<script[\s\S]*?<\/script>/gi, '')
    : escapeHtml(mail.texto ?? '').replace(/\n/g, '<br>')
  const fecha = new Date(mail.fecha)
  const fechaStr = isNaN(fecha.getTime())
    ? mail.fecha
    : fecha.toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) +
      ' a las ' +
      fecha.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
  return (
    '<br><br><div style="color:#555;font-size:13px">El ' +
    fechaStr +
    ', ' +
    escapeHtml(mail.remitente) +
    ' &lt;' +
    escapeHtml(mail.remitenteEmail) +
    '&gt; escribió:</div>' +
    '<blockquote style="border-left:2px solid #ccc;margin:8px 0 0 0;padding-left:12px;color:#555">' +
    original +
    '</blockquote>'
  )
}

function extraerEmails(raw: string): string[] {
  return raw
    .split(',')
    .map(p => {
      const m = p.match(/<([^>]+)>/)
      return (m ? m[1] : p).trim().toLowerCase()
    })
    .filter(e => e.includes('@'))
}

export default function MailsTab({ active, pedido }: {
  active: boolean
  /** Boceto recién generado desde una nota, para abrir en el editor. */
  pedido: { borrador: MailBorrador } | null
}) {
  const [vista, setVista] = useState<VistaMails>('inbox')
  const [busqueda, setBusqueda] = useState('')
  const [mails, setMails] = useState<MailResumen[]>([])
  const [nextToken, setNextToken] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [cargado, setCargado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detalle, setDetalle] = useState<MailDetalle | null>(null)
  const [detalleLoading, setDetalleLoading] = useState(false)
  const [detalleNoLeido, setDetalleNoLeido] = useState(false)
  const [accionando, setAccionando] = useState<Set<string>>(new Set())
  const [aviso, setAviso] = useState<string | null>(null)
  const [descargando, setDescargando] = useState<string | null>(null)
  const [importantes, setImportantes] = useState<Set<string>>(new Set())
  const [conteos, setConteos] = useState<Record<string, number>>({})
  const [fmt, setFmt] = useState<{ bold: boolean; underline: boolean; list: boolean; color: string; size: string }>({
    bold: false,
    underline: false,
    list: false,
    color: '',
    size: '',
  })
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestSeq = useRef(0)
  const spsListo = useRef(false)

  // Nuevo correo / responder
  const [compose, setCompose] = useState<ComposeModo | null>(null)
  const composeRef = useRef(compose)
  composeRef.current = compose
  const [composePara, setComposePara] = useState('')
  const [composeCc, setComposeCc] = useState('')
  const [composeAsunto, setComposeAsunto] = useState('')
  const [composeAdjuntos, setComposeAdjuntos] = useState<AdjuntoNuevo[]>([])
  const [composeEnviando, setComposeEnviando] = useState(false)
  const [composeError, setComposeError] = useState<string | null>(null)
  const [contactos, setContactos] = useState<Contacto[]>([])
  const [miEmail, setMiEmail] = useState('')
  const [sugerencias, setSugerencias] = useState<Contacto[]>([])
  const editorRef = useRef<HTMLDivElement>(null)
  const contactosPedidos = useRef(false)

  // Bocetos
  const [verBorradores, setVerBorradores] = useState(false)
  const verBorradoresRef = useRef(false)
  const [borradores, setBorradores] = useState<MailBorrador[]>([])
  const [cargandoBorradores, setCargandoBorradores] = useState(false)
  const [estadoBorrador, setEstadoBorrador] = useState<EstadoGuardado | undefined>()
  // Lo que se ve en el editor del boceto abierto, para guardarlo sin esperar al render
  const contenidoRef = useRef<ContenidoBorrador>({ para: '', asunto: '', cuerpo: '' })
  const abiertoRef = useRef<BocetoAbierto | null>(null)
  const enviandoRef = useRef(false)
  // Motivo por el que el boceto abierto ya no se puede guardar sobre el de la base
  const [conflicto, setConflicto] = useState<string | null>(null)
  const conflictoRef = useRef(false)
  const [duplicando, setDuplicando] = useState(false)
  const colaRef = useRef<ColaGuardado<ContenidoBorrador> | null>(null)
  colaRef.current ??= new ColaGuardado<ContenidoBorrador>({
    guardar: (id, valor) => guardarBoceto(id, valor),
    alCambiar: (id, estado) => { if (id === abiertoRef.current?.id) setEstadoBorrador(estado) },
  })
  const cola = colaRef.current

  function marcarConflicto(motivo: string | null) {
    conflictoRef.current = motivo !== null
    setConflicto(motivo)
  }

  // Solo usa refs y setters: la cola conserva la función del primer render
  async function guardarBoceto(id: string, valor: ContenidoBorrador): Promise<ResultadoGuardado> {
    const b = abiertoRef.current
    if (b?.id !== id) return { ok: true }
    for (const envio of b.enDuda && b.enDuda !== valor ? [b.enDuda, valor] : [valor]) {
      if (pesaDemasiado(envio.cuerpo)) return { ok: false, error: DEMASIADO_PESADO }
      b.enDuda = envio
      const r = await guardarBorrador(id, envio, b.updatedAt)
      b.enDuda = undefined
      if (!r.ok) {
        if ('conflicto' in r) marcarConflicto(r.error)
        return r
      }
      b.updatedAt = r.updatedAt
    }
    return { ok: true }
  }

  const cargarBorradores = useCallback(async (): Promise<MailBorrador[] | null> => {
    setCargandoBorradores(true)
    const r = await sinExcepcion(listarBorradores)
    setCargandoBorradores(false)
    if (!r.ok) {
      setError(`No se pudieron cargar los borradores. ${r.error}`)
      return null
    }
    setBorradores(r.borradores)
    return r.borradores
  }, [])

  function mostrarBorradores(si: boolean) {
    verBorradoresRef.current = si
    setVerBorradores(si)
  }

  useEffect(() => {
    if (!pedido) return
    mostrarBorradores(true)
    abrirBorrador(pedido.borrador)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido])

  useEffect(() => {
    if (active) void cargarBorradores()
  }, [active, cargarBorradores])

  useEffect(() => {
    cola.activa = true
    const guardarYa = () => cola.enviarTodo()
    document.addEventListener('visibilitychange', guardarYa)
    window.addEventListener('online', guardarYa)
    return () => {
      document.removeEventListener('visibilitychange', guardarYa)
      window.removeEventListener('online', guardarYa)
      cola.activa = false
      cola.enviarTodo()
    }
  }, [cola])

  const mostrarAviso = (texto: string) => {
    setAviso(texto)
    setTimeout(() => setAviso(null), 2500)
  }

  const cargar = useCallback(
    async (opts: { vista: VistaMails; busqueda: string; pageToken?: string; append?: boolean }) => {
      const seq = ++requestSeq.current
      setLoading(true)
      setError(null)
      try {
        const res = await listarMails({
          vista: opts.vista,
          busqueda: opts.busqueda || undefined,
          pageToken: opts.pageToken,
        })
        if (seq !== requestSeq.current) return
        if (res.error) {
          setError(res.error)
          return
        }
        setMails(prev => ordenar(opts.append ? [...prev, ...(res.mails ?? [])] : res.mails ?? []))
        setNextToken(res.nextPageToken)
        setCargado(true)
      } finally {
        if (seq === requestSeq.current) setLoading(false)
      }
    },
    []
  )

  const actualizarConteos = useCallback(() => {
    getConteosVistas()
      .then(setConteos)
      .catch(() => {})
  }, [])

  useEffect(() => {
    // Una vez por visita, también si se entró directo a un boceto
    if (active && !spsListo.current) {
      spsListo.current = true
      archivarSpsAutomatico().catch(() => {})
    }
    if (active && !cargado && !loading && !verBorradoresRef.current) {
      cargar({ vista, busqueda })
      actualizarConteos()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // Prellenar el editor: cadena citada al responder, vacio en correo nuevo
  useEffect(() => {
    const el = editorRef.current
    if (!compose || !el) return
    // Al guardarlo como boceto nuevo el texto ya está en pantalla: no se toca ni el cursor
    if (compose.tipo === 'borrador' && el.innerHTML === contenidoRef.current.cuerpo) return
    el.innerHTML = compose.tipo === 'responder' ? armarCita(compose.mail) : compose.tipo === 'borrador' ? contenidoRef.current.cuerpo : ''
    // Al boceto le falta el destinatario: el cursor va ahí (autoFocus del campo)
    if (compose.tipo === 'borrador' && !compose.borrador.para) return
    el.focus()
    // Caret al principio, antes de la cita
    const sel = window.getSelection()
    if (sel && el.firstChild) {
      const range = document.createRange()
      range.setStart(el, 0)
      range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(range)
    }
  }, [compose])

  // Estado de formato activo en el editor (negrita, subrayado, etc.)
  useEffect(() => {
    if (!compose) return
    const handler = () => {
      try {
        setFmt({
          bold: document.queryCommandState('bold'),
          underline: document.queryCommandState('underline'),
          list: document.queryCommandState('insertUnorderedList'),
          color: document.queryCommandValue('foreColor'),
          size: document.queryCommandValue('fontSize'),
        })
      } catch {
        // queryCommand puede fallar en algunos contextos: ignorar
      }
    }
    document.addEventListener('selectionchange', handler)
    return () => document.removeEventListener('selectionchange', handler)
  }, [compose])

  // Busqueda mientras se escribe (debounce 450ms)
  useEffect(() => {
    if (!cargado) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setMails([])
      setNextToken(undefined)
      cargar({ vista, busqueda })
    }, 450)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda])

  function cambiarVista(v: VistaMails) {
    mostrarBorradores(false)
    setVista(v)
    setMails([])
    setNextToken(undefined)
    cargar({ vista: v, busqueda })
    actualizarConteos()
  }

  async function abrir(m: MailResumen) {
    setDetalleLoading(true)
    setDetalle(null)
    setDetalleNoLeido(false)
    try {
      const res = await leerMail(m.id)
      if (res.error) {
        setError(res.error)
        return
      }
      setDetalle(res.mail ?? null)
    } finally {
      setDetalleLoading(false)
    }
  }

  // Al cerrar un mail leido en la Bandeja (sin busqueda), desaparece
  function cerrarDetalle() {
    if (detalle && vista === 'inbox' && !busqueda && !detalleNoLeido) {
      setMails(prev => prev.filter(m => m.id !== detalle.id))
    } else if (detalle) {
      setMails(prev => ordenar(prev.map(m => (m.id === detalle.id ? { ...m, noLeido: detalleNoLeido } : m))))
    }
    setDetalle(null)
    actualizarConteos()
  }

  async function accion(id: string, fn: (id: string) => Promise<{ ok?: boolean; error?: string }>) {
    setAccionando(prev => new Set(prev).add(id))
    try {
      const res = await fn(id)
      if (res.error) {
        setError(res.error)
        return
      }
      setMails(prev => prev.filter(m => m.id !== id))
      if (detalle?.id === id) setDetalle(null)
      actualizarConteos()
    } finally {
      setAccionando(prev => {
        const s = new Set(prev)
        s.delete(id)
        return s
      })
    }
  }

  async function aPendiente(m: MailResumen | MailDetalle) {
    const texto = `📧 ${m.remitente}: ${m.asunto}`
    const res = await pasarAPendiente(texto)
    if (res.error) setError(res.error)
    else mostrarAviso(`Agregado a pendientes: ${m.asunto}`)
  }

  async function aImportante(id: string) {
    const res = await marcarImportante(id)
    if (res.error) {
      setError(res.error)
      return
    }
    setImportantes(prev => new Set(prev).add(id))
    mostrarAviso('Marcado como importante — lo encontrás en la pestaña Importantes')
    actualizarConteos()
  }

  async function quitarEstrella(id: string) {
    const res = await quitarImportante(id)
    if (res.error) {
      setError(res.error)
      return
    }
    if (vista === 'importantes') setMails(prev => prev.filter(m => m.id !== id))
    setImportantes(prev => {
      const s = new Set(prev)
      s.delete(id)
      return s
    })
    if (detalle?.id === id) setDetalle(null)
    mostrarAviso('Estrella quitada — sale de Importantes')
    actualizarConteos()
  }

  async function todosLeidos() {
    if (!confirm('¿Marcar como leídos TODOS los mails sin leer de esta vista?')) return
    setLoading(true)
    try {
      const res = await marcarTodosLeidos(vista)
      if (res.error) {
        setError(res.error)
        return
      }
      mostrarAviso(`${res.marcados ?? 0} mails marcados como leídos`)
      setMails([])
      cargar({ vista, busqueda })
      actualizarConteos()
    } finally {
      setLoading(false)
    }
  }

  async function aNoLeido(id: string) {
    const res = await marcarNoLeido(id)
    if (res.error) {
      setError(res.error)
      return
    }
    if (detalle?.id === id) setDetalleNoLeido(true)
    setMails(prev => ordenar(prev.map(m => (m.id === id ? { ...m, noLeido: true } : m))))
    mostrarAviso('Marcado como no leído — vuelve a la Bandeja')
    actualizarConteos()
  }

  async function bajarAdjunto(mensajeId: string, adj: AdjuntoInfo) {
    setDescargando(adj.attachmentId)
    try {
      const res = await descargarAdjunto(mensajeId, adj.attachmentId)
      if (res.error || !res.base64) {
        setError(res.error ?? 'No se pudo descargar el adjunto')
        return
      }
      const byteChars = atob(res.base64)
      const bytes = new Uint8Array(byteChars.length)
      for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i)
      const blob = new Blob([bytes], { type: adj.mimeType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = adj.filename
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setDescargando(null)
    }
  }

  // ── Compose ──────────────────────────────────────────────────────────────

  function cargarContactos() {
    if (contactosPedidos.current) return
    contactosPedidos.current = true
    getContactos()
      .then(res => {
        setContactos(res.contactos)
        setMiEmail(res.miEmail)
      })
      .catch(() => {})
  }

  function abrirComposeNuevo() {
    cargarContactos()
    setCompose({ tipo: 'nuevo' })
    setComposePara('')
    setComposeCc('')
    setComposeAsunto('')
    setComposeAdjuntos([])
    setComposeError(null)
  }

  function abrirResponder(mail: MailDetalle, todos: boolean) {
    cargarContactos()
    const propios = new Set([miEmail.toLowerCase()])
    let para = mail.remitenteEmail
    let cc = ''
    if (todos) {
      const otros = [...extraerEmails(mail.para), ...([] as string[])].filter(
        e => !propios.has(e) && e !== mail.remitenteEmail.toLowerCase()
      )
      para = [mail.remitenteEmail, ...otros].join(', ')
      cc = extraerEmails(mail.cc)
        .filter(e => !propios.has(e))
        .join(', ')
    }
    setCompose({ tipo: 'responder', mail, todos })
    setComposePara(para)
    setComposeCc(cc)
    setComposeAsunto(mail.asunto.toLowerCase().startsWith('re:') ? mail.asunto : `Re: ${mail.asunto}`)
    setComposeAdjuntos([])
    setComposeError(null)
  }

  function cerrarCompose() {
    setCompose(null)
    setSugerencias([])
  }

  /** Lo lee de nuevo antes de abrirlo: la lista puede ser de antes de un cambio en otro dispositivo. */
  async function releerYAbrir(id: string) {
    const r = await sinExcepcion(() => leerBorrador(id))
    if (composeRef.current && composeRef.current !== compose) return // mientras tanto se abrió otro mail
    if (r.ok) {
      void cola.descartar(id)
      abrirBorrador(r.borrador)
    } else if (compose) {
      setComposeError(r.error)
    } else {
      await cargarBorradores()
      setError(r.error)
    }
  }

  function abrirBorrador(b: MailBorrador) {
    cargarContactos()
    abiertoRef.current = { id: b.id, updatedAt: b.updatedAt }
    marcarConflicto(null)
    setError(null)
    contenidoRef.current = { para: b.para, asunto: b.asunto, cuerpo: b.cuerpo }
    setEstadoBorrador(undefined)
    setCompose({ tipo: 'borrador', borrador: b })
    setComposePara(b.para)
    setComposeCc('')
    setComposeAsunto(b.asunto)
    setComposeAdjuntos([])
    setComposeError(null)
  }

  // Autoguardado del boceto. En los otros modos no hace nada
  function anotar(cambio: Partial<ContenidoBorrador>) {
    if (compose?.tipo !== 'borrador' || !abiertoRef.current) return
    contenidoRef.current = { ...contenidoRef.current, ...cambio }
    // Durante el envío no se guarda: si falla, se retoma con lo último
    if (!enviandoRef.current && !conflictoRef.current) cola.editar(abiertoRef.current.id, contenidoRef.current)
  }

  async function cancelarCompose() {
    if (compose?.tipo !== 'borrador') {
      cerrarCompose()
      return
    }
    if (enviandoRef.current || duplicando) return
    const { id } = compose.borrador
    if (conflictoRef.current || !(await cola.enviar(id))) {
      if (!confirm('No se pudo guardar el boceto. ¿Cerrar igual y perder los últimos cambios?')) return
      void cola.descartar(id)
    }
    cerrarCompose()
    void cargarBorradores()
  }

  /** Ante un conflicto, deja lo de la pantalla en otro boceto y sigue ahí. */
  async function guardarComoNuevo(original: MailBorrador) {
    if (duplicando) return
    setDuplicando(true)
    setComposeError(null)
    await cola.descartar(original.id)
    const enviado = contenidoRef.current
    const r = pesaDemasiado(enviado.cuerpo)
      ? { ok: false as const, error: DEMASIADO_PESADO }
      : await sinExcepcion(() => duplicarBorrador(original.nodoId, enviado))
    setDuplicando(false)
    if (!r.ok) {
      setComposeError(r.error)
      return
    }
    abiertoRef.current = { id: r.borrador.id, updatedAt: r.borrador.updatedAt }
    marcarConflicto(null)
    setEstadoBorrador(undefined)
    setCompose({ tipo: 'borrador', borrador: r.borrador })
    // Lo escrito mientras se guardaba
    if (contenidoRef.current !== enviado) cola.editar(r.borrador.id, contenidoRef.current)
    void cargarBorradores()
  }

  async function enviarBoceto(id: string) {
    // El estado del botón llega tarde para un doble clic: esta marca es inmediata
    if (enviandoRef.current) return
    enviandoRef.current = true
    setComposeEnviando(true)
    setComposeError(null)
    try {
      // Un autoguardado en curso no puede cruzarse con el envío
      await cola.descartar(id)
      const abierto = abiertoRef.current
      if (abierto?.id !== id) return
      // Un guardado sin respuesta pudo haber entrado: se aclara antes, para que no parezca un conflicto
      const { enDuda } = abierto
      if (enDuda) {
        const previo = await sinExcepcion(() => guardarBoceto(id, enDuda))
        if (!previo.ok) {
          if (!conflictoRef.current) {
            setComposeError(previo.error)
            cola.editar(id, contenidoRef.current)
          }
          return
        }
      }
      const enviado = { ...contenidoRef.current, asunto: contenidoRef.current.asunto.trim() }
      const r = await sinExcepcion(() => enviarBorrador(id, { ...enviado, adjuntos: composeAdjuntos }, abierto.updatedAt))
      if (r.ok) {
        cerrarCompose()
        mostrarAviso('Correo enviado')
        setBorradores(prev => prev.filter(b => b.id !== id))
        return
      }
      if ('conflicto' in r) {
        marcarConflicto(r.error)
        return
      }
      if ('incierto' in r) {
        cerrarCompose()
        await cargarBorradores()
        setAviso(null)
        setError(r.error)
        return
      }
      if ('corte' in r) {
        // No se sabe si el pedido llegó: lo dice el estado en la base
        const lista = await cargarBorradores()
        const enBase = lista?.find(b => b.id === id)
        if (lista && enBase?.estado !== 'borrador') {
          cerrarCompose()
          if (enBase) setError('Se cortó la conexión durante el envío. Revisá Enviados antes de volver a mandarlo.')
          else mostrarAviso('Correo enviado')
          return
        }
        setComposeError('Se cortó la conexión y el mail no figura como enviado. Revisá Enviados antes de volver a mandarlo.')
      } else {
        setComposeError(r.error)
      }
      // Sigue abierto: lo escrito vuelve a la cola de guardado. El envío pudo
      // dejar en la base el contenido final, con otra fecha
      abierto.enDuda = enviado
      cola.editar(id, contenidoRef.current)
    } finally {
      enviandoRef.current = false
      setComposeEnviando(false)
    }
  }

  // Autocompletado: filtra contactos por el ultimo destinatario que se escribe
  function actualizarPara(valor: string) {
    setComposePara(valor)
    anotar({ para: valor })
    const ultimo = valor.split(',').pop()?.trim().toLowerCase() ?? ''
    if (ultimo.length < 2) {
      setSugerencias([])
      return
    }
    setSugerencias(
      contactos
        .filter(c => c.email.includes(ultimo) || c.nombre.toLowerCase().includes(ultimo))
        .slice(0, 6)
    )
  }

  function elegirSugerencia(c: Contacto) {
    const partes = composePara.split(',')
    partes[partes.length - 1] = ` ${c.email}`
    const para = partes.join(',').replace(/^\s+/, '') + ', '
    setComposePara(para)
    anotar({ para })
    setSugerencias([])
  }

  function formato(cmd: string, valor?: string) {
    editorRef.current?.focus()
    document.execCommand(cmd, false, valor)
    // Refrescar los indicadores de formato activo
    try {
      setFmt({
        bold: document.queryCommandState('bold'),
        underline: document.queryCommandState('underline'),
        list: document.queryCommandState('insertUnorderedList'),
        color: document.queryCommandValue('foreColor'),
        size: document.queryCommandValue('fontSize'),
      })
    } catch {
      // ignorar
    }
  }

  // Compara el color activo (viene como rgb) contra un hex de la paleta
  function colorActivo(hex: string): boolean {
    if (!fmt.color) return false
    const h = hex.replace('#', '')
    const rgb = `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`
    return fmt.color === rgb || fmt.color.toLowerCase() === hex.toLowerCase()
  }

  async function agregarAdjuntosCompose(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    setComposeError(null)
    const nuevos: AdjuntoNuevo[] = []
    let totalBytes = composeAdjuntos.reduce((s, a) => s + a.base64.length * 0.75, 0)
    for (const f of files) {
      totalBytes += f.size
      if (totalBytes > MAX_ADJUNTOS_MB * 1024 * 1024) {
        setComposeError(`Los adjuntos superan el límite de ${MAX_ADJUNTOS_MB} MB en total`)
        break
      }
      const buf = await f.arrayBuffer()
      let b64 = ''
      const bytes = new Uint8Array(buf)
      for (let i = 0; i < bytes.length; i += 0x8000) {
        b64 += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)))
      }
      nuevos.push({ filename: f.name, mimeType: f.type || 'application/octet-stream', base64: btoa(b64) })
    }
    setComposeAdjuntos(prev => [...prev, ...nuevos])
    e.target.value = ''
  }

  async function enviarCompose() {
    const cuerpo = editorRef.current?.innerHTML ?? ''
    if (!composePara.includes('@') || !composeAsunto.trim()) {
      setComposeError('Completá destinatario y asunto')
      return
    }
    if (compose?.tipo === 'borrador') {
      await enviarBoceto(compose.borrador.id)
      return
    }
    setComposeEnviando(true)
    setComposeError(null)
    try {
      const res =
        compose?.tipo === 'responder'
          ? await responderMail({
              threadId: compose.mail.threadId,
              messageIdHeader: compose.mail.messageIdHeader,
              para: composePara.trim().replace(/,\s*$/, ''),
              cc: composeCc.trim().replace(/,\s*$/, '') || undefined,
              asunto: composeAsunto.trim(),
              cuerpo,
              adjuntos: composeAdjuntos,
            })
          : await enviarMailNuevo({
              para: composePara.trim().replace(/,\s*$/, ''),
              asunto: composeAsunto.trim(),
              cuerpo,
              adjuntos: composeAdjuntos,
            })
      if (res.error) {
        setComposeError(res.error)
        return
      }
      cerrarCompose()
      mostrarAviso(compose?.tipo === 'responder' ? 'Respuesta enviada' : 'Correo enviado')
    } finally {
      setComposeEnviando(false)
    }
  }

  const vistaActual = VISTAS.find(v => v.id === vista)!
  const esEnviados = VISTAS_ENVIADOS.includes(vista)

  return (
    <div className="flex flex-col md:flex-row gap-5 items-stretch md:items-start">
      {/* Sidebar estilo finanzas; en celular, tira horizontal */}
      <div className="flex md:block overflow-x-auto md:w-44 shrink-0 border-b md:border-b-0 md:border-r border-gray-200 md:pr-2">
        <button
          onClick={abrirComposeNuevo}
          className="shrink-0 md:w-full mb-3 mr-2 md:mr-0 px-3 py-2 text-sm font-semibold whitespace-nowrap bg-magenta-600 text-white rounded-lg hover:bg-magenta-700 transition-colors"
        >
          + Nuevo correo
        </button>
        <button
          onClick={() => { mostrarBorradores(true); void cargarBorradores() }}
          title="Bocetos armados desde una nota, sin enviar"
          className={`${ITEM_VISTA} ${verBorradores ? VISTA_ACTIVA : VISTA_INACTIVA}`}
        >
          <span className="truncate">Borradores</span>
          {borradores.length > 0 && (
            <span className="shrink-0 min-w-[20px] text-center px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-magenta-100 text-magenta-700">
              {borradores.length}
            </span>
          )}
        </button>
        {VISTAS.map(v => {
          const n = conteos[v.id] ?? 0
          return (
            <button
              key={v.id}
              onClick={() => cambiarVista(v.id)}
              title={v.desc + (v.id === 'importantes' ? ' — total' : n > 0 ? ' — sin leer' : '')}
              className={`${ITEM_VISTA} ${vista === v.id && !verBorradores ? VISTA_ACTIVA : VISTA_INACTIVA}`}
            >
              <span className="truncate">{v.id === 'importantes' ? '★ Importantes' : v.label}</span>
              {n > 0 && (
                <span
                  className={`shrink-0 min-w-[20px] text-center px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                    v.id === 'importantes' ? 'bg-amber-100 text-amber-700' : 'bg-magenta-100 text-magenta-700'
                  }`}
                >
                  {n > 99 ? '99+' : n}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Contenido */}
      <div className="flex-1 min-w-0">
        <div className={`flex-wrap items-center gap-2 mb-3 ${verBorradores ? 'hidden' : 'flex'}`}>
          <input
            type="text"
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            placeholder={vista === 'inbox' ? 'Buscar en toda la bandeja de entrada...' : `Buscar en ${vistaActual.label.toLowerCase()}...`}
            className="flex-1 min-w-[220px] px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-magenta-400"
          />
          {busqueda && (
            <button onClick={() => setBusqueda('')} className="px-2 py-1.5 text-xs text-gray-500 hover:text-gray-700">
              Limpiar
            </button>
          )}
          <button
            onClick={() => {
              cargar({ vista, busqueda })
              actualizarConteos()
            }}
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold bg-gray-900 text-white rounded-lg hover:bg-gray-800 disabled:opacity-50 transition-colors"
          >
            {loading ? 'Cargando...' : 'Actualizar'}
          </button>
          {(conteos[vista] ?? 0) > 0 && vista !== 'importantes' && (
            <button
              onClick={todosLeidos}
              disabled={loading}
              title="Marca como leídos todos los no leídos de esta vista"
              className="px-4 py-2 text-xs font-semibold bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              Marcar todos leídos
            </button>
          )}
        </div>

        <p className="text-xs text-gray-400 mb-3">{verBorradores ? 'Bocetos armados desde una nota. No salen hasta que toques Enviar' : vistaActual.desc}</p>

        {aviso && (
          <p className="text-xs text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 mb-3">{aviso}</p>
        )}

        {error && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">{error}</p>
        )}

        {verBorradores ? (
          <BorradoresMail
            borradores={borradores}
            cargando={cargandoBorradores}
            onAbrir={releerYAbrir}
            onCambio={() => {
              setError(null)
              return cargarBorradores()
            }}
            onVerEnviados={() => cambiarVista('enviados')}
          />
        ) : (
          <>
        {!cargado && loading && <p className="text-sm text-gray-400 py-10 text-center">Cargando mails...</p>}

        {cargado && mails.length === 0 && !loading && (
          <p className="text-sm text-gray-400 py-10 text-center">
            {busqueda ? 'Sin resultados para la búsqueda' : vista === 'inbox' ? 'Bandeja vacía, objetivo cumplido 🎉' : 'No hay mails acá'}
          </p>
        )}

        {mails.length > 0 && (
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100">
            {mails.map(m => (
              <div
                key={m.id}
                className={`flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 cursor-pointer ${
                  m.noLeido ? 'bg-magenta-50/30' : ''
                }`}
                onClick={() => abrir(m)}
              >
                <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${m.noLeido ? 'bg-magenta-600' : 'bg-transparent'}`} />
                <div className="w-40 shrink-0 truncate">
                  <span className={`text-sm ${m.noLeido ? 'font-semibold text-gray-900' : 'text-gray-600'}`}>
                    {esEnviados ? `Para: ${m.para}` : m.remitente}
                  </span>
                </div>
                <div className="flex-1 min-w-0 truncate">
                  {(importantes.has(m.id) || vista === 'importantes') && <span className="text-amber-500 mr-1">★</span>}
                  <span className={`text-sm ${m.noLeido ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                    {m.asunto}
                  </span>
                  <span className="text-xs text-gray-400 ml-2 hidden md:inline">{m.snippet.slice(0, 60)}</span>
                </div>
                <span className="text-xs text-gray-400 shrink-0 w-12 text-right">{fmtFecha(m.fecha)}</span>
                <div className="flex gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                  <button
                    title="Pasar a pendientes"
                    onClick={() => aPendiente(m)}
                    className="px-2 py-1 text-xs bg-amber-100 text-amber-700 rounded hover:bg-amber-200"
                  >
                    Pendiente
                  </button>
                  {vista === 'importantes' ? (
                    <button
                      title="Quitar la estrella (sale de Importantes)"
                      onClick={() => quitarEstrella(m.id)}
                      className="px-2 py-1 text-xs bg-yellow-100 text-yellow-700 rounded hover:bg-yellow-200"
                    >
                      Quitar ★
                    </button>
                  ) : (
                    <button
                      title="Marcar como importante (pestaña Importantes)"
                      onClick={() => aImportante(m.id)}
                      className="px-2 py-1 text-xs bg-yellow-100 text-yellow-700 rounded hover:bg-yellow-200"
                    >
                      ★
                    </button>
                  )}
                  {!m.noLeido && (
                    <button
                      title="Marcar como no leído (vuelve a la Bandeja)"
                      onClick={() => aNoLeido(m.id)}
                      className="px-2 py-1 text-xs bg-blue-100 text-blue-700 rounded hover:bg-blue-200"
                    >
                      No leído
                    </button>
                  )}
                  <button
                    title="Ocultar de esta sección (en Gmail queda igual)"
                    onClick={() => accion(m.id, ocultarMailApp)}
                    disabled={accionando.has(m.id)}
                    className="px-2 py-1 text-xs bg-gray-100 text-gray-600 rounded hover:bg-gray-200 disabled:opacity-50"
                  >
                    Ocultar
                  </button>
                  <button
                    title="Eliminar (a papelera de Gmail)"
                    onClick={() => accion(m.id, eliminarMail)}
                    disabled={accionando.has(m.id)}
                    className="px-2 py-1 text-xs bg-red-100 text-red-700 rounded hover:bg-red-200 disabled:opacity-50"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {nextToken && (
          <div className="text-center mt-4">
            <button
              onClick={() => cargar({ vista, busqueda, pageToken: nextToken, append: true })}
              disabled={loading}
              className="px-4 py-2 text-xs font-medium bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              {loading ? 'Cargando...' : 'Cargar más'}
            </button>
          </div>
        )}
          </>
        )}
      </div>

      {/* Detalle del mail */}
      {(detalle || detalleLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={cerrarDetalle}>
          <div
            className="bg-white rounded-xl border border-gray-200 shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {detalleLoading ? (
              <p className="text-sm text-gray-400 py-16 text-center">Cargando mail...</p>
            ) : detalle && (
              <>
                <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-gray-900 truncate">{detalle.asunto}</h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {detalle.remitente} &lt;{detalle.remitenteEmail}&gt; · {fmtFecha(detalle.fecha)}
                    </p>
                  </div>
                  <button onClick={cerrarDetalle} className="text-gray-400 hover:text-gray-600 text-lg leading-none shrink-0">
                    ×
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                  {detalle.html ? (
                    <iframe sandbox="" srcDoc={detalle.html} className="w-full h-[48vh] border-0" title="Contenido del mail" />
                  ) : (
                    <pre className="text-sm text-gray-800 whitespace-pre-wrap p-5 font-sans">
                      {detalle.texto || '(sin contenido)'}
                    </pre>
                  )}
                </div>
                {detalle.adjuntos.length > 0 && (
                  <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap gap-2">
                    {detalle.adjuntos.map(adj => (
                      <button
                        key={adj.attachmentId}
                        onClick={() => bajarAdjunto(detalle.id, adj)}
                        disabled={descargando === adj.attachmentId}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100 disabled:opacity-50 text-gray-700"
                      >
                        <svg className="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                        </svg>
                        {descargando === adj.attachmentId ? 'Descargando...' : `${adj.filename} (${fmtBytes(adj.sizeBytes)})`}
                      </button>
                    ))}
                  </div>
                )}
                <div className="px-5 py-3 border-t border-gray-200 flex flex-wrap gap-2 justify-end">
                  <button
                    onClick={() => abrirResponder(detalle, false)}
                    className="px-3 py-1.5 text-xs font-semibold bg-magenta-600 text-white rounded-lg hover:bg-magenta-700"
                  >
                    Responder
                  </button>
                  <button
                    onClick={() => abrirResponder(detalle, true)}
                    className="px-3 py-1.5 text-xs font-semibold bg-magenta-100 text-magenta-700 rounded-lg hover:bg-magenta-200"
                  >
                    Responder a todos
                  </button>
                  <button
                    onClick={() => aPendiente(detalle)}
                    className="px-3 py-1.5 text-xs bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200"
                  >
                    Pendiente
                  </button>
                  <button
                    onClick={() => aImportante(detalle.id)}
                    className="px-3 py-1.5 text-xs bg-yellow-100 text-yellow-700 rounded-lg hover:bg-yellow-200"
                  >
                    ★ Importante
                  </button>
                  <button
                    onClick={() => aNoLeido(detalle.id)}
                    disabled={detalleNoLeido}
                    className="px-3 py-1.5 text-xs bg-blue-100 text-blue-700 rounded-lg hover:bg-blue-200 disabled:opacity-50"
                  >
                    {detalleNoLeido ? 'Quedó no leído' : 'No leído'}
                  </button>
                  <button
                    onClick={() => accion(detalle.id, ocultarMailApp)}
                    className="px-3 py-1.5 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200"
                  >
                    Ocultar
                  </button>
                  <button
                    onClick={() => accion(detalle.id, eliminarMail)}
                    className="px-3 py-1.5 text-xs bg-red-100 text-red-700 rounded-lg hover:bg-red-200"
                  >
                    Eliminar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Nuevo correo / responder */}
      {compose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-xl border border-gray-200 shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">
                {compose.tipo === 'nuevo' ? 'Nuevo correo' : compose.tipo === 'borrador' ? 'Boceto de mail' : compose.todos ? 'Responder a todos' : 'Responder'}
              </h3>
              <div className="flex items-center gap-3">
                {compose.tipo === 'borrador' && !composeEnviando && !conflicto && (
                  <Estado estado={estadoBorrador} onReintentar={() => void cola.enviar(compose.borrador.id)} />
                )}
                <button onClick={cancelarCompose} disabled={composeEnviando && compose.tipo === 'borrador'} className="text-xs text-gray-500 hover:text-gray-700">
                  {compose.tipo === 'borrador' ? 'Cerrar' : 'Cancelar'}
                </button>
              </div>
            </div>
            <div className="p-5 space-y-3 overflow-y-auto">
              <div className="relative">
                <input
                  type="text"
                  value={composePara}
                  onChange={e => actualizarPara(e.target.value)}
                  autoFocus={compose.tipo === 'borrador' && !compose.borrador.para}
                  aria-label="Para"
                  placeholder="Para (escribí un nombre o email; varios separados por coma)"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-magenta-400"
                />
                {sugerencias.length > 0 && (
                  <div className="absolute z-10 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                    {sugerencias.map(c => (
                      <button
                        key={c.email}
                        onClick={() => elegirSugerencia(c)}
                        className="w-full text-left px-3 py-2 hover:bg-magenta-50 text-sm"
                      >
                        <span className="font-medium text-gray-900">{c.nombre}</span>
                        {c.nombre !== c.email && <span className="text-xs text-gray-500 ml-2">{c.email}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {compose.tipo === 'responder' && compose.todos && (
                <input
                  type="text"
                  value={composeCc}
                  onChange={e => setComposeCc(e.target.value)}
                  placeholder="CC"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-magenta-400"
                />
              )}
              <input
                type="text"
                value={composeAsunto}
                onChange={e => {
                  setComposeAsunto(e.target.value)
                  anotar({ asunto: e.target.value })
                }}
                aria-label="Asunto"
                placeholder="Asunto"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-magenta-400"
              />

              {/* Barra de formato — mouseDown con preventDefault para no perder
                  la seleccion del editor (arregla viñetas y demas comandos) */}
              <div className="flex items-center gap-1 flex-wrap border border-gray-200 rounded-t-lg px-2 py-1.5 bg-gray-50">
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => formato('bold')}
                  title="Negrita"
                  className={`px-2 py-1 text-sm font-bold rounded ${
                    fmt.bold ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  B
                </button>
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => formato('underline')}
                  title="Subrayado"
                  className={`px-2 py-1 text-sm underline rounded ${
                    fmt.underline ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  U
                </button>
                <span className="w-px h-5 bg-gray-300 mx-1" />
                {COLORES.map(c => (
                  <button
                    key={c}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => formato('foreColor', c)}
                    title="Color de letra"
                    className={`w-5 h-5 rounded-full border hover:scale-110 transition-transform ${
                      colorActivo(c) ? 'ring-2 ring-magenta-400 ring-offset-1 border-white' : 'border-gray-300'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <span className="w-px h-5 bg-gray-300 mx-1" />
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => formato('insertUnorderedList')}
                  title="Viñetas"
                  className={`px-2 py-1 text-sm rounded ${
                    fmt.list ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  • Lista
                </button>
                <span className="w-px h-5 bg-gray-300 mx-1" />
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => formato('fontSize', '3')}
                  title="Tamaño normal"
                  className={`px-2 py-1 text-xs rounded ${
                    fmt.size === '' || fmt.size === '3'
                      ? 'bg-magenta-100 text-magenta-700'
                      : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  Aa
                </button>
                <button
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => formato('fontSize', '5')}
                  title="Tamaño grande"
                  className={`px-2 py-1 text-base rounded ${
                    fmt.size === '5' ? 'bg-magenta-100 text-magenta-700' : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  Aa
                </button>
              </div>
              <div
                ref={editorRef}
                contentEditable
                role="textbox"
                aria-multiline="true"
                aria-label="Texto del mail"
                onInput={() => anotar({ cuerpo: editorRef.current?.innerHTML ?? '' })}
                className="texto-rico w-full min-h-[180px] px-3 py-2 border border-t-0 border-gray-200 rounded-b-lg text-sm focus:outline-none focus:border-magenta-400"
                style={{ marginTop: 0 }}
              />

              <div className="flex items-center gap-3 flex-wrap">
                <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100 cursor-pointer text-gray-700">
                  <svg className="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                  Adjuntar archivos
                  <input type="file" multiple onChange={agregarAdjuntosCompose} className="hidden" />
                </label>
                {composeAdjuntos.map((a, i) => (
                  <span key={i} className="inline-flex items-center gap-2 px-2.5 py-1 text-xs bg-gray-50 border border-gray-200 rounded-full text-gray-700">
                    {a.filename}
                    <button
                      onClick={() => setComposeAdjuntos(prev => prev.filter((_, j) => j !== i))}
                      className="text-gray-400 hover:text-gray-700 font-bold"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              {compose.tipo === 'borrador' && (
                <p className="text-xs text-gray-500">El texto se guarda solo. Los adjuntos no se guardan con el boceto: agregalos cuando lo vayas a enviar.</p>
              )}
              {compose.tipo === 'borrador' && conflicto && (
                <div role="alert" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <p className="mb-2">{conflicto}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void guardarComoNuevo(compose.borrador)}
                      disabled={duplicando}
                      className="px-2 py-1 font-semibold bg-white border border-amber-300 rounded hover:bg-amber-100 disabled:opacity-50"
                    >
                      {duplicando ? 'Guardando…' : 'Guardar lo mío como boceto nuevo'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void releerYAbrir(compose.borrador.id)}
                      disabled={duplicando}
                      className="px-2 py-1 bg-white border border-amber-300 rounded hover:bg-amber-100 disabled:opacity-50"
                    >
                      Descartar lo mío y ver el otro
                    </button>
                  </div>
                </div>
              )}
              {compose.tipo === 'borrador' && estadoBorrador?.tipo === 'error' && !composeError && !conflicto && (
                <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{estadoBorrador.error}</p>
              )}
              {composeError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{composeError}</p>
              )}
            </div>
            <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2">
              <button
                onClick={cancelarCompose}
                disabled={composeEnviando && compose.tipo === 'borrador'}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 disabled:opacity-50"
              >
                {compose.tipo === 'borrador' ? 'Cerrar' : 'Cancelar'}
              </button>
              <button
                onClick={enviarCompose}
                disabled={composeEnviando || (compose.tipo === 'borrador' && conflicto !== null)}
                className="px-5 py-2 text-sm font-semibold bg-magenta-600 text-white rounded-lg hover:bg-magenta-700 disabled:opacity-50"
              >
                {composeEnviando ? 'Enviando...' : 'Enviar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
