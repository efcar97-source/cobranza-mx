-- =====================================================================
-- LISTO MX · Gestión de préstamos y cobranza · Supabase (Postgres)
-- Multi-empresa (tenant = empresa), roles, RLS, lógica en el servidor.
-- Ejecutar completo en el SQL Editor de Supabase (o como migración).
-- =====================================================================

-- ---------- 0. ENUMS -------------------------------------------------
create type rol_usuario      as enum ('owner','admin','supervisor','cobrador','lectura');
create type periodicidad     as enum ('diario','semanal','quincenal','mensual');
create type tipo_interes     as enum ('simple_total','saldo_insoluto');
create type estado_prestamo  as enum ('activo','vencido','pagado','castigado','cancelado','refinanciado');
create type estado_cuota     as enum ('pendiente','parcial','pagada','vencida');
create type metodo_pago      as enum ('efectivo','transferencia','spei','deposito','tarjeta','otro');
create type resultado_gestion as enum ('pago','promesa_pago','no_localizado','sin_fondos','rechazo','otro');
create type tipo_caja        as enum ('desembolso','cobro','gasto','entrega_efectivo','ajuste','reverso');

-- ---------- 1. UTILIDADES BÁSICAS -----------------------------------
create or replace function public.hoy_mx() returns date
language sql stable as $$ select (now() at time zone 'America/Mexico_City')::date $$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

-- ---------- 2. TABLAS ------------------------------------------------
create table public.empresas (
  id              uuid primary key default gen_random_uuid(),
  nombre          text not null,
  razon_social    text,
  rfc             text,
  moneda          char(3) not null default 'MXN',
  zona_horaria    text not null default 'America/Mexico_City',
  siguiente_folio bigint not null default 1,
  config          jsonb not null default '{}'::jsonb,   -- logo, colores, textos de recibo, etc.
  activo          boolean not null default true,
  created_at      timestamptz not null default now()
);

create table public.perfiles (                 -- 1 a 1 con auth.users
  id          uuid primary key references auth.users(id) on delete cascade,
  empresa_id  uuid not null references public.empresas(id),
  nombre      text not null,
  telefono    text,
  rol         rol_usuario not null default 'cobrador',
  activo      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.perfiles (empresa_id);

-- Helpers de seguridad (security definer: evitan recursión en RLS)
create or replace function public.mi_empresa() returns uuid
language sql stable security definer set search_path = public as
$$ select empresa_id from perfiles where id = auth.uid() and activo $$;

create or replace function public.mi_rol() returns rol_usuario
language sql stable security definer set search_path = public as
$$ select rol from perfiles where id = auth.uid() and activo $$;

create or replace function public.es_staff() returns boolean
language sql stable as $$ select coalesce(public.mi_rol() in ('owner','admin','supervisor'), false) $$;

create or replace function public.es_admin() returns boolean
language sql stable as $$ select coalesce(public.mi_rol() in ('owner','admin'), false) $$;

create table public.rutas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id),
  nombre      text not null,
  cobrador_id uuid references public.perfiles(id),
  zona        text,
  activa      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (empresa_id, nombre)
);

create table public.clientes (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null default public.mi_empresa() references public.empresas(id),
  codigo        text,
  nombres       text not null,
  apellidos     text not null default '',
  telefono      text,
  telefono_alt  text,
  email         text,
  curp          text check (curp is null or curp ~ '^[A-Z]{4}[0-9]{6}[HM][A-Z]{5}[A-Z0-9][0-9]$'),
  rfc           text,
  direccion     text,
  colonia       text,
  municipio     text,
  estado_mx     text,
  codigo_postal text check (codigo_postal is null or codigo_postal ~ '^[0-9]{5}$'),
  referencia_domicilio text,
  latitud       numeric(9,6),
  longitud      numeric(9,6),
  ocupacion     text,
  negocio       text,
  foto_path     text,                           -- Storage: soportes/{empresa_id}/clientes/...
  documentos    jsonb not null default '[]'::jsonb,  -- [{tipo:'INE', path:'...'}]
  cobrador_id   uuid references public.perfiles(id),
  ruta_id       uuid references public.rutas(id),
  calificacion  smallint check (calificacion between 1 and 5),
  bloqueado     boolean not null default false,
  notas         text,
  activo        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (empresa_id, codigo)
);
create index on public.clientes (empresa_id, cobrador_id);
create index on public.clientes (empresa_id, ruta_id);
create index on public.clientes (empresa_id, nombres, apellidos);
create index on public.clientes (empresa_id, telefono);

