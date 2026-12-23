import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { fechaCorta, hoyMX, money } from '../lib.js';
import { MsgError, Vacio } from '../components.jsx';

export default function Entregas() {
  const { staff } = useAuth();
  const [rows, setRows] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [tab, setTab] = useState('pendiente');
  const [err, setErr] = useState('');

  useEffect(() => {
    setRows(null);
    supabase.from('desembolsos')
      .select('*, prestamos(id, folio, capital, clientes(nombres, apellidos, telefono, direccion, colonia))')
      .eq('estado', tab).order('fecha_programada', { ascending: tab === 'pendiente' }).limit(100)
      .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });
  }, [tab]);
  useEffect(() => { supabase.from('perfiles').select('id,nombre').then(({ data }) => setPersonas(data || [])); }, []);

  const quien = (id) => personas.find((p) => p.id === id)?.nombre;
  const hoy = hoyMX();

  return (
    <>
      <div className="titulo">
        <h1>Entregas de préstamos</h1>
        {rows && tab === 'pendiente' && <p className="resumen"><strong>{money(rows.reduce((s, r) => s + Number(r.monto_entregar), 0))}</strong> por entregar en {rows.length} préstamo(s)</p>}
      </div>
      <div className="vistas">
        <button className={tab === 'pendiente' ? 'on' : ''} onClick={() => setTab('pendiente')}>Por entregar</button>
        <button className={tab === 'entregado' ? 'on' : ''} onClick={() => setTab('entregado')}>Entregadas</button>
      </div>
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando entregas…</Vacio>}
      {rows && !rows.length && <Vacio>{tab === 'pendiente' ? 'No hay entregas pendientes.' : 'Todavía no hay entregas registradas.'}</Vacio>}
      <ul className="tickets">
        {(rows || []).map((d) => {
          const c = d.prestamos?.clientes;
          const tarde = tab === 'pendiente' && d.fecha_programada < hoy;
          return (
            <li key={d.id}>
              <Link to={`/prestamos/${d.prestamo_id}`} className={`ticket ${tarde ? 'atrasado' : ''}`}>
                <div className="ticket-info">
                  <strong>{c ? `${c.nombres} ${c.apellidos}` : 'Cliente'}</strong>
                  <span>Folio {d.prestamos?.folio} · {tab === 'pendiente' ? `programada ${fechaCorta(d.fecha_programada)}` : `entregada ${fechaCorta(d.entregado_at?.slice(0, 10))}`}</span>
                  {c?.direccion && <span className="dir">{[c.direccion, c.colonia].filter(Boolean).join(', ')}</span>}
                  {(staff || !d.asignado_a) && <span>Entrega: {quien(d.asignado_a) || 'sin asignar'}</span>}
                </div>
                <div className="ticket-monto">
                  <b>{money(d.monto_entregar)}</b>
                  <span>{tarde ? 'Entrega atrasada' : 'a entregar'}</span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
