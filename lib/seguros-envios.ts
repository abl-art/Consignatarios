// Envíos al broker (Blister Assist): planilla mensual y siniestros resueltos.
// SIN 'use server' a propósito: son helpers internos. Las actions que los
// exponen a la pantalla (lib/actions/seguros.ts) validan el permiso antes.
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarMail } from '@/lib/mailer'
import { excelBroker } from '@/lib/seguros-excel'
import { armarMailPlanilla, armarMailSiniestro, faltantesSiniestro, type DatosSiniestroBroker } from '@/lib/seguros-broker-mail'

const PARA_PLANILLA = () => process.env.SEGUROS_PLANILLA_PARA ?? 'shauni.gysin@blisterassist.com'
const PARA_SINIESTROS = () => process.env.SEGUROS_SINIESTROS_PARA ?? 'aldana.torres@blisterassist.com'
const COPIA = () => process.env.SEGUROS_MAIL_COPIA ?? 'emiliano.canova@gocuotas.com'

export type ResultadoEnvio = { ok: true } | { ok: false; error: string }
type Mail = Parameters<typeof enviarMail>[0]

/**
 * Reserva la marca de envío, manda, y la libera si falla: dos corridas a la
 * vez no duplican el mail. `reenviar` manda aunque ya figure enviado y
 * actualiza la fecha solo si salió bien.
 */
async function enviarConMarca(
  destino: { tabla: 'seguros_cierres' | 'seguros_siniestros'; columna: 'mail_enviado_at' | 'mail_broker_at'; clave: 'mes' | 'id'; valor: string },
  mail: Mail,
  reenviar: boolean,
): Promise<ResultadoEnvio> {
  const { tabla, columna, clave, valor } = destino
  const supabase = createAdminClient()
  const marcar = (fecha: string | null) => supabase.from(tabla).update({ [columna]: fecha }).eq(clave, valor)

  if (!reenviar) {
    const { data, error } = await marcar(new Date().toISOString()).is(columna, null).select(clave)
    if (error) return { ok: false, error: error.message }
    if (!data || data.length === 0) return { ok: false, error: 'Este mail ya figura enviado.' }
  }

  const resultado = await enviarMail(mail)

  if (!resultado.ok && !reenviar) {
    const { error } = await marcar(null)
    if (error) console.error(`[seguros] no se pudo liberar la marca de envío ${tabla} ${valor}: ${error.message}`)
  }
  if (resultado.ok && reenviar) {
    const { error } = await marcar(new Date().toISOString())
    if (error) console.error(`[seguros] mail enviado pero sin marcar ${tabla} ${valor}: ${error.message}`)
  }
  return resultado
}

/** Manda al broker el Excel congelado del cierre de `mes`. */
export async function enviarPlanillaMes(mes: string, reenviar = false): Promise<ResultadoEnvio> {
  const { data, error } = await createAdminClient()
    .from('seguros_cierres')
    .select('filas_excel')
    .eq('mes', mes)
    .maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: `No hay cierre congelado para ${mes}.` }

  const mail = armarMailPlanilla(mes)
  const excel = Buffer.from(excelBroker(data.filas_excel as (string | number | null)[][]))
  return enviarConMarca(
    { tabla: 'seguros_cierres', columna: 'mail_enviado_at', clave: 'mes', valor: mes },
    {
      para: PARA_PLANILLA(),
      cc: COPIA(),
      asunto: mail.asunto,
      texto: mail.texto,
      remitente: 'GOcuotas',
      adjuntos: [{ filename: mail.adjunto, content: excel }],
    },
    reenviar,
  )
}

/** Manda al broker un siniestro resuelto positivo, con la denuncia adjunta. Nunca sale incompleto. */
export async function enviarSiniestroBroker(id: string, reenviar = false): Promise<ResultadoEnvio> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('seguros_siniestros')
    .select('estado, archivo_path, baja_imei_gestion, seguros_certificados(numero, articulo, imei, suma_asegurada)')
    .eq('id', id)
    .maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'No se encontró el siniestro.' }
  if (data.estado !== 'resuelto_positivo') return { ok: false, error: 'Solo se informan los siniestros resueltos positivos.' }

  const cert = data.seguros_certificados as unknown as {
    numero: number | null; articulo: string | null; imei: string | null; suma_asegurada: string | number | null
  } | null
  const datos: DatosSiniestroBroker = {
    numero: cert?.numero ?? null,
    articulo: cert?.articulo ?? '',
    imei: cert?.imei ?? '',
    sumaAsegurada: cert?.suma_asegurada == null ? null : Number(cert.suma_asegurada),
    bajaImeiGestion: data.baja_imei_gestion as string | null,
    archivoPath: (data.archivo_path as string | null) ?? '',
  }
  const faltan = faltantesSiniestro(datos)
  if (faltan.length > 0) return { ok: false, error: `No se envió, falta: ${faltan.join(', ')}.` }

  const { data: archivo, error: errorArchivo } = await supabase.storage.from('denuncias-robo').download(datos.archivoPath)
  if (errorArchivo || !archivo) return { ok: false, error: 'No se envió: no se pudo leer la denuncia policial.' }

  const mail = armarMailSiniestro(datos)
  return enviarConMarca(
    { tabla: 'seguros_siniestros', columna: 'mail_broker_at', clave: 'id', valor: id },
    {
      para: PARA_SINIESTROS(),
      cc: COPIA(),
      asunto: mail.asunto,
      texto: mail.texto,
      remitente: 'GOcuotas',
      adjuntos: [{ filename: mail.adjunto, content: Buffer.from(await archivo.arrayBuffer()) }],
    },
    reenviar,
  )
}
