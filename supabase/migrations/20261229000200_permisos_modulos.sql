-- Permisos configurables por módulo para cada usuario de la empresa.
alter table public.perfiles
  add column if not exists email text,
  add column if not exists permisos jsonb not null default '{}'::jsonb;

create index if not exists perfiles_empresa_email_idx on public.perfiles (empresa_id, lower(email));

-- Permisos iniciales compatibles con los roles existentes.
update public.perfiles
set permisos = case
  when rol in ('owner','admin') then '{"cobros":true,"entregas":true,"solicitudes":true,"cartera":true,"clientes":true,"rutas":true,"planes":true,"caja":true,"usuarios":true}'::jsonb
  when rol = 'supervisor' then '{"cobros":true,"entregas":true,"solicitudes":true,"cartera":true,"clientes":true,"rutas":true,"planes":false,"caja":true,"usuarios":false}'::jsonb
  when rol = 'cobrador' then '{"cobros":true,"entregas":true,"solicitudes":true,"cartera":false,"clientes":true,"rutas":false,"planes":false,"caja":true,"usuarios":false}'::jsonb
  else '{"cobros":true,"entregas":false,"solicitudes":false,"cartera":false,"clientes":true,"rutas":false,"planes":false,"caja":false,"usuarios":false}'::jsonb
end
where permisos = '{}'::jsonb;

create or replace function public.puede_acceder_modulo(p_modulo text)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select activo and (
      rol in ('owner','admin')
      or coalesce((permisos ->> p_modulo)::boolean, false)
    ) from public.perfiles where id = auth.uid()),
    false
  )
$$;

revoke all on function public.puede_acceder_modulo(text) from public, anon;
grant execute on function public.puede_acceder_modulo(text) to authenticated;

-- El panel de usuarios sigue reservado a owner/admin. Los propietarios siempre conservan todos los módulos.

-- Aplicar permisos también en PostgreSQL (no solo ocultar enlaces en la interfaz).
drop policy if exists rutas_sel on public.rutas;
create policy rutas_sel on public.rutas for select
  using (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('rutas'));
drop policy if exists rutas_adm on public.rutas;
create policy rutas_adm on public.rutas for all
  using (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('rutas') and public.es_admin())
  with check (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('rutas') and public.es_admin());

drop policy if exists productos_sel on public.productos_credito;
create policy productos_sel on public.productos_credito for select
  using (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('planes'));
drop policy if exists productos_adm on public.productos_credito;
create policy productos_adm on public.productos_credito for all
  using (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('planes') and public.es_admin())
  with check (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('planes') and public.es_admin());

drop policy if exists clientes_sel on public.clientes;
create policy clientes_sel on public.clientes for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('clientes') and
  (public.es_staff() or public.mi_rol() = 'lectura' or cobrador_id = auth.uid()
   or exists (select 1 from rutas r where r.id = clientes.ruta_id and r.cobrador_id = auth.uid())));
drop policy if exists clientes_ins on public.clientes;
create policy clientes_ins on public.clientes for insert with check (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('clientes')
  and public.mi_rol() in ('owner','admin','supervisor','cobrador'));
drop policy if exists clientes_upd on public.clientes;
create policy clientes_upd on public.clientes for update using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('clientes')
  and (public.es_staff() or cobrador_id = auth.uid()))
  with check (empresa_id = public.mi_empresa() and public.puede_acceder_modulo('clientes'));

-- Las consultas financieras solo se exponen si el usuario tiene al menos uno
-- de los módulos que las utilizan. Se conservan las restricciones por ruta/cobrador.
create or replace function public.puede_ver_prestamo(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from prestamos p
     where p.id = p_id and p.empresa_id = public.mi_empresa()
       and (public.puede_acceder_modulo('cobros')
         or public.puede_acceder_modulo('cartera')
         or public.puede_acceder_modulo('solicitudes'))
       and (public.es_staff() or public.mi_rol() = 'lectura' or p.cobrador_id = auth.uid()
            or exists (select 1 from clientes c join rutas r on r.id = c.ruta_id
                        where c.id = p.cliente_id and r.cobrador_id = auth.uid())
            or exists (select 1 from desembolsos d where d.prestamo_id = p.id and d.asignado_a = auth.uid()))
  )
$$;

drop policy if exists gestiones_sel on public.gestiones_cobro;
create policy gestiones_sel on public.gestiones_cobro for select
  using (public.puede_acceder_modulo('cobros') and public.puede_ver_prestamo(prestamo_id));
drop policy if exists gestiones_ins on public.gestiones_cobro;
create policy gestiones_ins on public.gestiones_cobro for insert with check (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('cobros')
  and cobrador_id = auth.uid() and public.puede_ver_prestamo(prestamo_id));

drop policy if exists caja_sel on public.caja_movimientos;
create policy caja_sel on public.caja_movimientos for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('caja')
  and (public.es_staff() or cobrador_id = auth.uid()));
