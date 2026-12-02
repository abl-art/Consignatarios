import { describe, it, expect } from 'vitest'
import { aplicarPedidos, type PedidoGestor } from '@/lib/pedidos-pendientes'
import type { StockWarehouseRow } from '@/lib/gocelular'

function fila(over: Partial<StockWarehouseRow> = {}): StockWarehouseRow {
  return {
    sku: 'XIA-14C',
    nombre: 'Xiaomi Redmi 14C 256/4 GB',
    whAndreani: 50,
    whGocuotas: 0,
    enTransito: 0,
    enTransitoDesde: null,
    total: 50,
    tipo: 'celular',
    marca: 'Xiaomi',
    ...over,
  }
}

function pedido(over: Partial<PedidoGestor> = {}): PedidoGestor {
  return {
    estado: 'enviado',
    items: [{ productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 90 }],
    ...over,
  }
}

describe('aplicarPedidos', () => {
  it('suma al match exacto por nombre normalizado (case/espacios)', () => {
    const rows = aplicarPedidos([fila()], [pedido()])
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(90)
  })

  it('solo cuenta pedidos ENVIADOS sin informar y sin ingreso — confirmado todavía no está pedido (regla de Emiliano 2/12)', () => {
    const pedidos: PedidoGestor[] = [
      pedido({ estado: 'borrador' }),
      pedido({ ingresoStockAt: '2026-08-01' }),
      pedido({ gocelular: { estado: 'informado' } }),
      // Caso real: NP-1795549266139 (500u A16 confirmado sin enviar) inflaba la columna Pedido
      pedido({ estado: 'confirmado', items: [{ productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 10 }] }),
      pedido({ estado: 'enviado', items: [{ productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 7 }] }),
    ]
    const rows = aplicarPedidos([fila()], pedidos)
    expect(rows[0].pedido).toBe(7)
  })

  it('tolera el prefijo de RAM del gestor ("4/128GB" matchea "128GB")', () => {
    const rows = aplicarPedidos(
      [fila({ nombre: 'Samsung Galaxy A17 128GB', marca: 'Samsung' })],
      [pedido({ items: [{ productoNombre: 'Samsung Galaxy A17 4/128GB', cantidad: 130 }] })]
    )
    expect(rows[0].pedido).toBe(130)
  })

  it('ignora el prefijo "Celular" que algunos modelos traen en GOcelular', () => {
    const rows = aplicarPedidos(
      [fila({ nombre: 'Celular Samsung Galaxy A17 4/128 GB', marca: 'Samsung' })],
      [pedido({ items: [{ productoNombre: 'Samsung Galaxy A17 4/128GB', cantidad: 130 }] })]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(130)
  })

  it('ignora el prefijo de categoría que GOcelular antepone a los accesorios (Buds 6 Play 14/9)', () => {
    // Caso real: pedido NP-1789422348616 con codigo interno del gestor (no matchea sku)
    // y nombre sin el "Auriculares" que GOcelular antepone → creaba fila fantasma duplicada
    const rows = aplicarPedidos(
      [fila({ sku: 'BHR8776GL', nombre: 'Auriculares Redmi Buds 6 Play', tipo: 'accesorio', marca: 'Xiaomi' })],
      [pedido({ items: [{ productoNombre: 'Redmi Buds 6 Play ', productoCodigo: 'ACC-BUDS6', cantidad: 540 }] })]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(540)
  })

  it('un modelo nuevo sin stock genera fila propia con solo el pedido cargado', () => {
    const rows = aplicarPedidos([fila()], [pedido({ items: [{ productoNombre: 'Nubia Air', cantidad: 150 }] })])
    expect(rows).toHaveLength(2)
    const nueva = rows[1]
    expect(nueva.nombre).toBe('Nubia Air')
    expect(nueva.pedido).toBe(150)
    expect(nueva.whAndreani).toBe(0)
    expect(nueva.enTransito).toBe(0)
    expect(nueva.tipo).toBe('celular')
    expect(nueva.marca).toBe('Nubia')
  })

  it('la fila nueva de un accesorio queda como accesorio', () => {
    const rows = aplicarPedidos([], [pedido({ items: [{ productoNombre: 'Auriculares Redmi Buds 7', cantidad: 500 }] })])
    expect(rows[0].tipo).toBe('accesorio')
  })

  it('acumula el mismo modelo en varios pedidos', () => {
    const rows = aplicarPedidos([fila()], [pedido(), pedido({ items: [{ productoNombre: 'xiaomi redmi 14c 256/4gb', cantidad: 10 }] })])
    expect(rows[0].pedido).toBe(100)
  })
})

describe('pedidos informados cuentan como En tránsito con datos del gestor', () => {
  it('un informado sin ingreso pasa a En tránsito, no a Pedido, sin esperar a GOcelular', () => {
    const p = pedido({ gocelular: { estado: 'informado', enviadoAt: '2026-08-25T13:44:18.449Z' } })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows[0].pedido).toBe(0)
    expect(rows[0].enTransito).toBe(90)
    expect(rows[0].enTransitoDesde).toBe('2026-08-25T13:44:18.449Z')
  })

  it('no duplica cuando GOcelular ya creó el tránsito: toma el máximo', () => {
    const p = pedido({ gocelular: { estado: 'informado' } })
    const rows = aplicarPedidos([fila({ enTransito: 90, enTransitoDesde: '2026-08-20T00:00:00.000Z' })], [p])
    expect(rows[0].enTransito).toBe(90)
    // el desde de GOcelular (creación real del inventario) se conserva
    expect(rows[0].enTransitoDesde).toBe('2026-08-20T00:00:00.000Z')
  })

  it('si GOcelular creó menos unidades que las informadas (alias trabado) manda el gestor', () => {
    // Kinito 25/8: 220 informadas, GOcelular aceptó 210 y dejó 10 en alias pendiente
    const p = pedido({ gocelular: { estado: 'informado' } })
    const rows = aplicarPedidos([fila({ enTransito: 80 })], [p])
    expect(rows[0].enTransito).toBe(90)
  })

  it('un modelo informado sin fila de stock genera fila nueva en tránsito', () => {
    const p = pedido({
      gocelular: { estado: 'informado', enviadoAt: '2026-08-25T13:44:18.449Z' },
      items: [{ productoNombre: 'Motorola Moto G67 4/256GB', cantidad: 10 }],
    })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows).toHaveLength(2)
    expect(rows[1].nombre).toBe('Motorola Moto G67 4/256GB')
    expect(rows[1].enTransito).toBe(10)
    expect(rows[1].enTransitoDesde).toBe('2026-08-25T13:44:18.449Z')
    expect(rows[1].pedido).toBe(0)
  })

  it('matchea por productoCodigo == sku aunque el nombre del item sea viejo (Nubia Neo 3GT 31/8)', () => {
    // El pedido congeló "Nubia Neo 3GT" antes del rename a "Nubia Neo 3GT 12/256 GB":
    // el nombre no matchea, pero el código NUB-NEO3GT es exactamente el sku de la fila
    const p = pedido({
      gocelular: { estado: 'informado', enviadoAt: '2026-08-31T17:22:03.752Z' },
      items: [{ productoNombre: 'Nubia Neo 3GT', productoCodigo: 'NUB-NEO3GT', cantidad: 100 }],
    })
    const rows = aplicarPedidos(
      [fila({ sku: 'NUB-NEO3GT', nombre: 'Nubia Neo 3GT 12/256 GB', marca: 'Nubia', enTransito: 100 })],
      [p],
    )
    expect(rows).toHaveLength(1) // sin fila fantasma duplicada
    expect(rows[0].enTransito).toBe(100) // máximo, no suma
  })

  it('un codigo que no figura como sku cae al match por nombre', () => {
    const p = pedido({ items: [{ productoNombre: 'Xiaomi Redmi 14C 256/4 GB', productoCodigo: 'CODIGO-INVENTADO', cantidad: 15 }] })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(15)
  })

  it('el match por codigo también aplica a la columna Pedido', () => {
    const p = pedido({ items: [{ productoNombre: 'Nombre Viejo Cualquiera', productoCodigo: 'XIA-14C', cantidad: 20 }] })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(20)
  })

  it('un informado con ingreso completo no cuenta en tránsito ni en pedido', () => {
    const p = pedido({ ingresoStockAt: '2026-08-21', gocelular: { estado: 'informado' } })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows[0].pedido).toBe(0)
    expect(rows[0].enTransito).toBe(0)
  })
})

