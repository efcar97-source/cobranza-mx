-- Corrige el INSERT de rutas manteniendo aislamiento por empresa y permisos de administrador.
-- La aplicación debe enviar empresa_id = perfiles.empresa_id del usuario autenticado.
drop policy if exists rutas_adm on public.rutas;

create policy rutas_adm
on public.rutas
for all
to authenticated
using (
  empresa_id = (select public.mi_empresa())
  and (select public.es_admin())
)
with check (
  empresa_id = (select public.mi_empresa())
  and (select public.es_admin())
);
