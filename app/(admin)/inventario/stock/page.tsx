export const dynamic = 'force-dynamic'

import Link from 'next/link'
import {
  fetchStockPorWarehouseVivo as fetchStockPorWarehouse, fetchStockGomarketVivo as fetchStockGomarket,
  fetchPendientesPickingVivo as fetchPendientesPicking, fetchPendientesGomarketVivo as fetchPendientesGomarket,
} from '@/lib/gocelular'
import { completarDisponibilidad } from '@/lib/disponibilidad'
import { aplicarPedidos } from '@/lib/pedidos-pendientes'
import { getPedidos, getProductos } from '@/lib/actions/compras'
import { armarNegocioMap, negocioDe, partirPedidosPorPlataforma } from '@/lib/negocio'
import { sincronizarIngresosGocelular } from '@/lib/actions/sync-ingresos'
import { aplicarDescartesTransito } from '@/lib/transito-descartes'
import { getDescartesTransito } from '@/lib/actions/transito-descartes'
import StockTable from './StockTable'
import { DIAS_TRANSITO_TRABADO, diasDesde } from '@/lib/transito'

export default async function StockPage() {
  // Detectar ingresos ANTES de leer los pedidos: el cron corre 1 vez al día y
  // un pedido informado cuyas unidades ya llegaron queda hasta 24h como
  // "en tránsito" fantasma (doble conteo con el stock — caso A27/A37 19/10)
  await sincronizarIngresosGocelular()
  const [baseRows, gomarketRows, pendientes, pendientesGm, pedidos, productosCompras, descartes] = await Promise.all([
    fetchStockPorWarehouse(),
    fetchStockGomarket().catch(() => []),
    fetchPendientesPicking().catch(() => ({ gocuotas: {}, andreani: {} })),
    // Reservas de órdenes GM pagas sin despachar (commerce) — el equivalente
    // gomarket de los pendientes de picking
    fetchPendientesGomarket().catch(() => ({ gocuotas: {}, andreani: {} })),
    getPedidos().catch(() => []),
    getProductos().catch(() => []),
    getDescartesTransito().catch(() => []),
  ])
  // Los pedidos gomarket se cruzan contra el inventario commerce; el resto contra GOcelular
  const porPlataforma = partirPedidosPorPlataforma(pedidos)
  // Unidad de negocio por fila: flag plataforma de compras_productos (default gocelular)
  const mapaNegocio = armarNegocioMap(productosCompras)
  const categoriaPorSku = new Map<string, string | null>(
    productosCompras
      .filter((p: { plataforma?: string; codigo: string | null }) => p.plataforma === 'gomarket' && p.codigo)
      .map((p: { codigo: string | null; categoria?: string | null }) => [p.codigo as string, p.categoria ?? null]),
  )
  // Los descartes van después de aplicarPedidos (el MAX con el tránsito del
  // gestor ya corrió) y antes de completarDisponibilidad (para que la próxima
  // disponibilidad no cuente tránsito que no va a llegar)
  const rows = [
    ...completarDisponibilidad(aplicarDescartesTransito(aplicarPedidos(baseRows, porPlataforma.gocelular), descartes), pendientes).map((r) => ({
      ...r,
      negocio: negocioDe(r.sku, r.nombre, mapaNegocio),
    })),
    ...completarDisponibilidad(aplicarDescartesTransito(aplicarPedidos(gomarketRows, porPlataforma.gomarket, { confiarTransitoBase: true }), descartes), pendientesGm).map((r) => ({
      ...r,
      negocio: 'gomarket' as const,
      // Categoría REAL del catálogo GOmarket (heladeras, aires, notebooks…):
      // la heurística categoriaAccesorio no las conoce y sin esto caían al
      // bucket 'otro', que no tenía tarjeta → filas invisibles (bug 12/11)
      categoriaReal: categoriaPorSku.get(r.sku) ?? null,
    })),
  ]

  const totalTransito = rows.reduce((s, r) => s + r.enTransito, 0)
  const totalGeneral = rows.reduce((s, r) => s + r.total, 0)

  // Transito trabado: unidades que Andreani nunca recibio y por eso no suman a ningun deposito
  const trabados = rows.filter(r => r.enTransito > 0 && r.enTransitoDesde && diasDesde(r.enTransitoDesde) >= DIAS_TRANSITO_TRABADO)
  const unidadesTrabadas = trabados.reduce((s, r) => s + r.enTransito, 0)

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="mb-1">
        <Link href="/inventario" className="text-gray-400 hover:text-gray-600 text-sm">&larr; Inventario</Link>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Stock por Deposito</h1>
      <p className="text-sm text-gray-500 mb-6">
        Inventario disponible por SKU y ubicacion — {totalGeneral} unidades en depósitos
        {totalTransito > 0 ? ` + ${totalTransito} en tránsito` : ''}
      </p>

      {unidadesTrabadas > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-6">
          <p className="text-sm text-red-700 font-medium">
            {unidadesTrabadas.toLocaleString()} unidades llevan más de {DIAS_TRANSITO_TRABADO} días en tránsito a Andreani
          </p>
          <p className="text-xs text-red-600 mt-1">
            No están en ningún depósito y no suman al total: {trabados.map(r => `${r.nombre} (${r.enTransito})`).join(' · ')}.
            Si ya llegaron, hay que actualizarlas en GOcelular.
          </p>
        </div>
      )}

      <StockTable rows={rows} />
    </div>
  )
}