create table public.referencias_cliente (      -- avales y referencias personales
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.mi_empresa() references public.empresas(id),
  cliente_id  uuid not null references public.clientes(id) on delete cascade,
  tipo        text not null check (tipo in ('aval','referencia')),
  nombre      text not null,
  telefono    text,
  parentesco  text,
  direccion   text
);
create index on public.referencias_cliente (cliente_id);

create table public.productos_credito (
  id                   uuid primary key default gen_random_uuid(),
  empresa_id           uuid not null default public.mi_empresa() references public.empresas(id),
  nombre               text not null,
  periodicidad         periodicidad not null,
  tipo_interes         tipo_interes not null default 'simple_total',
  tasa_periodo         numeric(7,4) not null check (tasa_periodo >= 0),   -- % por periodo
  num_cuotas_min       int not null default 1,
  num_cuotas_max       int not null default 60,
  monto_min            numeric(14,2) not null default 0,
  monto_max            numeric(14,2),
  comision_apertura_pct numeric(5,2) not null default 0,
  mora_pct_diaria      numeric(6,4) not null default 0,                    -- % diario sobre saldo vencido
  dias_gracia          int not null default 0,
  activo               boolean not null default true,
  created_at           timestamptz not null default now()
);

create table public.prestamos (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references public.empresas(id),
  folio             bigint not null,
  cliente_id        uuid not null references public.clientes(id),
  producto_id       uuid references public.productos_credito(id),
  ruta_id           uuid references public.rutas(id),
  cobrador_id       uuid references public.perfiles(id),
  capital           numeric(14,2) not null check (capital > 0),
  comision_apertura numeric(14,2) not null default 0 check (comision_apertura >= 0),
  tasa_periodo      numeric(7,4) not null check (tasa_periodo >= 0),
  periodicidad      periodicidad not null,
  tipo_interes      tipo_interes not null,
  num_cuotas        int not null check (num_cuotas > 0),
  mora_pct_diaria   numeric(6,4) not null default 0,
  dias_gracia       int not null default 0,
  fecha_desembolso  date not null,
  fecha_primera_cuota date not null,
  total_interes     numeric(14,2) not null default 0,
  total_a_pagar     numeric(14,2) not null default 0,
  saldo_capital     numeric(14,2) not null default 0,
  saldo_total       numeric(14,2) not null default 0,   -- capital + interés + mora pendientes
  estado            estado_prestamo not null default 'activo',
  prestamo_origen_id uuid references public.prestamos(id),   -- refinanciación
  notas             text,
  creado_por        uuid references public.perfiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (empresa_id, folio),
  check (fecha_primera_cuota >= fecha_desembolso)
);
create index on public.prestamos (empresa_id, estado);
create index on public.prestamos (empresa_id, cliente_id);
create index on public.prestamos (empresa_id, cobrador_id, estado);

