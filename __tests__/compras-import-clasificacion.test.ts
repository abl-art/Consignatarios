import { describe, it, expect } from 'vitest'
import {
  clasificarFila,
  prepararClasificador,
  semaforoDe,
  normalizarCategoriaProveedor,
  palabraDistintiva,
  propuestasReglaCategoria,
  validarPatron,
  type ContextoClasificacion,
  type FilaParaClasificar,
  type ReglaClasif,
} from '@/lib/compras-import/clasificacion'

const SYNA = '5f2c9a1e-0000-4000-8000-00000000000b'
const OTRO = '9a9a9a9a-0000-4000-8000-00000000000a'

const CATS = [
  { id: '11', name: 'TV, sonido y electrónicos' },
  { id: '12', name: 'Tablets y computadoras' },
  { id: '13', name: 'Línea blanca' },
  { id: '14', name: 'Pequeños electrodomésticos' },
  { id: '15', name: 'Climatización' },
  { id: '16', name: 'Movilidad' },
]

function regla(p: Partial<ReglaClasif> & Pick<ReglaClasif, 'tipo' | 'valor'>): ReglaClasif {
  return {
    alcance: p.tipo === 'patron' ? '' : SYNA,
    plataforma: 'gocelular',
    grupo: 'Addons',
    categoria: null,
    updated_at: '2026-12-01T00:00:00Z',
    ...p,
  }
}

function ctx(p: Partial<ContextoClasificacion> = {}): ContextoClasificacion {
  return {
    proveedorId: SYNA,
    plataformaDefault: null,
    categoriasGomarket: CATS,
    reglas: [],
    productos: [],
    ...p,
  }
}

function fila(descripcion: string, p: Partial<FilaParaClasificar> = {}): FilaParaClasificar {
  return { clave: descripcion.toUpperCase(), codigo: null, descripcion, marca: null, categoriaProveedor: null, productoId: null, ...p }
}

const clasificar = (f: FilaParaClasificar, c: ContextoClasificacion = ctx()) => clasificarFila(f, prepararClasificador(c))

describe('semáforo (umbrales de 5.5)', () => {
  it('85 o más verde, 60 a 84 amarillo, menos de 60 rojo', () => {
    expect(semaforoDe(100)).toBe('verde')
    expect(semaforoDe(85)).toBe('verde')
    expect(semaforoDe(84)).toBe('amarillo')
    expect(semaforoDe(60)).toBe('amarillo')
    expect(semaforoDe(59)).toBe('rojo')
    expect(semaforoDe(0)).toBe('rojo')
  })
})

describe('capa 1: corrección guardada (proveedor + SKU)', () => {
  it('clasifica con 100, en verde, y gana sobre el catálogo', () => {
    const c = ctx({
      reglas: [regla({ tipo: 'exacta', valor: 'JBLGO4BLK', plataforma: 'gomarket', grupo: null, categoria: '11' })],
      productos: [{ id: 'p1', plataforma: 'gocelular', categoria: 'Parlantes', grupo: null }],
    })
    const r = clasificar(fila('Parlante JBL Go 4 Negro', { clave: 'JBLGO4BLK', productoId: 'p1' }), c)
    expect(r).toMatchObject({ plataforma: 'gomarket', categoriaId: '11', categoria: 'TV, sonido y electrónicos', grupo: null, confianza: 100, semaforo: 'verde', origen: 'correccion', capa: 1 })
  })

  it('la corrección de otro proveedor no se usa', () => {
    const c = ctx({ reglas: [regla({ tipo: 'exacta', alcance: OTRO, valor: 'HELADERA PHILCO', plataforma: 'gocelular', grupo: 'Addons' })] })
    const r = clasificar(fila('Heladera Philco'), c)
    expect(r.origen).not.toBe('correccion')
    expect(r.plataforma).toBe('gomarket')
  })

  it('una corrección hacia una categoría de GoMarket que ya no existe se ignora (nunca inventa)', () => {
    const c = ctx({ reglas: [regla({ tipo: 'exacta', valor: 'X', plataforma: 'gomarket', grupo: null, categoria: '999' })] })
    const r = clasificar(fila('Heladera Philco 300L', { clave: 'X' }), c)
    expect(r.categoriaId).not.toBe('999')
    expect(r.semaforo).not.toBe('verde')
  })
})

