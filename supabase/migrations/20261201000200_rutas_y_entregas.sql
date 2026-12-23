-- =====================================================================
-- MIGRACIÓN 02 · PARTE B  (ejecutar DESPUÉS de la parte A)
-- · Ruta y orden de visita en clientes, con vistas por ruta
-- · Formato de desembolso: el préstamo nace "por entregar", se asigna a una
--   persona y el dinero sale de caja hasta que ella confirma la entrega.
-- =====================================================================

-- ---------- 1. Orden de visita dentro de la ruta ----------------------
alter table public.clientes add column if not exists orden_ruta int;
create index if not exists clientes_ruta_orden_idx on public.clientes (empresa_id, ruta_id, orden_ruta);

-- ---------- 2. Desembolsos (entregas) ---------------------------------
create table if not exists public.desembolsos (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references public.empresas(id),
  prestamo_id    uuid not null unique references public.prestamos(id) on delete cascade,
  asignado_a     uuid references public.perfiles(id),         -- quién entrega el dinero
  monto_entregar numeric(14,2) not null check (monto_entregar > 0),
  fecha_programada date not null,
  estado         text not null default 'pendiente' check (estado in ('pendiente','entregado','cancelado')),
  entregado_at   timestamptz,
  entregado_por  uuid references public.perfiles(id),
  recibido_por   text,                                        -- nombre de quien recibió el dinero
  nota           text,
  latitud        numeric(9,6),
  longitud       numeric(9,6),
  created_at     timestamptz not null default now()
);
create index if not exists desembolsos_asignado_idx on public.desembolsos (empresa_id, asignado_a, estado);
alter table public.desembolsos enable row level security;

drop trigger if exists a_desembolsos on public.desembolsos;
create trigger a_desembolsos after insert or update or delete on public.desembolsos
  for each row execute function public.audit_trigger();

drop policy if exists desembolsos_sel on public.desembolsos;
create policy desembolsos_sel on public.desembolsos for select using (
  empresa_id = public.mi_empresa() and (public.es_staff() or asignado_a = auth.uid()));
-- Sin políticas de escritura: todo pasa por las funciones de abajo.

-- ---------- 3. Visibilidad: por ruta y por entrega asignada -----------
create or replace function public.puede_ver_prestamo(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from prestamos p
     where p.id = p_id and p.empresa_id = public.mi_empresa()
       and (public.es_staff() or public.mi_rol() = 'lectura' or p.cobrador_id = auth.uid()
            or exists (select 1 from clientes c join rutas r on r.id = c.ruta_id
                        where c.id = p.cliente_id and r.cobrador_id = auth.uid())
            or exists (select 1 from desembolsos d where d.prestamo_id = p.id and d.asignado_a = auth.uid()))) $$;

create or replace function public.es_entregador_de_cliente(p_cliente uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from prestamos p join desembolsos d on d.prestamo_id = p.id
                  where p.cliente_id = p_cliente and d.asignado_a = auth.uid()
                    and p.empresa_id = public.mi_empresa()) $$;

drop policy if exists clientes_sel on public.clientes;
create policy clientes_sel on public.clientes for select using (
  empresa_id = public.mi_empresa() and (
    public.es_staff() or public.mi_rol() = 'lectura' or cobrador_id = auth.uid()
    or exists (select 1 from rutas r where r.id = clientes.ruta_id and r.cobrador_id = auth.uid())
    or public.es_entregador_de_cliente(id)));

drop policy if exists clientes_upd on public.clientes;
create policy clientes_upd on public.clientes for update using (
  empresa_id = public.mi_empresa() and (
    public.es_staff() or cobrador_id = auth.uid()
    or exists (select 1 from rutas r where r.id = clientes.ruta_id and r.cobrador_id = auth.uid())))
  with check (empresa_id = public.mi_empresa());

-- ---------- 4. recalcular_prestamo respeta "por_entregar" -------------
create or replace function public.recalcular_prestamo(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_cap numeric(14,2); v_tot numeric(14,2); v_venc int;
begin
  select coalesce(sum(capital - pagado_capital), 0),
         coalesce(sum(capital + interes + mora_acumulada - pagado_capital - pagado_interes - pagado_mora), 0),
         count(*) filter (where estado = 'vencida')
    into v_cap, v_tot, v_venc
    from cuotas where prestamo_id = p_id;

  update prestamos set saldo_capital = v_cap, saldo_total = v_tot,
    estado = case
      when estado in ('por_entregar','castigado','cancelado','refinanciado') then estado
      when v_tot <= 0 then 'pagado'::estado_prestamo
      when v_venc > 0 then 'vencido'::estado_prestamo
      else 'activo'::estado_prestamo end
  where id = p_id;
end $$;

-- ---------- 5. crear_prestamo: ahora nace "por entregar" --------------
drop function if exists public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text);