describe('ingresos parciales: en tránsito queda solo lo que falta', () => {
  it('descuenta por producto con el detalle del sync (caso 139 A07: 138 en local)', () => {
    const p = pedido({
      items: [{ productoNombre: 'Samsung Galaxy A07 4/64GB', cantidad: 139 }],
      gocelular: {
        estado: 'informado',
        enviadoAt: '2026-11-11T11:39:31.857Z',
        unidadesIngresadas: 138,
        unidadesTotales: 139,
        ingresoPorProducto: [
          { clave: 'Celular Samsung Galaxy A07 4/64 GB', tipo: 'device', ingresadas: 138, totales: 139 },
        ],
      },
    })
    const rows = aplicarPedidos([fila({ nombre: 'Celular Samsung Galaxy A07 4/64 GB', sku: 'SAM-A07', marca: 'Samsung' })], [p])
    expect(rows[0].enTransito).toBe(1)
  })

  it('con varios productos cada uno descuenta lo suyo (device por nombre, addon por sku)', () => {
    const p = pedido({
      items: [
        { productoNombre: 'Samsung Galaxy A07 4/64GB', cantidad: 50 },
        { productoNombre: 'Auriculares Redmi Buds 6 Play', productoCodigo: 'RB6P', cantidad: 20 },
      ],
      gocelular: {
        estado: 'informado',
        ingresoPorProducto: [
          { clave: 'Celular Samsung Galaxy A07 4/64 GB', tipo: 'device', ingresadas: 30, totales: 50 },
          { clave: 'RB6P', tipo: 'addon', ingresadas: 20, totales: 20 },
        ],
      },
    })
    const rows = aplicarPedidos(
      [
        fila({ nombre: 'Celular Samsung Galaxy A07 4/64 GB', sku: 'SAM-A07', marca: 'Samsung' }),
        fila({ nombre: 'Redmi Buds 6 Play', sku: 'RB6P', tipo: 'accesorio', marca: 'Xiaomi' }),
      ],
      [p],
    )
    expect(rows[0].enTransito).toBe(20)
    expect(rows[1].enTransito).toBe(0)
  })

  it('un item completamente ingresado no fija enTransitoDesde ni genera fila nueva', () => {
    const p = pedido({
      items: [{ productoNombre: 'Motorola Moto G67 4/256GB', cantidad: 10 }],
      gocelular: {
        estado: 'informado',
        enviadoAt: '2026-11-11T00:00:00.000Z',
        ingresoPorProducto: [{ clave: 'Motorola Moto G67 4/256GB', tipo: 'device', ingresadas: 10, totales: 10 }],
      },
    })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows).toHaveLength(1)
    expect(rows[0].enTransitoDesde).toBeNull()
  })

  it('sin detalle por producto pero con un solo item descuenta el agregado', () => {
    const p = pedido({
      gocelular: { estado: 'informado', unidadesIngresadas: 85, unidadesTotales: 90 },
    })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows[0].enTransito).toBe(5)
  })

  it('sin detalle y con varios items mantiene la cantidad completa (no se puede atribuir)', () => {
    const p = pedido({
      items: [
        { productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 60 },
        { productoNombre: 'Motorola Moto G67 4/256GB', cantidad: 30 },
      ],
      gocelular: { estado: 'informado', unidadesIngresadas: 40, unidadesTotales: 90 },
    })
    const rows = aplicarPedidos([fila()], [p])
    expect(rows[0].enTransito).toBe(60)
    expect(rows[1].enTransito).toBe(30)
  })

  it('dos items del mismo producto consumen el mismo detalle sin duplicar el descuento', () => {
    const p = pedido({
      items: [
        { productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 40 },
        { productoNombre: 'Xiaomi Redmi 14C 256/4 GB', cantidad: 50 },
      ],
      gocelular: {
        estado: 'informado',
        ingresoPorProducto: [{ clave: 'Xiaomi Redmi 14C 256/4 GB', tipo: 'device', ingresadas: 60, totales: 90 }],
      },
    })
    const rows = aplicarPedidos([fila()], [p])
    // 40 del primero + 20 del segundo ingresados → quedan 30 en tránsito
    expect(rows[0].enTransito).toBe(30)
  })
})

