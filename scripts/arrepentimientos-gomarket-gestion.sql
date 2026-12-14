-- Gestión en 360 de los arrepentimientos de GOmarket (14/12/2026, pedido de
-- Emiliano): una fila por pedido GM-* marcado como gestionado en la pestaña
-- Arrepentimientos de /compras/envios — qué se hizo, nota, cuándo y quién.
-- La anulación real sigue en la app de GOmarket; esto es solo el registro.
-- «Reabrir» borra la fila. Solo se accede con la service role (server
-- actions con chequeo de permiso): RLS activado y sin políticas.
CREATE TABLE IF NOT EXISTS gomarket_arrepentimientos_gestion (
  order_number text PRIMARY KEY,
  accion text NOT NULL,
  nota text,
  gestionado_at timestamptz NOT NULL DEFAULT now(),
  gestionado_por text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE gomarket_arrepentimientos_gestion ENABLE ROW LEVEL SECURITY;