create table public.cuotas (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references public.empresas(id),
  prestamo_id        uuid not null references public.prestamos(id) on delete cascade,
  numero             int not null,
  fecha_vencimiento  date not null,
  capital            numeric(14,2) not null check (capital >= 0),
  interes            numeric(14,2) not null check (interes >= 0),
  mora_acumulada     numeric(14,2) not null default 0 check (mora_acumulada >= 0),
  mora_calculada_hasta date,
  pagado_capital     numeric(14,2) not null default 0 check (pagado_capital >= 0),
  pagado_interes     numeric(14,2) not null default 0 check (pagado_interes >= 0),
  pagado_mora        numeric(14,2) not null default 0 check (pagado_mora >= 0),
  estado             estado_cuota not null default 'pendiente',
  unique (prestamo_id, numero),
  check (pagado_capital <= capital and pagado_interes <= interes and pagado_mora <= mora_acumulada)
);
create index on public.cuotas (empresa_id, fecha_vencimiento) where estado <> 'pagada';
create index on public.cuotas (prestamo_id);

create table public.pagos (
  id               uuid primary key default gen_random_uuid(),
  empresa_id       uuid not null references public.empresas(id),
  prestamo_id      uuid not null references public.prestamos(id),
  cliente_id       uuid not null references public.clientes(id),
  cobrador_id      uuid references public.perfiles(id),     -- quién cobró
  monto            numeric(14,2) not null check (monto > 0),
  metodo           metodo_pago not null default 'efectivo',
  referencia       text,                                    -- clave de rastreo SPEI, folio, etc.
  fecha_pago       timestamptz not null default now(),
  latitud          numeric(9,6),
  longitud         numeric(9,6),
  soporte_path     text,
  idempotency_key  uuid not null default gen_random_uuid(), -- evita doble cobro por reintentos offline
  anulado          boolean not null default false,
  anulado_por      uuid references public.perfiles(id),
  anulado_at       timestamptz,
  motivo_anulacion text,
  created_at       timestamptz not null default now(),
  unique (empresa_id, idempotency_key)
);
create index on public.pagos (empresa_id, fecha_pago desc);
create index on public.pagos (prestamo_id);
create index on public.pagos (empresa_id, cobrador_id, fecha_pago desc);

create table public.pago_aplicaciones (        -- cómo se repartió cada pago
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id),
  pago_id     uuid not null references public.pagos(id) on delete cascade,
  cuota_id    uuid not null references public.cuotas(id),
  monto_mora    numeric(14,2) not null default 0,
  monto_interes numeric(14,2) not null default 0,
  monto_capital numeric(14,2) not null default 0
);
create index on public.pago_aplicaciones (pago_id);
create index on public.pago_aplicaciones (cuota_id);

create table public.gestiones_cobro (          -- visitas, llamadas, promesas
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null default public.mi_empresa() references public.empresas(id),
  prestamo_id   uuid not null references public.prestamos(id),
  cobrador_id   uuid not null default auth.uid() references public.perfiles(id),
  resultado     resultado_gestion not null,
  fecha_promesa date,
  nota          text,
  latitud       numeric(9,6),
  longitud      numeric(9,6),
  created_at    timestamptz not null default now()
);
create index on public.gestiones_cobro (prestamo_id, created_at desc);

create table public.caja_movimientos (         -- monto con signo: + entra, - sale
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.mi_empresa() references public.empresas(id),
  tipo        tipo_caja not null,
  monto       numeric(14,2) not null,
  cobrador_id uuid references public.perfiles(id),
  prestamo_id uuid references public.prestamos(id),
  pago_id     uuid references public.pagos(id),
  concepto    text,
  fecha       date not null default public.hoy_mx(),
  creado_por  uuid default auth.uid() references public.perfiles(id),
  created_at  timestamptz not null default now()
);
create index on public.caja_movimientos (empresa_id, fecha);
create index on public.caja_movimientos (empresa_id, cobrador_id, fecha);

create table public.cierres_caja (             -- cuadre diario por cobrador
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null default public.mi_empresa() references public.empresas(id),
  cobrador_id        uuid not null references public.perfiles(id),
  fecha              date not null,
  efectivo_esperado  numeric(14,2) not null,
  efectivo_entregado numeric(14,2) not null,
  diferencia         numeric(14,2) generated always as (efectivo_entregado - efectivo_esperado) stored,
  notas              text,
  cerrado_por        uuid default auth.uid() references public.perfiles(id),
  created_at         timestamptz not null default now(),
  unique (empresa_id, cobrador_id, fecha)
);

