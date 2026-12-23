import { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { ROL_ETIQ, adminUsuarios } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

function FormCrear({ roles, onDone }) {
  const [f, setF] = useState({ nombre: '', email: '', telefono: '', rol: 'cobrador', password: '' });
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const guardar = async (e) => {
    e.preventDefault(); setEnvio(true); setErr('');
    const r = await adminUsuarios({ accion: 'crear', ...f });
    setEnvio(false);
    if (r.error) setErr(r.error); else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Nombre completo"><input required value={f.nombre} onChange={set('nombre')} /></Campo>
      <Campo label="Correo para entrar" ayuda="Si la persona no tiene correo, puedes inventar uno con tu dominio, como carlos@tuempresa.com."><input required type="email" autoComplete="off" value={f.email} onChange={set('email')} /></Campo>
      <Campo label="Teléfono (opcional)"><input type="tel" inputMode="tel" value={f.telefono} onChange={set('telefono')} /></Campo>
      <Campo label="Puesto" ayuda="Cobrador: cobra y pide préstamos de su ruta. Colaborador: ve todo y pide préstamos. Administrador: además aprueba.">
        <select value={f.rol} onChange={set('rol')}>{roles.map((r) => <option key={r} value={r}>{ROL_ETIQ[r]}</option>)}</select>
      </Campo>
      <Campo label="Contraseña temporal" ayuda="Mínimo 8 caracteres. Entrégasela a la persona."><input required minLength={8} autoComplete="new-password" value={f.password} onChange={set('password')} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Creando…' : 'Crear usuario'}</button>
    </form>
  );
}

function FormEditar({ u, roles, esYo, onDone }) {
  const [f, setF] = useState({ nombre: u.nombre, telefono: u.telefono || '', rol: u.rol, activo: u.activo });
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [envio, setEnvio] = useState(false);

  const guardar = async (e) => {
    e.preventDefault(); setEnvio(true); setErr(''); setOk('');
    const r = await adminUsuarios({ accion: 'actualizar', id: u.id, ...f });
    setEnvio(false);
    if (r.error) setErr(r.error); else onDone();
  };
  const restablecer = async () => {
    setErr(''); setOk('');
    const r = await adminUsuarios({ accion: 'restablecer', id: u.id, password: pass });
    if (r.error) setErr(r.error); else { setOk('Contraseña cambiada. Entrégasela a la persona.'); setPass(''); }
  };

  return (
    <>
      <form onSubmit={guardar} className="form">
        <Campo label="Nombre completo"><input required value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></Campo>
        <p className="nota">Correo: {u.email || 'no registrado'}</p>
        <Campo label="Teléfono"><input type="tel" value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} /></Campo>
        <Campo label="Puesto">
          <select value={f.rol} disabled={esYo} onChange={(e) => setF({ ...f, rol: e.target.value })}>
            {[...new Set([...roles, u.rol])].map((r) => <option key={r} value={r}>{ROL_ETIQ[r]}</option>)}
          </select>
        </Campo>
        <label className="check"><input type="checkbox" checked={f.activo} disabled={esYo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Usuario activo (si lo desmarcas ya no puede entrar)</label>
        {esYo && <p className="nota">No puedes cambiar tu propio puesto ni desactivarte.</p>}
        <MsgError>{err}</MsgError>
        <button className="primario" disabled={envio}>{envio ? 'Guardando…' : 'Guardar cambios'}</button>
      </form>
      <hr style={{ margin: '18px 0', border: 0, borderTop: '1px solid var(--linea)' }} />
      <div className="form">
        <Campo label="Nueva contraseña" ayuda="Para cuando olvide la suya. Mínimo 8 caracteres."><input minLength={8} autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></Campo>
        <button type="button" className="boton" style={{ margin: 0 }} disabled={pass.length < 8} onClick={restablecer}>Cambiar contraseña</button>
        {ok && <p className="aviso-suave">{ok}</p>}
      </div>
    </>
  );
}

export default function Usuarios() {
  const { perfil } = useAuth();
  const [rows, setRows] = useState(null);
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState('');
  // Solo el dueño puede crear otros dueños
  const roles = perfil.rol === 'owner' ? ['cobrador', 'supervisor', 'lectura', 'admin', 'owner'] : ['cobrador', 'supervisor', 'lectura', 'admin'];

  const cargar = () => supabase.from('perfiles').select('*').order('nombre')
    .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });
  useEffect(() => { cargar(); }, []);

  return (
    <>
      <div className="titulo">
        <h1>Usuarios</h1>
        <button className="primario chico" onClick={() => setModal('nuevo')}>Agregar usuario</button>
      </div>
      <p className="sub">Aquí das de alta a cobradores, colaboradores y administradores. Cada uno entra con su correo y contraseña.</p>
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando usuarios…</Vacio>}
      <ul className="lista">
        {(rows || []).map((u) => (
          <li key={u.id} className={u.activo ? '' : 'anulado'}>
            <div>
              <strong>{u.nombre}<span className="pastilla">{ROL_ETIQ[u.rol]}</span>{!u.activo && <span className="pastilla">inactivo</span>}</strong>
              <span>{[u.email, u.telefono].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</span>
            </div>
            <button className="link" onClick={() => setModal(u)}>Editar</button>
          </li>
        ))}
      </ul>
      {modal === 'nuevo' && <Modal titulo="Nuevo usuario" onClose={() => setModal(null)}><FormCrear roles={roles} onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {modal && modal !== 'nuevo' && <Modal titulo="Editar usuario" onClose={() => setModal(null)}><FormEditar u={modal} roles={roles} esYo={modal.id === perfil.id} onDone={() => { setModal(null); cargar(); }} /></Modal>}
    </>
  );
}
