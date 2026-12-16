-- Copia las notas viejas de /notas (flujo_config) al árbol. Requiere scripts/notas-arbol.sql.
-- Se corre antes del deploy y otra vez después: agrega las que faltan y trae los
-- cambios de las que nadie tocó en el árbol. Nunca modifica app_notas ni
-- app_notas_guardadas. Es una sola sentencia: se aplica todo o nada.
--
-- El resultado lista los CONFLICTOS (la nota cambió en los dos lados): quedan
-- como están en el árbol, para resolver a mano. Sin filas = sin conflictos.
--
-- legacy_hash es la huella de título y contenido al copiar: dice si la nota
-- vieja cambió después y si el nodo sigue igual.
with guardadas as (
  select n.nota, n.pos,
         coalesce(nullif(n.nota ->> 'id', ''), 'sin-id-' || md5(n.nota::text)) as id
  from (
    select nullif(btrim(value), '')::jsonb as lista
    from flujo_config where key = 'app_notas_guardadas'
  ) c
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.lista) = 'array' then c.lista else '[]'::jsonb end
  ) with ordinality as n(nota, pos)
  where jsonb_typeof(n.nota) = 'object'
),
viejas as (
  -- Un id repetido no debería existir, pero si aparece se copian las dos notas
  select 'guardada:' || id || case when rep > 1 then '#' || rep else '' end as legacy_id,
         coalesce(nullif(btrim(nota ->> 'titulo'), ''), 'Sin título') as titulo,
         coalesce(nota ->> 'texto', '') as contenido,
         pos
  from (select g.*, row_number() over (partition by id order by pos) as rep from guardadas g) g
  union all
  select 'borrador', 'Borrador anterior', value, 1000000
  from flujo_config
  where key = 'app_notas'
    -- Solo si tiene algo visible: texto o una imagen
    and (value ~* '<img\s'
      or regexp_replace(
           regexp_replace(value, '<[^>]*>', '', 'g'),
           '(&nbsp;|&#160;|[\s ​﻿])+', '', 'g') <> '')
),
legacy as (
  select v.*, md5(titulo || chr(1) || contenido) as hash from viejas v
),
estado as (
  select l.*, n.id as nodo_id, n.titulo as titulo_arbol, n.eliminado_at,
         l.hash is distinct from n.legacy_hash as cambio_vieja,
         n.eliminado_at is null
           and md5(n.titulo || chr(1) || n.contenido) is not distinct from n.legacy_hash as nodo_intacto
  from legacy l left join notas_nodos n on n.legacy_id = l.legacy_id
),
actualizadas as (
  update notas_nodos n
  set titulo = e.titulo, contenido = e.contenido, legacy_hash = e.hash,
      version = n.version + 1, -- quien la tenga abierta no pisa el cambio
      updated_at = now()
  from estado e
  where n.id = e.nodo_id and e.cambio_vieja and e.nodo_intacto
    -- Se repite sobre la fila viva, por si alguien la editó mientras corría
    and n.eliminado_at is null
    and md5(n.titulo || chr(1) || n.contenido) = n.legacy_hash
),
insertadas as (
  insert into notas_nodos (titulo, contenido, orden, legacy_id, legacy_hash)
  select titulo, contenido,
         (select coalesce(max(orden), 0) from notas_nodos where parent_id is null)
           + row_number() over (order by pos),
         legacy_id, hash
  from estado where nodo_id is null
  on conflict (legacy_id) do nothing
)
select legacy_id, nodo_id, titulo as titulo_viejo, titulo_arbol,
       eliminado_at is not null as eliminada_en_arbol
from estado
where nodo_id is not null and cambio_vieja and not nodo_intacto
order by pos;