create table public.auditoria (
  id          bigint generated always as identity primary key,
  empresa_id  uuid,
  usuario_id  uuid,
  tabla       text not null,
  registro_id uuid,
  accion      text not null,
  antes       jsonb,
  despues     jsonb,
  created_at  timestamptz not null default now()
);
create index on public.auditoria (empresa_id, created_at desc);
create index on public.auditoria (tabla, registro_id);

-- ---------- 3. TRIGGERS ---------------------------------------------
create trigger t_upd_perfiles  before update on public.perfiles  for each row execute function public.set_updated_at();
create trigger t_upd_clientes  before update on public.clientes  for each row execute function public.set_updated_at();
create trigger t_upd_prestamos before update on public.prestamos for each row execute function public.set_updated_at();

create or replace function public.audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare j_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        j_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  insert into auditoria (empresa_id, usuario_id, tabla, registro_id, accion, antes, despues)
  values (coalesce((j_new->>'empresa_id')::uuid, (j_old->>'empresa_id')::uuid),
          auth.uid(), tg_table_name,
          coalesce((j_new->>'id')::uuid, (j_old->>'id')::uuid),
          tg_op, j_old, j_new);
  return coalesce(new, old);
end $$;

create trigger a_clientes  after insert or update or delete on public.clientes  for each row execute function public.audit_trigger();
create trigger a_prestamos after insert or update or delete on public.prestamos for each row execute function public.audit_trigger();
create trigger a_pagos     after insert or update or delete on public.pagos     for each row execute function public.audit_trigger();

-- ---------- 4. LÓGICA FINANCIERA (SERVIDOR) --------------------------
create or replace function public.fecha_n(p_base date, p_per periodicidad, p_n int) returns date
language sql immutable as $$
  select case p_per
    when 'diario'    then p_base + p_n
    when 'semanal'   then p_base + 7 * p_n
    when 'quincenal' then p_base + 15 * p_n          -- simplificación: 15 días
    when 'mensual'   then (p_base + make_interval(months => p_n))::date
  end $$;