describe('capa 2: el producto ya existe en el catálogo', () => {
  it('GoCelular "Celulares" → grupo Celulares, 100', () => {
    const c = ctx({ productos: [{ id: 'p-a36', plataforma: 'gocelular', categoria: 'Celulares', grupo: null }] })
    expect(clasificar(fila('Samsung Galaxy A36', { productoId: 'p-a36' }), c)).toMatchObject({
      plataforma: 'gocelular', grupo: 'Celulares', categoria: null, confianza: 100, semaforo: 'verde', origen: 'catalogo', capa: 2,
    })
  })

  it('tabla fija: todo lo demás de GoCelular es Addons, incluidas las Tablets (decisión 3)', () => {
    const c = ctx({ productos: [{ id: 'p-tab', plataforma: 'gocelular', categoria: 'Tablets', grupo: null }] })
    expect(clasificar(fila('Galaxy Tab A9', { productoId: 'p-tab' }), c)).toMatchObject({ grupo: 'Addons', confianza: 100, origen: 'catalogo' })
  })

  it('el grupo guardado en compras_producto_extra manda sobre la tabla fija', () => {
    const c = ctx({ productos: [{ id: 'p', plataforma: 'gocelular', categoria: 'Accesorios', grupo: 'Celulares' }] })
    expect(clasificar(fila('Algo', { productoId: 'p' }), c).grupo).toBe('Celulares')
  })

  it('GoMarket: su categoría actual, con el id de la lista', () => {
    const c = ctx({ productos: [{ id: 'p-hel', plataforma: 'gomarket', categoria: 'Línea blanca', grupo: null }] })
    expect(clasificar(fila('Heladera', { productoId: 'p-hel' }), c)).toMatchObject({ plataforma: 'gomarket', categoriaId: '13', categoria: 'Línea blanca', confianza: 100, semaforo: 'verde' })
  })

  it('GoMarket con una categoría que no está en la lista ("Mobilidad") → rojo, sin inventar', () => {
    const c = ctx({ productos: [{ id: 'p-m', plataforma: 'gomarket', categoria: 'Mobilidad', grupo: null }] })
    const r = clasificar(fila('Monopatín eléctrico', { productoId: 'p-m' }), c)
    expect(r).toMatchObject({ plataforma: 'gomarket', categoriaId: null, categoria: null, semaforo: 'rojo', origen: 'catalogo' })
    expect(r.motivo).toContain('Mobilidad')
  })
})

