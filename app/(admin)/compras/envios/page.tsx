import Link from 'next/link'
import type { ReactNode } from 'react'
import { getFacturasEnvios } from '@/lib/actions/envios'
import { getFacturasWarehouse } from '@/lib/actions/warehouse-factura'
import { fetchAsns, fetchAlertasEnvios, fetchProductosStock, fetchDemorasEntrega, fetchConfirmacionOrdenes, fetchOrdenesPreparacion, fetchPedidosGomarket, type AsnResumen, type AlertaEnvio, type Siniestro } from '@/lib/gocelular'
import { estadisticaDemoraArrepentimiento } from '@/lib/arrepentimientos'
import { armarDemorasPreparacion } from '@/lib/demoras-preparacion'
import { normalizarModelo } from '@/lib/inventario-indicadores'
import DemorasPreparacionTable from './DemorasPreparacionTable'
import GomarketEnTab from './GomarketEnTab'
import ArrepentimientosGomarketTable from './ArrepentimientosGomarketTable'
import { getGestionesArrepGomarket } from '@/lib/actions/arrepentimientos-gomarket'
import type { GestionArrepGomarket } from '@/lib/arrepentimientos-gomarket'
import { credencialesGocuotasConfiguradas } from '@/lib/gocuotas-api'
import { getSiniestrosStock } from '@/lib/actions/siniestros-stock'
import type { SiniestroStock } from '@/lib/siniestros-stock'
import { getCortesControlStock, type CorteControlStock } from '@/lib/actions/control-stock'
import { netoPorModelo } from '@/lib/control-stock'
import { getSiniestrosCompletos } from '@/lib/actions/siniestros'
import { getRescatesCompletos, type RescateConPedro } from '@/lib/actions/rescates'
import { getArrepentimientos, type SolicitudArrepentimiento } from '@/lib/actions/arrepentimientos'
import { getDevoluciones, type FilaDevolucion } from '@/lib/actions/devoluciones'
import { getPendientesRegreso, type FilaRegreso } from '@/lib/actions/envios-regreso'
import PendienteRegresoTable from './PendienteRegresoTable'
import { separarResueltos, devolucionesGomarketPorPedido } from '@/lib/devoluciones'
import { getDemorasDescartadas } from '@/lib/actions/demoras'
import { formatearMoneda } from '@/lib/utils'
import type { DemoraEntrega } from '@/lib/demoras'
import { LABEL_ETAPA, pedidosGomarketPorTab, type PedidoGomarket } from '@/lib/envios-gomarket'
import type { FuentesBusqueda } from '@/lib/buscador-envios'
import EnviosClient from './EnviosClient'
import EnviosTabs from './EnviosTabs'
import BuscadorEnvios from './BuscadorEnvios'
import CostosResumen from './CostosResumen'
import WarehouseFacturaUpload from './WarehouseFacturaUpload'
import FacturasWarehouseTable from './FacturasWarehouseTable'
import WarehouseAndreani from './WarehouseAndreani'
import AsnTable from './AsnTable'
import { getControlesAsn, getShareAsnToken, getMailsControlAsn } from '@/lib/actions/asn-control'
import ControlStockTable from './ControlStockTable'
import AlertasTable from './AlertasTable'
import RescatesTable from './RescatesTable'
import ArrepentimientosTable from './ArrepentimientosTable'
import DemorasTable from './DemorasTable'
import DevolucionesTable from './DevolucionesTable'
import SiniestrosTable from './SiniestrosTable'
import SiniestrosStockTable from './SiniestrosStockTable'
import LocalesTable from './LocalesTable'
import HistorialLocales from './HistorialLocales'
import { getLocales, leerAvisosNoEntregar } from '@/lib/actions/despachos-locales'
import type { PedidoLocal } from '@/lib/despachos-locales'

// Margen sobre el default de 10s de Vercel: la página junta varias fuentes
// (réplica + Supabase). Desde la carga por pestaña (dic 2026) solo se fetchea
// la pestaña activa + un set liviano para badges y buscador.
export const maxDuration = 30

