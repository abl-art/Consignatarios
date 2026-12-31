import { describe, expect, it } from 'vitest'
import {
  payloadAndreani,
  parseTimelineAndreani,
  duracionesPorEstado,
  duracionTotalHoras,
  formatearDuracion,
  banderasDevolucion,
  esDevolucionFinalizada,
  separarResueltos,
  devolucionesPedidasSinShipment,
  etiquetaCircuitoDevolucion,
  detalleCircuitoDevolucion,
  sucursalDespacho,
  rendicionFallida,
  esSeguimientoTerminal,
  necesitaConsultaAndreani,
  armarSeguimientoCacheado,
  esMotivoCierre,
  promedioHorasDevolucion,
  filaDevolucionGomarket,
  devolucionesGomarketPorPedido,
  textoRetiro,
  tipoPedidoDevolucion,
  type ReturnGomarketRaw,
} from '@/lib/devoluciones'
import type { FilaDevolucion } from '@/lib/actions/devoluciones'

// Clave e IV públicos del front de seguimiento de Andreani (NEXT_PUBLIC_* expuestos
// en www.andreani.com/__ENV.js). El payload es determinístico: mismo número → mismo
// string. Verificamos contra un valor capturado de la página real.
const KEY = '12345678901234567890123456789012'
const IV = '1234567890123456'

describe('payloadAndreani', () => {
  it('reproduce el payload cifrado exacto que manda la página de Andreani', () => {
    // Capturado en vivo de https://www.andreani.com/envio/360003128241560
    const esperado =
      'R6vNxS8GmWbY2vU0oYEOxYAJxjmACvs0rQRUTEkRF+0oIz78DgollrK9fkQSTN0xgdd1HFULYgGcFDI7ThEfsTdzUmaQ7FF2nvaz4slnXPTVDqPjd/YvLPgV4TcgVW+A'
    expect(payloadAndreani('360003128241560', KEY, IV)).toBe(esperado)
  })

  it('es determinístico: mismo número devuelve siempre el mismo payload', () => {
    expect(payloadAndreani('360003090368710', KEY, IV)).toBe(
      payloadAndreani('360003090368710', KEY, IV),
    )
  })
})

// Estructura real de la respuesta de api/v3/Tracking (campos que usamos).
// Los `orden` del circuito canónico pueden tener huecos (el 4 "Retirado" no ocurrió)
// y las fechas dentro de un estado pueden venir desordenadas.
const TIMELINE_DEVOLUCION = {
  numeroAndreani: '360003096900250',
  nombreRemitente: 'GOCUOTAS',
  procesoActual: { orden: 6, titulo: 'En devolución', fechaUltimoEvento: '2026-09-17T18:21:47.683' },
  timelines: [
    {
      orden: 1,
      titulo: 'Pendiente de ingreso',
      traducciones: [{ fechaEvento: '2026-09-09T15:36:10', traduccion: 'Devolución pendiente de ingreso.', sucursal: { nombre: null } }],
    },
    {
      orden: 2,
      titulo: 'Ingresado',
      traducciones: [{ fechaEvento: '2026-09-09T15:36:23.01', traduccion: 'Tu solicitud está siendo procesada.', sucursal: { nombre: 'Cerro De Las Rosas' } }],
    },
    {
      orden: 3,
      titulo: 'En retiro',
      traducciones: [
        { fechaEvento: '2026-09-10T15:57:59', traduccion: '<p>No logramos realizar el retiro.</p><p><strong>Motivo</strong>: Rehusado Se Niega A Firmar.</p>', sucursal: { nombre: 'Villa Allende' } },
        { fechaEvento: '2026-09-10T09:17:51.04', traduccion: 'Hoy te visitaremos para retirar tu devolución.', sucursal: { nombre: 'Villa Allende' } },
      ],
    },
    {
      orden: 6,
      titulo: 'En devolución',
      traducciones: [{ fechaEvento: '2026-09-17T18:21:47.683', traduccion: 'Recibimos tu solicitud en la sucursal Cordoba.', sucursal: { nombre: 'Cordoba' } }],
    },
  ],
}