describe('capa 3: reglas aprendidas', () => {
  it('categoría del proveedor: "en SYNA, Audio es TV, sonido y electrónicos" → 90', () => {
    const c = ctx({ reglas: [regla({ tipo: 'categoria_proveedor', valor: 'audio', plataforma: 'gomarket', grupo: null, categoria: '11' })] })
    expect(clasificar(fila('Barra Philips 2.1', { categoriaProveedor: ' AUDIO ' }), c)).toMatchObject({
      plataforma: 'gomarket', categoriaId: '11', confianza: 90, semaforo: 'verde', origen: 'regla_categoria_proveedor', capa: 3,
    })
  })

  it('la regla por categoría del proveedor es solo de ese proveedor', () => {
    const c = ctx({ proveedorId: OTRO, reglas: [regla({ tipo: 'categoria_proveedor', valor: 'audio', plataforma: 'gomarket', grupo: null, categoria: '11' })] })
    expect(clasificar(fila('Barra Philips 2.1', { categoriaProveedor: 'Audio' }), c).origen).not.toBe('regla_categoria_proveedor')
  })

  it('patrón: "todo lo que diga split es Climatización" vale para todos los proveedores', () => {
    const c = ctx({ proveedorId: OTRO, reglas: [regla({ tipo: 'patron', valor: 'split', plataforma: 'gomarket', grupo: null, categoria: '15' })] })
    expect(clasificar(fila('Equipo Split Frío 3000'), c)).toMatchObject({ categoriaId: '15', confianza: 90, origen: 'regla_patron' })
  })

  it('choque: gana la más específica (categoría del proveedor sobre patrón)', () => {
    const c = ctx({
      reglas: [
        regla({ tipo: 'patron', valor: 'barra', plataforma: 'gocelular', grupo: 'Addons', updated_at: '2026-12-10T00:00:00Z' }),
        regla({ tipo: 'categoria_proveedor', valor: 'audio', plataforma: 'gomarket', grupo: null, categoria: '11', updated_at: '2026-12-01T00:00:00Z' }),
      ],
    })
    expect(clasificar(fila('Barra de sonido', { categoriaProveedor: 'Audio' }), c).origen).toBe('regla_categoria_proveedor')
  })

  it('choque entre patrones: a igualdad, la más nueva', () => {
    const c = ctx({
      reglas: [
        regla({ tipo: 'patron', valor: 'parlante', plataforma: 'gocelular', grupo: 'Addons', updated_at: '2026-12-01T00:00:00Z' }),
        regla({ tipo: 'patron', valor: 'portatil', plataforma: 'gomarket', grupo: null, categoria: '11', updated_at: '2026-12-05T00:00:00Z' }),
      ],
    })
    expect(clasificar(fila('Parlante portátil JBL Go 4'), c)).toMatchObject({ plataforma: 'gomarket', categoriaId: '11' })
  })

  it('el patrón respeta palabras enteras y plurales ("aires" cuenta para "aire"; "airelibre" no)', () => {
    const c = ctx({ reglas: [regla({ tipo: 'patron', valor: 'aire', plataforma: 'gomarket', grupo: null, categoria: '15' })] })
    expect(clasificar(fila('Aires portátiles'), c).origen).toBe('regla_patron')
    expect(clasificar(fila('Kit airelibre'), c).origen).not.toBe('regla_patron')
  })

  it('tipos superpuestos (decisión 11): con la elección guardada como patrón, desde la segunda vez es verde', () => {
    const sin = clasificar(fila('Parlante JBL Go 4 Negro'))
    expect(sin.semaforo).toBe('amarillo')
    const c = ctx({ reglas: [regla({ tipo: 'patron', valor: 'parlante', plataforma: 'gomarket', grupo: null, categoria: '11' })] })
    expect(clasificar(fila('Parlante JBL Go 4 Negro'), c)).toMatchObject({ semaforo: 'verde', plataforma: 'gomarket', categoriaId: '11' })
  })
})

describe('capa 4: palabras clave y marca', () => {
  it('celular: marca + memoria, sin palabras de accesorio → GoCelular / Celulares en verde', () => {
    expect(clasificar(fila('Samsung Galaxy A36 256GB Negro'))).toMatchObject({ plataforma: 'gocelular', grupo: 'Celulares', semaforo: 'verde', origen: 'palabras_clave', capa: 4 })
    expect(clasificar(fila('Motorola G35 8/128 Verde'))).toMatchObject({ grupo: 'Celulares', semaforo: 'verde' })
  })

  it('la marca sola nunca alcanza para verde', () => {
    expect(clasificar(fila('Samsung Galaxy A36 Negro'))).toMatchObject({ grupo: 'Celulares', semaforo: 'amarillo' })
  })

  it('Samsung también hace heladeras: "Heladera Samsung 300L" es GoMarket, no celular', () => {
    expect(clasificar(fila('Heladera Samsung No Frost 300L'))).toMatchObject({ plataforma: 'gomarket', categoriaId: '13' })
  })

  it('heladera + categoría del proveedor "LÍNEA BLANCA" = 85, verde (ejemplo fijo, fila 9)', () => {
    expect(clasificar(fila('Heladera Philco 300L', { categoriaProveedor: 'LÍNEA BLANCA' }))).toMatchObject({
      plataforma: 'gomarket', categoriaId: '13', categoria: 'Línea blanca', confianza: 85, semaforo: 'verde',
    })
  })

  it('puntaje: una señal 60, dos 75, tres 85', () => {
    expect(clasificar(fila('Heladera Philco')).confianza).toBe(60)
    expect(clasificar(fila('Lavarropas y secarropas Drean')).confianza).toBe(75)
    expect(clasificar(fila('Aire acondicionado split 3000')).confianza).toBe(85)
  })

  it('señales que apuntan a categorías distintas → 50, rojo, con las dos candidatas', () => {
    const r = clasificar(fila('Combo heladera + monopatín'))
    expect(r.confianza).toBe(50)
    expect(r.semaforo).toBe('rojo')
    expect(r.opciones.map(o => o.categoriaId).sort()).toEqual(['13', '16'])
  })

  it('solo la categoría del proveedor: con el nombre de una categoría de GoMarket, 85; si solo la nombra por palabras, 60', () => {
    expect(clasificar(fila('Philco PH-300', { categoriaProveedor: 'Línea Blanca' }))).toMatchObject({ categoriaId: '13', confianza: 85, semaforo: 'verde' })
    expect(clasificar(fila('Philco PH-300', { categoriaProveedor: 'HELADERAS' }))).toMatchObject({ categoriaId: '13', confianza: 60, semaforo: 'amarillo' })
    expect(clasificar(fila('Galaxy X', { categoriaProveedor: 'CELULARES' }))).toMatchObject({ grupo: 'Celulares', semaforo: 'amarillo' })
  })

  it('sin señales → rojo, sin categoría; propone la plataforma del perfil si la hay', () => {
    expect(clasificar(fila('Producto XYZ-1'))).toMatchObject({ plataforma: null, grupo: null, categoriaId: null, semaforo: 'rojo', origen: 'sin_senales' })
    expect(clasificar(fila('Producto XYZ-1'), ctx({ plataformaDefault: 'gomarket' }))).toMatchObject({ plataforma: 'gomarket', categoriaId: null, semaforo: 'rojo' })
  })

  it('kit de seguridad (KS-) es GoCelular / Addons', () => {
    expect(clasificar(fila('Kit protección', { codigo: 'KS-0001' }))).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons' })
  })
})

