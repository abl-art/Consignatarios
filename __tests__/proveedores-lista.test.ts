import { describe, it, expect } from 'vitest'
import { filtrarProveedores, pesosEnteros, waWebLink } from '@/lib/proveedores-lista'

const LISTA = [
  { nombre: 'BGH S.A.', cuit: '30-50361289-1' },
  { nombre: 'Électro Sur', cuit: '30712345678' },
  { nombre: 'Syna', cuit: null },
]

describe('filtrarProveedores', () => {
  it('sin búsqueda devuelve todo', () => {
    expect(filtrarProveedores(LISTA, '   ')).toEqual(LISTA)
  })
  it('por nombre: sin mayúsculas ni acentos', () => {
    expect(filtrarProveedores(LISTA, 'bgh').map(p => p.nombre)).toEqual(['BGH S.A.'])
    expect(filtrarProveedores(LISTA, 'electro SUR').map(p => p.nombre)).toEqual(['Électro Sur'])
  })
  it('por CUIT: con o sin guiones, de los dos lados', () => {
    expect(filtrarProveedores(LISTA, '3050361').map(p => p.nombre)).toEqual(['BGH S.A.'])
    expect(filtrarProveedores(LISTA, '30-7123').map(p => p.nombre)).toEqual(['Électro Sur'])
    expect(filtrarProveedores(LISTA, '30').map(p => p.nombre)).toEqual(['BGH S.A.', 'Électro Sur'])
  })
  it('un proveedor sin CUIT no aparece al buscar números; sin coincidencias, vacío', () => {
    expect(filtrarProveedores(LISTA, '999')).toEqual([])
    expect(filtrarProveedores(LISTA, 'zzz')).toEqual([])
  })
})

describe('pesosEnteros', () => {
  it('miles con punto, negativos y vacío', () => {
    expect(pesosEnteros(50000000)).toBe('$ 50.000.000')
    expect(pesosEnteros(-1250.4)).toBe('−$ 1.250')
    expect(pesosEnteros(0)).toBe('$ 0')
    expect(pesosEnteros(null)).toBe('—')
  })
})

describe('waWebLink', () => {
  it('arma el link de WhatsApp Web con 549 adelante, venga como venga el número', () => {
    expect(waWebLink('1155551234')).toBe('https://web.whatsapp.com/send?phone=5491155551234')
    expect(waWebLink('+54 9 11 5555-1234')).toBe('https://web.whatsapp.com/send?phone=5491155551234')
    expect(waWebLink('+541155551234')).toBe('https://web.whatsapp.com/send?phone=5491155551234')
  })
  it('vacío o incompleto: sin link', () => {
    expect(waWebLink('')).toBeNull()
    expect(waWebLink(null)).toBeNull()
    expect(waWebLink('+54911')).toBeNull()
  })
})
