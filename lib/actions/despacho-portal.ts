'use server'

// Acciones del operador del portal de despacho. Cada una valida la sesión:
// solo un operador del proveedor puede escribir (un admin mirando, no).

import { operadorDespacho } from '@/lib/despacho-sesion'
import {
  deshacerPreparado, generarEtiqueta, marcarAvisoVisto, marcarErrorEtiqueta, marcarPreparado, marcarSinStock, revertirErrorEtiqueta, revertirSinStock,
} from '@/lib/actions/despacho-genesio'

type Resultado = { ok: true } | { error: string }
const SIN_PERMISO: Resultado = { error: 'Tu sesión venció o no tenés permiso. Volvé a entrar.' }
const idValido = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80

export async function accionPreparado(groupId: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? marcarPreparado(groupId, quien) : SIN_PERMISO
}

export async function accionDeshacer(groupId: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? deshacerPreparado(groupId, quien) : SIN_PERMISO
}

export async function accionSinStock(groupId: string, motivo: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? marcarSinStock(groupId, String(motivo ?? ''), quien) : SIN_PERMISO
}

export async function accionYaLoTengo(groupId: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? revertirSinStock(groupId, quien) : SIN_PERMISO
}

export async function accionAvisoVisto(groupId: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? marcarAvisoVisto(groupId, quien) : SIN_PERMISO
}

/** Pide la etiqueta de Andreani del pedido. `aviso` = salió bien pero hay algo que decirle al operador. */
export async function accionGenerar(groupId: string): Promise<{ ok: true; aviso?: string } | { error: string }> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? generarEtiqueta(groupId, quien) : SIN_PERMISO
}

export async function accionErrorEtiqueta(groupId: string, motivo: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? marcarErrorEtiqueta(groupId, String(motivo ?? ''), quien) : SIN_PERMISO
}

export async function accionEraCorrecta(groupId: string): Promise<Resultado> {
  const quien = await operadorDespacho()
  return quien && idValido(groupId) ? revertirErrorEtiqueta(groupId, quien) : SIN_PERMISO
}
