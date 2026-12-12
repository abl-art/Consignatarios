-- Compras > Importar lista de proveedor: tablas nuevas (Paso 0, solo estructura).
-- Diseño: docs/superpowers/specs/2026-12-12-compras-importar-lista-design.md (5.12).
-- Solo AGREGA tablas: no modifica ni borra nada existente. Idempotente.
-- Acceso: solo server con service role. RLS habilitado SIN políticas (deny por
-- defecto para anon/authenticated), igual que 20260813_celia_chat.sql.
--
-- Tipos de id deducidos del repo:
--   compras_productos.id  = uuid (FK ya existente en 20260714_create_proformas.sql
--                           y 20260831_create_lista_precios_bonos.sql).
--   compras_proveedores.id = uuid (SUPUESTO: no hay DDL versionado; el único
--                           indicio es el id literal de Mil200 en
--                           lib/actions/proveedor-kits.ts). Sin FK a propósito.
-- uuid verificado en la base (12/12). Sin FK a propósito: el historial no debe bloquear eliminarProveedor y agregar
-- la FK en una migración posterior.
-- Las FK a compras_productos usan ON DELETE CASCADE/SET NULL para no cambiar el
-- comportamiento de eliminarProducto() (que hoy borra sin restricciones).

-- ---------------------------------------------------------------------------
-- Importaciones (cabecera) y perfiles
-- ---------------------------------------------------------------------------

