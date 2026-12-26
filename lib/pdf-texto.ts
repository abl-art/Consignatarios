// Texto de un PDF (para reconocer a qué pedido pertenece una etiqueta). Server only.
import { extractText, getDocumentProxy } from 'unpdf'

export const esPdf = (b: Uint8Array) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46   // %PDF

/** Devuelve '' si no es un PDF legible: quien llama lo trata como «no reconocido». */
export async function leerTextoPdf(contenido: Uint8Array): Promise<string> {
  if (!esPdf(contenido)) return ''
  try {
    // unpdf se queda con el buffer: se le pasa una copia
    const pdf = await getDocumentProxy(new Uint8Array(contenido))
    const { text } = await extractText(pdf, { mergePages: true })
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}