describe('casos adversariales: accesorios que nombran otro producto', () => {
  const casos = ['Funda para Tablet 10"', 'Cargador para Notebook 65W', 'Soporte TV 55', 'Control remoto Smart TV', 'Mochila para notebook 15']
  for (const d of casos) {
    for (const plataformaDefault of [null, 'gomarket', 'gocelular'] as const) {
      it(`"${d}" (perfil ${plataformaDefault ?? 'sin plataforma'}) nunca sale en verde hacia GoMarket`, () => {
        const r = clasificar(fila(d), ctx({ plataformaDefault }))
        expect(r.plataforma === 'gomarket' && r.semaforo === 'verde').toBe(false)
        expect(r).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons' })
        expect(r.semaforo).not.toBe('verde')
      })
    }
  }

  it('ni siquiera con la categoría del proveedor de GoMarket', () => {
    const r = clasificar(fila('Funda para Tablet 10"', { categoriaProveedor: 'Tablets y computadoras' }))
    expect(r.plataforma === 'gomarket' && r.semaforo === 'verde').toBe(false)
  })
})

describe('tipos que existen en los dos catálogos (decisión 11)', () => {
  it('parlante sin elegir: amarillo con las dos opciones (ejemplo fijo, fila 8)', () => {
    const r = clasificar(fila('Parlante JBL Go 4 Negro'))
    expect(r.semaforo).toBe('amarillo')
    expect(r.opciones).toEqual([
      { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null, categoria: null },
      { plataforma: 'gomarket', grupo: null, categoriaId: '11', categoria: 'TV, sonido y electrónicos' },
    ])
    expect(r).toMatchObject({ plataforma: 'gocelular', grupo: 'Addons' })
  })

  it('con perfil GoMarket, propone GoMarket, pero sigue en amarillo', () => {
    const r = clasificar(fila('Parlante JBL Go 4'), ctx({ plataformaDefault: 'gomarket' }))
    expect(r).toMatchObject({ plataforma: 'gomarket', categoriaId: '11', semaforo: 'amarillo' })
  })

  it('tablet con marca y memoria no es celular y nunca sale en verde, ni con categoría del proveedor', () => {
    for (const cp of [null, 'TABLETS', 'Tablets y computadoras']) {
      const r = clasificar(fila('Samsung Galaxy Tab A9 128GB', { categoriaProveedor: cp }))
      expect(r.grupo).not.toBe('Celulares')
      expect(r.semaforo).toBe('amarillo')
      expect(r.opciones.map(o => o.plataforma)).toEqual(['gocelular', 'gomarket'])
    }
  })

  it('auriculares y smartwatches también', () => {
    expect(clasificar(fila('Auriculares Samsung Galaxy Buds 3')).semaforo).toBe('amarillo')
    expect(clasificar(fila('Smartwatch Xiaomi Band 9')).semaforo).toBe('amarillo')
  })
})