drop policy if exists caja_ins on public.caja_movimientos;
create policy caja_ins on public.caja_movimientos for insert with check (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('caja')
  and public.es_staff() and tipo in ('gasto','entrega_efectivo','ajuste'));

drop policy if exists cierres_sel on public.cierres_caja;
create policy cierres_sel on public.cierres_caja for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('caja')
  and (public.es_staff() or cobrador_id = auth.uid()));
drop policy if exists cierres_ins on public.cierres_caja;
create policy cierres_ins on public.cierres_caja for insert with check (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('caja') and public.es_staff());

-- Acceso a entregas/desembolsos: se valida también en base de datos.
drop policy if exists desembolsos_sel on public.desembolsos;
create policy desembolsos_sel on public.desembolsos for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('entregas')
  and (public.es_staff() or asignado_a = auth.uid()));


-- Las funciones financieras usan SECURITY DEFINER; estos triggers hacen cumplir
-- el módulo correspondiente también cuando se invocan directamente por RPC.
create or replace function public.validar_modulo_operacion()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'prestamos' and tg_op = 'INSERT'
     and not public.puede_acceder_modulo('solicitudes') then
    raise exception 'No tienes permiso para crear solicitudes';
  end if;
  if tg_table_name = 'pagos' and tg_op = 'INSERT'
     and not public.puede_acceder_modulo('cobros') then
    raise exception 'No tienes permiso para registrar cobros';
  end if;
  if tg_table_name = 'desembolsos' and tg_op = 'UPDATE'
     and not public.puede_acceder_modulo('entregas') then
    raise exception 'No tienes permiso para gestionar entregas';
  end if;
  return new;
end $$;

drop trigger if exists validar_modulo_prestamos on public.prestamos;
create trigger validar_modulo_prestamos before insert on public.prestamos
  for each row execute function public.validar_modulo_operacion();
drop trigger if exists validar_modulo_pagos on public.pagos;
create trigger validar_modulo_pagos before insert on public.pagos
  for each row execute function public.validar_modulo_operacion();
drop trigger if exists validar_modulo_desembolsos on public.desembolsos;
create trigger validar_modulo_desembolsos before update on public.desembolsos
  for each row execute function public.validar_modulo_operacion();

revoke all on function public.validar_modulo_operacion() from public, anon, authenticated;

-- Solicitudes: visibilidad y operaciones protegidas por su módulo.
drop policy if exists solicitudes_sel on public.solicitudes_prestamo;
create policy solicitudes_sel on public.solicitudes_prestamo for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('solicitudes')
  and (public.es_staff() or solicitado_por = auth.uid()));

create or replace function public.puede_ver_cliente(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from clientes c
     where c.id = p_id and c.empresa_id = public.mi_empresa()
       and public.puede_acceder_modulo('clientes')
       and (public.es_staff() or public.mi_rol() = 'lectura' or c.cobrador_id = auth.uid()
            or exists (select 1 from rutas r where r.id = c.ruta_id and r.cobrador_id = auth.uid()))
  )
$$;

-- Ampliar el trigger de operaciones para el flujo de solicitudes.
create or replace function public.validar_modulo_operacion()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'prestamos' and tg_op = 'INSERT'
     and not public.puede_acceder_modulo('solicitudes') then
    raise exception 'No tienes permiso para crear solicitudes';
  end if;
  if tg_table_name = 'pagos' and tg_op = 'INSERT'
     and not public.puede_acceder_modulo('cobros') then
    raise exception 'No tienes permiso para registrar cobros';
  end if;
  if tg_table_name = 'desembolsos' and tg_op = 'UPDATE'
     and not public.puede_acceder_modulo('entregas') then
    raise exception 'No tienes permiso para gestionar entregas';
  end if;
  if tg_table_name = 'solicitudes_prestamo' and tg_op in ('INSERT','UPDATE')
     and not public.puede_acceder_modulo('solicitudes') then
    raise exception 'No tienes permiso para gestionar solicitudes';
  end if;
  return new;
end $$;

drop trigger if exists validar_modulo_solicitudes on public.solicitudes_prestamo;
create trigger validar_modulo_solicitudes before insert or update on public.solicitudes_prestamo
  for each row execute function public.validar_modulo_operacion();

-- Los movimientos de pago son exclusivos del módulo Cobros, aunque el usuario
-- tenga acceso a Cartera o Solicitudes.
drop policy if exists pagos_sel on public.pagos;
create policy pagos_sel on public.pagos for select using (
  public.puede_acceder_modulo('cobros') and public.puede_ver_prestamo(prestamo_id));

drop policy if exists aplic_sel on public.pago_aplicaciones;
create policy aplic_sel on public.pago_aplicaciones for select using (
  empresa_id = public.mi_empresa() and public.puede_acceder_modulo('cobros')
  and exists (select 1 from pagos pg where pg.id = pago_id));
