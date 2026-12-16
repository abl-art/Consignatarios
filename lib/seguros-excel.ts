// Excel del broker (19 columnas): lo comparten la descarga y el mail mensual.
import * as XLSX from 'xlsx'
import { COLUMNAS_BROKER } from '@/lib/seguros-informes'

export function excelBroker(filas: (string | number | null)[][]): Uint8Array<ArrayBuffer> {
  const hoja = XLSX.utils.aoa_to_sheet([COLUMNAS_BROKER, ...filas])
  const libro = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(libro, hoja, 'Seguros')
  return new Uint8Array(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) as Uint8Array)
}
