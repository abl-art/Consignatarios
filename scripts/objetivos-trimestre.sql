-- Objetivos del equipo por trimestre (/notas, pestaña Backlog Operaciones):
-- un enunciado por trimestre y sus tareas, cada una con un peso en % del objetivo.
create table if not exists objetivos_trimestre (
  anio int not null check (anio between 2020 and 2100),
  trimestre int not null check (trimestre between 1 and 4),
  enunciado text not null default '',
  updated_at timestamptz not null default now(),
  primary key (anio, trimestre)
);

create table if not exists objetivos_tareas (
  id uuid primary key default gen_random_uuid(),
  anio int not null check (anio between 2020 and 2100),
  trimestre int not null check (trimestre between 1 and 4),
  titulo text not null,
  peso numeric(5,2) not null check (peso > 0 and peso <= 100),
  realizada boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists objetivos_tareas_periodo_idx on objetivos_tareas (anio, trimestre);

-- Sin políticas a propósito: solo entra el servidor con service role.
alter table objetivos_trimestre enable row level security;
alter table objetivos_tareas enable row level security;
