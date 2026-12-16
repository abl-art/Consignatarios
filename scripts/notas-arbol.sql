-- Notas en árbol (/notas): pestañas y subpestañas de hasta 5 niveles, más los
-- bocetos de mail que salen de una nota. Idempotente.
-- La copia de las notas viejas va aparte: scripts/notas-arbol-copia.sql
create table if not exists notas_nodos (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references notas_nodos(id) on delete restrict,
  titulo text not null default '',
  contenido text not null default '',
  orden int not null default 0,
  version int not null default 1,
  legacy_id text unique,
  legacy_hash text, -- huella de la nota vieja al copiarla (solo la usa la copia)
  eliminado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notas_nodos_parent_idx on notas_nodos (parent_id);

create table if not exists notas_mail_borradores (
  id uuid primary key default gen_random_uuid(),
  nodo_id uuid references notas_nodos(id) on delete set null,
  para text not null default '',
  asunto text not null default '',
  cuerpo text not null default '',
  estado text not null default 'borrador' check (estado in ('borrador', 'enviando', 'enviado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  enviado_at timestamptz
);

-- Sin políticas a propósito: solo entra el servidor con service role.
alter table notas_nodos enable row level security;
alter table notas_mail_borradores enable row level security;

create or replace function notas_nodos_validar() returns trigger
language plpgsql set search_path = public as $$
declare
  actual uuid := new.parent_id;
  nivel_padre int := 0;
  altura int;
begin
  -- De a uno: dos movimientos simultáneos podrían formar un ciclo entre sí.
  perform pg_advisory_xact_lock(hashtext('notas_nodos'));

  while actual is not null loop
    if actual = new.id then raise exception 'NOTAS_CICLO'; end if;
    nivel_padre := nivel_padre + 1;
    if nivel_padre >= 5 then raise exception 'NOTAS_NIVEL_MAXIMO'; end if;
    select parent_id into actual from notas_nodos where id = actual;
  end loop;

  with recursive rama as (
    select new.id as id, 1 as n
    union all
    select h.id, r.n + 1 from notas_nodos h join rama r on h.parent_id = r.id
    where h.eliminado_at is null and r.n < 6
  )
  select max(n) into altura from rama;

  if nivel_padre + altura > 5 then raise exception 'NOTAS_NIVEL_MAXIMO'; end if;
  return new;
end $$;

-- También al restaurar (eliminado_at): la rama pudo cambiar mientras tanto.
drop trigger if exists notas_nodos_validar on notas_nodos;
create trigger notas_nodos_validar
  before insert or update of parent_id, eliminado_at on notas_nodos
  for each row execute function notas_nodos_validar();
