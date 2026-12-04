-- Aviso a Yami del caso "equipo cambiado" (4/12/2026): ahora lo dispara el
-- OPERADOR desde el link de escaneo cuando los números cuadran; Yami recibe la
-- tarea de Backlog por mail, entra a la pestaña ASN y confirma el canje.
-- El timestamp evita avisos duplicados y se muestra en ambas pantallas.
alter table asn_controles add column if not exists aviso_cambio_at timestamptz;
