// ─── Informe diario por mail ───────────────────────────────────────────────
// Lógica pura y template HTML del mail de las 6 AM. La recolección de datos
// vive en lib/actions/informe-diario.ts; acá no hay I/O.

import { DIAS_RIESGO, DIAS_CRITICO, normalizarModelo } from '@/lib/inventario-indicadores'
import type { VintageRow } from '@/lib/actions/finanzas'
import type { FlujoDiario } from '@/lib/flujo-canal'
import { sqlCondicionClientes, CLIENT_IDS_PROPIOS, SQL_SIN_GOMARKET } from '@/lib/client-ids'

// ─── Tipos ────────────────────────────────────────────────────────────────

export interface VentasCanalDia { ordenes: number; monto: number }
export interface ModeloVendidoAyer {
  modelo: string
  unidades: number
  diasStock: number | null
  aComprarMin: number | null
  aComprarMax: number | null
}
export interface ForecastMes {
  mes: string
  realParcial: { ventas: number; monto: number } | null
  hibrido: { ventas: number } | null
  gocuotas: { ventas: number } | null
  fraccionTranscurrida: number
}
export interface VeredictoForecast {
  runRate: number
  contraHibrido: number | null
  contraGocuotas: number | null
  frase: string
}
export interface PDCelda { mes: string; cuota: number; pdHard: number; pd30: number; denHard: number; den30: number }
export interface SegurosDia { emitidas: number; siniestros: number }
export interface CajaDia { fecha: string; saldo: number }
export interface DepositoResumen {
  /** Foto viva del warehouse (misma tarjeta que /compras/envios → Warehouse) */
  enCola: number
  enColaVencidos: number
  pendientesPicking: number
  pickingAtascados: number
  /** Flujos del día del informe: pedidos que avanzaron de etapa ese día */
  dia: { ingresados: number; enviados: number; pickeados: number; expedidos: number }
  requierenAtencion: number
  demorados: { cantidad: number; peores: { ref: string; dias: number }[] }
  arrepentimientosAbiertos: number
  arrepentimientosAyer: number
  pendientesRegreso: number
}
export interface AgendaHoy {
  todos: { texto: string; fecha: string; urgente: boolean }[]
  eventos: { titulo: string; horaInicio: string; horaFin: string }[] | null
}
/** Ventas de GOmarket de un día: órdenes pagas no anuladas y sus productos (commerce_orders) */
export interface VentasGomarketDia {
  ordenes: number
  monto: number
  productos: { producto: string; unidades: number; monto: number }[]
}
export interface DatosInforme {
  fecha: string
  ayer: string
  ventas: { propia: VentasCanalDia; terceros: VentasCanalDia; modelos: ModeloVendidoAyer[] } | null
  /** Bloque propio (otra fuente que `ventas`): si falla, las ventas de GOcelular salen igual */
  gomarket: VentasGomarketDia | null
  forecast: { mes: ForecastMes; veredicto: VeredictoForecast } | null
  seguros: SegurosDia | null
  caja: CajaDia[] | null
  pd: { celdas: PDCelda[]; meses: string[]; nota: string | null } | null
  incobrabilidad: { mes: string; pct: number; monto: number }[] | null
  deposito: DepositoResumen | null
  agenda: AgendaHoy | null
}

// ─── Colores y estilos (look & feel de la app, inline para mail) ──────────

const C = {
  borde: '#e5e7eb',
  headerBg: '#f9fafb',
  headerTexto: '#4b5563',
  texto: '#111827',
  gris: '#6b7280',
  verde: '#16a34a',
  ambar: '#d97706',
  rojo: '#dc2626',
  magenta: '#db2777',
}

const FUENTE = "system-ui, Arial, sans-serif"

// ─── Funciones puras ──────────────────────────────────────────────────────

/**
 * Elige los n meses de originación más recientes donde TODAS las cuotas
 * pedidas tienen denominador > 0 (hard y 30). Si ningún mes califica
 * completo, cae a los meses con datos de la primera cuota y lo explica.
 */
