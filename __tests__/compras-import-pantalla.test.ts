import { describe, it, expect } from 'vitest'
import {
  asignarCampo,
  detectarHojaYPerfil,
  filtrarFilas,
  numeroAr,
  paginar,
  porcentajeAr,
  precioAr,
  detectarFormatoNumero,
  errorTamanoVistaPrevia,
  LIMITE_CUERPO_VISTA_PREVIA,
  filtrarParaRevisar,
  esParaRevisar,
  aplicarClasificaciones,
  clasificacionCorregida,
  filasPorRegla,
} from '@/lib/compras-import/pantalla'
import type { FilaVistaPrevia } from '@/lib/compras-import/vista-previa'

function f(n: number, p: Partial<FilaVistaPrevia> = {}): FilaVistaPrevia {
  return {
    fila: n, filasFusionadas: [], codigo: null, codigoProvisorio: null, clave: `K${n}`, descripcion: '', marca: null,
    color: null, categoriaProveedor: null, ean: null,
    precio: { original: 1, neto: 1, moneda: 'ARS', incluyeIva: false, alicuotaIva: 21, cotizacion: null, costoPesos: 1 },
    cruce: { nivel: 'nuevo', paso: null, productoId: null, sugeridoId: null, candidatos: [], skuColor: null, nombresNoSeParecen: false, motivo: '' },
    estado: 'nuevo', motivos: [], avisos: [], comparadoContra: null, precioAnterior: null, variacionPct: null, costoActual: null,
    variacionPesosPct: null, vistoEl: null, costoCargadoAMano: false, conBono: false, aplicarPorDefecto: false,
    clasificacion: null, original: {}, ...p,
  }
}

describe('filtrarFilas', () => {
  const filas = [
    f(2, { descripcion: 'Samsung Galaxy A36 Negro', codigo: 'SM-A366', estado: 'sin_cambios', cruce: { ...f(0).cruce, nivel: 'seguro', productoId: 'p1' } }),
    f(3, { descripcion: 'Cable USB-C 1m', codigo: '1001', estado: 'nuevo' }),
    f(4, { descripcion: 'Heladera Philco', estado: 'error', categoriaProveedor: 'LÍNEA BLANCA' }),
  ]
  const nombres = (id: string) => (id === 'p1' ? 'Galaxy A36 256GB' : null)

  it('sin filtro devuelve todo', () => {
    expect(filtrarFilas(filas, null, '')).toHaveLength(3)
  })
  it('por estado', () => {
    expect(filtrarFilas(filas, 'error', '').map(x => x.fila)).toEqual([4])
  })
  it('busca sin acentos ni mayúsculas, todas las palabras, en código y categoría', () => {
    expect(filtrarFilas(filas, null, 'linea blanca').map(x => x.fila)).toEqual([4])
    expect(filtrarFilas(filas, null, '1001').map(x => x.fila)).toEqual([3])
    expect(filtrarFilas(filas, null, 'cable heladera')).toHaveLength(0)
  })
  it('busca en el nombre del producto cruzado', () => {
    expect(filtrarFilas(filas, null, '256gb', nombres).map(x => x.fila)).toEqual([2])
  })
  it('estado y búsqueda se combinan', () => {
    expect(filtrarFilas(filas, 'nuevo', 'samsung')).toHaveLength(0)
  })
})

describe('paginar', () => {
  const items = Array.from({ length: 1201 }, (_, i) => i)
  it('500 por página y la última con el resto', () => {
    expect(paginar(items, 1)).toMatchObject({ pagina: 1, paginas: 3 })
    expect(paginar(items, 3).items).toEqual([1000 + 0, ...Array.from({ length: 200 }, (_, i) => 1001 + i)])
  })
  it('acota la página pedida', () => {
    expect(paginar(items, 99).pagina).toBe(3)
    expect(paginar(items, 0).pagina).toBe(1)
    expect(paginar([], 1)).toEqual({ items: [], pagina: 1, paginas: 1 })
  })
})

describe('formato', () => {
  it('números, precios y porcentajes a la argentina', () => {
    expect(numeroAr(1234567.5)).toBe('1.234.567,50')
    expect(numeroAr(412000)).toBe('412.000')
    expect(precioAr(300, 'USD')).toBe('USD 300')
    expect(precioAr(null, 'ARS')).toBe('—')
    expect(porcentajeAr(0.73)).toBe('+0,73%')
    expect(porcentajeAr(-5)).toBe('-5%')
  })
})

describe('detectarHojaYPerfil', () => {
  const lista = [['Lista'], ['Código', 'Descripción', 'Precio'], ['A', 'X', 1]]
  const otra = [['nada']]
  const firma = 'codigo|descripcion|precio'

  it('aplica el perfil cuya hoja y fila de encabezado dan la misma firma', () => {
    const r = detectarHojaYPerfil(
      [{ nombre: 'Portada', matriz: otra }, { nombre: 'Precios', matriz: lista }],
      [{ id: 'p', firma_encabezados: firma, hoja: 'Precios', fila_encabezado: 1, columnas: { codigo: 0, descripcion: 1, precio: 2 } }],
    )
    expect(r).toMatchObject({ hoja: 'Precios', filaEncabezado: 1, firma, perfil: { id: 'p' } })
  })
  it('si la firma cambió, no aplica ningún perfil y propone lo detectado', () => {
    const r = detectarHojaYPerfil(
      [{ nombre: 'Precios', matriz: [['Cod', 'Detalle', 'Precio', 'Marca'], ['A', 'X', 1, 'M']] }],
      [{ id: 'p', firma_encabezados: firma, hoja: 'Precios', fila_encabezado: 1, columnas: {} }],
    )
    expect(r).toMatchObject({ hoja: 'Precios', filaEncabezado: 0, firma: 'cod|detalle|precio|marca', perfil: null })
  })
  it('sin perfiles: hoja con más precios y encabezado detectado', () => {
    expect(detectarHojaYPerfil([{ nombre: 'Portada', matriz: otra }, { nombre: 'Precios', matriz: lista }], []))
      .toMatchObject({ hoja: 'Precios', filaEncabezado: 1, perfil: null })
  })
  it('sin hojas: null', () => {
    expect(detectarHojaYPerfil([], [])).toBeNull()
  })
})

