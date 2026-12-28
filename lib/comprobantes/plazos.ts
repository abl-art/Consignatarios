// Plazos de pago de proveedores y condición de pago de un pedido.
// Módulo puro: sin Supabase ni Next, para poder testearlo y usarlo desde cualquier lado.

export type CondicionPago = 'contado' | 'plazo_proveedor'

// Los seis textos que ofrece PLAZOS_OPTIONS en la ficha del proveedor.
// Se parsean contra una tabla cerrada (no con regex) para que un texto
// libre o desconocido nunca se interprete como plazo por accidente.
const PLAZOS: Record<string, number[]> = {
  '30 días': [30],
  '60 días': [60],
  '90 días': [90],
  '30 y 60 días': [30, 60],
  '30, 60 y 90 días': [30, 60, 90],
  '30, 60, 90 y 120 días': [30, 60, 90, 120],
}

export function plazoADias(texto: string | null | undefined): number[] | null {
  if (!texto) return null
  const dias = PLAZOS[texto.trim()]
  return dias ? [...dias] : null
}

export function textoDePlazo(dias: number[]): string {
  if (dias.length <= 1) return `${dias.join('')} días`
  return `${dias.slice(0, -1).join(', ')} y ${dias[dias.length - 1]} días`
}

// Los items del pedido guardan el plazo como texto libre ('Contado', '48hs', '30 dias'...).
// Sin tilde ni mayúsculas para tolerar cómo se haya cargado.
function esPlazo30(plazo: string): boolean {
  return plazo.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === '30 dias'
}

export function condicionDePedido(p: {
  condicionPago?: CondicionPago
  items: { plazo: string }[]
}): CondicionPago {
  if (p.condicionPago) return p.condicionPago
  return p.items.some(i => esPlazo30(i.plazo)) ? 'plazo_proveedor' : 'contado'
}
