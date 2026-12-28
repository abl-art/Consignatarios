import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261228_egresos_desde_facturas.sql'),
  'utf8',
).toLowerCase()

describe('migración egresos desde facturas', () => {
  it('va en una sola transacción', () => {
    expect(sql).toMatch(/^[\s\S]*\nbegin;[\s\S]*\ncommit;\s*$/)
  })

  it('crea la tabla de comprobantes de forma idempotente', () => {
    expect(sql).toContain('create table if not exists pedido_comprobantes')
  })

  it('agrega las cinco columnas con add column if not exists', () => {
    for (const col of ['origen', 'comprobante_id', 'tramo', 'editado_manual']) {
      expect(sql).toMatch(new RegExp(`add column if not exists ${col}\\b`))
    }
    expect(sql).toMatch(/add column if not exists plazo_dias\b/)
  })

  it('tiene el índice único (comprobante_id, tramo)', () => {
    expect(sql).toMatch(/create unique index if not exists[^;]*\(comprobante_id, tramo\)/)
  })

  it('habilita RLS', () => {
    expect(sql).toContain('enable row level security')
  })

  it('el backfill de plazo_dias tolera JSON inválido', () => {
    expect(sql).toContain('exception when')
  })

  it('solo agrega: sin drop ni delete from', () => {
    expect(sql).not.toContain('drop ')
    expect(sql).not.toContain('delete from')
  })
})