describe('asignarCampo', () => {
  it('cada campo en una sola columna y cada columna con un solo campo', () => {
    expect(asignarCampo({ codigo: 0, precio: 2 }, 1, 'codigo')).toEqual({ codigo: 1, precio: 2 })
    expect(asignarCampo({ codigo: 0, precio: 2 }, 0, 'precio')).toEqual({ precio: 0 })
    expect(asignarCampo({ codigo: 0, precio: 2 }, 2, '')).toEqual({ codigo: 0 })
  })
})

describe('correcciones de la revisión', () => {
  it('1: sin señal clara no se propone formato ("1,250" de EE.UU. no se lee 1,25)', () => {
    expect(detectarFormatoNumero(['1,250', '2,500'])).toBeNull()
    expect(detectarFormatoNumero([412000, '1000', null])).toBeNull()
    expect(detectarFormatoNumero(['1,234.56', '1.234,56'])).toBeNull() // empate: no adivina
    expect(detectarFormatoNumero(['1.234,56', '$ 300,00'])).toBe('coma')
    expect(detectarFormatoNumero(['1,234.56', 'USD 12.50'])).toBe('punto')
  })
  it('14: cuerpo de la vista previa más grande que el límite → mensaje claro', () => {
    expect(errorTamanoVistaPrevia({ filas: [{ a: 'x' }] })).toBeNull()
    const grande = { filas: [{ descripcion: 'x'.repeat(LIMITE_CUERPO_VISTA_PREVIA) }] }
    expect(errorTamanoVistaPrevia(grande)).toMatch(/^La lista es demasiado grande para la vista previa: /)
  })
})

describe('clasificación en la pantalla (paso 2a)', () => {
  const cl = (semaforo: 'verde' | 'amarillo' | 'rojo') => ({
    plataforma: 'gocelular' as const, grupo: 'Addons' as const, categoria: null, categoriaId: null,
    confianza: semaforo === 'verde' ? 90 : semaforo === 'amarillo' ? 60 : 0, semaforo, origen: 'palabras_clave' as const, capa: 4 as const, opciones: [], motivo: '',
  })
  const filas = [f(2, { clasificacion: cl('verde') }), f(3, { clasificacion: cl('amarillo') }), f(4, { clasificacion: cl('rojo') }), f(5)]

  it('"Para revisar" deja solo amarillas y rojas', () => {
    expect(filtrarParaRevisar(filas, true).map(x => x.fila)).toEqual([3, 4])
    expect(filtrarParaRevisar(filas, false)).toHaveLength(4)
    expect(filas.filter(esParaRevisar)).toHaveLength(2)
  })

  it('una corrección se ve enseguida en verde, origen corrección, con el nombre de la categoría', () => {
    const cats = [{ id: '11', name: 'TV, sonido y electrónicos' }]
    const over = { 3: clasificacionCorregida({ plataforma: 'gomarket', grupo: null, categoriaId: '11' }, cats) }
    const [a, b] = aplicarClasificaciones(filas.slice(0, 2), over)
    expect(a).toBe(filas[0])
    expect(b.clasificacion).toMatchObject({ plataforma: 'gomarket', categoria: 'TV, sonido y electrónicos', categoriaId: '11', confianza: 100, semaforo: 'verde', origen: 'correccion' })
    expect(filas[1].clasificacion?.semaforo).toBe('amarillo')
  })

  it('una regla nueva se aplica en la pantalla a las filas que toca, sin volver a pedir la vista previa', () => {
    const cats = [{ id: '11', name: 'TV, sonido y electrónicos' }]
    const lista = [
      f(2, { descripcion: 'Parlante Philips', clasificacion: cl('amarillo') }),
      f(3, { descripcion: 'Soporte para parlante', clasificacion: cl('amarillo') }),
      f(4, { descripcion: 'Parlante JBL', clasificacion: { ...cl('verde'), origen: 'catalogo', capa: 2 } }),
      f(5, { descripcion: 'Parlante Sony', clasificacion: { ...cl('verde'), origen: 'correccion', capa: 1 } }),
      f(6, { descripcion: 'Heladera', clasificacion: cl('amarillo') }),
      f(7, { descripcion: 'Barra', categoriaProveedor: 'AUDIO', clasificacion: cl('rojo') }),
    ]
    const destino = { plataforma: 'gomarket' as const, grupo: null, categoriaId: '11' }
    const pat = filasPorRegla(lista, { tipo: 'patron', valor: 'parlante', destino }, cats)
    expect(Object.keys(pat).map(Number)).toEqual([2, 3])
    expect(pat[2]).toMatchObject({ semaforo: 'verde', origen: 'regla_patron', categoriaId: '11' })
    expect(pat[3]).toMatchObject({ semaforo: 'amarillo', plataforma: 'gocelular' })
    const cat = filasPorRegla(lista, { tipo: 'categoria_proveedor', valor: 'audio', destino }, cats)
    expect(Object.keys(cat).map(Number)).toEqual([7])
    expect(cat[7]).toMatchObject({ semaforo: 'verde', origen: 'regla_categoria_proveedor' })
  })
})
