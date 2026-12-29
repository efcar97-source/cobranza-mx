import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { ROL_ETIQ, adminUsuarios } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

const MODULOS = [
  { id: 'cobros', nombre: 'Cobros', detalle: 'Consulta y registro de pagos' },
  { id: 'entregas', nombre: 'Entregas', detalle: 'Desembolsos y confirmación de entrega' },
  { id: 'solicitudes', nombre: 'Solicitudes', detalle: 'Solicitar y consultar préstamos' },
  { id: 'cartera', nombre: 'Cartera', detalle: 'Consulta de cartera y atrasos' },
  { id: 'clientes', nombre: 'Clientes', detalle: 'Consulta y administración de clientes' },
  { id: 'rutas', nombre: 'Rutas', detalle: 'Rutas, asignaciones y zonas' },
  { id: 'planes', nombre: 'Planes', detalle: 'Planes y tarifas de crédito' },
  { id: 'caja', nombre: 'Caja', detalle: 'Movimientos y saldos de caja' },
  { id: 'usuarios', nombre: 'Usuarios', detalle: 'Administración de usuarios y permisos' }
];
const VACIOS = Object.fromEntries(MODULOS.map(m => [m.id, false]));
const PERMISOS_ADMIN = Object.fromEntries(MODULOS.map(m => [m.id, true]));
const permisosIniciales = rol => {
  const base = { ...VACIOS };
  const defaults = {
    supervisor: ['cobros','entregas','solicitudes','cartera','clientes','rutas','caja'],
    cobrador: ['cobros','entregas','solicitudes','clientes','caja'],
    lectura: ['cobros','clientes']
  };
  (defaults[rol] || []).forEach(k => base[k] = true);\n  base.usuarios = false;
  return base;
};

function MatrizPermisos({ value, onChange, bloqueado = false }) {
  return (
    <div className="permisos-grid">
      {MODULOS.map(m => (
        <label className="permiso-item" key={m.id}>
          <span className="permiso-check"><input type="checkbox" checked={value?.[m.id] === true} disabled={bloqueado || m.id === 'usuarios'} onChange={e => onChange({ ...value, [m.id]: e.target.checked })} /><b>{m.nombre}</b></span>
          <small>{m.id === 'usuarios' ? 'Solo propietarios y administradores' : m.detalle}</small>
        </label>
      ))}
    </div>
  );
}

function FormCrear({ onDone }) {
  const [f, setF] = useState({ nombre: '', email: '', telefono: '', rol: 'cobrador' });
  const [permisos, setPermisos] = useState(permisosIniciales('cobrador'));
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const cambiarRol = e => { const rol = e.target.value; setF({ ...f, rol }); setPermisos(permisosIniciales(rol)); };
  const guardar = async e => {
    e.preventDefault(); setEnvio(true); setErr('');
    const r = await adminUsuarios({ accion: 'crear', ...f, permisos });
    setEnvio(false);
    if (r.error) setErr(r.error);
    else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Nombre completo"><input required value={f.nombre} onChange={set('nombre')} /></Campo>
      <Campo label="Correo para invitar" ayuda="La persona recibirá un enlace para activar su cuenta y definir su contraseña."><input required type="email" autoComplete="off" value={f.email} onChange={set('email')} /></Campo>
      <Campo label="Teléfono (opcional)"><input type="tel" value={f.telefono} onChange={set('telefono')} /></Campo>
      <Campo label="Puesto"><select value={f.rol} onChange={cambiarRol}>{['cobrador','supervisor','lectura'].map(r => <option key={r} value={r}>{ROL_ETIQ[r]}</option>)}</select></Campo>
      <div><h3 className="permisos-titulo">Acceso a módulos</h3><p className="nota">Selecciona qué secciones podrá consultar y utilizar.</p><MatrizPermisos value={permisos} onChange={setPermisos} /></div>
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Enviando invitación…' : 'Enviar invitación'}</button>
    </form>
  );
}

