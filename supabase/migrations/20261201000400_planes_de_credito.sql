-- =====================================================================
-- MIGRACIÓN 04 · Planes de crédito (tarifario)
-- Cada plan define: periodicidad, número de pagos y % de interés TOTAL.
-- Cuota = (monto + monto × %total) ÷ número de pagos.
-- Ejecutar DESPUÉS de 03.
-- =====================================================================

alter table public.productos_credito add column if not exists num_cuotas int;
alter table public.productos_credito add column if not exists interes_total_pct numeric(8,4);
alter table public.productos_credito alter column tasa_periodo set default 0;

-- Más precisión para la tasa por pago (26 ÷ 21 = 1.23809524...) y que los centavos salgan exactos
alter table public.prestamos alter column tasa_periodo type numeric(14,8);
alter table public.solicitudes_prestamo alter column tasa_periodo type numeric(14,8);
alter table public.solicitudes_prestamo add column if not exists producto_id uuid references public.productos_credito(id);

-- ---------- Planes iniciales (los de tu tarifario) ---------------------
-- Se cargan para cada empresa que todavía no los tenga. Después se editan en la app (menú Planes).
insert into public.productos_credito
  (empresa_id, nombre, periodicidad, tipo_interes, tasa_periodo, num_cuotas, interes_total_pct, num_cuotas_min, num_cuotas_max)
select e.id, v.nombre, v.per::periodicidad, 'simple_total', 0, v.n, v.pct, v.n, v.n
  from public.empresas e
  cross join (values
    ('26% a 21 días',   'diario',  21,  26.00),
    ('35% a 30 días',   'diario',  30,  35.00),
    ('44% a 40 días',   'diario',  40,  44.00),
    ('56% a 60 días',   'diario',  60,  56.00),
    ('20% a 2 pagos',   'semanal',  2,  20.00),
    ('40% a 4 pagos',   'semanal',  4,  40.00),
    ('60.20% a 6 pagos','semanal',  6,  60.20),
    ('80% a 8 pagos',   'semanal',  8,  80.00),
    ('50% a 12 pagos',  'semanal', 12,  50.00),
    ('100% a 16 pagos', 'semanal', 16, 100.00),
    ('62% a 20 pagos',  'semanal', 20,  62.00)
  ) as v(nombre, per, n, pct)
 where not exists (select 1 from public.productos_credito p where p.empresa_id = e.id and p.nombre = v.nombre);

-- ---------- crear_solicitud con plan -----------------------------------
drop function if exists public.crear_solicitud(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,text);

create or replace function public.crear_solicitud(
  p_cliente uuid, p_monto numeric, p_tasa_periodo numeric, p_periodicidad periodicidad,
  p_num_cuotas int, p_tipo tipo_interes, p_fecha_entrega date default null,
  p_fecha_primera date default null, p_comision numeric default 0, p_mora_diaria numeric default 0,
  p_dias_gracia int default 0, p_motivo text default null, p_producto uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := public.mi_empresa(); v_folio bigint; v_id uuid; pl productos_credito%rowtype;
  v_per periodicidad := p_periodicidad; v_n int := p_num_cuotas; v_tipo tipo_interes := p_tipo;
  v_tasa numeric := p_tasa_periodo; v_com numeric := coalesce(p_comision, 0);
  v_mora numeric := coalesce(p_mora_diaria, 0); v_grac int := coalesce(p_dias_gracia, 0);
begin
  if public.mi_rol() not in ('owner','admin','supervisor','cobrador') then
    raise exception 'Tu usuario no puede crear solicitudes';
  end if;
  if not public.puede_ver_cliente(p_cliente) then raise exception 'Cliente no disponible'; end if;
  if not exists (select 1 from clientes where id = p_cliente and activo and not bloqueado) then
    raise exception 'El cliente está inactivo o bloqueado';
  end if;

  -- Con plan, las condiciones las manda el plan (no lo que llegue del celular)
  if p_producto is not null then
    select * into pl from productos_credito where id = p_producto and empresa_id = v_emp and activo;
    if not found then raise exception 'El plan de crédito no está disponible'; end if;
    if pl.interes_total_pct is null or pl.num_cuotas is null then raise exception 'El plan no está configurado completo'; end if;
    if p_monto < pl.monto_min or (pl.monto_max is not null and p_monto > pl.monto_max) then
      raise exception 'Para este plan el monto debe estar entre % y %', pl.monto_min, coalesce(pl.monto_max::text, 'sin límite');
    end if;
    v_per := pl.periodicidad; v_n := pl.num_cuotas; v_tipo := 'simple_total';
    v_tasa := round(pl.interes_total_pct / pl.num_cuotas, 8);
    v_com := round(p_monto * pl.comision_apertura_pct / 100, 2);
    v_mora := pl.mora_pct_diaria; v_grac := pl.dias_gracia;
  end if;
  if v_com >= p_monto then raise exception 'La comisión debe ser menor al monto'; end if;

  update empresas set siguiente_solicitud = siguiente_solicitud + 1
   where id = v_emp returning siguiente_solicitud - 1 into v_folio;

  insert into solicitudes_prestamo (empresa_id, folio, cliente_id, solicitado_por, monto, comision_apertura, tasa_periodo,
      periodicidad, tipo_interes, num_cuotas, mora_pct_diaria, dias_gracia, fecha_entrega, fecha_primera_cuota, motivo, producto_id)
  values (v_emp, v_folio, p_cliente, auth.uid(), p_monto, v_com, v_tasa,
      v_per, v_tipo, v_n, v_mora, v_grac,
      coalesce(p_fecha_entrega, public.hoy_mx()), p_fecha_primera, nullif(trim(p_motivo), ''), p_producto)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- aprobar_solicitud: conserva el plan en el préstamo ----------
create or replace function public.aprobar_solicitud(
  p_solicitud uuid, p_monto numeric default null, p_asignado uuid default null, p_nota text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := public.mi_empresa(); s solicitudes_prestamo%rowtype; v_monto numeric; v_com numeric;
  v_fecha date; v_primera date; v_pid uuid; v_hoy date := public.hoy_mx();
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede aprobar solicitudes'; end if;
  select * into s from solicitudes_prestamo where id = p_solicitud and empresa_id = v_emp for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if s.estado <> 'pendiente' then raise exception 'La solicitud ya está %', s.estado; end if;

  v_monto := coalesce(p_monto, s.monto);
  if v_monto <= 0 or v_monto > s.monto then
    raise exception 'El monto aprobado debe ser mayor a 0 y no mayor al solicitado (%)', s.monto;
  end if;
  v_com := round(s.comision_apertura * v_monto / s.monto, 2);

  v_fecha := greatest(s.fecha_entrega, v_hoy);
  v_primera := case when s.fecha_primera_cuota is null then null else s.fecha_primera_cuota + (v_fecha - s.fecha_entrega) end;

  v_pid := public.crear_prestamo(s.cliente_id, v_monto, s.tasa_periodo, s.periodicidad, s.num_cuotas, s.tipo_interes,
             v_fecha, v_primera, v_com, s.mora_pct_diaria, s.dias_gracia, null, null, s.producto_id, s.motivo, p_asignado);

  update solicitudes_prestamo set estado = 'aprobada', revisado_por = auth.uid(), revisado_at = now(),
         nota_revision = nullif(trim(p_nota), ''), monto_aprobado = v_monto, prestamo_id = v_pid
   where id = s.id;
  return v_pid;
end $$;

revoke execute on function public.crear_solicitud(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,text,uuid) from public, anon;
grant execute on function public.crear_solicitud(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,text,uuid) to authenticated;