describe('confiarTransitoBase: GOmarket delega el tránsito a commerce', () => {
  // Caso real Xiaomi Robot Vacuum S40C (oct 2026): commerce ya reporta los 5 en
  // andreani_wh (tránsito 0), pero el pedido informado nunca se marca ingresado
  // para gomarket (el sync no mira tablas commerce) y pisaba el 0 con 5 → doble
  // conteo. Con la opción activa el tránsito de la fila (commerce) es la verdad.
  it('un informado NO pisa el tránsito de la fila (commerce manda)', () => {
    const p = pedido({
      gocelular: { estado: 'informado', enviadoAt: '2026-10-21T16:20:39.673Z' },
      items: [{ productoNombre: 'Xiaomi Robot Vacuum S40C', productoCodigo: 'BHR9664EU', cantidad: 5 }],
    })
    const base = fila({ sku: 'BHR9664EU', nombre: 'Xiaomi Robot Vacuum S40C', tipo: 'accesorio', whAndreani: 5, total: 5, enTransito: 0 })
    const rows = aplicarPedidos([base], [p], { confiarTransitoBase: true })
    expect(rows).toHaveLength(1)
    expect(rows[0].enTransito).toBe(0)
    expect(rows[0].pedido).toBe(0)
  })

  it('un informado no genera fila fantasma en tránsito cuando se confía en commerce', () => {
    const p = pedido({
      gocelular: { estado: 'informado', enviadoAt: '2026-10-21T16:20:39.673Z' },
      items: [{ productoNombre: 'Modelo GOmarket sin fila', cantidad: 3 }],
    })
    const rows = aplicarPedidos([], [p], { confiarTransitoBase: true })
    expect(rows).toHaveLength(0)
  })

  it('la columna Pedido (sin informar) se mantiene: commerce aún no lo conoce', () => {
    const p = pedido({ items: [{ productoNombre: 'Xiaomi Robot Vacuum S40C', productoCodigo: 'BHR9664EU', cantidad: 5 }] })
    const base = fila({ sku: 'BHR9664EU', nombre: 'Xiaomi Robot Vacuum S40C', tipo: 'accesorio', whAndreani: 0, total: 0 })
    const rows = aplicarPedidos([base], [p], { confiarTransitoBase: true })
    expect(rows[0].pedido).toBe(5)
    expect(rows[0].enTransito).toBe(0)
  })
})

