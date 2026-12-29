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
