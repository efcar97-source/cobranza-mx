import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { hoyMX, mensajeError, money } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

const TIPOS = { desembolso: 'Préstamo entregado', cobro: 'Cobro', gasto: 'Gasto', entrega_efectivo: 'Entrega de efectivo', ajuste: 'Ajuste', reverso: 'Pago anulado' };

function GastoForm({ onDone }) {
  const [tipo, setTipo] = useState('gasto');
  const [monto, setMonto] = useState('');
  const [concepto, setConcepto] = useState('');
  const [err, setErr] = useState('');
  const guardar = async (e) => {
    e.preventDefault();
    const { error } = await supabase.from('caja_movimientos').insert({ tipo, monto: -Math.abs(Number(monto)), concepto: concepto.trim() });
    if (error) setErr(mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Tipo"><select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="gasto">Gasto</option><option value="entrega_efectivo">Entrega de efectivo</option></select></Campo>
      <Campo label="Monto"><input required type="number" min="0.01" step="0.01" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} /></Campo>
      <Campo label="Concepto"><input required value={concepto} onChange={(e) => setConcepto(e.target.value)} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario">Guardar movimiento</button>
    </form>
  );
}

export default function Caja() {
  const { staff } = useAuth();
  const [fecha, setFecha] = useState(hoyMX());
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(false);

  const cargar = () => supabase.from('caja_movimientos').select('*').eq('fecha', fecha).order('created_at', { ascending: false })
    .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });
  useEffect(() => { setRows(null); cargar(); }, [fecha]);

  const t = useMemo(() => {
    const s = (...tipos) => (rows || []).filter((r) => tipos.includes(r.tipo)).reduce((a, r) => a + Number(r.monto), 0);
    return { cobrado: s('cobro', 'reverso'), prestado: s('desembolso'), gastos: s('gasto', 'entrega_efectivo', 'ajuste'), neto: s('cobro', 'reverso', 'desembolso', 'gasto', 'entrega_efectivo', 'ajuste') };
  }, [rows]);

  return (
    <>
      <div className="titulo">
        <h1>Caja</h1>
        <input type="date" value={fecha} max={hoyMX()} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha" />
      </div>
      {rows && (
        <div className="cifras">
          <div><span>Cobrado</span><b>{money(t.cobrado)}</b></div>
          <div><span>Prestado</span><b>{money(Math.abs(t.prestado))}</b></div>
          <div><span>Gastos y entregas</span><b>{money(Math.abs(t.gastos))}</b></div>
          <div><span>Resultado del día</span><b className={t.neto < 0 ? 'rojo' : ''}>{money(t.neto)}</b></div>
        </div>
      )}
      {staff && <p><button className="primario chico" onClick={() => setModal(true)}>Registrar gasto o entrega</button></p>}
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando movimientos…</Vacio>}
      {rows && !rows.length && <Vacio>No hay movimientos en esta fecha.</Vacio>}
      <ul className="lista">
        {(rows || []).map((r) => (
          <li key={r.id}>
            <div><strong>{TIPOS[r.tipo]}</strong><span>{r.concepto}</span></div>
            <b className={Number(r.monto) < 0 ? 'rojo' : 'verde'}>{money(r.monto)}</b>
          </li>
        ))}
      </ul>
      {modal && <Modal titulo="Nuevo movimiento" onClose={() => setModal(false)}><GastoForm onDone={() => { setModal(false); cargar(); }} /></Modal>}
    </>
  );
}
