// Textos de los mails al broker (Blister Assist). Lógica pura, sin I/O.

// Con centavos: es el valor asegurado exacto, no el redondeado de la pantalla.
const moneda = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 })

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** '2026-12' → 'diciembre 2026'. */
export function mesEnPalabras(mes: string): string {
  const [anio, m] = mes.split('-')
  return `${MESES[Number(m) - 1]} ${anio}`
}

export function armarMailPlanilla(mes: string): { asunto: string; texto: string; adjunto: string } {
  const periodo = mesEnPalabras(mes)
  return {
    asunto: `GOcuotas: planilla de seguros por robo, ${periodo}`,
    texto: [
      'Hola, ¿cómo estás?',
      '',
      `Te adjunto la planilla de seguros por robo al cierre de ${periodo}, para que puedan emitir la factura del mes.`,
      '',
      'Cualquier consulta, respondé a todos en este mail.',
      '',
      'Saludos,',
      'GOcuotas',
    ].join('\n'),
    adjunto: `seguros-robo-cierre-${mes}.xlsx`,
  }
}

export type DatosSiniestroBroker = {
  numero: number | null
  articulo: string
  imei: string
  sumaAsegurada: number | null
  bajaImeiGestion: string | null
  archivoPath: string
}

/** Datos obligatorios que faltan; vacío = se puede mandar. */
export function faltantesSiniestro(s: DatosSiniestroBroker): string[] {
  return [
    ...(s.sumaAsegurada === null ? ['valor asegurado'] : []),
    ...(s.imei.trim() ? [] : ['IMEI']),
    ...(s.bajaImeiGestion?.trim() ? [] : ['número de baja del IMEI']),
    ...(s.archivoPath ? [] : ['denuncia policial']),
  ]
}

export function armarMailSiniestro(s: DatosSiniestroBroker): { asunto: string; texto: string; adjunto: string } {
  const certificado = s.numero ?? 'sin número'
  const extension = s.archivoPath.split('.').pop()?.toLowerCase() ?? 'pdf'
  return {
    asunto: `GOcuotas: siniestro por robo, certificado N° ${certificado}`,
    texto: [
      'Hola, ¿cómo estás?',
      '',
      'Te paso los datos de un siniestro por robo. Va adjunta la denuncia policial.',
      '',
      `Certificado: N° ${certificado}`,
      `Equipo: ${s.articulo}`,
      `IMEI: ${s.imei}`,
      `Valor asegurado: ${moneda.format(s.sumaAsegurada ?? 0)}`,
      `Número de baja del IMEI (ENACOM): ${s.bajaImeiGestion}`,
      '',
      'Cualquier consulta, respondé a todos en este mail.',
      '',
      'Saludos,',
      'GOcuotas',
    ].join('\n'),
    adjunto: `denuncia-policial-certificado-${s.numero ?? 'sin-numero'}.${extension}`,
  }
}
