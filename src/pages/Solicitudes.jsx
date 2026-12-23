import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { fechaCorta, money } from '../lib.js';
import { MsgError, Vacio } from '../components.jsx';

const ESTADOS = { pendiente: 'Pendientes', aprobada: 'Aprobadas', rechazada: 'Rechazadas', cancelada: 'Canceladas' };

export default function Solicitudes() {
  const { perfil, admin } = useAuth();
  const [tab, setTab] = useState('pendiente');
  const [rows, setRows] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    setRows(null);
    supabase.from('solicitudes_prestamo').select('*, clientes(nombres, apellidos)').eq('estado', tab)
      .order('created_at', { ascending: false }).limit(100)
      .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });
  }, [tab]);
  useEffect(() => { supabase.from('perfiles').select('id,nombre').then(({ data }) => setPersonas(data || [])); }, []);
  const quien = (id) => personas.find((p) => p.id === id)?.nombre;

  return (
    <>
      <div className="titulo">
        <h1>Solicitudes de préstamo</h1>
        {perfil.rol !== 'lectura' && <Link to="/solicitudes/nueva" className="primario chico" style={{ textDecoration: 'none' }}>Nueva solicitud</Link>}
      </div>
      <div className="vistas">
        {Object.entries(ESTADOS).map(([k, v]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{v}</button>)}
      </div>
      {tab === 'pendiente' && admin && rows && rows.length > 0 && <p className="aviso-suave">{rows.length} solicitud(es) esperan tu aprobación.</p>}
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando solicitudes…</Vacio>}
      {rows && !rows.length && <Vacio>No hay solicitudes {ESTADOS[tab].toLowerCase()}.</Vacio>}
      <ul className="tickets">
        {(rows || []).map((s) => (
          <li key={s.id}>
            <Link to={`/solicitudes/${s.id}`} className="ticket">
              <div className="ticket-info">
                <strong>{s.clientes.nombres} {s.clientes.apellidos}</strong>
                <span>Solicitud {s.folio} · {s.num_cuotas} pagos {s.periodicidad}es · {fechaCorta(s.created_at.slice(0, 10))}</span>
                <span>Pidió: {quien(s.solicitado_por) || '—'}</span>
              </div>
              <div className="ticket-monto"><b>{money(s.monto)}</b><span>{tab === 'aprobada' && s.monto_aprobado ? `aprobado ${money(s.monto_aprobado)}` : 'solicitado'}</span></div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
