-- Canje "equipo cambiado" del control de ingreso de ASN (3/12/2026, regla de
-- Emiliano: por pocas unidades no se reclama al proveedor — se canjea el
-- sobrante por el faltante para que los números cuadren y se cierra la ASN).
-- cambios = [{"faltante": "<imei declarado que no vino>", "sobrante": "<imei que vino en su lugar>"}]
alter table asn_controles add column if not exists cambios jsonb;
