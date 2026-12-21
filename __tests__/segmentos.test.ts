import { describe, it, expect } from 'vitest'
import { armarMixSegmentos, unirCompradores, condicionesMixSegmentos, ordenarFilasMix, parseSegmentoOficial, type CompradorCanal } from '@/lib/segmentos'
import { CLIENT_IDS_PROPIOS } from '@/lib/client-ids'

const u = (user_id: string, propia: boolean, terceros: boolean, gomarket = false): CompradorCanal => ({
  user_id,
  compro_propia: propia,
  compro_terceros: terceros,
  compro_gomarket: gomarket,
})
const SIN = { propia: 0, terceros: 0, gomarket: 0, total: 0 }

describe('armarMixSegmentos', () => {
  it('agrupa por segmento contando cada canal por separado y el total una vez', () => {
    const segmentos = new Map<string, string | null>([
      ['1', 'A1'],
      ['2', 'A1'],
      ['3', 'B4'],
    ])
    const mix = armarMixSegmentos([u('1', true, false), u('2', false, true), u('3', true, true)], segmentos)
    expect(mix.get('A1')).toEqual({ propia: 1, terceros: 1, gomarket: 0, total: 2, deGocuotas: SIN })
    // Compró en ambos canales: cuenta en los dos, pero una sola vez en total
    expect(mix.get('B4')).toEqual({ propia: 1, terceros: 1, gomarket: 0, total: 1, deGocuotas: SIN })
  })

  it('manda a S/D a los usuarios sin segmento o fuera del mapa', () => {
    const segmentos = new Map<string, string | null>([['1', null]])
    const mix = armarMixSegmentos([u('1', true, false), u('99', false, true)], segmentos)
    expect(mix.get('S/D')).toEqual({ propia: 1, terceros: 1, gomarket: 0, total: 2, deGocuotas: SIN })
    expect(mix.size).toBe(1)
  })

  it('GOmarket es un canal más: cuenta aparte y una sola vez en el total', () => {
    const mix = armarMixSegmentos([u('1', true, false, true), u('2', false, false, true)], new Map([['1', 'A1'], ['2', 'A1']]))
    expect(mix.get('A1')).toMatchObject({ propia: 1, terceros: 0, gomarket: 2, total: 2 })
  })

  it('separa por canal cuántos segmentos vienen de GOcuotas; el resto es cálculo propio', () => {
    const segmentos = new Map<string, string | null>([['1', 'A1'], ['2', 'A1'], ['3', 'A1'], ['4', null]])
    const mix = armarMixSegmentos(
      [u('1', true, false), u('2', true, true), u('3', false, false, true), u('4', true, false)],
      segmentos,
      new Set(['1', '3', '4', '99']),
    )
    expect(mix.get('A1')).toMatchObject({ propia: 2, terceros: 1, gomarket: 1, total: 3 })
    expect(mix.get('A1')?.deGocuotas).toEqual({ propia: 1, terceros: 0, gomarket: 1, total: 2 })
    // Sin segmento no hay fuente, aunque el usuario figure como oficial
    expect(mix.get('S/D')?.deGocuotas).toEqual(SIN)
  })

  it('sin compradores devuelve mapa vacío', () => {
    expect(armarMixSegmentos([], new Map()).size).toBe(0)
  })
})

describe('unirCompradores', () => {
  it('marca a quien ya compraba en otro canal y agrega a los que solo compraron en GOmarket', () => {
    const r = unirCompradores([u('1', true, false), u('2', false, true)], ['1', '3', '3'])
    expect(r).toEqual([u('1', true, false, true), u('2', false, true, false), u('3', false, false, true)])
  })
})

describe('condicionesMixSegmentos', () => {
  it('solo fechas: rango con params posicionales', () => {
    expect(condicionesMixSegmentos({ desde: '2026-09-01', hasta: '2026-09-15' })).toEqual({
      where: `(order_delivered_at AT TIME ZONE INTERVAL '-03:00')::date BETWEEN $1::date AND $2::date`,
      params: ['2026-09-01', '2026-09-15'],
    })
  })

  it('merchant y store sin fechas arrancan en $1', () => {
    expect(condicionesMixSegmentos({ clientId: '6576000', storeId: '187' })).toEqual({
      where: `client_id::text = $1 AND store_id::text = $2`,
      params: ['6576000', '187'],
    })
  })

  it('fechas + merchant + store combinados numeran en orden', () => {
    const r = condicionesMixSegmentos({ desde: '2026-01-01', hasta: '2026-12-31', clientId: '6519178', storeId: '42' })
    expect(r?.where).toContain('client_id::text = $3')
    expect(r?.where).toContain('store_id::text = $4')
    expect(r?.params).toEqual(['2026-01-01', '2026-12-31', '6519178', '42'])
  })

  it('rechaza filtros inválidos: sin filtros, fechas incoherentes o a medias, ids no numéricos y clients propios', () => {
    expect(condicionesMixSegmentos({})).toBeNull()
    expect(condicionesMixSegmentos({ desde: '2026-09-15', hasta: '2026-09-01' })).toBeNull()
    expect(condicionesMixSegmentos({ desde: '2026-09-01' })).toBeNull()
    expect(condicionesMixSegmentos({ desde: 'ayer', hasta: '2026-09-01' })).toBeNull()
    expect(condicionesMixSegmentos({ clientId: '7110111' })).toBeNull() // GOmarket tampoco es merchant tercero
    expect(condicionesMixSegmentos({ clientId: `1' OR '1'='1` })).toBeNull()
    expect(condicionesMixSegmentos({ storeId: 'abc' })).toBeNull()
    expect(condicionesMixSegmentos({ clientId: CLIENT_IDS_PROPIOS[0] })).toBeNull()
  })
})

describe('ordenarFilasMix', () => {
  it('ordena alfabéticamente con S/D al final y no muta la entrada', () => {
    const filas = [
      { segmento: 'S/D' },
      { segmento: 'B2' },
      { segmento: 'A4' },
    ]
    const ordenadas = ordenarFilasMix(filas)
    expect(ordenadas.map(f => f.segmento)).toEqual(['A4', 'B2', 'S/D'])
    expect(filas.map(f => f.segmento)).toEqual(['S/D', 'B2', 'A4'])
  })
})

describe('parseSegmentoOficial', () => {
  it('acepta los 16 códigos A1–D4 y normaliza espacios y minúsculas', () => {
    expect(parseSegmentoOficial('C4')).toEqual({ segmento: 'C4', letra: 'C', numero: 4 })
    expect(parseSegmentoOficial(' b2 ')).toEqual({ segmento: 'B2', letra: 'B', numero: 2 })
  })

  it('rechaza null, vacío, códigos desconocidos y tipos raros', () => {
    expect(parseSegmentoOficial(null)).toBeNull()
    expect(parseSegmentoOficial('')).toBeNull()
    expect(parseSegmentoOficial('E1')).toBeNull()
    expect(parseSegmentoOficial('A5')).toBeNull()
    expect(parseSegmentoOficial('A12')).toBeNull()
    expect(parseSegmentoOficial(42)).toBeNull()
  })
})