describe('parseTimelineAndreani', () => {
  it('extrae el número, el estado actual y la fecha del último evento', () => {
    const t = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    expect(t.numero).toBe('360003096900250')
    expect(t.estadoActual).toBe('En devolución')
    expect(t.fechaUltimoEvento).toBe('2026-09-17T18:21:47.683')
  })

  it('aplana las traducciones en eventos ordenados cronológicamente y limpia el HTML', () => {
    const t = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    expect(t.eventos.map(e => e.estado)).toEqual([
      'Pendiente de ingreso',
      'Ingresado',
      'En retiro', // 09:17 viene después de reordenar, antes del 15:57
      'En retiro',
      'En devolución',
    ])
    expect(t.eventos[2].fecha).toBe('2026-09-10T09:17:51.04')
    expect(t.eventos[3].texto).toBe('No logramos realizar el retiro. Motivo: Rehusado Se Niega A Firmar.')
    expect(t.eventos[1].sucursal).toBe('Cerro De Las Rosas')
  })

  it('devuelve un timeline vacío cuando Andreani responde null', () => {
    const t = parseTimelineAndreani(null)
    expect(t.estadoActual).toBeNull()
    expect(t.eventos).toEqual([])
  })
})

describe('duracionesPorEstado', () => {
  // 20/09 18:21 hora Argentina (UTC-3) = 21:21 UTC — 72 h después del último evento
  const AHORA = new Date('2026-09-20T21:21:47.683Z')

  it('mide las horas que estuvo en cada estado entre transiciones', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    const tramos = duracionesPorEstado(eventos, AHORA)
    // Pendiente 09-09 15:36 → Ingresado 09-09 15:36 → En retiro 10-09 09:17 → En devolución 17-09 18:21
    expect(tramos.map(t => t.estado)).toEqual([
      'Pendiente de ingreso',
      'Ingresado',
      'En retiro',
      'En devolución',
    ])
    // "En retiro" empezó el 10/09 09:17 y terminó al entrar a "En devolución" el 17/09 18:21
    const enRetiro = tramos[2]
    expect(enRetiro.horas).toBeCloseTo(177.07, 1)
    expect(enRetiro.enCurso).toBe(false)
  })

  it('colapsa sub-eventos consecutivos del mismo estado en un solo tramo', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    const tramos = duracionesPorEstado(eventos, AHORA)
    // "En retiro" tiene 2 traducciones pero es un único tramo
    expect(tramos.filter(t => t.estado === 'En retiro')).toHaveLength(1)
  })

  it('marca el último estado como en curso y mide hasta ahora', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    const tramos = duracionesPorEstado(eventos, AHORA)
    const actual = tramos[tramos.length - 1]
    expect(actual.estado).toBe('En devolución')
    expect(actual.enCurso).toBe(true)
    expect(actual.hasta).toBeNull()
    // del 17/09 18:21 al 20/09 18:21 = 72 h exactas
    expect(actual.horas).toBeCloseTo(72, 1)
  })

  it('devuelve lista vacía sin eventos', () => {
    expect(duracionesPorEstado([], AHORA)).toEqual([])
  })

  it('no cuenta "hasta ahora" cuando el último estado es terminal: el circuito terminó', () => {
    const eventos = [
      { estado: 'En camino', orden: 3, fecha: '2026-09-18T10:00:00', texto: '', sucursal: null },
      { estado: 'Entregado', orden: 5, fecha: '2026-09-18T15:00:00', texto: '', sucursal: null },
    ]
    const tramos = duracionesPorEstado(eventos, AHORA, ['Entregado', 'Devuelto'])
    const entregado = tramos[tramos.length - 1]
    expect(entregado.estado).toBe('Entregado')
    expect(entregado.enCurso).toBe(false) // es un punto final, no un intervalo abierto
    expect(entregado.horas).toBe(0)
  })
})