create or replace function public.crear_prestamo(
  p_cliente uuid, p_capital numeric, p_tasa_periodo numeric, p_periodicidad periodicidad,
  p_num_cuotas int, p_tipo tipo_interes, p_fecha_desembolso date default null,
  p_fecha_primera date default null, p_comision numeric default 0, p_mora_diaria numeric default 0,
  p_dias_gracia int default 0, p_cobrador uuid default null, p_ruta uuid default null,
  p_producto uuid default null, p_notas text default null, p_asignado uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := public.mi_empresa(); v_folio bigint; v_id uuid; v_desem date;
  v_ruta uuid; v_cobrador uuid; v_asig uuid; v_comision numeric := coalesce(p_comision, 0);
begin
  if not public.es_staff() then raise exception 'Sin permiso para crear préstamos'; end if;
  if not exists (select 1 from clientes where id = p_cliente and empresa_id = v_emp and activo and not bloqueado) then
    raise exception 'Cliente no válido, inactivo o bloqueado';
  end if;
  if v_comision >= p_capital then raise exception 'La comisión debe ser menor al monto del préstamo'; end if;

  v_ruta := coalesce(p_ruta, (select ruta_id from clientes where id = p_cliente));
  v_cobrador := coalesce(p_cobrador, (select cobrador_id from rutas where id = v_ruta));
  v_asig := coalesce(p_asignado, v_cobrador);
  if v_asig is not null and not exists (
       select 1 from perfiles where id = v_asig and empresa_id = v_emp and activo and rol <> 'lectura') then
    raise exception 'La persona asignada para entregar no es válida';
  end if;
  v_desem := coalesce(p_fecha_desembolso, public.hoy_mx());

  update empresas set siguiente_folio = siguiente_folio + 1
   where id = v_emp returning siguiente_folio - 1 into v_folio;

  insert into prestamos (empresa_id, folio, cliente_id, producto_id, ruta_id, cobrador_id, capital, comision_apertura,
      tasa_periodo, periodicidad, tipo_interes, num_cuotas, mora_pct_diaria, dias_gracia,
      fecha_desembolso, fecha_primera_cuota, notas, creado_por, estado)
  values (v_emp, v_folio, p_cliente, p_producto, v_ruta, v_cobrador, p_capital, v_comision,
      p_tasa_periodo, p_periodicidad, p_tipo, p_num_cuotas, p_mora_diaria, p_dias_gracia,
      v_desem, coalesce(p_fecha_primera, public.fecha_n(v_desem, p_periodicidad, 1)), p_notas, auth.uid(), 'por_entregar')
  returning id into v_id;

  perform public.generar_plan_cuotas(v_id);

  insert into desembolsos (empresa_id, prestamo_id, asignado_a, monto_entregar, fecha_programada)
  values (v_emp, v_id, v_asig, p_capital - v_comision, v_desem);
  return v_id;
end $$;

-- ---------- 6. Confirmar / reasignar / cancelar la entrega ------------
create or replace function public.confirmar_desembolso(
  p_prestamo uuid, p_recibido_por text default null, p_nota text default null,
  p_lat numeric default null, p_lng numeric default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := public.mi_empresa(); pr prestamos%rowtype; d desembolsos%rowtype;
  v_hoy date := public.hoy_mx(); v_delta int;
begin
  select * into pr from prestamos where id = p_prestamo and empresa_id = v_emp for update;
  if not found then raise exception 'Préstamo no encontrado'; end if;
  select * into d from desembolsos where prestamo_id = p_prestamo for update;
  if not found or d.estado <> 'pendiente' or pr.estado <> 'por_entregar' then
    raise exception 'Este préstamo no está pendiente de entrega';
  end if;
  if not (public.es_admin() or d.asignado_a = auth.uid()) then
    raise exception 'Solo la persona asignada o un administrador puede confirmar la entrega';
  end if;

  -- Si se entrega en otra fecha, el plan de pagos se recorre los mismos días
  v_delta := v_hoy - pr.fecha_desembolso;
  if v_delta <> 0 then
    update prestamos set fecha_desembolso = v_hoy, fecha_primera_cuota = fecha_primera_cuota + v_delta
     where id = p_prestamo;
    perform public.generar_plan_cuotas(p_prestamo);
  end if;

  update prestamos set estado = 'activo' where id = p_prestamo;
  perform public.recalcular_prestamo(p_prestamo);

  update desembolsos set estado = 'entregado', entregado_at = now(), entregado_por = auth.uid(),
         recibido_por = nullif(trim(p_recibido_por), ''), nota = coalesce(nullif(trim(p_nota), ''), nota),
         latitud = p_lat, longitud = p_lng
   where id = d.id;

  insert into caja_movimientos (empresa_id, tipo, monto, cobrador_id, prestamo_id, concepto, fecha)
  values (v_emp, 'desembolso', -d.monto_entregar, auth.uid(), p_prestamo, 'Entrega préstamo folio ' || pr.folio, v_hoy);
end $$;

create or replace function public.asignar_desembolso(p_prestamo uuid, p_asignado uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa();
begin
  if not public.es_staff() then raise exception 'Sin permiso'; end if;
  if not exists (select 1 from perfiles where id = p_asignado and empresa_id = v_emp and activo and rol <> 'lectura') then
    raise exception 'La persona asignada no es válida';
  end if;
  update desembolsos set asignado_a = p_asignado
   where prestamo_id = p_prestamo and empresa_id = v_emp and estado = 'pendiente';
  if not found then raise exception 'La entrega ya no está pendiente'; end if;
end $$;

create or replace function public.cancelar_desembolso(p_prestamo uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa();
begin
  if not public.es_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'El motivo es obligatorio'; end if;
  perform 1 from prestamos where id = p_prestamo and empresa_id = v_emp and estado = 'por_entregar' for update;
  if not found then raise exception 'Solo se pueden cancelar préstamos pendientes de entrega'; end if;
  update desembolsos set estado = 'cancelado', nota = p_motivo where prestamo_id = p_prestamo;
  delete from cuotas where prestamo_id = p_prestamo;
  update prestamos set estado = 'cancelado' where id = p_prestamo;
  perform public.recalcular_prestamo(p_prestamo);
end $$;

-- ---------- 7. registrar_pago: no admite pagos antes de la entrega ----
create or replace function public.registrar_pago(
  p_prestamo uuid, p_monto numeric, p_metodo metodo_pago default 'efectivo',
  p_referencia text default null, p_fecha timestamptz default now(),
  p_lat numeric default null, p_lng numeric default null,
  p_soporte text default null, p_idem uuid default gen_random_uuid()
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := public.mi_empresa(); pr prestamos%rowtype; r cuotas%rowtype; v_pago uuid;
  v_rest numeric(14,2); a_m numeric(14,2); a_i numeric(14,2); a_c numeric(14,2);
begin
  if public.mi_rol() is null or public.mi_rol() = 'lectura' then raise exception 'Sin permiso'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'Monto inválido'; end if;

  select id into v_pago from pagos where empresa_id = v_emp and idempotency_key = p_idem;
  if found then return v_pago; end if;

  select * into pr from prestamos where id = p_prestamo and empresa_id = v_emp for update;
  if not found then raise exception 'Préstamo no encontrado'; end if;
  if public.mi_rol() = 'cobrador' and not public.puede_ver_prestamo(pr.id) then
    raise exception 'Este préstamo no está asignado a tu ruta';
  end if;
  if pr.estado = 'por_entregar' then raise exception 'El préstamo aún no se ha entregado al cliente'; end if;
  if pr.estado in ('pagado','cancelado','refinanciado') then raise exception 'El préstamo no admite pagos (%)', pr.estado; end if;
  if p_monto > pr.saldo_total then raise exception 'El pago (%) excede el saldo pendiente (%)', p_monto, pr.saldo_total; end if;

  insert into pagos (empresa_id, prestamo_id, cliente_id, cobrador_id, monto, metodo, referencia, fecha_pago,
                     latitud, longitud, soporte_path, idempotency_key)
  values (v_emp, pr.id, pr.cliente_id, auth.uid(), p_monto, p_metodo, p_referencia, p_fecha,
          p_lat, p_lng, p_soporte, p_idem)
  returning id into v_pago;

  v_rest := p_monto;
  for r in select * from cuotas where prestamo_id = pr.id and estado <> 'pagada' order by numero for update loop
    exit when v_rest <= 0;
    a_m := least(v_rest, r.mora_acumulada - r.pagado_mora);  v_rest := v_rest - a_m;
    a_i := least(v_rest, r.interes - r.pagado_interes);      v_rest := v_rest - a_i;
    a_c := least(v_rest, r.capital - r.pagado_capital);      v_rest := v_rest - a_c;
    if a_m + a_i + a_c > 0 then
      update cuotas set pagado_mora = pagado_mora + a_m, pagado_interes = pagado_interes + a_i,
                        pagado_capital = pagado_capital + a_c where id = r.id;
      insert into pago_aplicaciones (empresa_id, pago_id, cuota_id, monto_mora, monto_interes, monto_capital)
      values (v_emp, v_pago, r.id, a_m, a_i, a_c);
      perform public.refrescar_cuota(r.id);
    end if;
  end loop;

  insert into caja_movimientos (empresa_id, tipo, monto, cobrador_id, prestamo_id, pago_id, concepto, fecha)
  values (v_emp, 'cobro', p_monto, auth.uid(), pr.id, v_pago, 'Cobro folio ' || pr.folio, public.hoy_mx());

  perform public.recalcular_prestamo(pr.id);
  return v_pago;
end $$;

-- ---------- 8. Vistas con ruta del cliente ----------------------------
drop view if exists public.v_cobros_pendientes;
create view public.v_cobros_pendientes with (security_invoker = true) as
select cu.id as cuota_id, cu.empresa_id, p.id as prestamo_id, p.folio, p.cobrador_id,
       c.id as cliente_id, c.ruta_id, r.nombre as ruta_nombre, c.orden_ruta,
       trim(c.nombres || ' ' || c.apellidos) as cliente, c.telefono,
       c.direccion, c.colonia, c.municipio, c.latitud, c.longitud,
       cu.numero, cu.fecha_vencimiento, public.hoy_mx() - cu.fecha_vencimiento as dias_atraso,
       (cu.capital - cu.pagado_capital) + (cu.interes - cu.pagado_interes) + (cu.mora_acumulada - cu.pagado_mora) as por_cobrar
  from cuotas cu
  join prestamos p on p.id = cu.prestamo_id
  join clientes c on c.id = p.cliente_id
  left join rutas r on r.id = c.ruta_id
 where cu.estado <> 'pagada' and p.estado in ('activo','vencido')
   and cu.fecha_vencimiento <= public.hoy_mx();

drop view if exists public.v_cartera;
create view public.v_cartera with (security_invoker = true) as
select p.id as prestamo_id, p.empresa_id, p.folio, p.cliente_id,
       trim(c.nombres || ' ' || c.apellidos) as cliente, c.telefono,
       p.cobrador_id, c.ruta_id, r.nombre as ruta_nombre, p.estado, p.capital, p.total_a_pagar, p.saldo_capital, p.saldo_total,
       count(cu.id) filter (where cu.estado = 'vencida') as cuotas_vencidas,
       min(cu.fecha_vencimiento) filter (where cu.estado = 'vencida') as primera_vencida,
       greatest(0, public.hoy_mx() - min(cu.fecha_vencimiento) filter (where cu.estado = 'vencida')) as dias_atraso,
       coalesce(sum(cu.mora_acumulada - cu.pagado_mora), 0) as mora_pendiente
  from prestamos p
  join clientes c on c.id = p.cliente_id
  left join rutas r on r.id = c.ruta_id
  left join cuotas cu on cu.prestamo_id = p.id
 group by p.id, c.id, r.id;

-- ---------- 9. Permisos de las nuevas funciones -----------------------
revoke execute on function public.es_entregador_de_cliente(uuid) from public, anon;
grant execute on function public.es_entregador_de_cliente(uuid) to authenticated;   -- lo usa la política RLS de clientes
revoke execute on function
  public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text,uuid),
  public.confirmar_desembolso(uuid,text,text,numeric,numeric),
  public.asignar_desembolso(uuid,uuid),
  public.cancelar_desembolso(uuid,text) from public, anon;
grant execute on function
  public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text,uuid),
  public.confirmar_desembolso(uuid,text,text,numeric,numeric),
  public.asignar_desembolso(uuid,uuid),
  public.cancelar_desembolso(uuid,text) to authenticated;
-- Si NO activaste "Grant API access to new tables automatically", ejecuta además:
-- grant select on public.desembolsos, public.v_cobros_pendientes, public.v_cartera to authenticated;