describe('variantes de capacidad con "+" (caso real Redmi A5, oct 2026)', () => {
  // GOcelular llama al modelo "Xiaomi Redmi A5" a secas; el gestor lo cargó
  // como "Xiaomi Redmi A5 4+128GB " — el pedido debe sumarse a la fila del
  // warehouse, no crear una fila duplicada.
  it('pedido "4+128GB" matchea la fila del warehouse sin capacidad', () => {
    const rows = aplicarPedidos(
      [fila({ sku: 'MZB0NI5AR', nombre: 'Xiaomi Redmi A5' })],
      [pedido({ items: [{ productoNombre: 'Xiaomi Redmi A5 4+128GB ', cantidad: 30 }] })],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(30)
  })

  it('la forma con barra "4/128 GB" sigue matcheando igual que antes', () => {
    const rows = aplicarPedidos(
      [fila({ nombre: 'Xiaomi Redmi 14C' })],
      [pedido({ items: [{ productoNombre: 'Xiaomi Redmi 14C 4/256 GB', cantidad: 10 }] })],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].pedido).toBe(10)
  })

  it('dos modelos distintos no se fusionan por el fallback sin capacidad', () => {
    const rows = aplicarPedidos(
      [fila({ sku: 'A', nombre: 'Xiaomi Redmi A5 128GB' }), fila({ sku: 'B', nombre: 'Xiaomi Redmi A5 Pro' })],
      [pedido({ items: [{ productoNombre: 'Xiaomi Redmi A5 Pro', cantidad: 5 }] })],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find(r => r.sku === 'B')?.pedido).toBe(5)
    expect(rows.find(r => r.sku === 'A')?.pedido).toBe(0)
  })
})