describe('duracionTotalHoras', () => {
  const AHORA = new Date('2026-09-20T21:21:47.683Z')

  it('mide del primer evento al último cuando el circuito terminó', () => {
    const eventos = [
      { estado: 'Ingresado', orden: 2, fecha: '2026-09-10T10:00:00', texto: '', sucursal: null },
      { estado: 'Devuelto', orden: 7, fecha: '2026-09-12T10:00:00', texto: '', sucursal: null },
    ]
    // último estado "Devuelto" es terminal → total = 48 h, sin contar hasta ahora
    expect(duracionTotalHoras(eventos, AHORA, ['Devuelto'])).toBeCloseTo(48, 1)
  })

  it('mide del primer evento hasta ahora cuando sigue en curso', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    // primer evento 09-09 15:36 ART → hasta AHORA 20-09 18:21 ART ≈ 266.75 h
    expect(duracionTotalHoras(eventos, AHORA, ['Devuelto'])).toBeCloseTo(266.76, 1)
  })

  it('devuelve 0 sin eventos', () => {
    expect(duracionTotalHoras([], AHORA, ['Devuelto'])).toBe(0)
  })
})

describe('formatearDuracion', () => {
  it('muestra días y horas', () => {
    expect(formatearDuracion(50)).toBe('2 d 2 h')
  })
  it('muestra solo horas cuando es menos de un día', () => {
    expect(formatearDuracion(5.4)).toBe('5 h')
  })
  it('muestra minutos cuando es menos de una hora', () => {
    expect(formatearDuracion(0.5)).toBe('30 min')
  })
})

describe('banderasDevolucion', () => {
  it('alerta cuando el equipo se entregó pero ya figura disponible en stock', () => {
    const b = banderasDevolucion({
      entregaEstado: 'Entregado',
      inventarioStatus: 'available',
      trustonicObservado: 'ready_for_use',
      ordenAnulada: true,
      devolucionEventos: 1,
    })
    expect(b).toContain('stock_sin_retorno')
  })

  it('alerta cuando la orden está anulada y el equipo sigue activo en Trustonic', () => {
    const b = banderasDevolucion({
      entregaEstado: 'Entregado',
      inventarioStatus: 'returned',
      trustonicObservado: 'active',
      ordenAnulada: true,
      devolucionEventos: 3,
    })
    expect(b).toContain('trustonic_activo_anulada')
  })

  it('alerta cuando la devolución no tiene ningún evento en Andreani', () => {
    const b = banderasDevolucion({
      entregaEstado: 'Entregado',
      inventarioStatus: 'returned',
      trustonicObservado: 'ready_for_use',
      ordenAnulada: true,
      devolucionEventos: 0,
    })
    expect(b).toContain('devolucion_sin_movimiento')
  })

  it('no alerta cuando todo está consistente', () => {
    const b = banderasDevolucion({
      entregaEstado: 'Entregado',
      inventarioStatus: 'returned',
      trustonicObservado: 'ready_for_use',
      ordenAnulada: true,
      devolucionEventos: 4,
    })
    expect(b).toEqual([])
  })
})

describe('esDevolucionFinalizada', () => {
  it('es finalizada cuando el equipo volvió (Devuelto) y no hay alertas', () => {
    expect(esDevolucionFinalizada('Devuelto', [])).toBe(true)
  })

  it('NO es finalizada si está devuelta pero arrastra una alerta (requiere gestión)', () => {
    expect(esDevolucionFinalizada('Devuelto', ['trustonic_activo_anulada'])).toBe(false)
  })

  it('NO es finalizada mientras está en viaje de vuelta (Retirado / En devolución)', () => {
    expect(esDevolucionFinalizada('Retirado', [])).toBe(false)
    expect(esDevolucionFinalizada('En devolución', [])).toBe(false)
  })

  it('NO es finalizada si el retiro falló (No retirado)', () => {
    expect(esDevolucionFinalizada('No retirado', [])).toBe(false)
  })

  it('NO es finalizada sin estado (devolución sin movimiento)', () => {
    expect(esDevolucionFinalizada(null, ['devolucion_sin_movimiento'])).toBe(false)
  })
})