function FormEditar({ usuario, esYo, onDone }) {
  const [f, setF] = useState({
    nombre: usuario.nombre || '', telefono: usuario.telefono || '',
    rol: usuario.rol, activo: usuario.activo,
    permisos: usuario.permisos && Object.keys(usuario.permisos).length ? { ...VACIOS, ...usuario.permisos } : permisosIniciales(usuario.rol)
  });
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const guardar = async e => {
    e.preventDefault(); setEnvio(true); setErr('');
    const r = await adminUsuarios({ accion: 'actualizar', id: usuario.id, ...f });
    setEnvio(false);
    if (r.error) setErr(r.error); else onDone();
  };
  const admin = ['owner','admin'].includes(usuario.rol);
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Nombre completo"><input required value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} /></Campo>
      <p className="nota">Correo: {usuario.email || 'No registrado'}</p>
      {!admin && <Campo label="Puesto"><select value={f.rol} disabled={esYo} onChange={e => setF({ ...f, rol: e.target.value, permisos: permisosIniciales(e.target.value) })}>{['cobrador','supervisor','lectura'].map(r => <option key={r} value={r}>{ROL_ETIQ[r]}</option>)}</select></Campo>}
      <Campo label="Teléfono"><input value={f.telefono} onChange={e => setF({ ...f, telefono: e.target.value })} /></Campo>
      {admin ? <p className="aviso-suave">Los administradores y propietarios conservan acceso a todos los módulos.</p> : <div><h3 className="permisos-titulo">Permisos por módulo</h3><MatrizPermisos value={f.permisos} onChange={permisos => setF({ ...f, permisos })} /></div>}
      <label className="check"><input type="checkbox" checked={f.activo} disabled={esYo || admin} onChange={e => setF({ ...f, activo: e.target.checked })} /> Usuario activo</label>
      {admin && <p className="nota">Para proteger la administración, el acceso de propietarios y administradores no se modifica desde este panel.</p>}
      {esYo && <p className="nota">No puedes quitarte tu propio acceso.</p>}
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Guardando…' : 'Guardar cambios'}</button>
    </form>
  );
}

export default function Usuarios() {
  const { perfil } = useAuth();
  const [rows, setRows] = useState(null);
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const cargar = () => supabase.from('perfiles').select('id,nombre,email,telefono,rol,activo,permisos').order('nombre')
    .then(({ data, error }) => { if (error) setErr(error.message); else { setRows(data || []); setErr(''); } });
  useEffect(() => { cargar(); }, []);
  const visibles = useMemo(() => (rows || []).filter(u => [u.nombre,u.email].some(v => String(v || '').toLowerCase().includes(busqueda.toLowerCase()))), [rows,busqueda]);
  const activos = (rows || []).filter(u => u.activo).length;
  const roles = { owner: 'Propietario', admin: 'Administrador', supervisor: 'Colaborador', cobrador: 'Cobrador', lectura: 'Solo lectura' };

  return (
    <>
      <div className="titulo"><div><h1>Usuarios y permisos</h1><p className="sub">Administra quién puede entrar y a qué módulos tiene acceso.</p></div><button className="primario chico" onClick={() => setModal('nuevo')}>+ Agregar usuario</button></div>
      <div className="cifras"><div><span>Usuarios registrados</span><b>{rows?.length ?? '—'}</b></div><div><span>Con acceso activo</span><b>{activos}</b></div><div><span>Inactivos</span><b>{(rows || []).length - activos}</b></div></div>
      <input className="buscar" placeholder="Buscar por nombre o correo…" value={busqueda} onChange={e => setBusqueda(e.target.value)} />
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando usuarios…</Vacio>}
      <ul className="lista lista-usuarios">
        {visibles.map(u => {
          const esAdmin = ['owner','admin'].includes(u.rol);
          const concedidos = esAdmin ? MODULOS.length : MODULOS.filter(m => u.permisos?.[m.id] === true).length;
          return <li key={u.id} className={!u.activo ? 'anulado' : ''}>
            <div className="usuario-info">
              <strong>{u.nombre}<span className="pastilla">{roles[u.rol] || u.rol}</span>{!u.activo && <span className="pastilla">Sin acceso</span>}</strong>
              <span>{u.email || 'Correo no registrado'}</span>
              <small>{concedidos} de {MODULOS.length} módulos habilitados</small>
              <div className="modulos-mini">{MODULOS.filter(m => esAdmin || u.permisos?.[m.id] === true).map(m => <span key={m.id}>{m.nombre}</span>)}</div>
            </div>
            <button className="link" onClick={() => setModal(u)}>Administrar</button>
          </li>;
        })}
      </ul>
      {modal === 'nuevo' && <Modal titulo="Invitar usuario" onClose={() => setModal(null)}><FormCrear onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {modal && modal !== 'nuevo' && <Modal titulo="Administrar acceso" onClose={() => setModal(null)}><FormEditar usuario={modal} esYo={modal.id === perfil.id} onDone={() => { setModal(null); cargar(); }} /></Modal>}
    </>
  );
}
