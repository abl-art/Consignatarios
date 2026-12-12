#!/usr/bin/env node
// Uso: node scripts/medir-clasificacion.mjs <lista.xlsx|.xls|.csv> <perfil.json> [--categorias c.json] [--reglas r.json] [--productos p.json] [--equivalencias e.json]
// Medición local de la clasificación (diseño 5.5 / 5.11, paso 2a): cuántas filas caen en cada capa y en cada color.
// No se conecta a nada: los catálogos llegan como archivos JSON opcionales. Solo imprime totales (nunca datos de la lista).
//
// perfil.json: { "proveedorId"?, "hoja"?, "filaEncabezado"? (0-based), "columnas"? ({ codigo, descripcion, precio, marca,
//   categoria_proveedor, ean, color } = índice 0-based), "moneda"?, "incluyeIva"?, "alicuotaIva"?, "formatoNumero"?
//   ("coma"|"punto"), "plataformaDefault"? ("gocelular"|"gomarket"), "cotizacion"? }. Sin columnas/encabezado se detectan solos.
// --categorias: [{ id, name }] (commerce_categories activas) · --reglas: filas de compras_clasif_reglas
// --productos: [{ id, codigo, nombre, plataforma, categoria, grupo?, proveedores? }] · --equivalencias: compras_equivalencias
// Ojo: usa `jiti` (para cargar los .ts con el alias @/), que NO está en package.json: hoy está en node_modules sin
// declarar (`npm ls jiti` la marca extraneous). Si desaparece, el script deja de andar; no se agregó como dependencia a propósito.

import { readFileSync } from 'node:fs'
import { dirname, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import createJiti from 'jiti'
import XLSX from 'xlsx'
import Papa from 'papaparse'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const jiti = createJiti(fileURLToPath(import.meta.url), { alias: { '@': raiz }, interopDefault: true })
const { detectarFilaEncabezado, proponerMapeo, extraerFilas, elegirHoja } = jiti('@/lib/compras-import/lectura.ts')
const { armarVistaPrevia } = jiti('@/lib/compras-import/vista-previa.ts')
const { medirClasificacion } = jiti('@/lib/compras-import/medicion.ts')

function salir(msg) {
  console.error(msg)
  process.exit(1)
}

const args = process.argv.slice(2)
const posicionales = []
const opciones = {}
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opciones[args[i].slice(2)] = args[++i]
  else posicionales.push(args[i])
}
const [archivo, archivoPerfil] = posicionales
if (!archivo || !archivoPerfil) salir('Uso: node scripts/medir-clasificacion.mjs <lista.xlsx|.csv> <perfil.json> [--categorias c.json] [--reglas r.json] [--productos p.json] [--equivalencias e.json]')

const json = (ruta, porDefecto) => (ruta ? JSON.parse(readFileSync(ruta, 'utf8')) : porDefecto)
const perfil = json(archivoPerfil, {})
const categorias = json(opciones.categorias, [])
const reglas = json(opciones.reglas, [])
const productos = json(opciones.productos, [])
const equivalencias = json(opciones.equivalencias, [])

// Lectura del archivo: mismas opciones que la pantalla (solo valores, sin fórmulas ni macros)
let hojas
if (extname(archivo).toLowerCase() === '.csv') {
  const r = Papa.parse(readFileSync(archivo, 'utf8'), { skipEmptyLines: false })
  hojas = [{ nombre: 'CSV', matriz: r.data.map(f => f.map(c => (c === '' ? null : c))) }]
} else {
  const wb = XLSX.read(readFileSync(archivo), { type: 'buffer', cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false })
  hojas = wb.SheetNames.map(n => ({ nombre: n, matriz: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: true, defval: null, raw: true }) }))
}
const nombreHoja = perfil.hoja ?? elegirHoja(hojas) ?? hojas[0]?.nombre
const hoja = hojas.find(h => h.nombre === nombreHoja)
if (!hoja) salir('No se encontró la hoja')
const enc = perfil.filaEncabezado ?? detectarFilaEncabezado(hoja.matriz) ?? 0
const columnas = perfil.columnas ?? proponerMapeo(hoja.matriz[enc] ?? [])
const ext = extraerFilas(hoja.matriz, enc, columnas)
if (ext.error) salir(ext.error)

const proveedorId = perfil.proveedorId ?? '00000000-0000-4000-8000-000000000000'
const vp = armarVistaPrevia({
  proveedorId,
  filas: ext.filas,
  perfil: { moneda: perfil.moneda ?? 'ARS', incluyeIva: perfil.incluyeIva ?? false, alicuotaIva: perfil.alicuotaIva ?? 21, formatoNumero: perfil.formatoNumero ?? 'coma' },
  cotizacion: perfil.cotizacion ?? null,
  recalcularPorCotizacion: false,
  catalogos: {
    equivalencias,
    productos: productos.map(p => ({ id: p.id, codigo: p.codigo ?? null, nombre: p.nombre ?? '', plataforma: p.plataforma ?? null, proveedores: p.proveedores ?? [] })),
    modelosReplica: [],
    skusColorReplica: [],
    skusComercioReplica: [],
    filasAnteriores: [],
    clavesModelo: [],
  },
  costosActuales: [],
  productosConBono: [],
  costosDejadosPorImportacion: [],
  clasificacion: {
    plataformaDefault: perfil.plataformaDefault ?? null,
    categoriasGomarket: categorias.map(c => ({ id: String(c.id), name: c.name })),
    reglas,
    productos: productos.map(p => ({ id: p.id, plataforma: p.plataforma ?? null, categoria: p.categoria ?? null, grupo: p.grupo ?? null })),
  },
})
if (vp.errorGeneral) salir(vp.errorGeneral)

const m = medirClasificacion(vp.filas)
const pct = n => (m.total ? `${((n / m.total) * 100).toFixed(1)}%` : '—')
console.log(`Filas: ${m.total}`)
console.log('Por capa:')
for (const [k, n] of Object.entries(m.porCapa)) console.log(`  ${k.padEnd(16)} ${String(n).padStart(5)}  ${pct(n)}`)
console.log('Por color:')
for (const [k, n] of Object.entries(m.porSemaforo)) console.log(`  ${k.padEnd(16)} ${String(n).padStart(5)}  ${pct(n)}`)
