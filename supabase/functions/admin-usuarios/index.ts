// Administración de usuarios: invitación por correo, permisos por módulo y revocación.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['owner', 'admin', 'supervisor', 'cobrador', 'lectura'];
const MODULOS = ['cobros','entregas','solicitudes','cartera','clientes','rutas','planes','caja','usuarios'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const permisosValidos = (p: unknown) => {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const out: Record<string, boolean> = {};
  for (const k of MODULOS) out[k] = k === 'usuarios' ? false : (p as Record<string, unknown>)[k] === true;
  return out;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: sesion, error: errSesion } = await admin.auth.getUser(token);
    if (errSesion || !sesion?.user) return json({ error: 'Tu sesión no es válida. Vuelve a entrar.' }, 401);

    const { data: yo } = await admin.from('perfiles').select('id, empresa_id, rol, activo').eq('id', sesion.user.id).maybeSingle();
    if (!yo || !yo.activo || !['owner','admin'].includes(yo.rol)) return json({ error: 'Solo los administradores pueden gestionar usuarios.' }, 403);

    const b = await req.json();
    const texto = (v: unknown) => String(v ?? '').trim();
    if (b.accion === 'crear') {
      const nombre = texto(b.nombre), email = texto(b.email).toLowerCase(), rol = texto(b.rol);
      const telefono = texto(b.telefono) || null;
      const permisos = permisosValidos(b.permisos);
      if (!nombre) return json({ error: 'Escribe el nombre.' }, 400);
      if (!EMAIL.test(email)) return json({ error: 'El correo no es válido.' }, 400);
      if (!ROLES.includes(rol)) return json({ error: 'Puesto no válido.' }, 400);
      if (rol === 'owner' && yo.rol !== 'owner') return json({ error: 'Solo el dueño puede crear otro propietario.' }, 403);
      if (rol === 'owner' || rol === 'admin') return json({ error: 'Los administradores conservan todos los módulos; para acceso limitado asigna otro puesto.' }, 400);
      if (!permisos) return json({ error: 'Configura los permisos del usuario.' }, 400);

      const origin = req.headers.get('origin') || Deno.env.get('SITE_URL') || '';
      const { data: invitado, error: errInvitacion } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { nombre }, redirectTo: origin ? new URL('/activar-cuenta', origin).toString() : undefined
      });
      if (errInvitacion || !invitado?.user) {
        const ya = /already|registered|exists/i.test(errInvitacion?.message || '');
        return json({ error: ya ? 'Ya existe una cuenta con ese correo.' : (errInvitacion?.message || 'No se pudo enviar la invitación.') }, ya ? 409 : 400);
      }
      const { error: errPerfil } = await admin.from('perfiles').insert({
        id: invitado.user.id, empresa_id: yo.empresa_id, nombre, telefono, rol, email, activo: true, permisos
      });
      if (errPerfil) {
        await admin.auth.admin.deleteUser(invitado.user.id);
        return json({ error: 'No se pudo guardar el perfil: ' + errPerfil.message }, 500);
      }
      return json({ ok: true, id: invitado.user.id, invitacion: true });
    }

    const id = texto(b.id);
    const { data: objetivo } = await admin.from('perfiles').select('id, empresa_id, rol').eq('id', id).maybeSingle();
    if (!objetivo || objetivo.empresa_id !== yo.empresa_id) return json({ error: 'Usuario no encontrado.' }, 404);
    if (objetivo.rol === 'owner' && yo.rol !== 'owner') return json({ error: 'Solo el propietario puede modificar a otro propietario.' }, 403);

    if (b.accion === 'actualizar') {
      const cambios: Record<string, unknown> = {};
      if (b.nombre !== undefined) {
        if (!texto(b.nombre)) return json({ error: 'El nombre no puede quedar vacío.' }, 400);
        cambios.nombre = texto(b.nombre);
      }
      if (b.telefono !== undefined) cambios.telefono = texto(b.telefono) || null;
      if (b.rol !== undefined && b.rol !== objetivo.rol) {
        if (id === yo.id) return json({ error: 'No puedes cambiar tu propio puesto.' }, 400);
        if (!ROLES.includes(b.rol) || b.rol === 'owner' || b.rol === 'admin') return json({ error: 'Puesto no válido para este panel.' }, 400);
        cambios.rol = b.rol;
      }
      if (b.permisos !== undefined) {
        const p = permisosValidos(b.permisos);
        if (!p) return json({ error: 'Permisos no válidos.' }, 400);
        cambios.permisos = p;
      }
      if (b.activo !== undefined) {
        if (id === yo.id && b.activo === false) return json({ error: 'No puedes quitarte tu propio acceso.' }, 400);
        cambios.activo = Boolean(b.activo);
      }
      if (Object.keys(cambios).length) {
        const { error } = await admin.from('perfiles').update(cambios).eq('id', id);
        if (error) return json({ error: error.message }, 500);
      }
      if (cambios.activo !== undefined) {
        const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: cambios.activo ? 'none' : '876000h' });
        if (error) return json({ error: 'Se guardó el perfil, pero no se pudo actualizar el acceso de autenticación: ' + error.message }, 500);
      }
      return json({ ok: true });
    }
    if (b.accion === 'restablecer') {
      const password = String(b.password ?? '');
      if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, 400);
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    return json({ error: 'Acción no reconocida.' }, 400);
  } catch (e) {
    return json({ error: 'Error inesperado: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
});