const TABS: { id: string; base: string }[] = [
  { id: 'carga', base: 'Carga de Factura' },
  { id: 'costos', base: 'Costos' },
  { id: 'warehouse', base: 'Warehouse Andreani' },
  { id: 'locales', base: 'Warehouses locales' },
  { id: 'control-stock', base: 'Control Stock' },
  { id: 'asn', base: 'ASN' },
  { id: 'alertas', base: 'Alertas' },
  { id: 'demoras', base: 'Demoras de entrega' },
  { id: 'demoras-preparacion', base: 'Demoras preparación' },
  { id: 'arrepentimientos', base: 'Arrepentimientos' },
  { id: 'rescates', base: 'Rescates' },
  { id: 'devoluciones', base: 'Devoluciones' },
  { id: 'pendiente-regreso', base: 'Pendiente de regreso' },
  { id: 'siniestros', base: 'Siniestros Distribución' },
  { id: 'siniestros-warehouse', base: 'Siniestros Warehouse' },
]

// Instrumentación TEMPORAL de diagnóstico (dic 2026): tiempos por fetch en los
// logs de la función. BORRAR al cerrar la investigación de la página lenta.
async function t<T>(label: string, p: Promise<T>): Promise<T> {
  const inicio = Date.now()
  try {
    return await p
  } finally {
    console.log(`[envios-timing] ${label}: ${Date.now() - inicio}ms`)
  }
}

