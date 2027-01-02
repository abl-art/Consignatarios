-- Conteo físico de inventario (Inventario > Conteo). Un conteo por planilla
-- (Andreani / Locales = Go + Genesio). Las tablets cargan por un link con token;
-- todo entra por server actions con el admin client, por eso RLS solo deja admin.
-- Diseño: docs/superpowers/specs/2027-01-02-conteo-inventario-design.md
create table if not exists conteos_inventario (
  id uuid primary key default gen_random_uuid(),
  planilla text not null check (planilla in ('andreani','locales')),
  estado text not null default 'abierto' check (estado in ('abierto','cerrado')),
  token text not null unique,
  foto_at timestamptz not null default now(),   -- cuándo se leyó «Nosotros»
  objetivos jsonb not null default '{}',        -- { modelo: seriales a validar }
  a_verificar jsonb not null default '[]',      -- [{ imei, modelo, pedido, estado }] informativo
  transito jsonb not null default '{}',         -- { sku: unidades en tránsito a Andreani }
  cerrado_por text,
  cerrado_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists conteos_inventario_lineas (
  id uuid primary key default gen_random_uuid(),
  conteo_id uuid not null references conteos_inventario(id) on delete cascade,
  deposito text not null check (deposito in ('andreani','go','genesio')),
  negocio text not null check (negocio in ('gocelular','gomarket')),
  tipo text not null check (tipo in ('celular','accesorio','gomarket')),
  sku text not null,
  modelo text not null,
  nombre text not null,
  nosotros integer not null default 0,
  compartido boolean not null default false,    -- SKU informado en Go y en Genesio
  andreani integer,                             -- disponible según Andreani
  andreani_total integer,                       -- su total físico (dato)
  andreani_origen text check (andreani_origen in ('lectura','manual','pegado')),
  andreani_leido_at timestamptz,
  contado integer,                              -- null = sin contar; 0 es válido
  explicacion text not null default '',
  contado_por text,
  contado_at timestamptz,
  agregada_a_mano boolean not null default false,
  unique (conteo_id, deposito, sku)
);

create table if not exists conteos_inventario_seriales (
  id bigint generated always as identity primary key,
  conteo_id uuid not null references conteos_inventario(id) on delete cascade,
  codigo text not null,
  resultado text not null check (resultado in ('validado','no_reconocido','alerta')),
  sku text,
  modelo text,
  motivo text,
  leido_por text,
  leido_at timestamptz not null default now(),
  unique (conteo_id, codigo)                    -- un serial cuenta una sola vez
);

create index if not exists conteos_inventario_lineas_conteo_idx on conteos_inventario_lineas (conteo_id);
create index if not exists conteos_inventario_seriales_conteo_idx on conteos_inventario_seriales (conteo_id);

-- El rol se lee de app_metadata (lo fija el servidor): user_metadata lo edita el
-- propio usuario (ver supabase/migrations/20261227_cerrar_permisos.sql).
alter table conteos_inventario enable row level security;
alter table conteos_inventario_lineas enable row level security;
alter table conteos_inventario_seriales enable row level security;
drop policy if exists admin_all on conteos_inventario;
create policy admin_all on conteos_inventario
  using (((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text);
drop policy if exists admin_all on conteos_inventario_lineas;
create policy admin_all on conteos_inventario_lineas
  using (((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text);
drop policy if exists admin_all on conteos_inventario_seriales;
create policy admin_all on conteos_inventario_seriales
  using (((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text);
