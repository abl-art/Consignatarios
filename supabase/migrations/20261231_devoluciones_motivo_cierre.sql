-- Motivo del cierre manual de una devolución. null = el equipo volvió o el caso
-- quedó cerrado (el «✓ Resolver» de siempre). «retiro_no_realizado» = Andreani
-- fue y no se lo llevó: el cliente se queda con el equipo.
alter table devoluciones_seguimiento add column if not exists resuelto_motivo text;
alter table devoluciones_seguimiento drop constraint if exists devoluciones_seguimiento_resuelto_motivo_check;
alter table devoluciones_seguimiento add constraint devoluciones_seguimiento_resuelto_motivo_check
  check (resuelto_motivo is null or resuelto_motivo in ('retiro_no_realizado'));
