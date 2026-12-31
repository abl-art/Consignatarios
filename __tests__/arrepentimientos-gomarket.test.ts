import { describe, it, expect } from 'vitest'
import { raw } from './helpers/pedido-gomarket-raw'
import { armarPedidosGomarket } from '@/lib/envios-gomarket'
import { separarArrepGomarket, validarGestionArrepGomarket, puedeAnularOrdenGomarket, type GestionArrepGomarket } from '@/lib/arrepentimientos-gomarket'

const gestion = (orderNumber: string): GestionArrepGomarket => ({
  orderNumber, accion: 'Rescate pedido a Andreani', nota: null, gestionadoAt: '2026-12-12T10:00:00Z', gestionadoPor: 'x@gocuotas.com',
})

describe('separarArrepGomarket', () => {
  const pedidos = armarPedidosGomarket([
    raw({ orderNumber: 'GM-AAA', groupId: 'a' }),
    raw({ orderNumber: 'GM-BBB', groupId: 'b', withdrawalRequestedAt: '2026-12-10T10:00:00Z', groupStatus: 'accepted' }),
    raw({ orderNumber: 'GM-CCC', groupId: 'c', withdrawalRequestedAt: '2026-12-08T10:00:00Z', groupStatus: 'in_transit' }),
    raw({ orderNumber: 'GM-DDD', groupId: 'd', withdrawalRequestedAt: '2026-12-09T10:00:00Z', groupStatus: 'accepted' }),
    raw({ orderNumber: 'GM-EEE', groupId: 'e', withdrawalRequestedAt: '2026-12-05T10:00:00Z', groupStatus: 'cancelled' }),
    raw({ orderNumber: 'GM-FFF', groupId: 'f', withdrawalRequestedAt: '2026-12-11T10:00:00Z', groupStatus: 'cancelled' }),
  ], '2026-12-14T15:00:00Z')
  const nums = (l: { orderNumber: string }[]) => l.map(p => p.orderNumber)

  it('reparte en sin gestionar, gestionados y resueltos; ignora los que no pidieron arrepentimiento', () => {
    const r = separarArrepGomarket(pedidos, { 'GM-DDD': gestion('GM-DDD') })
    expect(nums(r.sinGestionar)).toEqual(['GM-CCC', 'GM-BBB']) // el pedido más viejo arriba
    expect(nums(r.gestionados)).toEqual(['GM-DDD'])
    expect(nums(r.resueltos)).toEqual(['GM-FFF', 'GM-EEE']) // el más reciente arriba
  })
  it('un pedido con la devolución ya pedida sale de sin gestionar aunque nadie lo haya marcado', () => {
    const r = separarArrepGomarket(pedidos, { 'GM-DDD': gestion('GM-DDD') }, new Set(['GM-CCC', 'GM-EEE']))
    expect(nums(r.sinGestionar)).toEqual(['GM-BBB'])
    expect(nums(r.gestionados)).toEqual(['GM-CCC', 'GM-DDD'])
    expect(nums(r.resueltos)).toEqual(['GM-FFF', 'GM-EEE'])
  })
  it('una gestión sobre un pedido ya resuelto no lo saca de resueltos', () => {
    const r = separarArrepGomarket(pedidos, { 'GM-EEE': gestion('GM-EEE') })
    expect(nums(r.resueltos)).toContain('GM-EEE')
    expect(r.gestionados).toEqual([])
  })
})

describe('validarGestionArrepGomarket', () => {
  it('acepta una gestión válida', () => {
    expect(validarGestionArrepGomarket('GM-N5M342', 'Rescate pedido a Andreani', '')).toBeNull()
  })
  it('rechaza pedido mal formado, acción fuera de lista, nota larga y «Otro» sin nota', () => {
    expect(validarGestionArrepGomarket('123', 'Rescate pedido a Andreani', '')).not.toBeNull()
    expect(validarGestionArrepGomarket('GM-N5M342', 'Inventada', '')).not.toBeNull()
    expect(validarGestionArrepGomarket('GM-N5M342', 'Rescate pedido a Andreani', 'x'.repeat(501))).not.toBeNull()
    expect(validarGestionArrepGomarket('GM-N5M342', 'Otro', '  ')).not.toBeNull()
    expect(validarGestionArrepGomarket('GM-N5M342', 'Otro', 'habló con Yami')).toBeNull()
  })
})

describe('puedeAnularOrdenGomarket', () => {
  const base = { arrepentimiento: 'pendiente' as const, gocuotasOrderId: '123', etapa: 'aceptado' as const }
  it('permite anular un pendiente con orden que todavía no salió', () => {
    expect(puedeAnularOrdenGomarket(base)).toEqual({ ok: true })
    expect(puedeAnularOrdenGomarket({ ...base, etapa: 'en_cola' }).ok).toBe(true)
  })
  it('bloquea sin arrepentimiento pendiente, sin orden, en viaje o entregado', () => {
    expect(puedeAnularOrdenGomarket({ ...base, arrepentimiento: 'resuelto' }).ok).toBe(false)
    expect(puedeAnularOrdenGomarket({ ...base, arrepentimiento: null }).ok).toBe(false)
    expect(puedeAnularOrdenGomarket({ ...base, gocuotasOrderId: null }).ok).toBe(false)
    expect(puedeAnularOrdenGomarket({ ...base, etapa: 'en_transito' }).ok).toBe(false)
    expect(puedeAnularOrdenGomarket({ ...base, etapa: 'expedido' }).ok).toBe(false)
    expect(puedeAnularOrdenGomarket({ ...base, etapa: 'entregado' }).ok).toBe(false)
  })
})
