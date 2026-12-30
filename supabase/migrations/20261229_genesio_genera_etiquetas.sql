-- Genesio genera sus propias etiquetas desde el portal.
-- Diseño: docs/superpowers/specs/2026-12-29-genesio-genera-etiquetas-design.md
-- La fila de `despachos_preparacion` pasa a existir desde que el pedido queda
-- listo para preparar, todavía sin etiqueta. Solo AGREGA columnas y afloja dos
-- NOT NULL. Idempotente. Los permisos no cambian (RLS sin políticas).

alter table despachos_preparacion
  add column if not exists listo_at timestamptz,
  add column if not exists generando_at timestamptz,
  add column if not exists trabado_at timestamptz,
  add column if not exists trabado_motivo text,
  add column if not exists trabado_origen text check (trabado_origen in ('atencion', 'generar', 'dudoso')),
  add column if not exists error_etiqueta_at timestamptz,
  add column if not exists error_etiqueta_por uuid,
  add column if not exists error_etiqueta_motivo text;

alter table despachos_preparacion alter column tracking drop not null;
alter table despachos_preparacion alter column etiqueta_cargada_at drop not null;
alter table despachos_preparacion alter column etiqueta_cargada_at drop default;

-- Lo que ya estaba en el portal quedó listo, para el tablero, cuando se cargó su etiqueta
update despachos_preparacion set listo_at = etiqueta_cargada_at where listo_at is null;

-- Una fila sin etiqueta cuyo pedido dejó de ser de Genesio se cierra con un motivo propio
alter table despachos_preparacion drop constraint if exists despachos_preparacion_anulado_motivo_check;
alter table despachos_preparacion add constraint despachos_preparacion_anulado_motivo_check
  check (anulado_motivo in ('cancelado', 'arrepentimiento', 'etiqueta_regenerada', 'ya_no_corresponde'));

alter table despachos_preparacion_eventos drop constraint if exists despachos_preparacion_eventos_tipo_check;
alter table despachos_preparacion_eventos add constraint despachos_preparacion_eventos_tipo_check check (tipo in (
  'etiqueta_cargada', 'etiqueta_descargada', 'preparado', 'deshecho', 'sin_stock', 'sin_stock_revertido', 'anulado', 'aviso_visto', 'retirado',
  'listo', 'etiqueta_generada', 'etiqueta_importada', 'trabado', 'destrabado', 'etiqueta_error', 'etiqueta_error_revertido'
));
