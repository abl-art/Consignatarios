import { mediodiaArgentina, haceDiasArgentina } from '@/lib/fecha-ar'
import type { ReactNode } from 'react'
import { formatearMoneda } from '@/lib/utils'
import { fetchFlujoDeFondosPorCanal, fetchAsistencias, fetchEgresos, fetchCuotasStats, fetchEgresosStats, getProyeccionDiaria, fetchPDIndicadores, fetchDPDIndicadores, fetchVintageAnalysis, getFiltrosTerceros, gomarketSincronizado, type FlujoDiario, type CuotasStats } from '@/lib/actions/finanzas'
import { simularDeuda } from '@/lib/simular-deuda'
import { fetchPrestamos, fetchMovimientos, getDeudaConfig, fetchInteresesPagadosMes } from '@/lib/actions/deuda'
import { fetchResultadoTienda } from '@/lib/actions/resultado'
import { fetchResultadoTerceros } from '@/lib/actions/resultado-terceros'
import ResultadoTab from './ResultadoTab'
import FinanzasManual from './FinanzasManual'
import FinanzasTabs from './FinanzasTabs'
import EgresosChart from './EgresosChart'
import FlujoTab from './FlujoTab'
import IndicadoresTab from './IndicadoresTab'
import DPDTab from './DPDTab'
import VintageTab from './VintageTab'
import CosechasTab from './CosechasTab'
import { listarCosechas } from '@/lib/actions/cosechas'
import DeudaTab from './DeudaTab'
import DeudaAlerts from './DeudaAlerts'
import SimuladorTab from './SimuladorTab'
import ProductosTab from './ProductosTab'
import { fetchProductos } from '@/lib/actions/productos'
import { getDatosSimulador } from '@/lib/actions/simulador-datos'
import { CLIENT_IDS_PROPIOS, CLIENT_IDS_GOMARKET, CLIENTES_TERCEROS } from '@/lib/client-ids'
import { getComprobantesParaRevisar, getProformasConEgreso } from '@/lib/actions/comprobantes'
import type { ComprobanteVista } from '@/lib/comprobantes/tipos'
import { getUsuarioActual } from '@/lib/permisos-server'
import { tabsPermitidas, puedeOperar } from '@/lib/permisos'

export const maxDuration = 60

