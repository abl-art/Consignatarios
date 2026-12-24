-- Compras > Envíos > Warehouses locales: historial de los despachos del
-- «Depósito local» de GoMarket (depósito de Go y depósito de Genesio Hogar).
-- Diseño: docs/superpowers/specs/2026-12-24-warehouses-locales-design.md
-- Solo AGREGA tablas: no modifica ni borra nada existente. Idempotente.
-- Acceso: solo server con service role. RLS habilitado SIN políticas (deny por
-- defecto para anon/authenticated), igual que 20261212_compras_importar_lista.sql.
-- Sin FK a backlog_operaciones a propósito: borrar una tarea no debe romper el historial.

-- Una fila por grupo de despacho local, con su recorrido. `deposito` y
-- `primer_corte` se escriben una sola vez (los cuida lib/actions/despachos-locales.ts).
create table if not exists despachos_locales (
  group_id text primary key,
  order_number text not null,
  deposito text not null check (deposito in ('go', 'genesio', 'mixto')),
  items jsonb not null default '[]'::jsonb,
  cliente text,
  entrega text,
  pagado_at timestamptz,
  liberado_at timestamptz,
  primer_corte date,
  tracking text,
  tracking_at timestamptz,
  despachado_at timestamptz,
  entregado_at timestamptz,
  cancelado_at timestamptz,
  estado text not null check (estado in ('a_preparar', 'en_espera', 'preparado', 'despachado', 'cancelado')),
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);

create index if not exists despachos_locales_estado_idx on despachos_locales (estado);
create index if not exists despachos_locales_primer_corte_idx on despachos_locales (primer_corte);
create index if not exists despachos_locales_order_number_idx on despachos_locales (order_number);

-- Una fila por corte diario (0 hs de Argentina): qué se le mandó a Yami.
create table if not exists despachos_locales_cortes (
  fecha date primary key,
  conteo jsonb not null default '{}'::jsonb,
  detalle text,
  tarea_id uuid,
  mail_error text,
  creado_at timestamptz not null default now()
);

alter table despachos_locales enable row level security;
alter table despachos_locales_cortes enable row level security;