describe('nunca inventa una categoría de GoMarket', () => {
  it('si la lista no trae "Climatización", un aire no recibe esa categoría', () => {
    const r = clasificar(fila('Aire acondicionado split 3000'), ctx({ categoriasGomarket: CATS.filter(c => c.id !== '15') }))
    expect(r.categoriaId).toBeNull()
    expect(r.categoria).toBeNull()
    expect(r.semaforo).toBe('rojo')
  })

  it('sin lista de categorías (réplica caída): ninguna fila sale con categoría de GoMarket', () => {
    for (const d of ['Heladera Philco', 'Parlante JBL', 'Smart TV 50', 'Monopatín']) {
      const r = clasificar(fila(d, { categoriaProveedor: 'Línea blanca' }), ctx({ categoriasGomarket: [] }))
      expect(r.categoriaId).toBeNull()
      for (const o of r.opciones) expect(o.categoriaId).toBeNull()
    }
  })

  it('toda categoría que devuelve está en la lista recibida', () => {
    const ids = new Set(CATS.map(c => c.id))
    const descripciones = ['Heladera', 'Smart TV 55', 'Notebook Lenovo', 'Licuadora Oster', 'Ventilador de pie', 'Bicicleta rodado 29', 'Parlante', 'Tablet 10']
    for (const d of descripciones) {
      const r = clasificar(fila(d))
      if (r.categoriaId !== null) expect(ids.has(r.categoriaId)).toBe(true)
      for (const o of r.opciones) if (o.categoriaId !== null) expect(ids.has(o.categoriaId)).toBe(true)
    }
  })
})

describe('apoyo al aprendizaje', () => {
  it('normaliza la categoría del proveedor (mayúsculas, acentos, espacios)', () => {
    expect(normalizarCategoriaProveedor('  LÍNEA   Blanca ')).toBe('linea blanca')
    expect(normalizarCategoriaProveedor('   ')).toBeNull()
    expect(normalizarCategoriaProveedor(null)).toBeNull()
  })

  it('palabra distintiva: el tipo de producto si lo hay; si no, la palabra más larga que no sea color, número ni relleno', () => {
    expect(palabraDistintiva('Parlante JBL Go 4 Negro')).toBe('parlante')
    expect(palabraDistintiva('Equipo Frío Calor Inverter 3000 Negro')).toBe('inverter')
    expect(palabraDistintiva('12 34')).toBeNull()
  })

  it('propone la regla por categoría del proveedor con dos o más correcciones de la misma categoría al mismo destino', () => {
    const destino = { plataforma: 'gomarket' as const, grupo: null, categoriaId: '11' }
    expect(propuestasReglaCategoria([
      { categoriaProveedor: 'Audio', destino },
      { categoriaProveedor: 'AUDIO ', destino },
      { categoriaProveedor: 'Audio', destino: { plataforma: 'gocelular', grupo: 'Addons', categoriaId: null } },
      { categoriaProveedor: null, destino },
      { categoriaProveedor: 'Telefonía', destino },
    ])).toEqual([{ categoriaProveedor: 'audio', texto: 'Audio', destino, cantidad: 2 }])
  })
})

