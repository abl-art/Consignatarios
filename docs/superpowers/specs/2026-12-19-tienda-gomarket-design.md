# Tienda Online: elegir GOcelular o GOmarket

**Fecha:** 2026-12-19 · **Aprobado por Emiliano:** 19/12/2026 («correcto todo lo que indicás, avancemos así»)

## Intención

Tienda Online (/canales/tienda) solo muestra GOcelular. Emiliano quiere elegir primero la tienda y ver después las mismas tres tarjetas para cada una.

## Diseño

- `/canales/tienda`: dos tarjetas, GOcelular y GOmarket. La elección va acá y no en /canales, porque el resto de las tarjetas de Canales no son de una tienda.
- `/canales/tienda/gocelular`: las tres tarjetas de hoy (Ir a la Tienda, Desempeño, Imágenes Tienda). Las páginas de destino no cambian de URL.
- `/canales/tienda/gomarket`: Ir a la Tienda (gomarket.gocuotas.com), Desempeño (página nueva), Imágenes Tienda (la pantalla actual abierta con el filtro GOmarket, `?tienda=gomarket`).
- Permisos: sin cambios; quien ve Tienda Online ve las dos tiendas.

### Desempeño de GOmarket (`/canales/tienda/gomarket/desempeno`)

GOmarket no registra visitas ni origen del cliente: sale todo de `commerce_orders` (storefront `go-market`) y `commerce_order_items`. No hay «Por canal».

- Período: mismos atajos y rango que GOcelular. Un pedido cuenta en el día argentino en que se inició (`created_at`).
- Embudo: pedidos iniciados → clientes distintos (DNI) → pedidos pagados (`paid_at`) → entregados (`fulfilled`).
- Facturación: suma de `total` de los pagados no anulados (misma regla que las ventas GOmarket del Dashboard: `paid_at` y estado fuera de cancelled/returned/payment_expired). Ticket promedio sobre esos.
- Estado de los pagados: en espera, en preparación o envío, entregados, requieren atención, anulados después de pagar.
- Por día: iniciados, pagados, conversión, facturación. *(decisión mía: ocupa el lugar de «Por canal»)*
- Productos más vendidos: unidades y monto, de pedidos pagados no anulados, top 15.

## Non-goals

- Canal de origen en GOmarket (depende de que Pedro registre visitas/UTM).
- Cambiar el Desempeño de GOcelular.

## Enfoques

1. **Páginas hub por tienda + Desempeño propio de GOmarket (elegido).**
2. Un solo Desempeño con selector de tienda: descartado, las fuentes y las métricas no coinciden (uno parte de visitas, el otro de pedidos).
3. Pills de tienda dentro de la página actual: descartado, Emiliano pidió una página previa de elección.
