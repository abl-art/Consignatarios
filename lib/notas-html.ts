// Saneado del HTML de notas y bocetos de mail. Lista blanca: lo que no está
// acá se quita (conservando el texto). Se aplica al guardar y al leer.

import sanitizeHtml from 'sanitize-html'

const COLOR = [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%/]+\)$/i, /^[a-z]+$/i]

const OPCIONES: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'div', 'span', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'sub', 'sup', 'font',
    'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'a', 'img',
  ],
  // Estos se quitan con su contenido
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'iframe', 'xml'],
  allowedAttributes: {
    '*': ['style'],
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    font: ['color', 'size', 'face'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
    ol: ['start'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['https', 'data'] },
  allowProtocolRelative: false,
  allowedStyles: {
    '*': {
      color: COLOR,
      'background-color': COLOR,
      'font-weight': [/^(normal|bold|bolder|lighter|[1-9]00)$/i],
      'font-style': [/^(normal|italic|oblique)$/i],
      'text-decoration': [/^[a-z\s-]+$/i],
      'text-decoration-line': [/^[a-z\s-]+$/i],
      'font-size': [/^[\d.]+(px|pt|em|rem|%)$/i, /^(xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i],
      'text-align': [/^(left|right|center|justify|start|end)$/i],
    },
  },
  transformTags: {
    a: (tagName, { href }) => ({
      tagName,
      attribs: /^(https?:|mailto:)/i.test(href ?? '')
        ? { href, target: '_blank', rel: 'noopener noreferrer' }
        : ({} as sanitizeHtml.Attributes),
    }),
  },
  // Una imagen solo puede venir de https o estar embebida como imagen
  exclusiveFilter: frame => frame.tag === 'img' && !/^(https:|data:image\/)/i.test(frame.attribs.src ?? ''),
}

export function sanearHtml(html: string): string {
  return sanitizeHtml(html, OPCIONES)
}

/** Texto plano con los saltos de línea, viñetas y columnas que se ven en pantalla. */
export function htmlATexto(html: string): string {
  const CORTE = '\u0001' // límite de bloque: varios seguidos son un solo salto
  return sanearHtml(html)
    .replace(/\u0001/g, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<li\b[^>]*>/g, `${CORTE}- `)
    .replace(/<\/t[dh]>/g, '\t')
    .replace(/<\/?(p|div|ul|ol|li|h[1-6]|blockquote|pre|table|caption|tr|hr)\b[^>]*>/g, CORTE)
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/ /g, ' ')
    // El <br> con que el navegador marca una línea vacía no suma otro salto
    .replace(/\n[ \t]*\u0001/g, `${CORTE}\n`)
    .replace(/[ \t]*\u0001[\u0001 \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
