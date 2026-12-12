// El Supabase en memoria de los tests de Confirmar tiene que fallar donde
// Postgres falla (revisión M4): si no, un test verde esconde un error real.
import { describe, it, expect } from 'vitest'
import { crearSupabaseFalso, UNICAS_IMPORTAR } from './helpers/supabase-falso'

type Cli = { from: (t: string) => { upsert: (p: unknown, o?: unknown) => PromiseLike<{ error: { code?: string } | null }> } }
const cli = (s: ReturnType<typeof crearSupabaseFalso>) => s.cliente as unknown as Cli

describe('supabase-falso (M4)', () => {
  it('onConflict sobre columnas sin clave única declarada: falla como Postgres (42P10)', async () => {
    const s = crearSupabaseFalso(UNICAS_IMPORTAR)
    const r = await cli(s).from('compras_altas').upsert([{ plataforma: 'gocelular', sku: 'A' }], { onConflict: 'sku' })
    expect(r.error).toMatchObject({ code: '42P10' })
    expect(s.db.compras_altas ?? []).toEqual([])
    // Las declaradas (en cualquier orden) y la clave primaria andan
    expect((await cli(s).from('compras_altas').upsert([{ plataforma: 'gocelular', sku: 'A' }], { onConflict: 'sku, plataforma' })).error).toBeNull()
    expect((await cli(s).from('compras_altas').upsert([{ id: 'x', plataforma: 'gocelular', sku: 'B' }], { onConflict: 'id' })).error).toBeNull()
    expect((await cli(s).from('compras_producto_extra').upsert([{ producto_id: 'p' }], { onConflict: 'producto_id' })).error).toBeNull()
  })

  it('un upsert que actualiza no puede repetir la clave dentro del mismo lote (21000); con ignoreDuplicates sí', async () => {
    const s = crearSupabaseFalso(UNICAS_IMPORTAR)
    const lote = [{ plataforma: 'gocelular', sku: 'A', color: 'rojo' }, { plataforma: 'gocelular', sku: 'A', color: 'azul' }]
    const r = await cli(s).from('compras_altas').upsert(lote, { onConflict: 'plataforma,sku' })
    expect(r.error).toMatchObject({ code: '21000' })
    expect(s.db.compras_altas ?? []).toEqual([])
    expect((await cli(s).from('compras_altas').upsert(lote, { onConflict: 'plataforma,sku', ignoreDuplicates: true })).error).toBeNull()
    expect(s.db.compras_altas.map(a => a.color)).toEqual(['rojo'])
  })
})