export default async function EnviosPage({
  searchParams,
}: {
  searchParams: { tab?: string }
}) {
  const tab = TABS.some(x => x.id === searchParams.tab) ? (searchParams.tab as string) : 'carga'
  const inicioTotal = Date.now()

  // ----- Set liviano: se fetchea SIEMPRE — alimenta los contadores de las
  // pestañas y el buscador transversal. Lo pesado (Pedro por rescate, controles
  // ASN, facturas, cortes completos) se fetchea solo en su pestaña.
  const [
    alertas,
    rescates,
    siniestros,
    descartadas,
    arrepentimientos,
    siniestrosStock,
    regresos,
    devoluciones,
    prep,
    cortesControlStock,
    pedidosGomarket,
    gestionesArrepGm,
    locales,
  ]: [
    { requierenAtencion: AlertaEnvio[]; expedidosSinImei: AlertaEnvio[] },
    RescateConPedro[],
    Siniestro[],
    Set<string>,
    SolicitudArrepentimiento[],
    SiniestroStock[],
    FilaRegreso[],
    FilaDevolucion[],
    Awaited<ReturnType<typeof fetchOrdenesPreparacion>>,
    CorteControlStock[],
    PedidoGomarket[],
    Record<string, GestionArrepGomarket>,
    { pedidos: PedidoLocal[]; error: string | null },
  ] = await Promise.all([
    t('fetchAlertasEnvios', fetchAlertasEnvios().catch(() => ({ requierenAtencion: [], expedidosSinImei: [] }))),
    // El estado de Pedro por rescate (~2-3 s) solo se consulta dentro de la pestaña Rescates
    t('getRescatesCompletos', getRescatesCompletos({ conPedro: tab === 'rescates' }).catch(() => [])),
    t('getSiniestrosCompletos', getSiniestrosCompletos().catch(() => [])),
    t('getDemorasDescartadas', getDemorasDescartadas().catch(() => new Set<string>())),
    t('getArrepentimientos', getArrepentimientos().catch(() => [])),
    t('getSiniestrosStock', getSiniestrosStock().catch(() => [])),
    t('getPendientesRegreso', getPendientesRegreso().catch(() => [])),
    t('getDevoluciones', getDevoluciones().catch(() => [])),
    t('fetchOrdenesPreparacion', fetchOrdenesPreparacion().catch(() => ({ ordenes: [], disponiblesPorNombre: [] }))),
    // Fuera de la pestaña Control Stock solo hace falta el último corte (badge)
    t('getCortesControlStock', getCortesControlStock(tab === 'control-stock' ? undefined : 1).catch(() => [])),
    // Query cacheada 5 min; si falla la página queda como sin GOmarket
    t('fetchPedidosGomarket', fetchPedidosGomarket().catch(() => [])),
    // Gestión en 360 de arrepentimientos GOmarket; si falla quedan todos como sin gestionar
    t('getGestionesArrepGomarket', getGestionesArrepGomarket().catch(() => ({}))),
    // Pedidos del depósito local (query cacheada 5 min); getLocales no lanza, el catch es por las dudas
    t('getLocales', getLocales().catch(() => ({ pedidos: [], error: 'No se pudieron leer los pedidos locales de GoMarket.' }))),
  ])

  // Paquetes que Genesio ya había preparado y quedaron sin efecto: solo se muestran en Arrepentimientos
  const avisosGenesio = tab === 'arrepentimientos' ? await leerAvisosNoEntregar().catch(() => ({})) : {}

  // Demoras: excluye rescates (incluidos los cargados a mano), siniestros y
  // descartes manuales (verificados entregados en Andreani pese a traces congelados)
  const excluir = new Set(rescates.map(r => r.tracking).filter((x): x is string => Boolean(x)))
  for (const s of siniestros) if (s.tracking) excluir.add(s.tracking)
  for (const x of descartadas) excluir.add(x)
  const demoras: DemoraEntrega[] = await t('fetchDemorasEntrega', fetchDemorasEntrega(new Date(), excluir).catch(() => []))

  // Demoras de PREPARACIÓN: confirmadas hace +48h hábiles sin tracking
  // pendiente = retenida a propósito; confirmada = rescate en curso (caso 20466792)
  const arrepGestionadosPorOrden = new Set(
    arrepentimientos.filter(a => (a.estado === 'pendiente' || a.estado === 'confirmada') && a.orderNumber).map(a => String(a.orderNumber)),
  )
  const disponiblePorClave = new Map(prep.disponiblesPorNombre.map(d => [normalizarModelo(d.nombre), d.disponibles]))
  const demorasPreparacion = armarDemorasPreparacion(
    prep.ordenes.map(o => ({
      orderNumber: o.orderNumber,
      cliente: o.cliente,
      dni: o.dni,
      producto: o.producto,
      confirmadaAt: o.confirmadaAt,
      tracking: o.tracking,
      whPedido: o.whEstado ? { estado: o.whEstado, error: o.whEstado === 'requires_attention' ? o.whRazon : null } : null,
      stockDisponible: disponiblePorClave.get(normalizarModelo(o.producto)) ?? null,
      arrepPendiente: arrepGestionadosPorOrden.has(o.orderNumber),
      imeiAsignado: o.imeiAsignado,
      gocuotasOrderId: o.gocuotasOrderId,
      gocuotasStatus: o.gocuotasStatus,
      trustonicStatus: o.trustonicStatus,
      trustonicUpdatedAt: o.trustonicUpdatedAt,
    })),
    new Date().toISOString(),
  )

  // GOmarket por pestaña (bloque aditivo debajo de las tablas de GOcelular)
  // Arrepentimientos de GOmarket con la devolución ya pedida: no cuentan como «sin gestionar»
  const devolucionesGm = devolucionesGomarketPorPedido(devoluciones)
  const gm = pedidosGomarketPorTab(pedidosGomarket, descartadas, new Set([...Object.keys(gestionesArrepGm), ...Object.keys(devolucionesGm)]))

  // ----- Contadores de pestañas (badges)
  const arrepPendientes = arrepentimientos.filter(a => a.estado === 'pendiente').length
  const regresosPendientes = regresos.filter(r => r.recibidoAt === null && !r.regresoAuto).length
  // Pendientes de gestión = las que nadie cerró a mano con el botón Resolver
  // (badge de la pestaña) — ninguna devolución se archiva sola por su estado de Andreani.
  const devolucionesPendientes = separarResueltos(devoluciones).pendientes.length
  const totalAlertas = alertas.requierenAtencion.length + alertas.expedidosSinImei.length + gm.pendientes.alertas
  const siniestrosWhAbiertos = siniestrosStock.filter(s => s.estado === 'abierto').length
  const siniestrosPendientes = siniestros.filter(s => !s.resueltoAt).length
  // Ningún rescate se archiva solo: el badge cuenta los sin resolver a mano
  const rescatesActivos = rescates.filter(r => !r.resueltoAt).length
  const modelosConDif = cortesControlStock[0]
    ? netoPorModelo(cortesControlStock[0].filas, cortesControlStock[0].enCola).filter(m => m.dif !== 0).length
    : 0
  const badges: Record<string, number> = {
    // Lo que Yami tiene que etiquetar hoy (sin tracking y ya liberado)
    locales: locales.pedidos.filter(p => p.estado === 'a_preparar').length,
    'control-stock': modelosConDif,
    alertas: totalAlertas,
    demoras: demoras.length + gm.pendientes.demoras,
    'demoras-preparacion': demorasPreparacion.length + gm.pendientes.demorasPreparacion,
    arrepentimientos: arrepPendientes + gm.pendientes.arrepentimientos,
    rescates: rescatesActivos,
    devoluciones: devolucionesPendientes,
    'pendiente-regreso': regresosPendientes,
    siniestros: siniestrosPendientes,
    'siniestros-warehouse': siniestrosWhAbiertos,
  }
  const tabs = TABS.map(x => ({ id: x.id, label: badges[x.id] ? `${x.base} (${badges[x.id]})` : x.base }))

  // Índice liviano para el buscador transversal: solo los campos que usa,
  // armado con los datos ya fetcheados (sin queries extra)
  const fuentesBusqueda: FuentesBusqueda = {
    alertas: [...alertas.requierenAtencion, ...alertas.expedidosSinImei].map(a => ({
      orderNumber: a.orderNumber, cliente: a.cliente, dni: a.dni, tracking: a.tracking,
      producto: a.producto, razon: a.razon, diasPendiente: a.diasPendiente,
    })),
    demoras: demoras.map(d => ({
      orderNumber: d.orderNumber, cliente: d.cliente, dni: d.dni, tracking: d.tracking,
      producto: d.producto, metodo: d.metodo, diasDemora: d.diasDemora,
    })),
    arrepentimientos: arrepentimientos.map(s => ({
      id: s.id, nombre: s.nombre, dni: s.dni, orderNumber: s.orderNumber, tracking: s.tracking,
      producto: s.producto, estado: s.estado, fulfillment: s.fulfillment,
      gocuotasOrderId: s.gocuotasOrderId, gocuotasStatus: s.gocuotasStatus,
    })),
    rescates: rescates.map(r => ({
      orderNumber: r.orderNumber, cliente: r.cliente, dni: r.dni, tracking: r.tracking,
      producto: r.producto, estado: r.estado, motivo: r.motivo,
    })),
    siniestros: siniestros.map(s => ({
      orderNumber: s.orderNumber, cliente: s.cliente, dni: s.dni, tracking: s.tracking,
      producto: s.producto, notaCredito: s.notaCredito, dias: s.dias,
    })),
    siniestrosWh: siniestrosStock.map(w => ({
      id: w.id, producto: w.producto, imei: w.imei, tipo: w.tipo, estado: w.estado, notaCredito: w.notaCredito,
    })),
    regresos: regresos.map(r => ({
      orderNumber: r.orderNumber, cliente: r.cliente, dni: r.dni, tracking: r.tracking,
      producto: r.producto, imei: r.imei, recibido: r.recibidoAt !== null || r.regresoAuto,
    })),
    pedidosGomarket: pedidosGomarket.map(g => ({
      orderNumber: g.orderNumber, cliente: g.cliente, dni: g.dni, tracking: g.tracking,
      productos: g.productos, etapa: LABEL_ETAPA[g.etapa],
    })),
  }

  // ----- Contenido de la pestaña ACTIVA (lo único que se fetchea/renderiza pesado)
  let contenido: ReactNode = null
  switch (tab) {
    case 'carga': {
      const [facturas, facturasWarehouse] = await Promise.all([
        t('getFacturasEnvios', getFacturasEnvios().catch(() => [])),
        t('getFacturasWarehouse', getFacturasWarehouse().catch(() => [])),
      ])
      contenido = (
        <div>
          <EnviosClient />
          {facturas.length > 0 && (
            <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="text-left px-6 py-3 font-medium text-gray-600">Nro. Legal</th>
                    <th className="text-left px-6 py-3 font-medium text-gray-600">Fecha</th>
                    <th className="text-left px-6 py-3 font-medium text-gray-600">Período</th>
                    <th className="text-right px-6 py-3 font-medium text-gray-600">Envíos</th>
                    <th className="text-right px-6 py-3 font-medium text-gray-600">Total facturado</th>
                    <th className="text-right px-6 py-3 font-medium text-gray-600">Conciliados</th>
                    <th className="text-right px-6 py-3 font-medium text-gray-600">Sobrantes</th>
                    <th className="text-right px-6 py-3 font-medium text-gray-600">Monto sobrante</th>
                    <th className="px-6 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {facturas.map((f) => {
                    const tieneProblemas = f.envios_sobrantes > 0
                    return (
                      <tr key={f.id} className="hover:bg-gray-50">
                        <td className="px-6 py-3 font-medium text-gray-900">{f.nro_legal}</td>
                        <td className="px-6 py-3 text-gray-600">
                          {new Date(f.fecha_comprobante).toLocaleDateString('es-AR')}
                        </td>
                        <td className="px-6 py-3 text-gray-600">
                          {new Date(f.fecha_desde).toLocaleDateString('es-AR')} — {new Date(f.fecha_hasta).toLocaleDateString('es-AR')}
                        </td>
                        <td className="px-6 py-3 text-right text-gray-900">{f.total_envios}</td>
                        <td className="px-6 py-3 text-right text-gray-900">{formatearMoneda(f.total_facturado)}</td>
                        <td className="px-6 py-3 text-right text-green-700 font-medium">{f.envios_conciliados}</td>
                        <td className="px-6 py-3 text-right">
                          <span className={tieneProblemas ? 'text-red-600 font-semibold' : 'text-gray-500'}>
                            {f.envios_sobrantes}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-right">
                          <span className={tieneProblemas ? 'text-red-600 font-semibold' : 'text-gray-500'}>
                            {f.monto_sobrante > 0 ? formatearMoneda(f.monto_sobrante) : '—'}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-right">
                          <Link href={`/compras/envios/${f.id}`}
                            className="text-magenta-600 hover:text-magenta-800 text-xs font-medium">
                            Ver detalle →
                          </Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-8">
            <WarehouseFacturaUpload />
            <FacturasWarehouseTable facturas={facturasWarehouse} />
          </div>
        </div>
      )
      break
    }
    case 'costos':
      contenido = <CostosResumen />
      break
    case 'warehouse':
      contenido = <WarehouseAndreani />
      break
    case 'locales':
      contenido = (
        <>
          <LocalesTable pedidos={locales.pedidos} error={locales.error} ahoraISO={new Date().toISOString()} />
          <HistorialLocales />
        </>
      )
      break
    case 'control-stock':
      contenido = <ControlStockTable cortes={cortesControlStock} />
      break
    case 'asn': {
      const [asns, controlesAsn, shareAsnToken, mailsControlAsn]: [
        AsnResumen[],
        Awaited<ReturnType<typeof getControlesAsn>>,
        string,
        string,
      ] = await Promise.all([
        t('fetchAsns', fetchAsns().catch(() => [])),
        t('getControlesAsn', getControlesAsn().catch(() => ({}))),
        getShareAsnToken().catch(() => ''),
        getMailsControlAsn().catch(() => ''),
      ])
      contenido = <AsnTable asns={asns} controles={controlesAsn} shareToken={shareAsnToken} mailsControl={mailsControlAsn} />
      break
    }
    case 'alertas':
      contenido = (
        <>
          <AlertasTable requierenAtencion={alertas.requierenAtencion} expedidosSinImei={alertas.expedidosSinImei} />
          <GomarketEnTab pedidos={gm.alertas} columnaExtra="razon" />
        </>
      )
      break
    case 'demoras':
      contenido = (
        <>
          <DemorasTable demoras={demoras} />
          <GomarketEnTab pedidos={gm.demoras} columnaExtra="dias" />
        </>
      )
      break
    case 'demoras-preparacion':
      contenido = (
        <>
          <DemorasPreparacionTable demoras={demorasPreparacion} />
          <GomarketEnTab pedidos={gm.demorasPreparacion} columnaExtra="horas" />
        </>
      )
      break
    case 'arrepentimientos': {
      // Confirmación → arrepentimiento en expedidos: cuánto tardó el cliente en escribir
      const confirmadasArrep = await t('fetchConfirmacionOrdenes', fetchConfirmacionOrdenes(
        arrepentimientos.filter(a => a.fulfillment === 'expedido' && a.orderNumber).map(a => a.orderNumber as string),
      ).catch(() => ({})))
      const demoraArrep = estadisticaDemoraArrepentimiento(arrepentimientos, confirmadasArrep)
      contenido = (
        <>
          <ArrepentimientosTable solicitudes={arrepentimientos} demoraExpedidos={demoraArrep} />
          <ArrepentimientosGomarketTable
            pedidos={gm.arrepentimientos}
            gestiones={gestionesArrepGm}
            avisosGenesio={avisosGenesio}
            devoluciones={devolucionesGm}
            anularHabilitado={credencialesGocuotasConfiguradas('gomarket')}
          />
        </>
      )
      break
    }
    case 'rescates':
      contenido = <RescatesTable rescates={rescates} />
      break
    case 'devoluciones':
      contenido = <DevolucionesTable devoluciones={devoluciones} />
      break
    case 'pendiente-regreso':
      contenido = <PendienteRegresoTable filas={regresos} />
      break
    case 'siniestros':
      contenido = <SiniestrosTable siniestros={siniestros} />
      break
    case 'siniestros-warehouse': {
      const productosStock = await t('fetchProductosStock', fetchProductosStock().catch(() => []))
      contenido = <SiniestrosStockTable siniestros={siniestrosStock} productos={productosStock} />
      break
    }
  }
  console.log(`[envios-timing] TOTAL fetches (tab=${tab}): ${Date.now() - inicioTotal}ms`)

  return (
    <div className="p-4 md:p-6 max-w-full mx-auto">
      <Link href="/compras" className="text-gray-400 hover:text-gray-600 text-sm">← Compras</Link>
      <div className="flex items-center gap-3 mb-1 mt-2">
        <h1 className="text-2xl font-bold text-gray-900">Control de Envíos</h1>
        <a
          href="/compras/envios/manual"
          target="_blank"
          rel="noreferrer"
          className="text-xs font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-3 py-1 hover:bg-violet-100"
          title="Arrepentimientos, Rescates y Siniestros: qué es cada pestaña y cómo se usa — con capturas"
        >
          📖 Manual operativo
        </a>
      </div>
      <p className="text-sm text-gray-500 mb-6">Conciliación de facturas de Andreani contra envíos de GOcelular</p>

      <BuscadorEnvios fuentes={fuentesBusqueda} />

      <EnviosTabs tabs={tabs} active={tab}>
        {contenido}
      </EnviosTabs>
    </div>
  )
}