describe('caso real BGH: la columna Categoría escrita a mano (perfil GoMarket)', () => {
  const bgh = ctx({ plataformaDefault: 'gomarket' })
  const filasBgh: [string, string, string][] = [
    ['Lic OPTIMIX PL Neg 550W MOUL LI2778A0', 'Moulinex', 'Prquenos Electrodomesticos'],
    ['TV 32" BGH VIDAA - B3225H5 ', 'BGH', 'TV, Sonido y Electronicos'],
    ['TV 50" BGH GOOGLE TV - B5026UH6G', 'BGH', 'TV, Sonido y Electronicos'],
  ]
  const esperado = ['14', '11', '11']

  filasBgh.forEach(([d, marca, cp], i) => {
    it(`"${cp}" resuelve a la categoría real de GoMarket en verde (${d.trim()})`, () => {
      const r = clasificar(fila(d, { marca, categoriaProveedor: cp }), bgh)
      expect(r).toMatchObject({ plataforma: 'gomarket', categoriaId: esperado[i], semaforo: 'verde' })
    })
  })

  it('sin acentos, otra capitalización o un error de tipeo chico', () => {
    for (const [cp, id] of [['Linea Blanca', '13'], ['LINEA BLANCA', '13'], ['linea blnca', '13'], ['Pequenos electrodomesticos', '14'], ['Climatizacion', '15'], ['Mobilidad', '16']] as const) {
      expect(clasificar(fila('Modelo X100', { categoriaProveedor: cp }), bgh)).toMatchObject({ categoriaId: id, semaforo: 'verde' })
    }
  })

  it('un texto que no se parece a ninguna categoría no se fuerza', () => {
    for (const cp of ['Varios', 'Ofertas', 'Linea Marron']) {
      const r = clasificar(fila('Modelo X100', { categoriaProveedor: cp }), bgh)
      expect(r.semaforo).not.toBe('verde')
      expect(r.categoriaId).toBeNull()
    }
    // "TV" no es el nombre de ninguna: queda como sugerencia a revisar, no en verde
    expect(clasificar(fila('Modelo X100', { categoriaProveedor: 'TV' }), bgh).semaforo).toBe('amarillo')
  })

  it('si la descripción dice otra cosa, no se fuerza: amarillo', () => {
    const r = clasificar(fila('Heladera Philco 300L', { categoriaProveedor: 'TV, Sonido y Electronicos' }), bgh)
    expect(r.semaforo).not.toBe('verde')
  })

  it('un accesorio sigue sin ir en verde a GoMarket aunque la columna lo diga', () => {
    const r = clasificar(fila('Soporte TV 55', { categoriaProveedor: 'TV, Sonido y Electronicos' }), bgh)
    expect(r.plataforma === 'gomarket' && r.semaforo === 'verde').toBe(false)
  })
})

describe('revisión 1: las reglas de capa 3 no saltean la detección de accesorios', () => {
  const casos: [string, ReglaClasif, string | null][] = [
    ['Funda para Tablet 10"', regla({ tipo: 'patron', valor: 'tablet', plataforma: 'gomarket', grupo: null, categoria: '12' }), null],
    ['Cargador para Notebook 65W', regla({ tipo: 'patron', valor: 'notebook', plataforma: 'gomarket', grupo: null, categoria: '12' }), null],
    ['Soporte para parlante', regla({ tipo: 'patron', valor: 'parlante', plataforma: 'gomarket', grupo: null, categoria: '11' }), null],
    ['Funda para auriculares Buds', regla({ tipo: 'categoria_proveedor', valor: 'audio', plataforma: 'gomarket', grupo: null, categoria: '11' }), 'Audio'],
  ]
  for (const [d, r, cp] of casos) {
    it(`"${d}" con regla ${r.tipo} «${r.valor}» → amarillo con las dos opciones, nunca verde a GoMarket`, () => {
      const res = clasificar(fila(d, { categoriaProveedor: cp }), ctx({ reglas: [r] }))
      expect(res.semaforo).toBe('amarillo')
      expect(res.confianza).toBe(60)
      expect(res.opciones.map(o => o.plataforma)).toEqual(['gocelular', 'gomarket'])
      expect(res.plataforma === 'gomarket' && res.semaforo === 'verde').toBe(false)
    })
  }

  it('si la regla apunta a GoCelular / Addons, el accesorio sí sale en verde por la regla', () => {
    const r = clasificar(fila('Funda para Tablet 10"'), ctx({ reglas: [regla({ tipo: 'patron', valor: 'funda', plataforma: 'gocelular', grupo: 'Addons' })] }))
    expect(r).toMatchObject({ semaforo: 'verde', origen: 'regla_patron', grupo: 'Addons' })
  })

  it('una corrección exacta (capa 1) sigue mandando', () => {
    const r = clasificar(fila('Funda para Tablet 10"', { clave: 'K' }), ctx({ reglas: [regla({ tipo: 'exacta', valor: 'K', plataforma: 'gomarket', grupo: null, categoria: '12' })] }))
    expect(r).toMatchObject({ semaforo: 'verde', origen: 'correccion', categoriaId: '12' })
  })
})