// Fixture mínimo de una fila de la tabla de devoluciones. Los campos que no
// importan para separarResueltos quedan con valores neutros.
function seguimiento(overrides: Partial<FilaDevolucion['devolucion']> = {}): FilaDevolucion['devolucion'] {
  return {
    tracking: null,
    estadoActual: null,
    tramos: [],
    totalHoras: 0,
    consultado: false,
    sucursalDespacho: null,
    rendicionFallida: null,
    consultadoAt: null,
    ...overrides,
  }
}

function filaDevolucion(overrides: Partial<FilaDevolucion>): FilaDevolucion {
  return {
    orderNumber: 'ORD-1',
    gocuotasOrderId: null,
    cliente: 'Cliente',
    dni: null,
    producto: 'Producto',
    imei: null,
    trackingManual: false,
    origenManual: false,
    ciudad: null,
    provincia: null,
    returnCreadoAt: '2026-10-01T00:00:00Z',
    ordenAnulada: false,
    inventarioStatus: null,
    trustonicObservado: null,
    entrega: seguimiento(),
    devolucion: seguimiento(),
    banderas: [],
    recibidoWhGo: false,
    resueltoAt: null,
    pedroEstado: null,
    banderaPedro: null,
    pedidaWebhook: null,
    gocuotasStatus: null,
    ...overrides,
  }
}

describe('separarResueltos', () => {
  it('manda a pendientes una fila con estadoActual terminal (Devuelto) pero resueltoAt null: nada se archiva solo', () => {
    const fila = filaDevolucion({
      devolucion: seguimiento({ tracking: '123', estadoActual: 'Devuelto', totalHoras: 10, consultado: true }),
      resueltoAt: null,
    })
    const { pendientes, resueltas } = separarResueltos([fila])
    expect(pendientes).toEqual([fila])
    expect(resueltas).toEqual([])
  })

  it('manda a resueltas una fila con resueltoAt seteado, sin importar el estado de Andreani', () => {
    const fila = filaDevolucion({
      devolucion: seguimiento({ tracking: '456', estadoActual: 'En retiro', totalHoras: 5, consultado: true }),
      resueltoAt: '2026-10-20T12:00:00Z',
    })
    const { pendientes, resueltas } = separarResueltos([fila])
    expect(resueltas).toEqual([fila])
    expect(pendientes).toEqual([])
  })

  it('separa un mix de filas en sus dos grupos preservando el orden', () => {
    const a = filaDevolucion({ orderNumber: 'A', resueltoAt: null })
    const b = filaDevolucion({ orderNumber: 'B', resueltoAt: '2026-10-15T00:00:00Z' })
    const c = filaDevolucion({ orderNumber: 'C', resueltoAt: null })
    const { pendientes, resueltas } = separarResueltos([a, b, c])
    expect(pendientes.map(f => f.orderNumber)).toEqual(['A', 'C'])
    expect(resueltas.map(f => f.orderNumber)).toEqual(['B'])
  })
})

// Devoluciones pedidas por webhook (devoluciones_pedidas) que todavía no
// tienen su shipment type='return' en la réplica → fila sintética en la
// pestaña. Cubierta = ya hay return para esa orden o para ese tracking.
describe('devolucionesPedidasSinShipment', () => {
  const returns = [
    { orderNumber: 'SO-CONRET', tracking: '360001111111111' },
    { orderNumber: 'SO-OTRA', tracking: '360002222222222' },
  ]

  it('pedida sin return de su orden ni su tracking → queda como sintética', () => {
    const pedidas = [{ orderNumber: 'SO-NUEVA', tracking: '360009999999999' }]
    expect(devolucionesPedidasSinShipment(pedidas, returns)).toEqual(pedidas)
  })

  it('pedida cuya orden ya tiene return → cubierta', () => {
    expect(devolucionesPedidasSinShipment([{ orderNumber: 'SO-CONRET', tracking: null }], returns)).toEqual([])
  })

  it('pedida cuyo tracking ya aparece como return → cubierta (aunque la orden difiera)', () => {
    expect(devolucionesPedidasSinShipment([{ orderNumber: 'SO-X', tracking: '360002222222222' }], returns)).toEqual([])
  })

  it('pedida sin tracking todavía (Andreani no creó el envío) → sintética', () => {
    const pedidas = [{ orderNumber: 'SO-SINTRACK', tracking: null }]
    expect(devolucionesPedidasSinShipment(pedidas, returns)).toEqual(pedidas)
  })
})