export default async function FinanzasPage({
  searchParams,
}: {
  searchParams: { mes?: string }
}) {
  const now = mediodiaArgentina()
  const defaultMes = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const mesSeleccionado = searchParams.mes || defaultMes

  const resultadoHasta = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const resultadoDesde = haceDiasArgentina(30)

  // Permisos: admin ve/opera todo. Restringido queda limitado a las tabs y
  // acciones que el catálogo le habilita (ver Task 2/4).
  const usuario = await getUsuarioActual()
  const TODAS_LAS_TABS = ['flujo', 'egresos', 'deuda', 'indicadores', 'dpd', 'vintage', 'cosechas', 'simulador', 'precios', 'resultado']
  const tabIdsPermitidos = usuario?.rol === 'restringido'
    ? tabsPermitidas(usuario.permisos, 'finanzas', TODAS_LAS_TABS)
    : TODAS_LAS_TABS
  const puedeVerTab = (id: string) => tabIdsPermitidos.includes(id)
  const operarSubitem = (subitem: string) =>
    usuario?.rol === 'admin' || puedeOperar(usuario?.permisos ?? {}, 'finanzas', subitem)

  // El flujo de fondos es lo ÚNICO de la página que lee la base DIRECTA de
  // GOcuotas — durante la ventana del backup diario (madrugada → ~9:00) esa
  // base rechaza conexiones y sin este catch moría la página entera. Con el
  // catch, Finanzas carga igual (PD/DPD/Vintage/Egresos salen de la réplica y
  // Supabase) y el tab Flujo avisa con un banner.
  let flujoError = false
  const FLUJO_VACIO = { total: [], propia: [], gomarket: [], terceros: [] }
  const [flujoPorCanal, asistencias, egresosRaw, cuotasStats, egresosStats, proyeccionDiaria, pdIndicadores, dpdIndicadores, vintageData, prestamos, todosMovimientos, deudaConfig, interesesMes, productosFinancieros] = await Promise.all([
    fetchFlujoDeFondosPorCanal().catch(() => {
      flujoError = true
      return FLUJO_VACIO
    }),
    fetchAsistencias(),
    fetchEgresos(),
    fetchCuotasStats(),
    fetchEgresosStats(),
    getProyeccionDiaria(),
    fetchPDIndicadores(),
    fetchDPDIndicadores(),
    fetchVintageAnalysis(),
    fetchPrestamos(),
    fetchMovimientos(),
    getDeudaConfig(),
    fetchInteresesPagadosMes(),
    fetchProductos(),
  ])

  // Variantes por canal para las píldoras de PD/DPD/Vintage. Corren después del
  // Promise.all principal para no saturar el pool; si fallan, la píldora del canal
  // muestra vacío en vez de tirar la página.
  const PD_VACIO = { byOrigination: [], byDueMonth: [], resumen: [], maxCuota: 0 }
  const DPD_VACIO = { byOrigination: [], byDueMonth: [] }
  // GOmarket solo se consulta si ya está sincronizado en la réplica (cacheado 5 min);
  // si no, las tabs muestran el aviso y las variantes de GOmarket quedan vacías.
  const gmSincronizado = await gomarketSincronizado()
  const [pdPropia, pdTerceros, dpdPropia, dpdTerceros, vintagePropia, vintageTerceros, pdGomarket, dpdGomarket, vintageGomarket] = await Promise.all([
    fetchPDIndicadores(CLIENT_IDS_PROPIOS).catch(() => PD_VACIO),
    fetchPDIndicadores(CLIENTES_TERCEROS).catch(() => PD_VACIO),
    fetchDPDIndicadores(CLIENT_IDS_PROPIOS).catch(() => DPD_VACIO),
    fetchDPDIndicadores(CLIENTES_TERCEROS).catch(() => DPD_VACIO),
    fetchVintageAnalysis(CLIENT_IDS_PROPIOS).catch(() => []),
    fetchVintageAnalysis(CLIENTES_TERCEROS).catch(() => []),
    gmSincronizado ? fetchPDIndicadores(CLIENT_IDS_GOMARKET).catch(() => PD_VACIO) : PD_VACIO,
    gmSincronizado ? fetchDPDIndicadores(CLIENT_IDS_GOMARKET).catch(() => DPD_VACIO) : DPD_VACIO,
    gmSincronizado ? fetchVintageAnalysis(CLIENT_IDS_GOMARKET).catch(() => []) : [],
  ])

  // Tarjetas de cuotas vencidas por canal (mismo criterio: después del pool
  // principal) + merchants/stores de terceros para los desplegables
  const CUOTAS_VACIO: CuotasStats = { total: 0, adelantado: 0, en_termino: 0, atrasado: 0, mora: 0, contracargos: 0, pct_adelantado: 0, pct_en_termino: 0, pct_atrasado: 0, pct_mora: 0, pct_contracargos: 0, monto_adelantado: 0, monto_en_termino: 0, monto_atrasado: 0, monto_mora: 0, monto_contracargos: 0, ppp_recupero: 0, ppp_mora: 0 }
  const [cuotasPropia, cuotasTerceros, cuotasGomarket, merchantsTerceros] = await Promise.all([
    fetchCuotasStats(CLIENT_IDS_PROPIOS).catch(() => CUOTAS_VACIO),
    fetchCuotasStats(CLIENTES_TERCEROS).catch(() => CUOTAS_VACIO),
    gmSincronizado ? fetchCuotasStats(CLIENT_IDS_GOMARKET).catch(() => CUOTAS_VACIO) : CUOTAS_VACIO,
    getFiltrosTerceros().catch(() => []),
  ])

  // Cosechas: query propia y liviana, corre sola (no entra al Promise.all
  // principal) y solo si el usuario puede ver la tab.
  const cosechas = puedeVerTab('cosechas') ? await listarCosechas() : []

  // Datos del simulador: reusa el vintage/PD por canal ya fetcheado (prefetch) y
  // corre sus queries propias después. Si falla, arranca sin precargas.
  const SIN_DATOS_CANAL = { incobrabilidad_pct: null, fpd_pct: null, mora_dias: null, ticket_promedio: null }
  let datosSimulador: Awaited<ReturnType<typeof getDatosSimulador>>
  if (!puedeVerTab('simulador')) {
    datosSimulador = { propia: { ...SIN_DATOS_CANAL }, terceros: { ...SIN_DATOS_CANAL }, modelos: [] }
  } else {
    try {
      datosSimulador = await getDatosSimulador({
        vinPropia: vintagePropia,
        vinTerceros: vintageTerceros,
        pdPropia,
        pdTerceros,
      })
    } catch {
      datosSimulador = { propia: { ...SIN_DATOS_CANAL }, terceros: { ...SIN_DATOS_CANAL }, modelos: [] }
    }
  }

  // Resultado runs after to avoid exhausting the connection pool
  const RESULTADO_VACIO = { productos: [], config: { kit_seguridad: 7000, envio_fulfillment: 15000, licencias_bloqueo: 7500, sueldos: 1250, otros: 1000, adquirencia: 0.8, incobrables: 6.5, iibb: 4, com_e_ind: 1, tna: 27, plazo_pago_proveedor: 60, tipo_cambio: 1500 }, totals: { unidades: 0, unidades_main: 0, unidades_addon: 0, ganancia: 0, ganancia_usd: 0, revenue_neto: 0, costo_total: 0, kit: 0, envio: 0, licencias_bloqueo: 0, contribucion_bruta: 0, adquirencia: 0, incobrables: 0, sueldos: 0, otros_costo: 0, intereses: 0, impuestos: 0, contribucion_neta: 0 } }
  let resultadoData: Awaited<ReturnType<typeof fetchResultadoTienda>>
  let resultadoTerceros: Awaited<ReturnType<typeof fetchResultadoTerceros>>
  if (!puedeVerTab('resultado')) {
    resultadoData = RESULTADO_VACIO
    resultadoTerceros = { merchants: [], config: { ...RESULTADO_VACIO.config, comision_terceros: 23, liquidacion_1_pct: 50, liquidacion_1_dias: 60, liquidacion_2_pct: 50, liquidacion_2_dias: 90 }, totals: { unidades: 0, order_amount_total: 0, revenue_gocuotas: 0, licencias_bloqueo: 0, sueldos: 0, adquirencia: 0, incobrables: 0, intereses: 0, impuestos: 0, contribucion_neta: 0, ganancia: 0, ganancia_usd: 0 } }
  } else {
  try {
    resultadoData = await fetchResultadoTienda(resultadoDesde, resultadoHasta)
  } catch {
    resultadoData = RESULTADO_VACIO
  }
  try {
    resultadoTerceros = await fetchResultadoTerceros(resultadoDesde, resultadoHasta)
  } catch {
    resultadoTerceros = { merchants: [], config: { ...resultadoData.config, comision_terceros: 23, liquidacion_1_pct: 50, liquidacion_1_dias: 60, liquidacion_2_pct: 50, liquidacion_2_dias: 90 }, totals: { unidades: 0, order_amount_total: 0, revenue_gocuotas: 0, licencias_bloqueo: 0, sueldos: 0, adquirencia: 0, incobrables: 0, intereses: 0, impuestos: 0, contribucion_neta: 0, ganancia: 0, ganancia_usd: 0 } }
  }
  }

  // Simular deuda sobre el flujo base. La deuda es del negocio propio: se
  // inyecta en Total y en Venta Propia; Terceros va sin deuda. Las alertas y
  // los días de estrés salen SIEMPRE de la corrida Total.
  const { flujo: allFlujo, alertas: deudaAlertas, diasEstres } = simularDeuda(flujoPorCanal.total, prestamos, deudaConfig)
  const { flujo: allFlujoPropia } = simularDeuda(flujoPorCanal.propia, prestamos, deudaConfig)

  // Filter by selected month (show selected month + 6 months forward)
  const mesStart = mesSeleccionado + '-01'
  const endDate = new Date(parseInt(mesSeleccionado.split('-')[0]), parseInt(mesSeleccionado.split('-')[1]) - 1 + 7, 0)
  const mesEnd = endDate.toISOString().slice(0, 10)
  const filtrarMes = (rows: FlujoDiario[]) => rows.filter(r => r.cash_date >= mesStart && r.cash_date <= mesEnd)
  const flujo = filtrarMes(allFlujo)
  const flujoPropia = filtrarMes(allFlujoPropia)
  const flujoGomarket = filtrarMes(flujoPorCanal.gomarket)
  const flujoTerceros = filtrarMes(flujoPorCanal.terceros)

  // Build month selector options (12 months back, 6 forward)
  const meses: string[] = []
  for (let i = -12; i <= 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1)
    meses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }

  // Operar: admin siempre; restringido según su permiso por subitem.
  const operarFlujo = operarSubitem('flujo')
  const operarEgresos = operarSubitem('egresos')
  const operarDeuda = operarSubitem('deuda')

  // Comprobantes para revisar: solo si puede operar egresos. Si la lectura
  // falla (permiso o tabla aún sin crear) la página sigue sin el aviso.
  let comprobantesParaRevisar: ComprobanteVista[] = []
  let proformasConEgreso: ComprobanteVista[] = []
  if (operarEgresos) {
    try {
      comprobantesParaRevisar = await getComprobantesParaRevisar()
    } catch {
      comprobantesParaRevisar = []
    }
    // Si fallan las proformas, la lista para revisar se sigue mostrando (sin candidatas para atar)
    try {
      proformasConEgreso = await getProformasConEgreso([...new Set(comprobantesParaRevisar.map((c) => c.pedido_id))])
    } catch {
      proformasConEgreso = []
    }
  }

  // Flujo tab content — no se construye si la tab está excluida (sus datos
  // no deben entrar al payload de un usuario restringido sin permiso).
  const flujoTab = puedeVerTab('flujo') ? (
    <div>
      {flujoError && (
        <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
          El flujo de fondos no está disponible en este momento: la base de GOcuotas está en su
          ventana de backup diario (madrugada hasta ~9:00). El resto de las pestañas funciona
          normal — recargá la página pasadas las 9:00 para ver el flujo.
        </div>
      )}
      <FlujoTab
        canales={{
          total: { flujo, stats: cuotasStats },
          propia: { flujo: flujoPropia, stats: cuotasPropia },
          gomarket: { flujo: flujoGomarket, stats: cuotasGomarket },
          terceros: { flujo: flujoTerceros, stats: cuotasTerceros },
        }}
        gomarketSincronizado={gmSincronizado}
        prestamos={prestamos}
        limiteDeuda={deudaConfig.limite}
        proyeccionDiaria={proyeccionDiaria}
        mesSeleccionado={mesSeleccionado}
        meses={meses}
        operar={operarFlujo}
        operarEgresos={operarEgresos}
        comprobantesParaRevisar={comprobantesParaRevisar}
        proformasConEgreso={proformasConEgreso}
      />

      {/* Manual entries */}
      <FinanzasManual asistencias={asistencias} egresos={egresosRaw} operar={operarFlujo} operarEgresos={operarEgresos} />
    </div>
  ) : null

  // Egresos tab content
  const egresosTab = puedeVerTab('egresos') ? (
    <div>
      {/* Breakdown by concepto */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 mb-6">
        <h3 className="text-sm font-semibold text-gray-700 mb-4">Desglose por concepto</h3>
        <div className="space-y-3">
          {egresosStats.breakdown.map((item) => (
            <div key={item.concepto} className="flex items-center gap-3">
              <span className="text-xs text-gray-600 w-24">{item.concepto}</span>
              <div className="flex-1 bg-gray-100 rounded-full h-2.5">
                <div className="bg-red-500 h-2.5 rounded-full" style={{ width: `${Math.min(item.porcentaje, 100)}%` }} />
              </div>
              <span className="text-xs font-medium text-gray-600 w-12 text-right">{item.porcentaje.toFixed(1)}%</span>
              <span className="text-xs font-bold text-red-700 w-28 text-right">{formatearMoneda(item.monto)}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Monthly chart */}
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <h3 className="text-sm font-semibold text-gray-700 mb-4">Egresos mensuales</h3>
        <EgresosChart data={egresosStats.mensual} />
      </div>
    </div>
  ) : null

  // Construir solo las tabs permitidas — para un restringido, las excluidas
  // ni siquiera instancian su JSX (quedan fuera del RSC payload).
  const todasLasTabs: { id: string; label: string; content: ReactNode }[] = [
    { id: 'flujo', label: diasEstres.length > 0 ? `Flujo de fondos (${diasEstres.length} estrés)` : 'Flujo de fondos', content: flujoTab },
    { id: 'egresos', label: 'Egresos', content: egresosTab },
    { id: 'deuda', label: 'Deuda', content: puedeVerTab('deuda') ? <DeudaTab prestamos={prestamos} movimientos={todosMovimientos} config={deudaConfig} interesesMes={interesesMes} operar={operarDeuda} /> : null },
    { id: 'indicadores', label: 'Payment Defaults', content: puedeVerTab('indicadores') ? <IndicadoresTab canales={{ total: pdIndicadores, propia: pdPropia, gomarket: pdGomarket, terceros: pdTerceros }} gomarketSincronizado={gmSincronizado} merchants={merchantsTerceros} /> : null },
    { id: 'dpd', label: 'Days Past Due', content: puedeVerTab('dpd') ? <DPDTab canales={{ total: dpdIndicadores, propia: dpdPropia, gomarket: dpdGomarket, terceros: dpdTerceros }} gomarketSincronizado={gmSincronizado} merchants={merchantsTerceros} /> : null },
    { id: 'vintage', label: 'Vintage', content: puedeVerTab('vintage') ? <VintageTab canales={{ total: vintageData, propia: vintagePropia, gomarket: vintageGomarket, terceros: vintageTerceros }} gomarketSincronizado={gmSincronizado} merchants={merchantsTerceros} /> : null },
    { id: 'cosechas', label: 'Cosechas', content: puedeVerTab('cosechas') ? <CosechasTab cosechas={cosechas} merchants={merchantsTerceros} operar={operarSubitem('cosechas')} gomarketSincronizado={gmSincronizado} /> : null },
    { id: 'simulador', label: 'Simulación', content: puedeVerTab('simulador') ? <SimuladorTab productos={productosFinancieros} datos={datosSimulador} /> : null },
    { id: 'precios', label: 'Productos', content: puedeVerTab('precios') ? <ProductosTab productos={productosFinancieros} /> : null },
    { id: 'resultado', label: 'Resultado', content: puedeVerTab('resultado') ? <ResultadoTab data={resultadoData} dataTerceros={resultadoTerceros} desde={resultadoDesde} hasta={resultadoHasta} /> : null },
  ]
  const tabs = todasLasTabs.filter((t) => puedeVerTab(t.id))

  return (
    <div className="p-4 md:p-6 max-w-full mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Finanzas</h1>
      <p className="text-sm text-gray-500 mb-6">Flujo de fondos y control de caja</p>

      {flujoError && (
        <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
          ⏳ La base de GOcuotas está en su ventana de backup diario (hasta ~9:00): el <b>Flujo de
          fondos</b> no tiene datos y las alertas de deuda no se calculan. Todo lo demás (Payment
          Defaults, DPD, Vintage, Egresos, Deuda, Resultado) está al día.
        </div>
      )}

      <DeudaAlerts alertas={deudaAlertas} />

      <FinanzasTabs tabs={tabs} />
    </div>
  )
}