export function seleccionarMesesPD(
  filas: PDCelda[],
  cuotas: number[] = [2, 3, 4],
  n: number = 3,
): { meses: string[]; nota: string | null } {
  const porMes = new Map<string, Map<number, PDCelda>>()
  for (const f of filas) {
    if (!porMes.has(f.mes)) porMes.set(f.mes, new Map())
    porMes.get(f.mes)!.set(f.cuota, f)
  }
  const meses = [...porMes.keys()].sort()

  const completos = meses.filter(m =>
    cuotas.every(c => {
      const f = porMes.get(m)!.get(c)
      return f !== undefined && f.denHard > 0 && f.den30 > 0
    })
  )
  if (completos.length > 0) {
    return { meses: completos.slice(-n), nota: null }
  }

  // Fallback: meses con datos de la primera cuota; nota con lo que falta
  const cuotaBase = cuotas[0]
  const conBase = meses.filter(m => {
    const f = porMes.get(m)!.get(cuotaBase)
    return f !== undefined && f.denHard > 0
  })
  const faltantes = cuotas.filter(c =>
    !meses.some(m => {
      const f = porMes.get(m)!.get(c)
      return f !== undefined && f.denHard > 0 && f.den30 > 0
    })
  )
  const nota = `Sin meses con la tabla completa: ${faltantes.map(c => `C${c}`).join(', ')} aún sin datos suficientes.`
  return { meses: conBase.slice(-n), nota }
}

/**
 * Cohortes maduras del vintage: la última cuota venció hace 90+ días.
 * Equivale a: nada por vencer y nada en buckets de mora <90 (toda cuota
 * impaga más joven estaría en mora 1-29/30-59/60-89). Últimos 6, ascendente.
 */
export function cohortesMaduras(rows: VintageRow[]): VintageRow[] {
  return rows
    .filter(r =>
      r.amt_por_vencer === 0 &&
      r.amt_mora_1_29 === 0 &&
      r.amt_mora_30_59 === 0 &&
      r.amt_mora_60_89 === 0
    )
    .sort((a, b) => a.origination_month.localeCompare(b.origination_month))
    .slice(-6)
}

/** Estimación simple de cierre del mes por run-rate contra ambos métodos. */
export function veredictoForecast(mes: ForecastMes): VeredictoForecast {
  const real = mes.realParcial?.ventas ?? 0
  const fraccion = mes.fraccionTranscurrida > 0 ? mes.fraccionTranscurrida : 1
  const runRate = Math.round(real / fraccion)
  const contraHibrido = mes.hibrido && mes.hibrido.ventas > 0 ? runRate / mes.hibrido.ventas : null
  const contraGocuotas = mes.gocuotas && mes.gocuotas.ventas > 0 ? runRate / mes.gocuotas.ventas : null

  const ratios = [contraHibrido, contraGocuotas].filter((r): r is number => r !== null)
  let frase: string
  if (ratios.length === 0) {
    frase = 'sin proyección congelada para este mes'
  } else {
    const peor = Math.min(...ratios)
    if (peor >= 0.97) frase = `se encamina a cumplir (est. ${runRate.toLocaleString('es-AR')} u.)`
    else if (peor >= 0.9) frase = `va justo (est. ${runRate.toLocaleString('es-AR')} u., ${Math.round(peor * 100)}% del objetivo)`
    else frase = `no llega (est. ${runRate.toLocaleString('es-AR')} u., ${Math.round(peor * 100)}% del objetivo)`
  }
  return { runRate, contraHibrido, contraGocuotas, frase }
}

/**
 * Día calendario ART de un timestamp ISO (los timestamptz de Supabase vienen
 * en UTC: un created_at de 01:15Z es el día ANTERIOR en Argentina). Las
 * fechas sin hora quedan como están.
 */
export function diaArt(iso: string): string {
  if (!iso.includes('T')) return iso.slice(0, 10)
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
}

function diaAnterior(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}

/**
 * Ejes de fecha del informe (decisión 10 del spec): `fechaParam` desplaza
 * SOLO el eje "ayer" (ventas, seguros, expedidos); los bloques vivos
 * (forecast, caja, agenda) usan SIEMPRE el hoy real de la corrida.
 */