// Timeline real del caso SO-YVP4LR (13/11/2026): el cliente despachó en su
// sucursal de Chaco, el primer intento de rendición en nuestra oficina falló
// por dirección mal cargada y el segundo entregó el equipo.
const TIMELINE_RENDICION = {
  numeroAndreani: '360003139421170',
  procesoActual: { orden: 5, titulo: 'Retirado', fechaUltimoEvento: '2026-11-11T16:09:58' },
  timelines: [
    { orden: 1, titulo: 'Pendiente de ingreso', traducciones: [{ fechaEvento: '2026-10-23T10:33:20', traduccion: 'Devolución pendiente de ingreso al circuito operativo.', sucursal: { nombre: null } }] },
    { orden: 2, titulo: 'Ingresado', traducciones: [{ fechaEvento: '2026-10-24T09:49:01.18', traduccion: 'Tu solicitud está siendo procesada.', sucursal: { nombre: 'Pres Roque Saenz Peña (ruta 16)' } }] },
    { orden: 3, titulo: 'En retiro', traducciones: [
      { fechaEvento: '2026-11-03T10:29:18', traduccion: 'Hoy te visitaremos en tu domicilio para retirar tu devolución.', sucursal: { nombre: 'Villa Allende (av Goycochea)' } },
      { fechaEvento: '2026-11-03T10:30:27', traduccion: '<p>Te visitamos en tu domicilio, pero no logramos realizar el retiro de tu devolución. Motivo : Direccion Incorrecta No Existe Numero.</p>', sucursal: { nombre: 'Villa Allende (av Goycochea)' } },
      { fechaEvento: '2026-11-11T07:31:00.54', traduccion: 'Hoy te visitaremos en tu domicilio para retirar tu devolución.', sucursal: { nombre: 'Villa Allende (av Goycochea)' } },
    ] },
    { orden: 5, titulo: 'No retirado', traducciones: [{ fechaEvento: '2026-11-03T10:30:27', traduccion: 'No se pudo completar el proceso de devolución.', sucursal: { nombre: 'Villa Allende (av Goycochea)' } }] },
    { orden: 5, titulo: 'Retirado', traducciones: [{ fechaEvento: '2026-11-11T16:09:58', traduccion: 'Ya realizamos el retiro en tu domicilio.', sucursal: { nombre: 'Villa Allende (av Goycochea)' } }] },
  ],
}

describe('etiquetaCircuitoDevolucion', () => {
  it('traduce los estados crudos de Andreani a la semántica de rendición', () => {
    expect(etiquetaCircuitoDevolucion('Ingresado')).toBe('Despachada por el cliente')
    expect(etiquetaCircuitoDevolucion('Retirado')).toBe('Rendida en oficina')
    expect(etiquetaCircuitoDevolucion('No retirado')).toBe('Rendición fallida')
  })

  it('deja pasar sin tocar un estado desconocido', () => {
    expect(etiquetaCircuitoDevolucion('Rezago')).toBe('Rezago')
    expect(detalleCircuitoDevolucion('Rezago')).toBeNull()
  })
})

describe('sucursalDespacho', () => {
  it('devuelve la sucursal donde el cliente entregó el paquete', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_RENDICION)
    expect(sucursalDespacho(eventos)).toBe('Pres Roque Saenz Peña (ruta 16)')
  })

  it('devuelve null si todavía no hay evento Ingresado', () => {
    expect(sucursalDespacho([])).toBeNull()
  })
})

