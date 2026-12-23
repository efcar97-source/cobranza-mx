// Edge Function: administración de usuarios (alta, edición y cambio de contraseña).
// Corre en el servidor de Supabase con la llave secreta, que nunca llega al navegador.
// Solo la pueden usar los usuarios con puesto Dueño o Administrador.
// Publícala con la verificación de JWT desactivada: ella misma valida al usuario (ver supabase/config.toml).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['owner', 'admin', 'supervisor', 'cobrador', 'lectura'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false }
    });

    // 1. ¿Quién llama y es administrador?
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: sesion, error: errSesion } = await admin.auth.getUser(token);
    if (errSesion || !sesion?.user) return json({ error: 'Tu sesión no es válida. Vuelve a entrar.' }, 401);

    const { data: yo } = await admin.from('perfiles').select('id, empresa_id, rol, activo').eq('id', sesion.user.id).maybeSingle();
    if (!yo || !yo.activo || !['owner', 'admin'].includes(yo.rol)) {
      return json({ error: 'Solo los administradores pueden gestionar usuarios.' }, 403);
    }

    const b = await req.json();
    const texto = (v: unknown) => String(v ?? '').trim();

    // 2. Alta de usuario
    if (b.accion === 'crear') {
      const nombre = texto(b.nombre), email = texto(b.email).toLowerCase(), password = String(b.password ?? '');
      const rol = texto(b.rol), telefono = texto(b.telefono) || null;
      if (!nombre) return json({ error: 'Escribe el nombre.' }, 400);
      if (!EMAIL.test(email)) return json({ error: 'El correo no es válido.' }, 400);
      if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, 400);
      if (!ROLES.includes(rol)) return json({ error: 'Puesto no válido.' }, 400);
      if (rol === 'owner' && yo.rol !== 'owner') return json({ error: 'Solo el dueño puede crear otro dueño.' }, 403);

      const { data: nuevo, error: errCrear } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { nombre }
      });
      if (errCrear || !nuevo?.user) {
        const ya = /already|registered|exists/i.test(errCrear?.message || '');
        return json({ error: ya ? 'Ya existe un usuario con ese correo.' : (errCrear?.message || 'No se pudo crear el usuario.') }, ya ? 409 : 400);
      }
      const { error: errPerfil } = await admin.from('perfiles').insert({
        id: nuevo.user.id, empresa_id: yo.empresa_id, nombre, telefono, rol, email, activo: true
      });
      if (errPerfil) {
        await admin.auth.admin.deleteUser(nuevo.user.id); // no dejar usuarios a medias
        return json({ error: 'No se pudo guardar el perfil: ' + errPerfil.message }, 500);
      }
      return json({ ok: true, id: nuevo.user.id });
    }

    // 3. Edición y contraseña: el usuario debe ser de la misma empresa
    const id = texto(b.id);
    const { data: objetivo } = await admin.from('perfiles').select('id, empresa_id, rol').eq('id', id).maybeSingle();
    if (!objetivo || objetivo.empresa_id !== yo.empresa_id) return json({ error: 'Usuario no encontrado.' }, 404);
    if (objetivo.rol === 'owner' && yo.rol !== 'owner') return json({ error: 'Solo el dueño puede modificar al dueño.' }, 403);

    if (b.accion === 'actualizar') {
      const cambios: Record<string, unknown> = {};
      if (b.nombre !== undefined) {
        if (!texto(b.nombre)) return json({ error: 'El nombre no puede quedar vacío.' }, 400);
        cambios.nombre = texto(b.nombre);
      }
      if (b.telefono !== undefined) cambios.telefono = texto(b.telefono) || null;
      if (b.rol !== undefined && b.rol !== objetivo.rol) {
        if (id === yo.id) return json({ error: 'No puedes cambiar tu propio puesto.' }, 400);
        if (!ROLES.includes(b.rol)) return json({ error: 'Puesto no válido.' }, 400);
        if (b.rol === 'owner' && yo.rol !== 'owner') return json({ error: 'Solo el dueño puede nombrar a otro dueño.' }, 403);
        cambios.rol = b.rol;
      }
      if (b.activo !== undefined) {
        if (id === yo.id && b.activo === false) return json({ error: 'No puedes desactivarte a ti mismo.' }, 400);
        cambios.activo = Boolean(b.activo);
      }
      if (Object.keys(cambios).length) {
        const { error } = await admin.from('perfiles').update(cambios).eq('id', id);
        if (error) return json({ error: error.message }, 500);
      }
      if (cambios.activo !== undefined) {
        // Bloquea también el inicio de sesión de quien se desactiva
        await admin.auth.admin.updateUserById(id, { ban_duration: cambios.activo ? 'none' : '876000h' });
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