create table if not exists compras_import_perfiles (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references compras_proveedores(id) on delete cascade,
  nombre text,
  firma_encabezados text not null,
  hoja text,
  fila_encabezado int,
  columnas jsonb not null default '{}'::jsonb,
  moneda text not null default 'ARS' check (moneda in ('ARS', 'USD')),
  incluye_iva boolean not null default false,
  alicuota_iva numeric not null default 21,
  formato_numero text check (formato_numero in ('coma', 'punto')),
  plataforma_default text check (plataforma_default in ('gocelular', 'gomarket')),
  plazo_default text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists compras_import_perfiles_prov_firma_uidx
  on compras_import_perfiles (proveedor_id, firma_encabezados);

create table if not exists compras_importaciones (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null, -- uuid verificado en la base (12/12). Sin FK a propósito: el historial no debe bloquear eliminarProveedor
  perfil_id uuid references compras_import_perfiles(id) on delete set null,
  usuario text,
  archivo_nombre text,
  archivo_huella text,
  moneda text,
  tipo_cambio numeric,
  estado text not null default 'previsualizada'
    check (estado in ('previsualizada', 'aplicada', 'anulada')),
  contadores jsonb not null default '{}'::jsonb,
  aplicada_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists compras_importaciones_prov_idx
  on compras_importaciones (proveedor_id, created_at desc);
create index if not exists compras_importaciones_huella_idx
  on compras_importaciones (proveedor_id, archivo_huella);

create table if not exists compras_importacion_filas (
  id uuid primary key default gen_random_uuid(),
  importacion_id uuid not null references compras_importaciones(id) on delete cascade,
  proveedor_id uuid not null, -- desnormalizado para el índice de "lista anterior"; sin FK a propósito (ver arriba)
  fila_numero int not null,
  codigo text,
  clave_comparacion text,
  descripcion text,
  fila_original jsonb,
  precio_original numeric,
  moneda text,
  incluye_iva boolean,
  alicuota_iva numeric,
  cotizacion numeric,
  costo_pesos numeric,
  resultado text, -- nuevo / cambiado / sin_cambios / error
  motivo text,
  categoria_proveedor text,
  clasificacion jsonb,
  producto_id uuid references compras_productos(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists compras_importacion_filas_imp_fila_uidx
  on compras_importacion_filas (importacion_id, fila_numero);
create index if not exists compras_importacion_filas_prov_clave_idx
  on compras_importacion_filas (proveedor_id, clave_comparacion);

-- ---------------------------------------------------------------------------
-- Equivalencias, clasificación
-- ---------------------------------------------------------------------------

create table if not exists compras_equivalencias (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references compras_proveedores(id) on delete cascade,
  clave_proveedor text not null,
  producto_id uuid not null references compras_productos(id) on delete cascade,
  sku_color text,
  created_at timestamptz not null default now()
);
create unique index if not exists compras_equivalencias_prov_clave_uidx
  on compras_equivalencias (proveedor_id, clave_proveedor);
create index if not exists compras_equivalencias_producto_idx
  on compras_equivalencias (producto_id);

create table if not exists compras_producto_extra (
  producto_id uuid primary key references compras_productos(id) on delete cascade,
  grupo text check (grupo in ('Celulares', 'Addons')),
  categoria_gomarket_id text,
  confianza int,
  origen text, -- automatica / manual / regla / tabla_fija
  clave_modelo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Candado contra modelos duplicados (compras_productos.codigo no es único)
create unique index if not exists compras_producto_extra_clave_modelo_uidx
  on compras_producto_extra (clave_modelo) where clave_modelo is not null;

create table if not exists compras_clasif_reglas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('exacta', 'categoria_proveedor', 'patron')),
  alcance text not null default '', -- exacta/categoria_proveedor: proveedor_id (texto); patron: '' (todos)
  valor text not null,              -- exacta: código; categoria_proveedor: categoría; patron: palabra
  plataforma text check (plataforma in ('gocelular', 'gomarket')),
  grupo text,
  categoria text,
  usos int not null default 0,
  creada_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists compras_clasif_reglas_tipo_alcance_valor_uidx
  on compras_clasif_reglas (tipo, alcance, valor);

-- ---------------------------------------------------------------------------
-- Altas hacia GoCelular / GoMarket
-- ---------------------------------------------------------------------------

create table if not exists compras_altas (
  id uuid primary key default gen_random_uuid(),
  plataforma text not null check (plataforma in ('gocelular', 'gomarket')),
  sku text not null,
  importacion_id uuid references compras_importaciones(id) on delete set null,
  producto_id uuid references compras_productos(id) on delete set null, -- vacío en GoMarket y kits hasta la conciliación
  color text,
  ean text,
  datos jsonb not null default '{}'::jsonb,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'enviada', 'confirmada')),
  lote text,          -- ALTA-<importación>-<n>
  lote_n int,
  payload_hash text,
  respuesta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists compras_altas_plataforma_sku_uidx
  on compras_altas (plataforma, sku);
create index if not exists compras_altas_estado_idx on compras_altas (estado);

-- ---------------------------------------------------------------------------
-- Historiales
-- ---------------------------------------------------------------------------

create table if not exists compras_precios_historial (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid references compras_productos(id) on delete set null,
  proveedor_id uuid not null, -- uuid verificado en la base (12/12). Sin FK a propósito: el historial no debe bloquear eliminarProveedor
  costo_anterior numeric,
  costo_nuevo numeric not null,
  porcentaje numeric,
  importacion_id uuid references compras_importaciones(id) on delete set null,
  origen text not null default 'importador',
  usuario text,
  created_at timestamptz not null default now()
);
create index if not exists compras_precios_historial_prod_idx
  on compras_precios_historial (producto_id, proveedor_id, created_at desc);

create table if not exists compras_categoria_historial (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid references compras_productos(id) on delete set null,
  valor_anterior text,
  valor_nuevo text,
  origen text not null, -- automatica / manual / regla
  confianza int,
  usuario text,
  created_at timestamptz not null default now()
);
create index if not exists compras_categoria_historial_prod_idx
  on compras_categoria_historial (producto_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Nota de pedido acumulada
-- ---------------------------------------------------------------------------

create table if not exists compras_notas (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity,
  proveedor_id uuid not null, -- uuid verificado en la base (12/12). Sin FK a propósito: el historial no debe bloquear eliminarProveedor
  plataforma text not null check (plataforma in ('gocelular', 'gomarket')),
  estado text not null default 'abierta'
    check (estado in ('abierta', 'cerrada', 'enviada', 'recibida', 'anulada')),
  destino text not null default 'andreani_wh',
  pedido_id text, -- id del pedido del Gestor (NP-<ms>-N360-...) una vez enviada
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Una sola nota abierta por proveedor + plataforma
create unique index if not exists compras_notas_abierta_uidx
  on compras_notas (proveedor_id, plataforma) where estado = 'abierta';

create table if not exists compras_nota_items (
  id uuid primary key default gen_random_uuid(),
  nota_id uuid not null references compras_notas(id) on delete cascade,
  clave_item text not null, -- SKU de color, o código si no hay color
  producto_id uuid references compras_productos(id) on delete set null, -- vacío mientras espera alta
  alta_id uuid references compras_altas(id) on delete set null,
  importacion_id uuid references compras_importaciones(id) on delete set null,
  fila_numero int,
  codigo text,
  nombre text,
  color text,
  cantidad int not null default 0 check (cantidad >= 0),
  precio numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists compras_nota_items_nota_clave_uidx
  on compras_nota_items (nota_id, clave_item);

create table if not exists compras_nota_eventos (
  id uuid primary key default gen_random_uuid(),
  nota_id uuid not null references compras_notas(id) on delete cascade,
  tipo text not null, -- item_agregado / item_modificado / item_quitado / estado
  detalle jsonb not null default '{}'::jsonb,
  usuario text,
  created_at timestamptz not null default now()
);
create index if not exists compras_nota_eventos_nota_idx
  on compras_nota_eventos (nota_id, created_at);

-- ---------------------------------------------------------------------------
-- RLS: sin políticas; solo el server con service role (que ignora RLS) accede.
-- ---------------------------------------------------------------------------

alter table compras_import_perfiles enable row level security;
alter table compras_importaciones enable row level security;
alter table compras_importacion_filas enable row level security;
alter table compras_equivalencias enable row level security;
alter table compras_producto_extra enable row level security;
alter table compras_clasif_reglas enable row level security;
alter table compras_altas enable row level security;
alter table compras_precios_historial enable row level security;
alter table compras_categoria_historial enable row level security;
alter table compras_notas enable row level security;
alter table compras_nota_items enable row level security;
alter table compras_nota_eventos enable row level security;