describe('rendicionFallida', () => {
  it('no reporta el fallo si un Retirado posterior lo resolvió', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_RENDICION)
    expect(rendicionFallida(eventos)).toBeNull()
  })

  it('reporta el último fallo con su motivo cuando sigue sin resolverse', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_RENDICION)
    const sinExito = eventos.filter(e => e.estado !== 'Retirado')
    const fallo = rendicionFallida(sinExito)
    expect(fallo).not.toBeNull()
    expect(fallo!.motivo).toBe('Direccion Incorrecta No Existe Numero')
  })

  it('detecta el rehusado del fixture viejo como fallo de rendición', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    const fallo = rendicionFallida(eventos)
    expect(fallo).not.toBeNull()
    expect(fallo!.motivo).toBe('Rehusado Se Niega A Firmar')
  })

  it('devuelve null sin eventos de fallo', () => {
    expect(rendicionFallida([])).toBeNull()
  })
})

describe('duracionesPorEstado con Retirado terminal', () => {
  it('corta el reloj en Retirado: la rendición ya se concretó', () => {
    const { eventos } = parseTimelineAndreani(TIMELINE_RENDICION)
    const tramos = duracionesPorEstado(eventos, new Date('2026-11-20T12:00:00Z'), ['Devuelto', 'Entregado', 'Retirado'])
    const ultimo = tramos[tramos.length - 1]
    expect(ultimo.estado).toBe('Retirado')
    expect(ultimo.enCurso).toBe(false)
    expect(ultimo.horas).toBe(0)
  })
})

describe('banderasDevolucion rendición fallida', () => {
  it('levanta la bandera cuando hay un intento de rendición fallido sin resolver', () => {
    const banderas = banderasDevolucion({
      entregaEstado: 'Entregado',
      inventarioStatus: null,
      trustonicObservado: null,
      ordenAnulada: false,
      devolucionEventos: 4,
      rendicionFallida: true,
    })
    expect(banderas).toContain('rendicion_fallida')
  })
})

// --- Cache de seguimientos (la pestaña ya no consulta Andreani en vivo) ---

describe('esSeguimientoTerminal', () => {
  it('Devuelto, Entregado y Retirado son terminales: no se vuelven a consultar', () => {
    expect(esSeguimientoTerminal('Devuelto')).toBe(true)
    expect(esSeguimientoTerminal('Entregado')).toBe(true)
    expect(esSeguimientoTerminal('Retirado')).toBe(true)
  })

  it('un estado en curso o desconocido no es terminal', () => {
    expect(esSeguimientoTerminal('En devolución')).toBe(false)
    expect(esSeguimientoTerminal('Pendiente de ingreso')).toBe(false)
    expect(esSeguimientoTerminal(null)).toBe(false)
  })
})

describe('necesitaConsultaAndreani', () => {
  it('sin fila en cache hay que consultar', () => {
    expect(necesitaConsultaAndreani(undefined)).toBe(true)
  })

  it('cacheado no terminal se re-consulta (el envío sigue vivo)', () => {
    expect(necesitaConsultaAndreani({ estadoActual: 'En devolución' })).toBe(true)
    expect(necesitaConsultaAndreani({ estadoActual: null })).toBe(true)
  })

  it('cacheado terminal no se consulta nunca más', () => {
    expect(necesitaConsultaAndreani({ estadoActual: 'Entregado' })).toBe(false)
    expect(necesitaConsultaAndreani({ estadoActual: 'Devuelto' })).toBe(false)
  })
})