export function fechasInforme(
  fechaParam: string | undefined,
  hoyReal: string,
): { fecha: string; ayer: string; hoy: string } {
  const base = fechaParam && /^\d{4}-\d{2}-\d{2}$/.test(fechaParam) ? fechaParam : hoyReal
  return { fecha: base, ayer: diaAnterior(base), hoy: hoyReal }
}

/**
 * Resumen del depósito espejando la tarjeta Warehouse de /compras/envios:
 * foto VIVA del snapshot (stock en cada etapa, vencidos, atascados) + los
 * flujos del día del informe (counts por período de getWarehouseReport con
 * rango [ayer, fecha) — nunca counts como foto: con rango vacío da 0 siempre).
 */
export function resumenDeposito(args: {
  snapshot: { enCola: number; enColaVencidos: number; pendientesPicking: number; pickingAtascados: number }
  dia: { ingresados: number; enviados: number; pickeados: number; expedidos: number }
  requierenAtencion: number
  demoras: { ref: string; dias: number }[]
  arrepentimientosAbiertos: number
  arrepentimientosAyer: number
  pendientesRegreso: number
}): DepositoResumen {
  const peores = [...args.demoras].sort((a, b) => b.dias - a.dias).slice(0, 5)
  return {
    enCola: args.snapshot.enCola,
    enColaVencidos: args.snapshot.enColaVencidos,
    pendientesPicking: args.snapshot.pendientesPicking,
    pickingAtascados: args.snapshot.pickingAtascados,
    dia: args.dia,
    requierenAtencion: args.requierenAtencion,
    demorados: { cantidad: args.demoras.length, peores },
    arrepentimientosAbiertos: args.arrepentimientosAbiertos,
    arrepentimientosAyer: args.arrepentimientosAyer,
    pendientesRegreso: args.pendientesRegreso,
  }
}

/** ToDos pendientes SOLO del día, urgentes primero (pedido de Emiliano 19/11). */
export function todosDelDia(
  todosRaw: Record<string, unknown>,
  hoy: string,
): { texto: string; fecha: string; urgente: boolean }[] {
  const items = todosRaw[hoy]
  if (!Array.isArray(items)) return []
  return (items as { text?: string; done?: boolean; prioridad?: string }[])
    .filter(it => it && it.done === false && it.text)
    .map(it => ({ texto: it.text!, fecha: hoy, urgente: it.prioridad === 'urgente' }))
    .sort((a, b) => Number(b.urgente) - Number(a.urgente))
}

/** Serie de caja desde hoy hasta hoy+dias inclusive. */
export function serieCaja(flujo: FlujoDiario[], hoy: string, dias: number = 7): CajaDia[] {
  const [y, m, d] = hoy.split('-').map(Number)
  const hasta = new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
  return flujo
    .filter(f => {
      const fecha = f.cash_date.slice(0, 10)
      return fecha >= hoy && fecha <= hasta
    })
    .map(f => ({ fecha: f.cash_date.slice(0, 10), saldo: f.cash_balance }))
}

// Tokens que un nombre puede omitir sin dejar de ser el mismo modelo: la
// marca ("Moto G06" de devices vs "Motorola Moto G06 64GB" de la tienda) y la
// línea Galaxy de Samsung. OJO: "redmi" NO va acá — distingue modelos
// ("Xiaomi 14" ≠ "Xiaomi Redmi 14"), igual que "fusion"/"pro"/"plus".
const TOKENS_OMITIBLES = new Set(['motorola', 'samsung', 'xiaomi', 'nubia', 'honor', 'tcl', 'zte', 'jbl', 'galaxy'])

const esCapacidad = (t: string) => /^\d+gb$/.test(t)

/**
 * Query de órdenes y monto del día por canal sobre la réplica gocuotas_orders.
 * `condFecha` es la condición de fecha ya armada por el caller (con su $n).
 * Monto con la regla de centavos del repo (total_order_amount > 5M = centavos → ÷100).
 * El universo excluye GOmarket (NULL-safe, los NULL siguen como terceros): GOmarket (client propio de GOcuotas
 * desde dic 2026) no es ninguno de los dos y, sin este filtro, caería en el
 * ELSE como "terceros" apenas la réplica sincronice su client.
 */
