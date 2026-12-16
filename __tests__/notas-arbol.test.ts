import { describe, it, expect } from 'vitest'
import { armarArbol, rutaDe, descendientes, puedeMover, type Nodo } from '@/lib/notas-arbol'

const n = (id: string, parentId: string | null, orden = 0): Nodo =>
  ({ id, parentId, titulo: id.toUpperCase(), contenido: '', orden, version: 1, updatedAt: '' })

// a > b > c > d > e (5 niveles); x > y
const nodos = [n('e', 'd'), n('d', 'c'), n('c', 'b'), n('b', 'a'), n('a', null, 2), n('x', null, 1), n('y', 'x')]

describe('armarArbol', () => {
  it('anida, numera niveles y respeta el orden', () => {
    const arbol = armarArbol(nodos)
    expect(arbol.map(r => r.id)).toEqual(['x', 'a'])
    expect(arbol[1].hijos[0].hijos[0].hijos[0].hijos[0]).toMatchObject({ id: 'e', nivel: 5, hijos: [] })
  })
  it('descarta huérfanos con toda su rama', () => {
    expect(armarArbol(nodos.filter(x => x.id !== 'b')).map(r => [r.id, r.hijos.length])).toEqual([['x', 1], ['a', 0]])
  })
})

describe('rutaDe', () => {
  it('arma la ruta desde la raíz', () => expect(rutaDe(nodos, 'c')).toBe('A > B > C'))
  it('es vacía si el nodo no existe o no se ve', () => {
    expect(rutaDe(nodos, 'zz')).toBe('')
    expect(rutaDe(nodos.filter(x => x.id !== 'a'), 'c')).toBe('')
  })
})

it('descendientes trae toda la rama sin el nodo', () => {
  expect(descendientes(nodos, 'b').sort()).toEqual(['c', 'd', 'e'])
  expect(descendientes(nodos, 'e')).toEqual([])
})

describe('puedeMover', () => {
  it('respeta los 5 niveles contando la rama', () => {
    expect(puedeMover(nodos, 'y', 'd')).toBe(true)
    expect(puedeMover(nodos, 'y', 'e')).toBe(false)
    expect(puedeMover(nodos, 'x', 'c')).toBe(true)
    expect(puedeMover(nodos, 'x', 'd')).toBe(false)
  })
  it('no permite moverse a sí mismo ni a un descendiente', () => {
    expect(puedeMover(nodos, 'a', 'a')).toBe(false)
    expect(puedeMover(nodos, 'b', 'd')).toBe(false)
  })
  it('permite la raíz y rechaza destinos inexistentes', () => {
    expect(puedeMover(nodos, 'b', null)).toBe(true)
    expect(puedeMover(nodos, 'b', 'zz')).toBe(false)
    expect(puedeMover(nodos, 'zz', null)).toBe(false)
  })
})
