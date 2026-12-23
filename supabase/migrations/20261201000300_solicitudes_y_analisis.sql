-- =====================================================================
-- MIGRACIÓN 03 · Flujo de préstamos: SOLICITUD → ANÁLISIS → APROBACIÓN
-- · El cobrador o colaborador crea la solicitud.
-- · El administrador ve un análisis del cliente (historial, atrasos, montos)
--   y aprueba (con lo cual nace el préstamo "por entregar") o rechaza.
-- Ejecutar DESPUÉS de 02a y 02b.
-- =====================================================================

alter table public.empresas add column if not exists siguiente_solicitud bigint not null default 1;
alter table public.perfiles add column if not exists email text;

-- ---------- 1. Tabla de solicitudes -----------------------------------
create table if not exists public.solicitudes_prestamo (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references public.empresas(id),
  folio               bigint not null,
  cliente_id          uuid not null references public.clientes(id),
  solicitado_por      uuid not null references public.perfiles(id),
  monto               numeric(14,2) not null check (monto > 0),
  comision_apertura   numeric(14,2) not null default 0 check (comision_apertura >= 0),
  tasa_periodo        numeric(7,4) not null check (tasa_periodo >= 0),
  periodicidad        periodicidad not null,
  tipo_interes        tipo_interes not null,
  num_cuotas          int not null check (num_cuotas > 0),
  mora_pct_diaria     numeric(6,4) not null default 0,
  dias_gracia         int not null default 0,
  fecha_entrega       date not null,
  fecha_primera_cuota date,
  motivo              text,
  estado              text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada','cancelada')),
  revisado_por        uuid references public.perfiles(id),
  revisado_at         timestamptz,
  nota_revision       text,
  monto_aprobado      numeric(14,2),
  prestamo_id         uuid references public.prestamos(id),
  created_at          timestamptz not null default now(),
  unique (empresa_id, folio)
);
create index if not exists solicitudes_estado_idx on public.solicitudes_prestamo (empresa_id, estado, created_at desc);
create index if not exists solicitudes_cliente_idx on public.solicitudes_prestamo (cliente_id);
alter table public.solicitudes_prestamo enable row level security;

drop trigger if exists a_solicitudes on public.solicitudes_prestamo;
create trigger a_solicitudes after insert or update or delete on public.solicitudes_prestamo
  for each row execute function public.audit_trigger();

-- Admin y colaboradores ven todas; el cobrador solo las suyas. Escritura solo por funciones.
drop policy if exists solicitudes_sel on public.solicitudes_prestamo;
create policy solicitudes_sel on public.solicitudes_prestamo for select using (
  empresa_id = public.mi_empresa() and (public.es_staff() or solicitado_por = auth.uid()));

-- ---------- 2. ¿Puede este usuario ver a este cliente? ----------------
create or replace function public.puede_ver_cliente(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from clientes c
     where c.id = p_id and c.empresa_id = public.mi_empresa()
       and (public.es_staff() or public.mi_rol() = 'lectura' or c.cobrador_id = auth.uid()
            or exists (select 1 from rutas r where r.id = c.ruta_id and r.cobrador_id = auth.uid()))) $$;