describe('armarSeguimientoCacheado', () => {
  const AHORA = new Date('2026-09-20T21:21:47.683Z')

  it('sin tracking devuelve el seguimiento vacío', () => {
    const s = armarSeguimientoCacheado(null, undefined, AHORA)
    expect(s.tracking).toBeNull()
    expect(s.consultado).toBe(false)
    expect(s.tramos).toEqual([])
    expect(s.consultadoAt).toBeNull()
  })

  it('con tracking pero sin fila en cache queda como no consultado', () => {
    const s = armarSeguimientoCacheado('360003128241560', undefined, AHORA)
    expect(s.tracking).toBe('360003128241560')
    expect(s.consultado).toBe(false)
    expect(s.consultadoAt).toBeNull()
  })

  it('recompone tramos, total y banderas desde los eventos cacheados con "ahora" fresco', () => {
    const { eventos, estadoActual } = parseTimelineAndreani(TIMELINE_DEVOLUCION)
    const row = {
      tracking: '360003128241560',
      estadoActual,
      eventos,
      consultadoAt: '2026-09-19T12:00:00Z',
    }
    const s = armarSeguimientoCacheado('360003128241560', row, AHORA)
    expect(s.consultado).toBe(true)
    expect(s.estadoActual).toBe(estadoActual)
    expect(s.consultadoAt).toBe('2026-09-19T12:00:00Z')
    // los tramos NO quedan congelados al momento de la consulta: el estado en
    // curso se mide contra el "ahora" del render (72 h desde el 17/09 18:21)
    const actual = s.tramos[s.tramos.length - 1]
    expect(actual.enCurso).toBe(true)
    expect(actual.horas).toBeCloseTo(72, 1)
    expect(s.totalHoras).toBeGreaterThan(0)
  })

  it('conserva sucursal de despacho y rendición fallida desde los eventos', () => {
    const eventos = [
      { estado: 'Ingresado', orden: 1, fecha: '2026-09-10T10:00:00', texto: '', sucursal: 'Suc. Córdoba' },
      { estado: 'No retirado', orden: 2, fecha: '2026-09-12T10:00:00', texto: 'Motivo : Direccion Incorrecta', sucursal: null },
    ]
    const s = armarSeguimientoCacheado('360', { tracking: '360', estadoActual: 'En devolución', eventos, consultadoAt: '2026-09-19T12:00:00Z' }, AHORA)
    expect(s.sucursalDespacho).toBe('Suc. Córdoba')
    expect(s.rendicionFallida?.motivo).toBe('Direccion Incorrecta')
  })
})

describe('cierre con motivo «retiro no realizado»', () => {
  it('solo acepta los motivos conocidos', () => {
    expect(esMotivoCierre('retiro_no_realizado')).toBe(true)
    expect(esMotivoCierre('cualquiera')).toBe(false)
    expect(esMotivoCierre(null)).toBe(false)
  })
  it('el tiempo promedio de devolución no cuenta los cierres donde el equipo no volvió', () => {
    const volvio = filaDevolucion({ resueltoAt: '2026-11-05T00:00:00Z', devolucion: seguimiento({ totalHoras: 100 }) })
    const noRetirado = filaDevolucion({ resueltoAt: '2026-11-05T00:00:00Z', resueltoMotivo: 'retiro_no_realizado', devolucion: seguimiento({ totalHoras: 900 }) })
    expect(promedioHorasDevolucion([volvio, noRetirado])).toBe(100)
    expect(promedioHorasDevolucion([noRetirado])).toBe(0)
  })
})