describe('revisión 2: patrones globales triviales no se aceptan', () => {
  it.each(['con', '128', 'a b', 'pro', 'tv', 'negro', 'samsung', 'para', '64 128', ''])('"%s" no sirve como patrón', p => {
    expect(validarPatron(p).ok).toBe(false)
  })
  it.each([['Parlante', 'parlante'], ['aire split', 'aire split'], ['Inverter', 'inverter']])('"%s" sí', (p, v) => {
    expect(validarPatron(p)).toEqual({ ok: true, valor: v })
  })
  it('un patrón trivial ya guardado se ignora al clasificar', () => {
    const r = clasificar(fila('Funda con tapa'), ctx({ reglas: [regla({ tipo: 'patron', valor: 'con', plataforma: 'gomarket', grupo: null, categoria: '11' })] }))
    expect(r.origen).not.toBe('regla_patron')
  })
  it('la palabra sugerida nunca es un patrón inválido', () => {
    expect(palabraDistintiva('Smart TV 50')).not.toBe('tv')
    for (const d of ['Smart TV 50', 'Parlante JBL Go 4 Negro', 'Samsung Negro 128', 'Pro Max']) {
      const p = palabraDistintiva(d)
      if (p !== null) expect(validarPatron(p).ok).toBe(true)
    }
  })
})

describe('revisión 3: marca + memoria no alcanza para celular en verde', () => {
  it.each([
    'Xiaomi Redmi Pad SE 8/256', 'Xiaomi Pad 6 256GB', 'Honor Pad X9 128GB', 'Samsung Galaxy Book4 16GB 512GB', 'Honor MagicBook X14 16/512',
    'Samsung Micro SD EVO 128GB', 'Samsung SSD T7 1TB', 'Xiaomi Pendrive 64GB', 'Xiaomi Robot Vacuum S10 2GB', 'Xiaomi Mi Smart Projector 2 16GB',
  ])('"%s" no sale Celulares en verde', d => {
    const r = clasificar(fila(d))
    expect(r.grupo === 'Celulares' && r.semaforo === 'verde').toBe(false)
    expect(r.grupo).not.toBe('Celulares')
  })

  it('marca + memoria sin modelo ni palabra de celular → 75 amarillo', () => {
    expect(clasificar(fila('Samsung Galaxy 256GB'))).toMatchObject({ grupo: 'Celulares', confianza: 75, semaforo: 'amarillo' })
  })

  it('con modelo de celular o palabra de celular, sí 85', () => {
    expect(clasificar(fila('Samsung Galaxy A36 256GB Negro')).confianza).toBe(85)
    expect(clasificar(fila('Xiaomi Redmi Note 14 8/256')).confianza).toBe(85)
    expect(clasificar(fila('Celular Honor 128GB')).confianza).toBe(85)
  })

  it('"8/10 kg" no es memoria: el lavarropas Samsung es Línea blanca', () => {
    expect(clasificar(fila('Lavarropas Samsung 8/10 kg'))).toMatchObject({ plataforma: 'gomarket', categoriaId: '13' })
  })

  it('una fila roja no muestra un destino propuesto como categoría', () => {
    const r = clasificar(fila('Celular Samsung 128GB heladera'))
    expect(r.semaforo).toBe('rojo')
    expect(r.grupo).toBeNull()
    expect(r.categoriaId).toBeNull()
    expect(r.categoria).toBeNull()
    expect(r.opciones.length).toBeGreaterThan(1)
  })
})

describe('revisión 6 y 10', () => {
  it('corrección guardada hacia una categoría que ya no existe → amarillo con el motivo', () => {
    const c = ctx({ reglas: [regla({ tipo: 'exacta', valor: 'X', plataforma: 'gomarket', grupo: null, categoria: '999' })] })
    const r = clasificar(fila('Heladera Philco 300L', { clave: 'X', categoriaProveedor: 'Línea blanca' }), c)
    expect(r.semaforo).toBe('amarillo')
    expect(r.motivo).toContain('tu corrección apuntaba a una categoría que ya no existe')
  })

  it('la categoría del catálogo se compara sin mayúsculas ni plural simple', () => {
    for (const cat of ['celulares', 'CELULARES', 'Celular']) {
      const c = ctx({ productos: [{ id: 'p', plataforma: 'gocelular', categoria: cat, grupo: null }] })
      expect(clasificar(fila('x', { productoId: 'p' }), c).grupo).toBe('Celulares')
    }
  })
})