export function sqlVentasDiaPorCanal(condFecha: string): string {
  const propia = sqlCondicionClientes(CLIENT_IDS_PROPIOS, 'o.client_id::text')
  return `SELECT CASE WHEN ${propia} THEN 'propia' ELSE 'terceros' END AS canal,
              COUNT(*) AS ordenes,
              COALESCE(SUM(CASE WHEN o.total_order_amount > 5000000 THEN o.total_order_amount / 100.0 ELSE o.total_order_amount END), 0) AS monto
       FROM gocuotas_orders o
       WHERE o.order_discarded_at IS NULL
         AND ${SQL_SIN_GOMARKET('o.client_id::text')}
         AND ${condFecha}
       GROUP BY 1`
}

/**
 * Unifica las filas de modelos vendidos que vienen de dos fuentes con nombres
 * distintos (propia = product_name de la tienda, terceros = devices.model,
 * que suele omitir marca y capacidad). Una fila se fusiona en otra solo si
 * sus tokens son subconjunto de la otra y lo que falta es únicamente marca,
 * "galaxy" o capacidad — y hay UNA sola candidata (con dos variantes de
 * capacidad no adivina).
 */
export function unificarModelosVendidos(
  filas: { modelo: string; unidades: number }[],
): { modelo: string; unidades: number }[] {
  const conTokens = filas.map(f => ({ ...f, tokens: new Set(normalizarModelo(f.modelo).split(' ')) }))

  // destino[i] = índice de la fila en la que i se fusiona (o i mismo)
  const destino = conTokens.map((fila, i) => {
    const candidatos = conTokens
      .map((otra, j) => ({ otra, j }))
      .filter(({ otra, j }) => {
        if (j === i || otra.tokens.size <= fila.tokens.size) return false
        if (![...fila.tokens].every(t => otra.tokens.has(t))) return false
        return [...otra.tokens].every(t => fila.tokens.has(t) || esCapacidad(t) || TOKENS_OMITIBLES.has(t))
      })
    return candidatos.length === 1 ? candidatos[0].j : i
  })

  const resolver = (i: number): number => (destino[i] === i ? i : resolver(destino[i]))
  const porDestino = new Map<number, { modelo: string; unidades: number }>()
  conTokens.forEach((fila, i) => {
    const d = resolver(i)
    const prev = porDestino.get(d)
    if (prev) prev.unidades += fila.unidades
    else porDestino.set(d, { modelo: conTokens[d].modelo, unidades: fila.unidades })
  })
  return [...porDestino.values()]
}

// ─── Helpers de formato ───────────────────────────────────────────────────

/** Todo texto que venga de datos (modelos, ToDos, eventos de calendar) se escapa. */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function moneda(n: number): string {
  return '$' + Math.round(n).toLocaleString('es-AR')
}

