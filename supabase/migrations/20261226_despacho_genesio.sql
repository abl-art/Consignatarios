-- Portal de despachos para Genesio (/despacho).
-- Diseño: docs/superpowers/specs/2026-12-26-portal-genesio-design.md
-- Solo AGREGA: dos tablas, una columna y un bucket privado. Idempotente.
-- Acceso: solo server con service role. RLS habilitado SIN políticas.

-- Una fila por grupo de despacho local con etiqueta disponible para el proveedor.
create table if not exists despachos_preparacion (
  group_id text primary key,
  proveedor text not null,
  order_number text not null,
  tracking text not null,
  productos text,
  etiqueta_path text,
  etiqueta_cargada_at timestamptz not null default now(),
  etiqueta_cargada_por uuid,
  etiqueta_impresa_at timestamptz,
  preparado_at timestamptz,
  preparado_por uuid,
  preparado_nombre text,
  sin_stock_at timestamptz,
  sin_stock_por uuid,
  sin_stock_motivo text,
  anulado_at timestamptz,
  anulado_motivo text check (anulado_motivo in ('cancelado', 'arrepentimiento', 'etiqueta_regenerada')),
  aviso_visto_at timestamptz,
  aviso_visto_por uuid,
  retirado_at timestamptz,
  retirado_sin_marcar boolean not null default false,
  corte date not null,
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);

create index if not exists despachos_preparacion_proveedor_idx on despachos_preparacion (proveedor, corte);
create index if not exists despachos_preparacion_abiertas_idx on despachos_preparacion (proveedor) where anulado_at is null and retirado_at is null;

-- Auditoría: solo se inserta.
create table if not exists despachos_preparacion_eventos (
  id uuid primary key default gen_random_uuid(),
  group_id text not null,
  tipo text not null check (tipo in ('etiqueta_cargada', 'etiqueta_descargada', 'preparado', 'deshecho', 'sin_stock', 'sin_stock_revertido', 'anulado', 'aviso_visto', 'retirado')),
  user_id uuid,
  nombre text,
  tracking text,
  nota text,
  creado_at timestamptz not null default now()
);

create index if not exists despachos_preparacion_eventos_grupo_idx on despachos_preparacion_eventos (group_id, creado_at);

alter table despachos_preparacion enable row level security;
alter table despachos_preparacion_eventos enable row level security;

-- Historial interno: cuándo lo dio por preparado el proveedor.
alter table despachos_locales add column if not exists preparado_genesio_at timestamptz;

-- Etiquetas en PDF: bucket privado, se sirven solo por route handler con sesión.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('etiquetas-despacho', 'etiquetas-despacho', false, 2097152, array['application/pdf'])
on conflict (id) do nothing;
