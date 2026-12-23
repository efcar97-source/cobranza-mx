-- Primer usuario (Dueño) y empresa. Ejecutar UNA vez, después de las migraciones.
-- 1) En Supabase: Authentication → Users → Add user (correo y contraseña, con confirmación automática).
-- 2) Copia el UUID de ese usuario y reemplaza los valores marcados.
with e as (
  insert into public.empresas (nombre) values ('NOMBRE DEL NEGOCIO') returning id
)
insert into public.perfiles (id, empresa_id, nombre, rol, email)
select 'UUID-DEL-USUARIO'::uuid, e.id, 'TU NOMBRE', 'owner', 'tu@correo.com' from e;
-- Después ejecuta 02_planes_iniciales.sql para cargar el tarifario.