function fechaCorta(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

function colorDiasStock(dias: number | null): string {
  if (dias === null) return C.gris
  if (dias <= DIAS_CRITICO) return C.rojo
  if (dias < DIAS_RIESGO) return C.ambar
  return C.verde
}

function rangoAComprar(min: number | null, max: number | null): string {
  if (min === null || max === null) return '—'
  const [a, b] = [Math.ceil(min), Math.ceil(max)]
  if (a === b) return `${a.toLocaleString('es-AR')} u.`
  return `${a.toLocaleString('es-AR')}–${b.toLocaleString('es-AR')} u.`
}

// ─── Template HTML ────────────────────────────────────────────────────────

function tarjeta(titulo: string, contenido: string): string {
  return `
  <div style="background:#ffffff;border:1px solid ${C.borde};border-radius:12px;padding:16px;margin-bottom:16px;">
    <p style="margin:0 0 10px;font-size:14px;font-weight:700;color:${C.texto};">${titulo}</p>
    ${contenido}
  </div>`
}

function fallback(texto: string): string {
  return `<p style="margin:0;font-size:12px;color:${C.gris};font-style:italic;">${texto}</p>`
}

function tabla(headers: string[], filas: string[][], align: ('left' | 'right' | 'center')[] = []): string {
  const th = headers
    .map((h, i) => `<th style="text-align:${align[i] ?? 'left'};padding:6px 8px;font-size:11px;color:${C.headerTexto};background:${C.headerBg};border-bottom:1px solid ${C.borde};">${h}</th>`)
    .join('')
  const trs = filas
    .map(f => `<tr>${f.map((c, i) => `<td style="text-align:${align[i] ?? 'left'};padding:5px 8px;font-size:12px;color:${C.texto};border-bottom:1px solid #f3f4f6;">${c}</td>`).join('')}</tr>`)
    .join('')
  return `<table style="width:100%;border-collapse:collapse;font-family:${FUENTE};">\n<tr>${th}</tr>\n${trs}\n</table>`
}

function bloqueVentas(d: DatosInforme): string {
  if (!d.ventas) return tarjeta(`Ventas de ayer (${fechaCorta(d.ayer)})`, fallback('No disponible — ver Dashboard360.'))
  const v = d.ventas
  const resumen = `
  <p style="margin:0 0 8px;font-size:13px;color:${C.texto};">
    Propia: <strong>${v.propia.ordenes} órdenes</strong> · ${moneda(v.propia.monto)}
    &nbsp;&nbsp;|&nbsp;&nbsp;
    Terceros: <strong>${v.terceros.ordenes} órdenes</strong> · ${moneda(v.terceros.monto)}
  </p>`
  const filas = v.modelos.map(m => [
    esc(m.modelo),
    String(m.unidades),
    m.diasStock === null
      ? `<span style="color:${C.gris};">—</span>`
      : `<span style="color:${colorDiasStock(m.diasStock)};font-weight:600;">${m.diasStock} d</span>`,
    rangoAComprar(m.aComprarMin, m.aComprarMax),
  ])
  const cuerpo = v.modelos.length === 0
    ? fallback('Sin modelos vendidos ayer.')
    : tabla(['Modelo', 'Vendidos', 'Días de stock', 'A comprar (resto del mes)'], filas, ['left', 'right', 'right', 'right'])
  return tarjeta(`Ventas de ayer (${fechaCorta(d.ayer)})`, resumen + cuerpo)
}

function bloqueGomarket(d: DatosInforme): string {
  const titulo = `Ventas GOmarket de ayer (${fechaCorta(d.ayer)})`
  if (!d.gomarket) return tarjeta(titulo, fallback('No disponible — ver Dashboard360.'))
  const g = d.gomarket
  const unidades = g.productos.reduce((s, p) => s + p.unidades, 0)
  const resumen = `
  <p style="margin:0 0 8px;font-size:13px;color:${C.texto};">
    <strong>${g.ordenes} ${g.ordenes === 1 ? 'orden' : 'órdenes'}</strong> · ${moneda(g.monto)}${unidades > 0 ? ` · ${unidades} ${unidades === 1 ? 'unidad' : 'unidades'}` : ''}
  </p>`
  const cuerpo = g.productos.length === 0
    ? fallback(g.ordenes === 0 ? 'Sin ventas de GOmarket ayer.' : 'Sin detalle de productos.')
    : tabla(['Producto', 'Vendidos', 'Monto'], g.productos.map(p => [esc(p.producto), String(p.unidades), moneda(p.monto)]), ['left', 'right', 'right'])
  return tarjeta(titulo, resumen + cuerpo)
}

function bloqueForecast(d: DatosInforme): string {
  if (!d.forecast) return tarjeta('Forecast de ventas', fallback('No disponible — ver /canales/proyeccion.'))
  const { mes, veredicto } = d.forecast
  const real = mes.realParcial?.ventas ?? 0
  const pctMes = Math.round(mes.fraccionTranscurrida * 100)
  const filas: string[][] = []
  for (const [nombre, proy] of [['Híbrido', mes.hibrido], ['GOcuotas', mes.gocuotas]] as const) {
    if (!proy) continue
    const esperado = proy.ventas * mes.fraccionTranscurrida
    const dif = esperado > 0 ? (real / esperado - 1) * 100 : 0
    const color = dif >= 0 ? C.verde : C.rojo
    filas.push([
      nombre,
      proy.ventas.toLocaleString('es-AR'),
      Math.round(esperado).toLocaleString('es-AR'),
      real.toLocaleString('es-AR'),
      `<span style="color:${color};font-weight:600;">${dif >= 0 ? '+' : ''}${dif.toFixed(1)}%</span>`,
    ])
  }
  const cuerpo = filas.length === 0
    ? fallback('Sin proyección congelada para este mes.')
    : tabla(['Método', 'Proy. mes', `Esperado al día (${pctMes}%)`, 'Real', 'Dif'], filas, ['left', 'right', 'right', 'right', 'right'])
  const estim = `<p style="margin:8px 0 0;font-size:12px;color:${C.texto};">Estimación de cierre: <strong>${veredicto.frase}</strong></p>`
  return tarjeta(`Forecast de ventas — ${mes.mes}`, cuerpo + estim)
}

function bloqueSeguros(d: DatosInforme): string {
  if (!d.seguros) return tarjeta('Seguros', fallback('No disponible — ver /seguros.'))
  return tarjeta('Seguros', `
  <p style="margin:0;font-size:13px;color:${C.texto};">
    Pólizas emitidas ayer: <strong>${d.seguros.emitidas}</strong>
    &nbsp;&nbsp;|&nbsp;&nbsp;
    Siniestros denunciados ayer: <strong style="color:${d.seguros.siniestros > 0 ? C.ambar : C.texto};">${d.seguros.siniestros}</strong>
  </p>`)
}

function bloqueCaja(d: DatosInforme): string {
  if (!d.caja || d.caja.length === 0) {
    return tarjeta('Caja — próximos 7 días', fallback('No disponible — ventana de backup de GOcuotas, ver /finanzas más tarde.'))
  }
  const minSaldo = Math.min(...d.caja.map(c => c.saldo))
  const filas = d.caja.map(c => {
    const esMin = c.saldo === minSaldo
    const color = c.saldo < 0 ? C.rojo : C.texto
    const valor = `<span style="color:${color};">${moneda(c.saldo)}</span>`
    return [fechaCorta(c.fecha), esMin ? `<strong>${valor} ◀ mínimo</strong>` : valor]
  })
  return tarjeta('Caja — próximos 7 días', tabla(['Día', 'Saldo proyectado'], filas, ['left', 'right']))
}

function bloquePD(d: DatosInforme): string {
  if (!d.pd) return tarjeta('Payment Defaults — cuotas 2, 3 y 4', fallback('No disponible — ver Finanzas → Payment Defaults.'))
  const { celdas, meses, nota } = d.pd
  const porKey = new Map(celdas.map(c => [`${c.mes}|${c.cuota}`, c]))
  const filas: string[][] = []
  for (const cuota of [2, 3, 4]) {
    const fila = [`<strong>C${cuota}</strong>`]
    for (const mes of meses) {
      const c = porKey.get(`${mes}|${cuota}`)
      // Sin denominador no hay dato: "—" en vez de un 0% engañoso
      const lado = (v: number, den: number) => (den > 0 ? `${v.toFixed(1)}%` : '—')
      fila.push(c ? `${lado(c.pdHard, c.denHard)} / ${lado(c.pd30, c.den30)}` : '—')
    }
    filas.push(fila)
  }
  const cuerpo = tabla(['Cuota', ...meses.map(fmtMes)], filas, ['left', ...meses.map(() => 'right' as const)])
  const leyenda = `<p style="margin:6px 0 0;font-size:11px;color:${C.gris};">PD Hard / PD30, por mes de venta. Canal total.</p>`
  const notaHtml = nota ? `<p style="margin:6px 0 0;font-size:11px;color:${C.ambar};">${nota}</p>` : ''
  return tarjeta('Payment Defaults — cuotas 2, 3 y 4', cuerpo + leyenda + notaHtml)
}

const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
function fmtMes(mes: string): string {
  const [y, m] = mes.split('-')
  return `${MESES_CORTOS[Number(m) - 1] ?? m}-${y.slice(-2)}`
}

function bloqueIncobrabilidad(d: DatosInforme): string {
  if (!d.incobrabilidad) return tarjeta('Incobrabilidad — cohortes cerradas', fallback('No disponible — ver Finanzas → Vintage.'))
  if (d.incobrabilidad.length === 0) return tarjeta('Incobrabilidad — cohortes cerradas', fallback('Todavía no hay cohortes maduras (90+ días desde la última cuota).'))
  const filas = d.incobrabilidad.map(i => [
    fmtMes(i.mes),
    `<span style="color:${i.pct >= 8 ? C.rojo : i.pct >= 5 ? C.ambar : C.verde};font-weight:600;">${i.pct.toFixed(2)}%</span>`,
    moneda(i.monto),
  ])
  return tarjeta(
    'Incobrabilidad — cohortes cerradas (90+ días de la última cuota)',
    tabla(['Mes de venta', 'Incobrable 90+', 'Monto'], filas, ['left', 'right', 'right'])
  )
}

function bloqueDeposito(d: DatosInforme): string {
  if (!d.deposito) return tarjeta('Depósito', fallback('No disponible — ver /compras/envios.'))
  const dep = d.deposito
  // Tres columnas como la tarjeta Warehouse: foto viva arriba, el día abajo
  const col = (titulo: string, numero: number, detalle: string, alerta: string) => `
    <td style="width:33%;vertical-align:top;padding:8px 10px;border:1px solid ${C.borde};border-radius:8px;">
      <p style="margin:0;font-size:24px;font-weight:700;color:${C.texto};">${numero}</p>
      <p style="margin:2px 0 4px;font-size:12px;font-weight:600;color:${C.headerTexto};">${titulo}</p>
      <p style="margin:0;font-size:11px;color:${C.gris};">${detalle}</p>
      ${alerta ? `<p style="margin:4px 0 0;font-size:11px;color:${C.rojo};font-weight:600;">${alerta}</p>` : ''}
    </td>`
  const dia = fechaCorta(d.ayer)
  const columnas = `
  <table style="width:100%;border-collapse:separate;border-spacing:6px 0;margin:0 0 8px;"><tr>
    ${col('En cola', dep.enCola, `${dia}: +${dep.dia.ingresados} ingresados · −${dep.dia.enviados} enviados`,
      dep.enColaVencidos > 0 ? `⚠ ${dep.enColaVencidos} vencido${dep.enColaVencidos !== 1 ? 's' : ''} de hora límite` : '')}
    ${col('Enviados — pendientes de Picking', dep.pendientesPicking, `${dia}: +${dep.dia.enviados} enviados · −${dep.dia.pickeados} pickeados`, '')}
    ${col(`Pickeados el ${dia}`, dep.dia.pickeados, `Expedidos el ${dia}: ${dep.dia.expedidos}`,
      dep.pickingAtascados > 0 ? `⚠ ${dep.pickingAtascados} atascado${dep.pickingAtascados !== 1 ? 's' : ''} sin expedir +1h` : '')}
  </tr></table>`
  const resumen = `
  <p style="margin:0 0 8px;font-size:13px;color:${C.texto};">
    <span style="color:${dep.requierenAtencion > 0 ? C.rojo : C.texto};">Requieren atención: <strong>${dep.requierenAtencion}</strong></span>
    &nbsp;|&nbsp; Arrepentimientos abiertos: <strong>${dep.arrepentimientosAbiertos}</strong> (${dep.arrepentimientosAyer} entraron ayer)
    &nbsp;|&nbsp; Pendientes de regreso: <strong>${dep.pendientesRegreso}</strong>
  </p>`
  let demorados = `<p style="margin:0;font-size:12px;color:${dep.demorados.cantidad > 0 ? C.ambar : C.verde};">Demorados: <strong>${dep.demorados.cantidad}</strong></p>`
  if (dep.demorados.peores.length > 0) {
    demorados += tabla(
      ['Pedido/Envío', 'Días'],
      dep.demorados.peores.map(p => [esc(p.ref), `<span style="color:${C.rojo};font-weight:600;">${p.dias}</span>`]),
      ['left', 'right']
    )
  }
  return tarjeta(`Depósito — Warehouse Andreani (${fechaCorta(d.ayer)})`, columnas + resumen + demorados)
}

function bloqueAgenda(d: DatosInforme): string {
  if (!d.agenda) return tarjeta('Agenda de hoy', fallback('No disponible.'))
  const a = d.agenda
  let cuerpo = ''
  if (a.todos.length === 0) {
    cuerpo += fallback('Sin ToDos pendientes.')
  } else {
    cuerpo += tabla(
      ['ToDo', 'Fecha'],
      a.todos.map(t => [
        t.urgente ? `<strong style="color:${C.rojo};">${esc(t.texto)}</strong>` : esc(t.texto),
        fechaCorta(t.fecha),
      ]),
      ['left', 'right']
    )
  }
  if (a.eventos === null) {
    cuerpo += `<p style="margin:8px 0 0;font-size:11px;color:${C.gris};font-style:italic;">calendario no conectado</p>`
  } else if (a.eventos.length === 0) {
    cuerpo += `<p style="margin:8px 0 0;font-size:12px;color:${C.gris};">Sin eventos en el calendario hoy.</p>`
  } else {
    cuerpo += `<p style="margin:10px 0 4px;font-size:12px;font-weight:600;color:${C.texto};">Calendario</p>`
    cuerpo += tabla(
      ['Evento', 'Horario'],
      a.eventos.map(e => [esc(e.titulo), `${esc(e.horaInicio)}–${esc(e.horaFin)}`]),
      ['left', 'right']
    )
  }
  return tarjeta('Agenda de hoy', cuerpo)
}

/** Arma el mail completo. Cualquier bloque null sale con su nota de fallback. */
export function armarInformeDiario(datos: DatosInforme): { html: string; texto: string } {
  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f9fafb;font-family:${FUENTE};">
<div style="width:100%;box-sizing:border-box;padding:16px;">
  <div style="background:${C.magenta};border-radius:12px;padding:14px 18px;margin-bottom:16px;">
    <p style="margin:0;font-size:16px;font-weight:700;color:#ffffff;">GOcelular360 — Informe diario</p>
    <p style="margin:2px 0 0;font-size:12px;color:#fbcfe8;">${datos.fecha}</p>
  </div>
  ${bloqueVentas(datos)}
  ${bloqueGomarket(datos)}
  ${bloqueForecast(datos)}
  ${bloqueSeguros(datos)}
  ${bloqueCaja(datos)}
  ${bloquePD(datos)}
  ${bloqueIncobrabilidad(datos)}
  ${bloqueDeposito(datos)}
  ${bloqueAgenda(datos)}
  <p style="margin:8px 0 0;font-size:11px;color:${C.gris};text-align:center;">
    <a href="https://goabl.app" style="color:${C.magenta};">goabl.app</a>
  </p>
</div>
</body></html>`

  const lineas: string[] = [`GOcelular360 — Informe diario ${datos.fecha}`]
  if (datos.ventas) {
    lineas.push(`Ventas ayer: propia ${datos.ventas.propia.ordenes} (${moneda(datos.ventas.propia.monto)}), terceros ${datos.ventas.terceros.ordenes} (${moneda(datos.ventas.terceros.monto)})`)
  }
  if (datos.gomarket) lineas.push(`GOmarket ayer: ${datos.gomarket.ordenes} (${moneda(datos.gomarket.monto)})`)
  if (datos.forecast) lineas.push(`Forecast: ${datos.forecast.veredicto.frase}`)
  if (datos.seguros) lineas.push(`Seguros: ${datos.seguros.emitidas} pólizas, ${datos.seguros.siniestros} siniestros`)
  if (datos.caja && datos.caja.length > 0) lineas.push(`Caja mínima 7d: ${moneda(Math.min(...datos.caja.map(c => c.saldo)))}`)
  lineas.push('Ver el detalle en el mail con formato o en goabl.app')

  return { html, texto: lineas.join('\n') }
}
