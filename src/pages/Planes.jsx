import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { cuotaPlan, duracionDias, mensajeError, money, nombrePlan, tirPeriodo } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

const MONTOS = Array.from({ length: 20 }, (_, i) => (i + 1) * 1000);

function FormPlan({ plan, onDone }) {
  const [f, setF] = useState({
    nombre: plan?.nombre || '', periodicidad: plan?.periodicidad || 'semanal', num_cuotas: plan?.num_cuotas ?? '',
    interes_total_pct: plan?.interes_total_pct ?? '', comision_apertura_pct: plan?.comision_apertura_pct ?? 0,
    mora_pct_diaria: plan?.mora_pct_diaria ?? 0, dias_gracia: plan?.dias_gracia ?? 0,
    monto_min: plan?.monto_min ?? 0, monto_max: plan?.monto_max ?? '', activo: plan?.activo ?? true
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const n = Number(f.num_cuotas), pct = Number(f.interes_total_pct);
  const nombreAuto = n > 0 && f.interes_total_pct !== '' ? nombrePlan(f.periodicidad, n, pct) : '';

  const guardar = async (e) => {
    e.preventDefault();
    const fila = {
      nombre: f.nombre.trim() || nombreAuto, periodicidad: f.periodicidad, tipo_interes: 'simple_total',
      num_cuotas: n, num_cuotas_min: n, num_cuotas_max: n, interes_total_pct: pct,
      comision_apertura_pct: Number(f.comision_apertura_pct || 0), mora_pct_diaria: Number(f.mora_pct_diaria || 0),
      dias_gracia: Number(f.dias_gracia || 0), monto_min: Number(f.monto_min || 0),
      monto_max: f.monto_max === '' ? null : Number(f.monto_max), activo: f.activo
    };
    const { error } = plan ? await supabase.from('productos_credito').update(fila).eq('id', plan.id) : await supabase.from('productos_credito').insert(fila);
    if (error) setErr(mensajeError(error)); else onDone();
  };

  return (
    <form onSubmit={guardar} className="form">
      <div className="fila2">
        <Campo label="Cada cuánto paga">
          <select value={f.periodicidad} onChange={set('periodicidad')}>
            <option value="diario">Diario</option><option value="semanal">Semanal</option>
            <option value="quincenal">Quincenal</option><option value="mensual">Mensual</option>
          </select>
        </Campo>
        <Campo label="Número de pagos"><input required type="number" min="1" max="365" value={f.num_cuotas} onChange={set('num_cuotas')} /></Campo>
      </div>
      <Campo label="Interés total del plazo (%)" ayuda="Ejemplo: 26 en un plan diario a 21 días. Cuota = (monto + 26%) ÷ 21.">
        <input required type="number" min="0" step="0.01" inputMode="decimal" value={f.interes_total_pct} onChange={set('interes_total_pct')} />
      </Campo>
      <Campo label="Nombre del plan" ayuda={nombreAuto ? `Si lo dejas vacío se llamará «${nombreAuto}».` : ''}><input value={f.nombre} onChange={set('nombre')} placeholder={nombreAuto} /></Campo>
      {n > 0 && f.interes_total_pct !== '' && (
        <p className="nota">Por cada $1,000 la cuota es {money(cuotaPlan(1000, pct, n))} y el crédito dura {duracionDias(f.periodicidad, n)} días.</p>
      )}
      <div className="fila2">
        <Campo label="Monto mínimo"><input type="number" min="0" step="0.01" value={f.monto_min} onChange={set('monto_min')} /></Campo>
        <Campo label="Monto máximo (opcional)"><input type="number" min="0" step="0.01" value={f.monto_max} onChange={set('monto_max')} /></Campo>
      </div>
      <div className="fila2">
        <Campo label="Comisión por apertura (%)"><input type="number" min="0" step="0.01" value={f.comision_apertura_pct} onChange={set('comision_apertura_pct')} /></Campo>
        <Campo label="Mora diaria (%)"><input type="number" min="0" step="0.01" value={f.mora_pct_diaria} onChange={set('mora_pct_diaria')} /></Campo>
      </div>
      <Campo label="Días de gracia antes de cobrar mora"><input type="number" min="0" value={f.dias_gracia} onChange={set('dias_gracia')} /></Campo>
      <label className="check"><input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Plan disponible para nuevas solicitudes</label>
      <MsgError>{err}</MsgError>
      <button className="primario">{plan ? 'Guardar cambios' : 'Crear plan'}</button>
    </form>
  );
}

export default function Planes() {
  const [rows, setRows] = useState(null);
  const [vista, setVista] = useState('planes');
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState('');

  const cargar = () => supabase.from('productos_credito').select('*').order('periodicidad').order('num_cuotas')
    .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });
  useEffect(() => { cargar(); }, []);

  const activos = useMemo(() => (rows || []).filter((p) => p.activo && p.num_cuotas && p.interes_total_pct != null), [rows]);

  return (
    <>
      <div className="titulo">
        <h1>Planes de crédito</h1>
        <button className="primario chico" onClick={() => setModal('nuevo')}>Agregar plan</button>
      </div>
      <p className="sub">Cada plan fija los pagos y el interés total. La cuota sale de (monto + interés total) ÷ número de pagos.</p>
      <div className="vistas">
        <button className={vista === 'planes' ? 'on' : ''} onClick={() => setVista('planes')}>Planes</button>
        <button className={vista === 'tarifario' ? 'on' : ''} onClick={() => setVista('tarifario')}>Tarifario</button>
      </div>
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando planes…</Vacio>}
      {rows && !rows.length && <Vacio>Todavía no hay planes. Crea el primero con el botón de arriba.</Vacio>}

      {vista === 'planes' && rows && rows.length > 0 && (
        <div className="tabla-wrap">
          <table>
            <thead><tr><th>Plan</th><th>Forma de pago</th><th className="num">% total</th><th className="num">% por periodo</th><th className="num">Duración</th><th>Estado</th><th /></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id} className={p.activo ? '' : 'fila-inactiva'}>
                <td>{p.nombre}</td><td>{p.periodicidad}</td>
                <td className="num">{p.interes_total_pct == null ? '—' : Number(p.interes_total_pct).toFixed(2)}</td>
                <td className="num">{p.interes_total_pct == null ? '—' : tirPeriodo(p.interes_total_pct, p.num_cuotas).toFixed(2)}</td>
                <td className="num">{p.num_cuotas ? `${duracionDias(p.periodicidad, p.num_cuotas)} días` : '—'}</td>
                <td>{p.activo ? 'Activo' : 'Inactivo'}</td>
                <td><button className="link" onClick={() => setModal(p)}>Editar</button></td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
      {vista === 'planes' && rows && rows.length > 0 && <p className="nota">«% por periodo» es la tasa efectiva por pago del plan, calculada con sus cuotas iguales; es informativa.</p>}

      {vista === 'tarifario' && (
        activos.length === 0 ? <Vacio>No hay planes activos para mostrar.</Vacio> : (
          <div className="tabla-wrap">
            <table>
              <thead><tr><th>Monto</th>{activos.map((p) => <th key={p.id} className="num">{p.nombre}</th>)}</tr></thead>
              <tbody>{MONTOS.map((m) => (
                <tr key={m}><td><strong>{money(m)}</strong></td>{activos.map((p) => <td key={p.id} className="num">{money(cuotaPlan(m, p.interes_total_pct, p.num_cuotas))}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        )
      )}

      {modal && (
        <Modal titulo={modal === 'nuevo' ? 'Nuevo plan' : 'Editar plan'} onClose={() => setModal(null)}>
          <FormPlan plan={modal === 'nuevo' ? null : modal} onDone={() => { setModal(null); cargar(); }} />
        </Modal>
      )}
    </>
  );
}
