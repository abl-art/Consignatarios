import { test, expect } from 'vitest'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { CATALOGO } from '@/lib/permisos-catalogo'

// /usuarios es la única excepción a propósito: es el panel de administración
// de usuarios y permisos en sí (Task 8), gateado por requireSuperAdmin() —
// no por el sistema de permisos Ver/Operar que este mismo catálogo describe
// (un super admin siempre entra; nadie más debería, catalogado o no).
const EXCEPCIONES_SIN_CATALOGO = ['usuarios']

test('toda ruta top-level de app/(admin) está catalogada (salvo excepciones documentadas)', () => {
  const base = join(__dirname, '..', 'app', '(admin)')
  const dirs = readdirSync(base).filter(d => statSync(join(base, d)).isDirectory())
  const rutasCatalogo = new Set(
    CATALOGO.flatMap(s => [s.href, ...s.subitems.map(i => i.ruta ?? '')]).map(r => r.split('/')[1])
  )
  for (const dir of dirs) {
    if (EXCEPCIONES_SIN_CATALOGO.includes(dir)) continue
    expect(rutasCatalogo).toContain(dir)
  }
})

test('finanzas tiene las 10 pestañas con los ids reales', () => {
  const fin = CATALOGO.find(s => s.id === 'finanzas')!
  const tabs = fin.subitems.filter(i => i.tab).map(i => i.tab)
  expect(tabs).toEqual(['flujo', 'egresos', 'deuda', 'indicadores', 'dpd', 'vintage', 'cosechas', 'simulador', 'precios', 'resultado'])
})

test('ids de sección únicos y subitems únicos por sección', () => {
  const ids = CATALOGO.map(s => s.id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const s of CATALOGO) {
    const sub = s.subitems.map(i => i.id)
    expect(new Set(sub).size).toBe(sub.length)
  }
})

test('compras tiene el subitem "Importar lista" (operar) en /compras/importar', () => {
  const compras = CATALOGO.find(s => s.id === 'compras')!
  expect(compras.subitems.find(i => i.id === 'importar')).toEqual({
    id: 'importar', label: 'Importar lista', ruta: '/compras/importar', operar: true,
  })
})

test('compras tiene el subitem "Notas de pedido" (operar) en /compras/notas, después de Importar lista', () => {
  const compras = CATALOGO.find(s => s.id === 'compras')!
  expect(compras.subitems.find(i => i.id === 'notas')).toEqual({
    id: 'notas', label: 'Notas de pedido', ruta: '/compras/notas', operar: true,
  })
  const ids = compras.subitems.map(i => i.id)
  expect(ids.indexOf('notas')).toBe(ids.indexOf('importar') + 1)
})
