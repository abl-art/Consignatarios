-- Cache de seguimientos de la pestaña Devoluciones de /compras/envios
-- (diciembre 2026): la pestaña hacía ~180 consultas en vivo a Andreani/Pedro por
-- carga (2-3 por cada devolución histórica) y la página tardaba 25-27 s — en
-- mobile directamente no cargaba. Ahora un cron diario guarda los EVENTOS crudos
-- del timeline por tracking (los tramos se recomputan al leer, así "en curso
-- hasta ahora" no queda congelado) y la pestaña lee solo estas tablas.
-- Un tracking con estado terminal (Devuelto/Entregado/Retirado) no se vuelve a
-- consultar — mismo criterio que envios_regreso.
-- Mismo esquema RLS que devoluciones_manuales.
CREATE TABLE IF NOT EXISTS devoluciones_cache (
  tracking text PRIMARY KEY,
  estado_actual text,
  eventos jsonb NOT NULL DEFAULT '[]'::jsonb,
  consultado_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE devoluciones_cache ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admin_all ON devoluciones_cache;
CREATE POLICY admin_all ON devoluciones_cache
  USING ((auth.jwt() ->> 'user_metadata'::text) ~~ '%"rol":"admin"%'::text);

-- Estado de la devolución según Pedro (webhook de GOcelular), por orden.
CREATE TABLE IF NOT EXISTS devoluciones_pedro (
  order_number text PRIMARY KEY,
  estado text,
  consultado_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE devoluciones_pedro ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admin_all ON devoluciones_pedro;
CREATE POLICY admin_all ON devoluciones_pedro
  USING ((auth.jwt() ->> 'user_metadata'::text) ~~ '%"rol":"admin"%'::text);
