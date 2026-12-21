-- Objetivos del equipo por trimestre (/notas, pestaña Backlog Operaciones):
-- un enunciado por trimestre y sus tareas, cada una con un peso en % del objetivo.
-- El año es el de GO: empieza en abril. `anio` es el año en que arranca
-- (2026 = abril 2026 a marzo 2027) y el trimestre 1 es abril a junio.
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
  responsable text, -- nombre de objetivos_equipo; null = sin asignar
  created_at timestamptz not null default now()
);
create index if not exists objetivos_tareas_periodo_idx on objetivos_tareas (anio, trimestre);

-- Personas a las que se les puede asignar una tarea.
create table if not exists objetivos_equipo (
  nombre text primary key check (length(btrim(nombre)) between 1 and 60),
  created_at timestamptz not null default now()
);
insert into objetivos_equipo (nombre) values ('Yamila') on conflict do nothing;

-- Sin políticas a propósito: solo entra el servidor con service role.
alter table objetivos_trimestre enable row level security;
alter table objetivos_tareas enable row level security;
alter table objetivos_equipo enable row level security;
