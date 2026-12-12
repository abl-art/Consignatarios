// Lectura de la lista del proveedor EN EL NAVEGADOR (diseño 5.1): el archivo
// no se sube al servidor; viajan solo las filas ya convertidas. Solo valores:
// no se evalúan fórmulas, macros ni HTML. Un Excel de terceros es contenido no
// confiable (xlsx 0.18.5 tiene avisos de seguridad conocidos, ver 5.1).

import { LIMITE_BYTES, LIMITE_FILAS } from '@/lib/compras-import/lectura'

export interface HojaLeida {
  nombre: string
  matriz: unknown[][]
}

export const EXTENSIONES = ['.xlsx', '.xls', '.csv']
/** Tope de filas leídas por hoja: el límite de datos más margen para encabezado y secciones */
const TOPE_FILAS = LIMITE_FILAS + 1000

function miles(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

const ERROR_FILAS = `La planilla tiene más de ${miles(LIMITE_FILAS)} filas y el máximo es ${miles(LIMITE_FILAS)}. Dividila en partes.`

export async function leerArchivo(file: File): Promise<{ hojas: HojaLeida[] } | { error: string }> {
  const nombre = file.name.toLowerCase()
  const ext = EXTENSIONES.find(e => nombre.endsWith(e))
  if (!ext) return { error: 'El archivo tiene que ser .xlsx, .xls o .csv' }
  if (file.size > LIMITE_BYTES) return { error: 'El archivo pesa más de 5 MB. Sacale hojas o filas que no hagan falta.' }
  if (file.size === 0) return { error: 'El archivo está vacío' }

  try {
    if (ext === '.csv') {
      const Papa = (await import('papaparse')).default
      const buf = await file.arrayBuffer()
      let texto = new TextDecoder('utf-8').decode(buf)
      // Muchas listas en CSV vienen en Latin-1 (Excel en castellano)
      if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(buf)
      const r = Papa.parse<string[]>(texto, { skipEmptyLines: false, preview: TOPE_FILAS })
      const matriz = r.data.map(fila => fila.map(c => (c === '' ? null : c)))
      if (matriz.length >= TOPE_FILAS) return { error: ERROR_FILAS }
      return { hojas: [{ nombre: 'CSV', matriz }] }
    }

    const XLSX = await import('xlsx')
    const wb = XLSX.read(await file.arrayBuffer(), {
      type: 'array',
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      bookVBA: false,
      sheetRows: TOPE_FILAS,
    })
    const hojas: HojaLeida[] = []
    for (const n of wb.SheetNames) {
      const ws = wb.Sheets[n]
      if (!ws) continue
      const matriz = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: true, defval: null, raw: true })
      if (matriz.length >= TOPE_FILAS) return { error: ERROR_FILAS }
      hojas.push({ nombre: n, matriz })
    }
    if (hojas.length === 0) return { error: 'El archivo no tiene hojas con datos' }
    return { hojas }
  } catch {
    return { error: 'No se pudo leer el archivo. Abrilo en Excel, guardalo de nuevo como .xlsx y volvé a probar.' }
  }
}
