// Acceso a la API de Gmail: pedido autenticado y armado del correo. No lleva
// 'use server': lo importan las actions de mails y de bocetos.

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'

export async function gmailFetch(token: string, path: string, init?: RequestInit) {
  return fetch(`${GMAIL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
}

export const NO_CONECTADO =
  'Gmail no está autorizado. Reconectá tu cuenta de Google desde Notas (● Google conectado — reconectar) para dar el permiso de lectura.'

export interface AdjuntoNuevo {
  filename: string
  mimeType: string
  base64: string
}

// Un salto de línea en un encabezado permitiría agregar otros (por ejemplo, Bcc)
const unaLinea = (s: string) => s.replace(/[\r\n]+/g, ' ')

export function armarMime(opts: {
  para: string
  cc?: string
  asunto: string
  html: string
  adjuntos: AdjuntoNuevo[]
  inReplyTo?: string
}): string {
  const headers = [`To: ${unaLinea(opts.para)}`]
  if (opts.cc) headers.push(`Cc: ${unaLinea(opts.cc)}`)
  headers.push(`Subject: =?UTF-8?B?${Buffer.from(opts.asunto).toString('base64')}?=`)
  if (opts.inReplyTo) {
    headers.push(`In-Reply-To: ${unaLinea(opts.inReplyTo)}`)
    headers.push(`References: ${unaLinea(opts.inReplyTo)}`)
  }
  headers.push('MIME-Version: 1.0')

  if (opts.adjuntos.length === 0) {
    return [
      ...headers,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(opts.html).toString('base64'),
    ].join('\r\n')
  }

  const boundary = `----gocelular${Date.now()}`
  const partes = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(opts.html).toString('base64'),
  ]
  for (const adj of opts.adjuntos) {
    const nombre = unaLinea(adj.filename).replace(/"/g, "'")
    partes.push(
      `--${boundary}`,
      `Content-Type: ${unaLinea(adj.mimeType)}; name="${nombre}"`,
      `Content-Disposition: attachment; filename="${nombre}"`,
      'Content-Transfer-Encoding: base64',
      '',
      adj.base64
    )
  }
  partes.push(`--${boundary}--`)
  return partes.join('\r\n')
}

/** El editor manda HTML; un texto plano conserva sus saltos de línea. */
export function cuerpoAHtml(cuerpo: string): string {
  return cuerpo.includes('<') ? cuerpo : cuerpo.replace(/\n/g, '<br>')
}

/** Único punto que manda un correo. Con threadId responde dentro del hilo. */
export async function enviarMime(
  token: string,
  mime: string,
  { threadId, signal }: { threadId?: string; signal?: AbortSignal } = {},
): Promise<Response> {
  return gmailFetch(token, `/messages/send`, {
    method: 'POST',
    body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url'), threadId }),
    signal,
  })
}
