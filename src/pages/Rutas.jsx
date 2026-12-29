import { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { mensajeError } from '../lib.js';
import { useAuth } from '../auth.jsx';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

function FormRuta({ ruta, cobradores, empresaId, onDone }) {
  const [f, setF] = useState({ nombre: ruta?.nombre || '', cobrador_id: ruta?.cobrador_id || '', zona: ruta?.zona || '', activa: ruta?.activa ?? true });
  const [err, setErr] = useState('');
  const guardar = async (e) => {
    e.preventDefault();
    const fila = { nombre: f.nombre.trim(), cobrador_id: f.cobrador_id || null, zona: f.zona.trim() || null, activa: f.activa };
    // rutas.empresa_id es NOT NULL y no tiene DEFAULT en PostgreSQL.
    // Solo se agrega al INSERT; en UPDATE se conserva la empresa original.
    if (!ruta) {
      if (!empresaId) return setErr('No se pudo identificar la empresa del usuario. Cierra sesión y vuelve a ingresar.');
      fila.empresa_id = empresaId;
    }
    const { error } = ruta ? await supabase.from('rutas').update(fila).eq('id', ruta.id) : await supabase.from('rutas').insert(fila);
    if (error) setErr(error.message.includes('rutas_empresa_id_nombre_key') ? 'Ya existe una ruta con ese nombre.' : mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Nombre de la ruta"><input required autoFocus value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Ej. Centro, Lunes zona norte" /></Campo>
      <Campo label="Cobrador responsable">
        <select value={f.cobrador_id} onChange={(e) => setF({ ...f, cobrador_id: e.target.value })}>
          <option value="">Sin asignar</option>
          {cobradores.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </Campo>
      <Campo label="Zona o colonias (opcional)"><input value={f.zona} onChange={(e) => setF({ ...f, zona: e.target.value })} /></Campo>
      <label className="check"><input type="checkbox" checked={f.activa} onChange={(e) => setF({ ...f, activa: e.target.checked })} /> Ruta activa</label>
      <MsgError>{err}</MsgError>
      <button className="primario">{ruta ? 'Guardar cambios' : 'Crear ruta'}</button>
    </form>
  );
}

export default function Rutas() {
  const { perfil } = useAuth();
  const [rutas, setRutas] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [cobradores, setCobradores] = useState([]);
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState('');

  const cargar = async () => {
    const [r, c] = await Promise.all([
      supabase.from('rutas').select('*').order('nombre'),
      supabase.from('clientes').select('id, ruta_id, latitud').eq('activo', true)
    ]);
    if (r.error) return setErr(r.error.message);
    setRutas(r.data); setClientes(c.data || []);
  };
  useEffect(() => {
    cargar();
    supabase.from('perfiles').select('id,nombre,rol').in('rol', ['cobrador', 'supervisor', 'admin', 'owner']).eq('activo', true).then(({ data }) => setCobradores(data || []));
  }, []);

  const nombreCobrador = (id) => cobradores.find((c) => c.id === id)?.nombre;
  const sinRuta = clientes.filter((c) => !c.ruta_id).length;

  return (
    <>
      <div className="titulo">
        <h1>Rutas de cobro</h1>
        <button className="primario chico" onClick={() => setModal('nueva')}>Crear ruta</button>
      </div>
      <p className="sub">Cada cliente pertenece a una ruta. El cobrador de la ruta ve a sus clientes y sus cobros.</p>
      <MsgError>{err}</MsgError>
      {rutas === null && !err && <Vacio>Cargando rutas…</Vacio>}
      {rutas && !rutas.length && <Vacio>Aún no hay rutas. Crea la primera y luego asigna a tus clientes en Clientes → Editar.</Vacio>}
      <ul className="lista">
        {(rutas || []).map((r) => {
          const mios = clientes.filter((c) => c.ruta_id === r.id);
          const sinMapa = mios.filter((c) => c.latitud == null).length;
          return (
            <li key={r.id} className={r.activa ? '' : 'anulado'}>
              <div>
                <strong>{r.nombre}{!r.activa && ' · inactiva'}</strong>
                <span>Cobrador: {nombreCobrador(r.cobrador_id) || 'sin asignar'}{r.zona ? ` · ${r.zona}` : ''}</span>
                <span>{mios.length} cliente(s){sinMapa > 0 ? ` · ${sinMapa} sin ubicación en mapa` : ''}</span>
              </div>
              <button className="link" onClick={() => setModal(r)}>Editar</button>
            </li>
          );
        })}
      </ul>
      {sinRuta > 0 && <p className="aviso-suave">{sinRuta} cliente(s) todavía no tienen ruta.</p>}
      {modal && (
        <Modal titulo={modal === 'nueva' ? 'Nueva ruta' : 'Editar ruta'} onClose={() => setModal(null)}>
          <FormRuta ruta={modal === 'nueva' ? null : modal} cobradores={cobradores} empresaId={perfil?.empresa_id} onDone={() => { setModal(null); cargar(); }} />
        </Modal>
      )}
    </>
  );
}