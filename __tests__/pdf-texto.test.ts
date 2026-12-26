// @vitest-environment node
import { describe, expect, it } from 'vitest'
import React from 'react'
import { Document, Page, Text, renderToBuffer } from '@react-pdf/renderer'
import { esPdf, leerTextoPdf } from '@/lib/pdf-texto'
import { trackingsEnTexto } from '@/lib/despacho-genesio'

const pdfCon = (lineas: string[]) => renderToBuffer(
  React.createElement(Document, null, React.createElement(Page, { size: 'A6' }, ...lineas.map((l, i) => React.createElement(Text, { key: i }, l)))),
)

describe('leerTextoPdf', () => {
  it('saca el número de tracking escrito en la etiqueta', async () => {
    const pdf = await pdfCon(['ANDREANI', 'Nro. de envío: 360003292391730', 'Juan Pérez - CP 1425'])
    expect(esPdf(pdf)).toBe(true)
    expect(trackingsEnTexto(await leerTextoPdf(new Uint8Array(pdf)))).toContain('360003292391730')
  }, 20000)
  it('un archivo que no es PDF, o un PDF roto, da texto vacío en vez de fallar', async () => {
    expect(await leerTextoPdf(new TextEncoder().encode('hola, soy un txt'))).toBe('')
    expect(await leerTextoPdf(new TextEncoder().encode('%PDF-1.4 basura sin estructura'))).toBe('')
  })
})