create or replace function public.refrescar_cuota(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update cuotas set estado = case
    when pagado_capital >= capital and pagado_interes >= interes and pagado_mora >= mora_acumulada then 'pagada'::estado_cuota
    when fecha_vencimiento < public.hoy_mx() then 'vencida'::estado_cuota
    when pagado_capital + pagado_interes + pagado_mora > 0 then 'parcial'::estado_cuota
    else 'pendiente'::estado_cuota end
  where id = p_id $$;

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
      when estado in ('castigado','cancelado','refinanciado') then estado
      when v_tot <= 0 then 'pagado'::estado_prestamo
      when v_venc > 0 then 'vencido'::estado_prestamo
      else 'activo'::estado_prestamo end
  where id = p_id;
end $$;

-- Genera la tabla de amortización. Soporta interés simple sobre capital original
-- (cuota fija = (capital + capital*tasa*n)/n) y saldo insoluto (sistema francés).
create or replace function public.generar_plan_cuotas(p_prestamo uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  p prestamos%rowtype;
  v_tasa numeric; v_saldo numeric(14,2); v_cuota numeric(14,2);
  v_total_int numeric(14,2); v_int_acum numeric(14,2) := 0;
  v_int numeric(14,2); v_cap numeric(14,2); i int;
begin
  select * into p from prestamos where id = p_prestamo;
  if not found then raise exception 'Préstamo no existe'; end if;
  if exists (select 1 from pagos where prestamo_id = p_prestamo and not anulado) then
    raise exception 'No se puede regenerar el plan: ya hay pagos registrados';
  end if;
  delete from cuotas where prestamo_id = p_prestamo;

  v_tasa := p.tasa_periodo / 100;
  v_saldo := p.capital;
  if p.tipo_interes = 'simple_total' then
    v_total_int := round(p.capital * v_tasa * p.num_cuotas, 2);
  else
    v_cuota := case when v_tasa = 0 then round(p.capital / p.num_cuotas, 2)
                    else round(p.capital * v_tasa / (1 - power(1 + v_tasa, -p.num_cuotas)), 2) end;
  end if;

  for i in 1 .. p.num_cuotas loop
    if p.tipo_interes = 'simple_total' then
      v_cap := round(p.capital / p.num_cuotas, 2);
      v_int := round(v_total_int / p.num_cuotas, 2);
      if i = p.num_cuotas then v_cap := v_saldo; v_int := v_total_int - v_int_acum; end if;
    else
      v_int := round(v_saldo * v_tasa, 2);
      v_cap := v_cuota - v_int;
      if i = p.num_cuotas then v_cap := v_saldo; end if;
    end if;
    insert into cuotas (empresa_id, prestamo_id, numero, fecha_vencimiento, capital, interes)
    values (p.empresa_id, p.id, i, public.fecha_n(p.fecha_primera_cuota, p.periodicidad, i - 1), v_cap, v_int);
    v_saldo := v_saldo - v_cap;
    v_int_acum := v_int_acum + v_int;
  end loop;

  update prestamos set total_interes = v_int_acum, total_a_pagar = p.capital + v_int_acum
   where id = p_prestamo;
  perform public.recalcular_prestamo(p_prestamo);
end $$;

-- Crea préstamo + plan + egreso de caja, todo en una transacción.
create or replace function public.crear_prestamo(
  p_cliente uuid, p_capital numeric, p_tasa_periodo numeric, p_periodicidad periodicidad,
  p_num_cuotas int, p_tipo tipo_interes, p_fecha_desembolso date default null,
  p_fecha_primera date default null, p_comision numeric default 0, p_mora_diaria numeric default 0,
  p_dias_gracia int default 0, p_cobrador uuid default null, p_ruta uuid default null,
  p_producto uuid default null, p_notas text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa(); v_folio bigint; v_id uuid; v_desem date;
begin
  if not public.es_staff() then raise exception 'Sin permiso para crear préstamos'; end if;
  if not exists (select 1 from clientes where id = p_cliente and empresa_id = v_emp and activo and not bloqueado) then
    raise exception 'Cliente no válido, inactivo o bloqueado';
  end if;
  v_desem := coalesce(p_fecha_desembolso, public.hoy_mx());

  update empresas set siguiente_folio = siguiente_folio + 1
   where id = v_emp returning siguiente_folio - 1 into v_folio;

  insert into prestamos (empresa_id, folio, cliente_id, producto_id, ruta_id, cobrador_id, capital, comision_apertura,
      tasa_periodo, periodicidad, tipo_interes, num_cuotas, mora_pct_diaria, dias_gracia,
      fecha_desembolso, fecha_primera_cuota, notas, creado_por)
  values (v_emp, v_folio, p_cliente, p_producto, p_ruta, p_cobrador, p_capital, coalesce(p_comision,0),
      p_tasa_periodo, p_periodicidad, p_tipo, p_num_cuotas, p_mora_diaria, p_dias_gracia,
      v_desem, coalesce(p_fecha_primera, public.fecha_n(v_desem, p_periodicidad, 1)), p_notas, auth.uid())
  returning id into v_id;

  perform public.generar_plan_cuotas(v_id);

  insert into caja_movimientos (empresa_id, tipo, monto, cobrador_id, prestamo_id, concepto, fecha)
  values (v_emp, 'desembolso', -(p_capital - coalesce(p_comision,0)), p_cobrador, v_id,
          'Desembolso préstamo folio ' || v_folio, v_desem);
  return v_id;
end $$;

-- Registra un pago y lo aplica: mora → interés → capital, de la cuota más antigua a la más nueva.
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
  if found then return v_pago; end if;                       -- reintento: no duplicar

  select * into pr from prestamos where id = p_prestamo and empresa_id = v_emp for update;
  if not found then raise exception 'Préstamo no encontrado'; end if;
  if public.mi_rol() = 'cobrador' and pr.cobrador_id is distinct from auth.uid() then
    raise exception 'Este préstamo no está asignado a tu ruta';
  end if;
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

-- Anula un pago (no se borra): revierte aplicaciones y caja, deja huella.
create or replace function public.anular_pago(p_pago uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := public.mi_empresa(); pg pagos%rowtype; a pago_aplicaciones%rowtype;
begin
  if not public.es_admin() then raise exception 'Solo administradores pueden anular pagos'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'El motivo es obligatorio'; end if;
  select * into pg from pagos where id = p_pago and empresa_id = v_emp for update;
  if not found then raise exception 'Pago no encontrado'; end if;
  if pg.anulado then raise exception 'El pago ya estaba anulado'; end if;
  perform 1 from prestamos where id = pg.prestamo_id for update;

  for a in select * from pago_aplicaciones where pago_id = p_pago loop
    update cuotas set pagado_mora = pagado_mora - a.monto_mora, pagado_interes = pagado_interes - a.monto_interes,
                      pagado_capital = pagado_capital - a.monto_capital where id = a.cuota_id;
    perform public.refrescar_cuota(a.cuota_id);
  end loop;

  update pagos set anulado = true, anulado_por = auth.uid(), anulado_at = now(), motivo_anulacion = p_motivo
   where id = p_pago;
  insert into caja_movimientos (empresa_id, tipo, monto, cobrador_id, prestamo_id, pago_id, concepto, fecha)
  values (v_emp, 'reverso', -pg.monto, pg.cobrador_id, pg.prestamo_id, pg.id, 'Anulación: ' || p_motivo, public.hoy_mx());
  perform public.recalcular_prestamo(pg.prestamo_id);
end $$;

-- Mora diaria incremental (idempotente): sobre capital+interés pendientes de cada cuota vencida.
-- Programar con pg_cron o una Edge Function programada.
create or replace function public.calcular_mora() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update cuotas cu
     set mora_acumulada = cu.mora_acumulada + round(
           ((cu.capital - cu.pagado_capital) + (cu.interes - cu.pagado_interes))
           * pr.mora_pct_diaria / 100
           * (public.hoy_mx() - coalesce(cu.mora_calculada_hasta, cu.fecha_vencimiento + pr.dias_gracia)), 2),
         mora_calculada_hasta = public.hoy_mx()
    from prestamos pr
   where pr.id = cu.prestamo_id
     and cu.estado <> 'pagada'
     and pr.estado in ('activo','vencido')
     and pr.mora_pct_diaria > 0
     and public.hoy_mx() > coalesce(cu.mora_calculada_hasta, cu.fecha_vencimiento + pr.dias_gracia);
  get diagnostics n = row_count;

  update cuotas set estado = 'vencida'
   where estado in ('pendiente','parcial') and fecha_vencimiento < public.hoy_mx();

  perform public.recalcular_prestamo(id) from prestamos where estado in ('activo','vencido');
  return n;
end $$;

-- Funciones internas: no expuestas vía API
revoke execute on function public.calcular_mora(), public.generar_plan_cuotas(uuid),
  public.recalcular_prestamo(uuid), public.refrescar_cuota(uuid) from public, anon, authenticated;
-- RPC públicas para usuarios autenticados
revoke execute on function public.registrar_pago(uuid,numeric,metodo_pago,text,timestamptz,numeric,numeric,text,uuid),
  public.anular_pago(uuid,text), public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text) from public, anon;
grant execute on function public.registrar_pago(uuid,numeric,metodo_pago,text,timestamptz,numeric,numeric,text,uuid),
  public.anular_pago(uuid,text), public.crear_prestamo(uuid,numeric,numeric,periodicidad,int,tipo_interes,date,date,numeric,numeric,int,uuid,uuid,uuid,text) to authenticated;

-- Job diario 00:05 hora CDMX (06:05 UTC). Requiere extensión pg_cron habilitada en Supabase:
-- select cron.schedule('mora-diaria', '5 6 * * *', $$select public.calcular_mora()$$);

-- ---------- 5. VISTAS (respetan RLS del usuario) ---------------------
create or replace view public.v_cartera with (security_invoker = true) as
select p.id as prestamo_id, p.empresa_id, p.folio, p.cliente_id,
       trim(c.nombres || ' ' || c.apellidos) as cliente, c.telefono,
       p.cobrador_id, p.ruta_id, p.estado, p.capital, p.total_a_pagar, p.saldo_capital, p.saldo_total,
       count(cu.id) filter (where cu.estado = 'vencida') as cuotas_vencidas,
       min(cu.fecha_vencimiento) filter (where cu.estado = 'vencida') as primera_vencida,
       greatest(0, public.hoy_mx() - min(cu.fecha_vencimiento) filter (where cu.estado = 'vencida')) as dias_atraso,
       coalesce(sum(cu.mora_acumulada - cu.pagado_mora), 0) as mora_pendiente
  from prestamos p
  join clientes c on c.id = p.cliente_id
  left join cuotas cu on cu.prestamo_id = p.id
 group by p.id, c.id;

-- Cobros que toca visitar hoy (vencidas + del día), para la pantalla del cobrador
create or replace view public.v_cobros_pendientes with (security_invoker = true) as
select cu.id as cuota_id, cu.empresa_id, p.id as prestamo_id, p.folio, p.cobrador_id, p.ruta_id,
       trim(c.nombres || ' ' || c.apellidos) as cliente, c.telefono, c.direccion, c.latitud, c.longitud,
       cu.numero, cu.fecha_vencimiento, public.hoy_mx() - cu.fecha_vencimiento as dias_atraso,
       (cu.capital - cu.pagado_capital) + (cu.interes - cu.pagado_interes) + (cu.mora_acumulada - cu.pagado_mora) as por_cobrar
  from cuotas cu
  join prestamos p on p.id = cu.prestamo_id
  join clientes c on c.id = p.cliente_id
 where cu.estado <> 'pagada' and p.estado in ('activo','vencido')
   and cu.fecha_vencimiento <= public.hoy_mx();

create or replace view public.v_resumen_caja_diaria with (security_invoker = true) as
select empresa_id, fecha, cobrador_id,
       sum(monto) filter (where tipo = 'cobro')      as cobrado,
       sum(monto) filter (where tipo = 'reverso')    as reversos,
       sum(monto) filter (where tipo = 'desembolso') as desembolsado,
       sum(monto) filter (where tipo = 'gasto')      as gastos,
       sum(monto) as neto
  from caja_movimientos group by empresa_id, fecha, cobrador_id;

-- ---------- 6. RLS ----------------------------------------------------
create or replace function public.puede_ver_prestamo(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from prestamos p
                  where p.id = p_id and p.empresa_id = public.mi_empresa()
                    and (public.es_staff() or p.cobrador_id = auth.uid() or public.mi_rol() = 'lectura')) $$;

alter table public.empresas           enable row level security;
alter table public.perfiles           enable row level security;
alter table public.rutas              enable row level security;
alter table public.clientes           enable row level security;
alter table public.referencias_cliente enable row level security;
alter table public.productos_credito  enable row level security;
alter table public.prestamos          enable row level security;
alter table public.cuotas             enable row level security;
alter table public.pagos              enable row level security;
alter table public.pago_aplicaciones  enable row level security;
alter table public.gestiones_cobro    enable row level security;
alter table public.caja_movimientos   enable row level security;
alter table public.cierres_caja       enable row level security;
alter table public.auditoria          enable row level security;

create policy empresas_sel on public.empresas for select using (id = public.mi_empresa());
create policy empresas_upd on public.empresas for update using (id = public.mi_empresa() and public.es_admin());

create policy perfiles_sel on public.perfiles for select using (empresa_id = public.mi_empresa());
create policy perfiles_adm on public.perfiles for update using (empresa_id = public.mi_empresa() and public.es_admin());
-- Altas de usuarios: Edge Function con service_role (invita por email y crea el perfil).

create policy rutas_sel on public.rutas for select using (empresa_id = public.mi_empresa());
create policy rutas_adm on public.rutas for all using (empresa_id = public.mi_empresa() and public.es_admin())
  with check (empresa_id = public.mi_empresa());

create policy productos_sel on public.productos_credito for select using (empresa_id = public.mi_empresa());
create policy productos_adm on public.productos_credito for all using (empresa_id = public.mi_empresa() and public.es_admin())
  with check (empresa_id = public.mi_empresa());

-- Clientes: staff ve todos; cobrador solo los asignados a él; lectura ve todos
create policy clientes_sel on public.clientes for select using (
  empresa_id = public.mi_empresa() and (public.es_staff() or public.mi_rol() = 'lectura' or cobrador_id = auth.uid()));
create policy clientes_ins on public.clientes for insert with check (
  empresa_id = public.mi_empresa() and public.mi_rol() in ('owner','admin','supervisor','cobrador'));
create policy clientes_upd on public.clientes for update using (
  empresa_id = public.mi_empresa() and (public.es_staff() or cobrador_id = auth.uid()))
  with check (empresa_id = public.mi_empresa());

create policy refs_sel on public.referencias_cliente for select using (
  empresa_id = public.mi_empresa() and exists (select 1 from clientes c where c.id = cliente_id));
create policy refs_wr on public.referencias_cliente for all using (
  empresa_id = public.mi_empresa() and public.mi_rol() in ('owner','admin','supervisor','cobrador'))
  with check (empresa_id = public.mi_empresa());

-- Préstamos, cuotas, pagos y aplicaciones: SOLO lectura directa; escritura vía RPC
create policy prestamos_sel on public.prestamos for select using (public.puede_ver_prestamo(id));
create policy cuotas_sel    on public.cuotas    for select using (public.puede_ver_prestamo(prestamo_id));
create policy pagos_sel     on public.pagos     for select using (public.puede_ver_prestamo(prestamo_id));
create policy aplic_sel     on public.pago_aplicaciones for select using (
  empresa_id = public.mi_empresa() and exists (select 1 from pagos pg where pg.id = pago_id));

create policy gestiones_sel on public.gestiones_cobro for select using (public.puede_ver_prestamo(prestamo_id));
create policy gestiones_ins on public.gestiones_cobro for insert with check (
  empresa_id = public.mi_empresa() and cobrador_id = auth.uid() and public.puede_ver_prestamo(prestamo_id));

create policy caja_sel on public.caja_movimientos for select using (
  empresa_id = public.mi_empresa() and (public.es_staff() or cobrador_id = auth.uid()));
create policy caja_ins on public.caja_movimientos for insert with check (
  empresa_id = public.mi_empresa() and public.es_staff() and tipo in ('gasto','entrega_efectivo','ajuste'));

create policy cierres_sel on public.cierres_caja for select using (
  empresa_id = public.mi_empresa() and (public.es_staff() or cobrador_id = auth.uid()));
create policy cierres_ins on public.cierres_caja for insert with check (
  empresa_id = public.mi_empresa() and public.es_staff());

create policy auditoria_sel on public.auditoria for select using (
  empresa_id = public.mi_empresa() and public.es_admin());

-- ---------- 7. STORAGE (fotos, INE, comprobantes) ---------------------
insert into storage.buckets (id, name, public) values ('soportes', 'soportes', false)
on conflict (id) do nothing;

create policy soportes_empresa on storage.objects for all to authenticated
  using (bucket_id = 'soportes' and (storage.foldername(name))[1] = public.mi_empresa()::text)
  with check (bucket_id = 'soportes' and (storage.foldername(name))[1] = public.mi_empresa()::text);
