-- Egresos automáticos en el flujo de fondos a partir de las facturas de proveedor.
-- Diseño: docs/superpowers/specs/2026-12-28-egresos-desde-facturas-design.md
-- Solo AGREGA: una tabla y columnas nuevas. Idempotente.
-- Acceso: solo server con service role. RLS habilitado SIN políticas en la tabla nueva.

begin;

-- Un comprobante por archivo subido a un pedido (un pedido puede tener varios;
-- un comprobante nunca comparte pedidos).
create table if not exists pedido_comprobantes (
  id uuid primary key default gen_random_uuid(),
  pedido_id text not null,
  factura_path text not null unique,
  tipo text check (tipo in ('factura', 'proforma', 'nota_credito', 'otro')),
  numero text,
  cuit_emisor text,
  fecha_documento date,
  total numeric,
  moneda text,
  confianza numeric,
  estado text not null check (estado in ('con_egreso', 'sin_egreso', 'para_revisar', 'error_lectura', 'reemplazada')),
  motivo_revision text,
  -- Cuando una factura reemplaza a su proforma, apunta a ella.
  reemplaza_a uuid references pedido_comprobantes(id) on delete set null,
  lectura jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists pedido_comprobantes_pedido_idx on pedido_comprobantes (pedido_id);

alter table pedido_comprobantes enable row level security;

-- Egresos del flujo: distinguir los manuales de los generados por un comprobante.
-- Los existentes quedan como 'manual' por el default.
alter table flujo_egresos add column if not exists origen text not null default 'manual';
alter table flujo_egresos add column if not exists comprobante_id uuid references pedido_comprobantes(id) on delete cascade;
alter table flujo_egresos add column if not exists tramo int;
alter table flujo_egresos add column if not exists editado_manual boolean not null default false;

-- Check de origen en bloque aparte para que sea idempotente.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'flujo_egresos_origen_check'
  ) then
    alter table flujo_egresos
      add constraint flujo_egresos_origen_check check (origen in ('manual', 'comprobante'));
  end if;
end $$;

-- Un tramo de pago por comprobante: evita duplicar egresos al releer.
create unique index if not exists flujo_egresos_comprobante_tramo_uidx
  on flujo_egresos (comprobante_id, tramo) where comprobante_id is not null;

-- Plazos de pago del proveedor como números de días (hoy viven como texto en notas).
alter table compras_proveedores add column if not exists plazo_dias int[];

-- Backfill desde notas::jsonb ->> 'plazos'. notas puede ser texto libre viejo o
-- un JSON inválido: se procesa fila por fila y, si el cast falla, esa fila queda
-- en NULL sin abortar la migración. Solo completa filas todavía vacías, así
-- re-correr no pisa valores.
do $$
declare
  r record;
  plazos text;
  dias int[];
begin
  for r in
    select id, notas::text as notas_txt
    from compras_proveedores
    where plazo_dias is null and notas::text ~ '^\s*\{'
  loop
    begin
      plazos := r.notas_txt::jsonb ->> 'plazos';
      dias := case plazos
        when '30 días' then array[30]
        when '60 días' then array[60]
        when '90 días' then array[90]
        when '30 y 60 días' then array[30, 60]
        when '30, 60 y 90 días' then array[30, 60, 90]
        when '30, 60, 90 y 120 días' then array[30, 60, 90, 120]
        else null
      end;
      if dias is not null then
        update compras_proveedores set plazo_dias = dias where id = r.id and plazo_dias is null;
      end if;
    exception when others then
      null; -- JSON inválido: queda en NULL
    end;
  end loop;
end $$;

commit;
