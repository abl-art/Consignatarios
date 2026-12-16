-- Seguros por Robo: mails automáticos al broker + control de cobro (16/12/2026)
-- CORRER ANTES del deploy: getSiniestros/getCierres leen estas columnas.
--
-- seguros_cierres.mail_enviado_at: envío de la planilla del mes al broker.
-- seguros_siniestros.mail_broker_at: envío del caso resuelto al broker.
--   En ambas NULL = sin enviar; se reserva antes de mandar y se libera si falla.
-- seguros_siniestros.recuperado_at: cuándo se tildó que el siniestro fue pagado.

ALTER TABLE seguros_cierres
  ADD COLUMN IF NOT EXISTS mail_enviado_at timestamptz;

ALTER TABLE seguros_siniestros
  ADD COLUMN IF NOT EXISTS mail_broker_at timestamptz,
  ADD COLUMN IF NOT EXISTS recuperado_at timestamptz;
