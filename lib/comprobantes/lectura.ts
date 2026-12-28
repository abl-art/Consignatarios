import Anthropic from '@anthropic-ai/sdk'
import type { Lectura, TipoComprobante } from './decision'

export const MODELO_LECTURA = 'claude-sonnet-5-5'

const TIPOS: TipoComprobante[] = ['factura', 'proforma', 'nota_credito', 'otro']
const MIMES_IMAGEN = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
type MimeImagen = (typeof MIMES_IMAGEN)[number]

const PROMPT = `Analizá este comprobante de un proveedor argentino y devolvé ÚNICAMENTE un JSON válido, sin markdown ni texto adicional:
{
  "tipo": "factura | proforma | nota_credito | otro",
  "numero": "punto de venta y número separados por guion, sin la letra del comprobante, ej. 0003-00012345, o null",
  "cuit_emisor": "CUIT del emisor, o null",
  "fecha_documento": "fecha de emisión en formato YYYY-MM-DD, o null",
  "total": <importe total a pagar, como número, o null>,
  "moneda": "ARS | USD",
  "confianza": <número entre 0 y 1>
}
Reglas:
- Es "proforma" si no tiene CAE o si dice proforma, presupuesto o pedido.
- No extraigas vencimiento ni condición de pago.
- Si el archivo trae más de un comprobante, poné tipo "otro".
- Si no podés leer un campo, poné null.`

const TODO_NULL: Lectura = {
  tipo: null, numero: null, cuit_emisor: null, fecha_documento: null,
  total: null, moneda: null, confianza: null,
}

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

// Sanea campo por campo: la salida del modelo no es confiable.
export function parsearLectura(textoCrudo: string): Lectura {
  const limpio = textoCrudo.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim()
  let obj: unknown
  try {
    obj = JSON.parse(limpio)
  } catch {
    return { ...TODO_NULL }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ...TODO_NULL }
  const o = obj as Record<string, unknown>

  const tipoTxt = texto(o.tipo)
  const tipo: TipoComprobante | null = tipoTxt
    ? (TIPOS as string[]).includes(tipoTxt) ? (tipoTxt as TipoComprobante) : 'otro'
    : null
  const total = typeof o.total === 'number' && Number.isFinite(o.total) && o.total >= 0 ? o.total : null
  const fecha = texto(o.fecha_documento)
  const moneda = texto(o.moneda)
  const confianza =
    typeof o.confianza === 'number' && Number.isFinite(o.confianza) && o.confianza >= 0 && o.confianza <= 1
      ? o.confianza
      : null

  return {
    tipo,
    numero: texto(o.numero),
    cuit_emisor: texto(o.cuit_emisor),
    fecha_documento: fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : null,
    total,
    moneda: moneda ? moneda.toUpperCase() : null,
    confianza,
  }
}

export async function leerComprobante(archivo: { bytes: Buffer; mimeType: string }): Promise<Lectura> {
  const { bytes, mimeType } = archivo
  const esPdf = mimeType === 'application/pdf'
  if (!esPdf && !(MIMES_IMAGEN as readonly string[]).includes(mimeType)) {
    throw new Error(`Tipo de archivo no soportado para la lectura: ${mimeType || 'desconocido'}`)
  }
  const data = bytes.toString('base64')
  const bloque = esPdf
    ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
    : { type: 'image' as const, source: { type: 'base64' as const, media_type: mimeType as MimeImagen, data } }

  // El cliente se crea acá para que importar el módulo sin API key no falle.
  // Sin reintentos y 40 s: la lectura corre dentro de la subida (maxDuration 60)
  // y tiene que fallar dentro del try de procesar, no por el corte de Vercel.
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 40_000, maxRetries: 0 })
  const response = await client.messages.create({
    model: MODELO_LECTURA,
    max_tokens: 500,
    messages: [{ role: 'user', content: [bloque, { type: 'text', text: PROMPT }] }],
  })
  const bloqueTexto = response.content.find((b) => b.type === 'text')
  return parsearLectura(bloqueTexto && bloqueTexto.type === 'text' ? bloqueTexto.text : '')
}