-- ---------- 3. Análisis del cliente -----------------------------------
-- Devuelve cifras objetivas; el semáforo y las alertas se calculan en la app.
create or replace function public.analisis_cliente(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa(); v_hoy date := public.hoy_mx(); r jsonb;
begin
  if not public.puede_ver_cliente(p_cliente) then raise exception 'Cliente no disponible'; end if;

  with pr as (
    select * from prestamos
     where cliente_id = p_cliente and empresa_id = v_emp and estado not in ('por_entregar','cancelado')
  ),
  cu as (
    select c0.id, c0.prestamo_id, c0.fecha_vencimiento, c0.estado,
           (select max((pg.fecha_pago at time zone 'America/Mexico_City')::date)
              from pago_aplicaciones pa join pagos pg on pg.id = pa.pago_id and not pg.anulado
             where pa.cuota_id = c0.id) as ult_pago
      from cuotas c0 join pr on pr.id = c0.prestamo_id
  ),
  por_p as (
    select prestamo_id,
           count(*) filter (where estado = 'pagada' and ult_pago > fecha_vencimiento) as tarde,
           count(*) filter (where estado <> 'pagada' and fecha_vencimiento < v_hoy) as vencidas
      from cu group by prestamo_id
  ),
  m as (
    select count(*) as total,
           count(*) filter (where estado = 'pagado') as pagados,
           count(*) filter (where estado in ('activo','vencido')) as activos,
           count(*) filter (where estado = 'vencido') as vencidos,
           count(*) filter (where estado = 'castigado') as castigados,
           coalesce(sum(capital), 0) as monto_total,
           coalesce(max(capital), 0) as mayor,
           coalesce(sum(saldo_total) filter (where estado in ('activo','vencido')), 0) as saldo_actual,
           min(fecha_desembolso) as primer_prestamo
      from pr
  ),
  c as (
    select count(*) filter (where estado = 'pagada') as pagadas,
           count(*) filter (where estado = 'pagada' and ult_pago <= fecha_vencimiento) as a_tiempo,
           count(*) filter (where estado = 'pagada' and ult_pago > fecha_vencimiento) as tarde,
           coalesce(round(avg(ult_pago - fecha_vencimiento) filter (where estado = 'pagada' and ult_pago > fecha_vencimiento), 1), 0) as prom_tarde,
           coalesce(max(ult_pago - fecha_vencimiento) filter (where estado = 'pagada' and ult_pago > fecha_vencimiento), 0) as max_tarde,
           count(*) filter (where estado <> 'pagada' and fecha_vencimiento < v_hoy) as vencidas_hoy,
           coalesce(max(v_hoy - fecha_vencimiento) filter (where estado <> 'pagada' and fecha_vencimiento < v_hoy), 0) as atraso_actual
      from cu
  )
  select jsonb_build_object(
    'prestamos', to_jsonb(m),
    'cuotas', to_jsonb(c),
    'historial', coalesce((
        select jsonb_agg(jsonb_build_object('folio', h.folio, 'fecha', h.fecha_desembolso, 'capital', h.capital,
                 'estado', h.estado, 'saldo', h.saldo_total, 'pagos_tarde', coalesce(pp.tarde, 0), 'vencidas', coalesce(pp.vencidas, 0))
               order by h.fecha_desembolso desc)
          from (select * from pr order by fecha_desembolso desc limit 8) h
          left join por_p pp on pp.prestamo_id = h.id), '[]'::jsonb),
    'gestiones_negativas', (
        select count(*) from gestiones_cobro g join prestamos p on p.id = g.prestamo_id
         where p.cliente_id = p_cliente and g.created_at > now() - interval '180 days'
           and g.resultado in ('no_localizado','sin_fondos','rechazo'))
  ) into r from m, c;
  return r;
end $$;

-- ---------- 4. Crear solicitud (cobrador / colaborador / admin) -------
create or replace function public.crear_solicitud(
  p_cliente uuid, p_monto numeric, p_tasa_periodo numeric, p_periodicidad periodicidad,
  p_num_cuotas int, p_tipo tipo_interes, p_fecha_entrega date default null,
  p_fecha_primera date default null, p_comision numeric default 0, p_mora_diaria numeric default 0,
  p_dias_gracia int default 0, p_motivo text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa(); v_folio bigint; v_id uuid;
begin
  if public.mi_rol() not in ('owner','admin','supervisor','cobrador') then
    raise exception 'Tu usuario no puede crear solicitudes';
  end if;
  if not public.puede_ver_cliente(p_cliente) then raise exception 'Cliente no disponible'; end if;
  if not exists (select 1 from clientes where id = p_cliente and activo and not bloqueado) then
    raise exception 'El cliente está inactivo o bloqueado';
  end if;
  if coalesce(p_comision, 0) >= p_monto then raise exception 'La comisión debe ser menor al monto'; end if;

  update empresas set siguiente_solicitud = siguiente_solicitud + 1
   where id = v_emp returning siguiente_solicitud - 1 into v_folio;

  insert into solicitudes_prestamo (empresa_id, folio, cliente_id, solicitado_por, monto, comision_apertura, tasa_periodo,
      periodicidad, tipo_interes, num_cuotas, mora_pct_diaria, dias_gracia, fecha_entrega, fecha_primera_cuota, motivo)
  values (v_emp, v_folio, p_cliente, auth.uid(), p_monto, coalesce(p_comision, 0), p_tasa_periodo,
      p_periodicidad, p_tipo, p_num_cuotas, coalesce(p_mora_diaria, 0), coalesce(p_dias_gracia, 0),
      coalesce(p_fecha_entrega, public.hoy_mx()), p_fecha_primera, nullif(trim(p_motivo), ''))
  returning id into v_id;
  return v_id;
end $$;

-- ---------- 5. Aprobar (solo administrador) ---------------------------
-- Crea el préstamo "por entregar" y lo asigna a quien lo va a entregar.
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
  v_com := round(s.comision_apertura * v_monto / s.monto, 2);       -- la comisión se ajusta proporcionalmente

  v_fecha := greatest(s.fecha_entrega, v_hoy);                       -- no se programan entregas en el pasado
  v_primera := case when s.fecha_primera_cuota is null then null else s.fecha_primera_cuota + (v_fecha - s.fecha_entrega) end;

  v_pid := public.crear_prestamo(s.cliente_id, v_monto, s.tasa_periodo, s.periodicidad, s.num_cuotas, s.tipo_interes,
             v_fecha, v_primera, v_com, s.mora_pct_diaria, s.dias_gracia, null, null, null, s.motivo, p_asignado);

  update solicitudes_prestamo set estado = 'aprobada', revisado_por = auth.uid(), revisado_at = now(),
         nota_revision = nullif(trim(p_nota), ''), monto_aprobado = v_monto, prestamo_id = v_pid
   where id = s.id;
  return v_pid;
end $$;

create or replace function public.rechazar_solicitud(p_solicitud uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede rechazar solicitudes'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'El motivo es obligatorio'; end if;
  update solicitudes_prestamo set estado = 'rechazada', revisado_por = auth.uid(), revisado_at = now(), nota_revision = trim(p_motivo)
   where id = p_solicitud and empresa_id = public.mi_empresa() and estado = 'pendiente';
  if not found then raise exception 'La solicitud no está pendiente'; end if;
end $$;

create or replace function public.cancelar_solicitud(p_solicitud uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update solicitudes_prestamo set estado = 'cancelada', revisado_por = auth.uid(), revisado_at = now()
   where id = p_solicitud and empresa_id = public.mi_empresa() and estado = 'pendiente'
     and (solicitado_por = auth.uid() or public.es_admin());
  if not found then raise exception 'No se puede cancelar esta solicitud'; end if;
end $$;

-- ---------- 6. Permisos -----------------------------------------------
-- Los préstamos ya no se crean directo: solo nacen al aprobar una solicitud.
revoke execute on function
  public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text,uuid)
  from authenticated;

revoke execute on function public.puede_ver_cliente(uuid) from public, anon, authenticated;
revoke execute on function
  public.analisis_cliente(uuid),
  public.crear_solicitud(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,text),
  public.aprobar_solicitud(uuid,numeric,uuid,text),
  public.rechazar_solicitud(uuid,text),
  public.cancelar_solicitud(uuid) from public, anon;
grant execute on function
  public.analisis_cliente(uuid),
  public.crear_solicitud(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,text),
  public.aprobar_solicitud(uuid,numeric,uuid,text),
  public.rechazar_solicitud(uuid,text),
  public.cancelar_solicitud(uuid) to authenticated;
-- Si NO activaste "Grant API access to new tables automatically", ejecuta además:
-- grant select on public.solicitudes_prestamo to authenticated;
