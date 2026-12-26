-- Cierra los permisos de la base (RLS) antes de dar cuentas a operadores externos.
--
-- El rol se lee SIEMPRE de app_metadata (lo fija el servidor); user_metadata lo
-- puede editar el propio usuario, así que cualquiera podía hacerse «admin».
-- Tres niveles:
--   admin     → rol = 'admin'
--   interno   → rol in ('admin','restringido')            (personal de GO)
--   conocido  → rol in ('admin','restringido','consignatario')
-- Un usuario sin rol, el rol `despacho` (Genesio) y quien no inició sesión no
-- entran en ninguno: sólo llegan a los datos por el servidor de la app.
-- Idempotente: se puede volver a correr.

do $$
declare
  p record;
  admin_x    constant text := $x$(((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text)$x$;
  interno_x  constant text := $x$(((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = ANY (ARRAY['admin'::text, 'restringido'::text]))$x$;
  conocido_x constant text := $x$(((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = ANY (ARRAY['admin'::text, 'restringido'::text, 'consignatario'::text]))$x$;
  viejo_like constant text := $x$((auth.jwt() ->> 'user_metadata'::text) ~~ '%"rol":"admin"%'::text)$x$;
  nuevo text;
begin
  -- 1. Políticas de admin que confiaban en user_metadata → app_metadata
  for p in select schemaname, tablename, policyname, qual, with_check from pg_policies
           where schemaname in ('public','storage') and (qual like '%user_metadata%' or with_check like '%user_metadata%') loop
    if p.qual is not null then
      nuevo := replace(replace(p.qual, viejo_like, admin_x), $x$'user_metadata'$x$, $x$'app_metadata'$x$);
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, nuevo);
    end if;
    if p.with_check is not null then
      nuevo := replace(replace(p.with_check, viejo_like, admin_x), $x$'user_metadata'$x$, $x$'app_metadata'$x$);
      execute format('alter policy %I on %I.%I with check (%s)', p.policyname, p.schemaname, p.tablename, nuevo);
    end if;
  end loop;

  -- 2. Tablas abiertas a cualquier usuario con sesión (FamiliaCanova fc_*, notas, modelos_config) → sólo admin
  for p in select tablename, policyname from pg_policies
           where schemaname = 'public' and roles = '{authenticated}' and cmd = 'ALL' and qual = 'true' loop
    execute format('alter policy %I on public.%I using (%s) with check (%s)', p.policyname, p.tablename, admin_x, admin_x);
  end loop;

  -- 3. Tablas abiertas a todo el mundo, incluso sin sesión
  for p in select tablename, policyname, cmd, qual, with_check from pg_policies
           where schemaname = 'public' and roles = '{public}' and (qual = 'true' or with_check = 'true') loop
    if p.tablename like 'fc\_%' then
      -- ya las cubre la política de admin del punto 2
      execute format('drop policy %I on public.%I', p.policyname, p.tablename);
    else
      nuevo := case when p.tablename in ('config', 'modelos') then conocido_x else interno_x end;
      if p.qual = 'true' then execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, nuevo); end if;
      if p.with_check = 'true' then execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, nuevo); end if;
    end if;
  end loop;

  -- 4. «Cualquier usuario con sesión» (facturas, pagos, proveedores) → sólo roles conocidos
  for p in select tablename, policyname from pg_policies
           where schemaname = 'public' and qual = $x$(auth.role() = 'authenticated'::text)$x$ loop
    execute format('alter policy %I on public.%I using (%s) with check (%s)', p.policyname, p.tablename, conocido_x, conocido_x);
  end loop;

  -- 5. Archivos: comprobantes de mayoristas sólo personal interno; facturas sólo roles conocidos
  for p in select policyname, qual, with_check from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and (qual in ($x$(bucket_id = 'comprobantes-mayoristas'::text)$x$, $x$(bucket_id = 'facturas'::text)$x$)
               or with_check in ($x$(bucket_id = 'comprobantes-mayoristas'::text)$x$, $x$(bucket_id = 'facturas'::text)$x$)) loop
    nuevo := case when coalesce(p.qual, p.with_check) like '%comprobantes-mayoristas%' then interno_x else conocido_x end;
    if p.qual is not null then execute format('alter policy %I on storage.objects using (%s and %s)', p.policyname, p.qual, nuevo); end if;
    if p.with_check is not null then execute format('alter policy %I on storage.objects with check (%s and %s)', p.policyname, p.with_check, nuevo); end if;
  end loop;
end $$;

-- 6. Tablas que no tenían RLS activado (estaban abiertas a cualquiera con la clave pública)
alter table public.facturas enable row level security;
alter table public.proveedores enable row level security;
alter table public.asn_controles enable row level security;            -- sólo la usa el servidor
alter table public.fc_realstate_valuaciones enable row level security;
drop policy if exists fc_admin on public.fc_realstate_valuaciones;
create policy fc_admin on public.fc_realstate_valuaciones for all to authenticated
  using ((((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text))
  with check ((((auth.jwt() -> 'app_metadata'::text) ->> 'rol'::text) = 'admin'::text));

-- 7. La función que confirma una auditoría corre con privilegios elevados: que no la llame quien no inició sesión
revoke execute on function public.calcular_diferencias_auditoria(uuid) from public, anon;
grant execute on function public.calcular_diferencias_auditoria(uuid) to authenticated, service_role;
alter function public.calcular_diferencias_auditoria(uuid) set search_path = public;

-- 8. …y que con sesión sólo la corra un rol conocido (mismo cuerpo de antes, con el control al principio)
create or replace function public.calcular_diferencias_auditoria(p_auditoria_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path = public
as $function$
declare v_consignatario_id uuid; v_multiplicador numeric; v_dispositivo record;
begin
  if auth.role() = 'authenticated'
     and coalesce(auth.jwt() -> 'app_metadata' ->> 'rol', '') not in ('admin', 'restringido', 'consignatario') then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  select consignatario_id into v_consignatario_id from auditorias where id = p_auditoria_id;
  select multiplicador into v_multiplicador from config limit 1;
  for v_dispositivo in
    select d.id as dispositivo_id, m.precio_costo from dispositivos d join modelos m on m.id = d.modelo_id
    where d.consignatario_id = v_consignatario_id and d.estado = 'asignado'
      and d.id not in (select dispositivo_id from auditoria_items where auditoria_id = p_auditoria_id and presente = true)
  loop
    insert into diferencias (auditoria_id, dispositivo_id, tipo, estado, monto_deuda)
    values (p_auditoria_id, v_dispositivo.dispositivo_id, 'faltante', 'pendiente', v_dispositivo.precio_costo * v_multiplicador);
  end loop;
  update auditorias set estado = 'confirmada' where id = p_auditoria_id;
end;
$function$;