describe('devoluciones de GOmarket', () => {
  const raw = (o: Partial<ReturnGomarketRaw> = {}): ReturnGomarketRaw => ({
    retTracking: '360003312741650', retTrackingCaja2: null, retCreado: '2026-12-30T20:26:36Z', modalidad: 'home',
    retiroEstado: 'scheduled', retiroDesde: '2026-12-31T12:00:00Z', retiroHasta: '2026-12-31T21:00:00Z', error: null,
    orderNumber: 'GM-2SYXAZ', gocuotasOrderId: '123', cliente: 'Cliente', dni: null, orderStatus: 'fulfilled',
    outTracking: '360003302082440', items: [{ titulo: 'Ventilador', cantidad: 2 }, { titulo: 'Plancha', cantidad: 1 }], ...o,
  })
  it('arma la fila sin IMEI ni estado de Pedro, con los dos seguimientos y la ventana de retiro', () => {
    const f = filaDevolucionGomarket(raw(), undefined, seguimiento({ tracking: '360003302082440', estadoActual: 'Entregado' }), seguimiento({ tracking: '360003312741650', estadoActual: 'Pendiente de retiro', tramos: [{ estado: 'x', desde: '', hasta: null, horas: 1 }] as never }))
    expect(f).toMatchObject({
      origen: 'gomarket', orderNumber: 'GM-2SYXAZ', producto: '2× Ventilador · 1× Plancha', imei: null, pedroEstado: null, banderaPedro: null,
      inventarioStatus: null, trustonicObservado: null, pedidaWebhook: null, origenManual: false, trackingManual: false,
      resueltoAt: null, recibidoWhGo: false, ordenAnulada: false, banderas: [],
      retiro: { modalidad: 'home', estado: 'scheduled', desde: '2026-12-31T12:00:00Z', hasta: '2026-12-31T21:00:00Z', error: null },
    })
    expect(f.devolucion.tracking).toBe('360003312741650')
    expect(f.entrega.tracking).toBe('360003302082440')
  })
  it('toma los tildes manuales y marca la orden cancelada como anulada', () => {
    const f = filaDevolucionGomarket(raw({ orderStatus: 'cancelled' }), { recibidoWhGo: true, resueltoAt: '2027-01-02T10:00:00Z', resueltoMotivo: 'retiro_no_realizado' }, seguimiento(), seguimiento())
    expect(f).toMatchObject({ recibidoWhGo: true, resueltoAt: '2027-01-02T10:00:00Z', resueltoMotivo: 'retiro_no_realizado', ordenAnulada: true })
  })
  it('una devolución sin movimientos en Andreani lleva la alerta de sin movimiento', () => {
    expect(filaDevolucionGomarket(raw(), undefined, seguimiento(), seguimiento()).banderas).toEqual(['devolucion_sin_movimiento'])
  })
  it('por pedido deja la devolución más reciente, solo de GOmarket', () => {
    const vieja = filaDevolucionGomarket(raw({ retTracking: '111111111', retCreado: '2026-12-29T10:00:00Z' }), undefined, seguimiento(), seguimiento({ tracking: '111111111' }))
    const nueva = filaDevolucionGomarket(raw(), undefined, seguimiento(), seguimiento({ tracking: '360003312741650' }))
    const r = devolucionesGomarketPorPedido([vieja, nueva, filaDevolucion({ orderNumber: 'SO-1' })])
    expect(Object.keys(r)).toEqual(['GM-2SYXAZ'])
    expect(r['GM-2SYXAZ']).toEqual({ tracking: '360003312741650', pedidaAt: '2026-12-30T20:26:36Z', retiro: nueva.retiro })
  })
  it('describe el retiro en hora argentina', () => {
    expect(textoRetiro({ modalidad: 'home', estado: 'scheduled', desde: '2026-12-31T12:00:00Z', hasta: '2026-12-31T21:00:00Z', error: null })).toBe('Retiro a domicilio 31/12 de 9 a 18 h')
    expect(textoRetiro({ modalidad: 'branch', estado: null, desde: null, hasta: null, error: null })).toBe('El cliente la lleva a una sucursal')
    expect(textoRetiro({ modalidad: 'home', estado: null, desde: null, hasta: null, error: null })).toBe('Retiro a domicilio sin fecha')
  })
})

describe('qué pedido se puede cargar a mano', () => {
  it('reconoce pedidos de la tienda, de GOmarket y órdenes GOcuotas', () => {
    expect(tipoPedidoDevolucion('SO-58V423')).toBe('so')
    expect(tipoPedidoDevolucion('GM-2SYXAZ')).toBe('gm')
    expect(tipoPedidoDevolucion('20819900')).toBe('gocuotas')
    expect(tipoPedidoDevolucion('hola')).toBeNull()
  })
})
