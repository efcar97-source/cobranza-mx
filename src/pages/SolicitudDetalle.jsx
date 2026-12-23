import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { addPeriodo, calcPlan, fechaCorta, fechaHora, mensajeError, money } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';
import AnalisisCliente from '../AnalisisCliente.jsx';

const ETIQ = { pendiente: 'Pendiente de aprobación', aprobada: 'Aprobada', rechazada: 'Rechazada', cancelada: 'Cancelada' };

function Aprobar({ s, personas, onDone }) {
  const nav = useNavigate();
  const [monto, setMonto] = useState(String(s.monto));
  const [asignado, setAsignado] = useState('');
  const [nota, setNota] = useState('');
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const aprobar = async (e) => {
    e.preventDefault(); setEnvio(true); setErr('');
    const { data, error } = await supabase.rpc('aprobar_solicitud', { p_solicitud: s.id, p_monto: Number(monto), p_asignado: asignado, p_nota: nota });
    setEnvio(false);
    if (error) return setErr(mensajeError(error));
    onDone(); nav(`/prestamos/${data}`);
  };
  return (
    <form onSubmit={aprobar} className="form">
      <Campo label="Monto aprobado" ayuda={`Máximo lo solicitado: ${money(s.monto)}. Si lo bajas, la comisión se ajusta proporcionalmente.`}>
        <input required type="number" min="1" max={s.monto} step="0.01" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
      </Campo>
      <Campo label="Quién entrega el dinero" ayuda="Esa persona lo verá en Entregas y confirmará al entregar.">
        <select required value={asignado} onChange={(e) => setAsignado(e.target.value)}>
          <option value="">Elige a quién asignar</option>
          {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </Campo>
      <Campo label="Nota (opcional)"><textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Aprobando…' : 'Aprobar y crear préstamo'}</button>
    </form>
  );
}

function Rechazar({ s, onDone }) {
  const [motivo, setMotivo] = useState('');
  const [err, setErr] = useState('');
  const rechazar = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('rechazar_solicitud', { p_solicitud: s.id, p_motivo: motivo });
    if (error) setErr(mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={rechazar} className="form">
      <Campo label="Motivo del rechazo" ayuda="Lo verá quien hizo la solicitud."><textarea required rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario">Rechazar solicitud</button>
    </form>
  );
}

export default function SolicitudDetalle() {
  const { id } = useParams();
  const { admin, perfil } = useAuth();
  const [s, setS] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [modal, setModal] = useState(null);
  const [analisis, setAnalisis] = useState(false);
  const [err, setErr] = useState('');

  const cargar = useCallback(() => supabase.from('solicitudes_prestamo').select('*, clientes(nombres, apellidos, telefono, direccion, colonia), productos_credito(nombre)').eq('id', id).single()
    .then(({ data, error }) => { if (error) setErr(error.message); else setS(data); }), [id]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { supabase.from('perfiles').select('id,nombre,rol').eq('activo', true).then(({ data }) => setPersonas(data || [])); }, []);

  const plan = useMemo(() => s ? calcPlan({ capital: s.monto, tasa: s.tasa_periodo, per: s.periodicidad, n: s.num_cuotas, tipo: s.tipo_interes,
    primera: s.fecha_primera_cuota || addPeriodo(s.fecha_entrega, s.periodicidad, 1) }) : [], [s]);

  if (err && !s) return <MsgError>{err}</MsgError>;
  if (!s) return <Vacio>Cargando solicitud…</Vacio>;
  const nombre = (pid) => personas.find((p) => p.id === pid)?.nombre;
  const totalInt = plan.reduce((t, c) => t + c.interes, 0);
  const pendiente = s.estado === 'pendiente';
  const puedeCancelar = pendiente && (admin || s.solicitado_por === perfil.id);

  const cancelar = async () => {
    if (!window.confirm('¿Cancelar esta solicitud?')) return;
    const { error } = await supabase.rpc('cancelar_solicitud', { p_solicitud: s.id });
    if (error) setErr(mensajeError(error)); else cargar();
  };

  return (
    <>
      <p className="migas"><Link to="/solicitudes">← Solicitudes</Link></p>
      <div className="titulo">
        <div>
          <h1>{s.clientes.nombres} {s.clientes.apellidos}</h1>
          <p className="sub">Solicitud {s.folio} · {ETIQ[s.estado]} · pidió {nombre(s.solicitado_por) || '—'} el {fechaHora(s.created_at)}</p>
        </div>
      </div>

      <dl className="datos">
        <div><dt>Monto solicitado</dt><dd>{money(s.monto)}</dd></div>
        <div><dt>Intereses</dt><dd>{money(totalInt)}</dd></div>
        <div><dt>Total a pagar</dt><dd>{money(s.monto + totalInt)}</dd></div>
        <div><dt>Cada pago ({s.periodicidad})</dt><dd>{plan[0] ? money(plan[0].total) : '—'}</dd></div>
      </dl>
      <p>{s.productos_credito?.nombre ? `Plan ${s.productos_credito.nombre} · ` : ''}{s.num_cuotas} pagos {s.periodicidad}es · {s.tipo_interes === 'saldo_insoluto' ? `${Number(s.tasa_periodo)}% por pago sobre saldo` : `${(Number(s.tasa_periodo) * s.num_cuotas).toFixed(2).replace(/\.00$/, '')}% de interés total`} · entrega propuesta el {fechaCorta(s.fecha_entrega)}
        {Number(s.comision_apertura) > 0 ? ` · comisión ${money(s.comision_apertura)}` : ''}{Number(s.mora_pct_diaria) > 0 ? ` · mora ${Number(s.mora_pct_diaria)}% diario` : ''}</p>
      {s.motivo && <p><strong>Para qué:</strong> {s.motivo}</p>}

      <div className="botones">
        <button className="boton" onClick={() => setAnalisis(!analisis)}>{analisis ? 'Ocultar análisis del cliente' : 'Ver análisis del cliente'}</button>
      </div>
      {analisis && <AnalisisCliente clienteId={s.cliente_id} monto={Number(s.monto)} />}

      {s.estado === 'aprobada' && (
        <p className="aviso-suave">Aprobada por {nombre(s.revisado_por) || '—'} el {fechaHora(s.revisado_at)} por {money(s.monto_aprobado)}.{s.nota_revision ? ` Nota: ${s.nota_revision}.` : ''} <Link to={`/prestamos/${s.prestamo_id}`}>Ver préstamo</Link></p>
      )}
      {s.estado === 'rechazada' && <p className="error">Rechazada por {nombre(s.revisado_por) || '—'}: {s.nota_revision}</p>}
      <MsgError>{err}</MsgError>

      {pendiente && (
        <div className="botones">
          {admin && <button className="cobrar" onClick={() => setModal('aprobar')}>Aprobar</button>}
          {admin && <button className="boton" style={{ margin: 0 }} onClick={() => setModal('rechazar')}>Rechazar</button>}
          {puedeCancelar && <button className="link" onClick={cancelar}>Cancelar solicitud</button>}
        </div>
      )}
      {pendiente && !admin && <p className="nota">Esperando la decisión de un administrador.</p>}

      <h2>Tabla de pagos propuesta</h2>
      <div className="tabla-wrap">
        <table>
          <thead><tr><th>#</th><th>Fecha</th><th className="num">Capital</th><th className="num">Interés</th><th className="num">Pago</th></tr></thead>
          <tbody>{plan.map((c) => <tr key={c.numero}><td>{c.numero}</td><td>{fechaCorta(c.fecha)}</td><td className="num">{money(c.capital)}</td><td className="num">{money(c.interes)}</td><td className="num">{money(c.total)}</td></tr>)}</tbody>
        </table>
      </div>

      {modal === 'aprobar' && <Modal titulo="Aprobar solicitud" onClose={() => setModal(null)}><Aprobar s={s} personas={personas.filter((p) => p.rol !== 'lectura')} onDone={() => setModal(null)} /></Modal>}
      {modal === 'rechazar' && <Modal titulo="Rechazar solicitud" onClose={() => setModal(null)}><Rechazar s={s} onDone={() => { setModal(null); cargar(); }} /></Modal>}
    </>
  );
}
