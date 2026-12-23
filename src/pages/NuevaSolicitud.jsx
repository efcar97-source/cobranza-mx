import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { addPeriodo, calcPlan, duracionDias, fechaCorta, hoyMX, mensajeError, money, round2, tasaPorPago } from '../lib.js';
import { Campo, MsgError } from '../components.jsx';
import AnalisisCliente from '../AnalisisCliente.jsx';

export default function NuevaSolicitud() {
  const nav = useNavigate();
  const [clientes, setClientes] = useState(null);
  const [rutas, setRutas] = useState([]);
  const [planes, setPlanes] = useState([]);
  const [f, setF] = useState({
    cliente: '', plan: '', capital: '', tasa: '10', per: 'semanal', n: '12', tipo: 'simple_total',
    entrega: hoyMX(), primera: '', comision: '0', mora: '0', gracia: '0', motivo: ''
  });
  const [primeraManual, setPrimeraManual] = useState(false);
  const [verAnalisis, setVerAnalisis] = useState(false);
  const [err, setErr] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    supabase.from('clientes').select('id,nombres,apellidos,ruta_id').eq('activo', true).eq('bloqueado', false).order('nombres')
      .then(({ data }) => setClientes(data || []));
    supabase.from('rutas').select('id,nombre').then(({ data }) => setRutas(data || []));
    supabase.from('productos_credito').select('*').eq('activo', true).not('interes_total_pct', 'is', null).order('periodicidad').order('num_cuotas')
      .then(({ data }) => setPlanes(data || []));
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pl = planes.find((p) => p.id === f.plan);
  const capital = Number(f.capital || 0);

  // Con plan, las condiciones salen del plan; sin plan, se capturan a mano
  const per = pl ? pl.periodicidad : f.per;
  const n = pl ? pl.num_cuotas : Number(f.n);
  const tipo = pl ? 'simple_total' : f.tipo;
  const tasa = pl ? tasaPorPago(pl.interes_total_pct, pl.num_cuotas) : Number(f.tasa);
  const comision = pl ? round2(capital * Number(pl.comision_apertura_pct) / 100) : Number(f.comision || 0);
  const mora = pl ? Number(pl.mora_pct_diaria) : Number(f.mora || 0);
  const gracia = pl ? pl.dias_gracia : Number(f.gracia || 0);
  const primera = primeraManual ? f.primera : addPeriodo(f.entrega, per, 1);
  const fueraDeRango = pl && capital > 0 && (capital < Number(pl.monto_min) || (pl.monto_max != null && capital > Number(pl.monto_max)));

  const plan = useMemo(() => calcPlan({ capital, tasa, per, n, tipo, primera }), [capital, tasa, per, n, tipo, primera]);
  const totalInt = plan.reduce((s, c) => s + c.interes, 0);

  const guardar = async (e) => {
    e.preventDefault(); setGuardando(true); setErr('');
    const { data, error } = await supabase.rpc('crear_solicitud', {
      p_cliente: f.cliente, p_monto: capital, p_tasa_periodo: tasa, p_periodicidad: per,
      p_num_cuotas: n, p_tipo: tipo, p_fecha_entrega: f.entrega, p_fecha_primera: primera,
      p_comision: comision, p_mora_diaria: mora, p_dias_gracia: gracia, p_motivo: f.motivo, p_producto: pl ? pl.id : null
    });
    setGuardando(false);
    if (error) setErr(mensajeError(error)); else nav(`/solicitudes/${data}`);
  };

  return (
    <>
      <div className="titulo"><h1>Nueva solicitud de préstamo</h1></div>
      <p className="sub">La solicitud la revisa un administrador. Si la aprueba, se asigna a quien entregará el dinero.</p>
      <div className="dos-col">
        <form onSubmit={guardar} className="form">
          <Campo label="Cliente">
            <select required value={f.cliente} onChange={(e) => { setF({ ...f, cliente: e.target.value }); setVerAnalisis(false); }}>
              <option value="">{clientes === null ? 'Cargando clientes…' : 'Elige un cliente'}</option>
              {(clientes || []).map((c) => {
                const r = rutas.find((x) => x.id === c.ruta_id);
                return <option key={c.id} value={c.id}>{c.nombres} {c.apellidos}{r ? ` · ${r.nombre}` : ''}</option>;
              })}
            </select>
          </Campo>
          {f.cliente && <button type="button" className="atajo" onClick={() => setVerAnalisis(!verAnalisis)}>{verAnalisis ? 'Ocultar análisis del cliente' : 'Ver análisis del cliente'}</button>}
          {verAnalisis && f.cliente && <AnalisisCliente clienteId={f.cliente} monto={capital} />}

          <Campo label="Plan de crédito">
            <select value={f.plan} onChange={(e) => { setF({ ...f, plan: e.target.value }); setPrimeraManual(false); }}>
              <option value="">Personalizado (capturar a mano)</option>
              {planes.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {p.periodicidad}</option>)}
            </select>
          </Campo>
          <Campo label="Monto solicitado" ayuda={pl ? `Para este plan: de ${money(pl.monto_min)}${pl.monto_max != null ? ` a ${money(pl.monto_max)}` : ' en adelante'}.` : ''}>
            <input required type="number" min="1" step="0.01" inputMode="decimal" value={f.capital} onChange={set('capital')} />
          </Campo>
          {fueraDeRango && <p className="error">El monto está fuera del rango permitido por este plan.</p>}

          {pl ? (
            <p className="aviso-suave">
              {pl.periodicidad === 'diario' ? 'Pagos diarios' : `Pagos ${pl.periodicidad}es`} · {pl.num_cuotas} pagos · {Number(pl.interes_total_pct)}% de interés total ·
              dura {duracionDias(pl.periodicidad, pl.num_cuotas)} días. Cada pago = (monto + {Number(pl.interes_total_pct)}%) ÷ {pl.num_cuotas}.
              {comision > 0 ? ` Comisión de apertura: ${money(comision)}.` : ''}
            </p>
          ) : (
            <>
              <div className="fila2">
                <Campo label="Cada cuánto paga">
                  <select value={f.per} onChange={set('per')}>
                    <option value="diario">Diario</option><option value="semanal">Semanal</option>
                    <option value="quincenal">Quincenal</option><option value="mensual">Mensual</option>
                  </select>
                </Campo>
                <Campo label="Número de pagos"><input required type="number" min="1" max="120" value={f.n} onChange={set('n')} /></Campo>
              </div>
              <div className="fila2">
                <Campo label="Interés por pago (%)" ayuda="10 significa 10% en cada periodo"><input required type="number" min="0" step="0.01" inputMode="decimal" value={f.tasa} onChange={set('tasa')} /></Campo>
                <Campo label="Cómo se calcula">
                  <select value={f.tipo} onChange={set('tipo')}>
                    <option value="simple_total">Interés fijo sobre el monto</option>
                    <option value="saldo_insoluto">Sobre saldo insoluto</option>
                  </select>
                </Campo>
              </div>
              <div className="fila2">
                <Campo label="Comisión por apertura"><input type="number" min="0" step="0.01" inputMode="decimal" value={f.comision} onChange={set('comision')} /></Campo>
                <Campo label="Mora diaria (%)" ayuda="0 = sin mora"><input type="number" min="0" step="0.01" inputMode="decimal" value={f.mora} onChange={set('mora')} /></Campo>
              </div>
              <Campo label="Días de gracia"><input type="number" min="0" value={f.gracia} onChange={set('gracia')} /></Campo>
            </>
          )}

          <div className="fila2">
            <Campo label="Fecha propuesta de entrega"><input type="date" required value={f.entrega} onChange={set('entrega')} /></Campo>
            <Campo label="Primer pago"><input type="date" required value={primera} onChange={(e) => { setPrimeraManual(true); setF({ ...f, primera: e.target.value }); }} /></Campo>
          </div>
          <Campo label="Para qué es el crédito (opcional)"><textarea rows={2} value={f.motivo} onChange={set('motivo')} placeholder="Ej. surtir mercancía del negocio" /></Campo>
          <MsgError>{err}</MsgError>
          <button className="primario" disabled={guardando || !plan.length || fueraDeRango}>{guardando ? 'Enviando…' : 'Enviar solicitud'}</button>
        </form>

        <section className="previa">
          <h2>Así quedaría</h2>
          {!plan.length ? <p className="vacio">Escribe el monto para ver las cuotas.</p> : (
            <>
              <dl className="datos">
                <div><dt>Se entregaría</dt><dd>{money(capital - comision)}</dd></div>
                <div><dt>Intereses</dt><dd>{money(totalInt)}</dd></div>
                <div><dt>Total a pagar</dt><dd>{money(capital + totalInt)}</dd></div>
                <div><dt>Cada pago</dt><dd>{money(plan[0].total)}</dd></div>
              </dl>
              <div className="tabla-wrap alta">
                <table>
                  <thead><tr><th>#</th><th>Fecha</th><th className="num">Capital</th><th className="num">Interés</th><th className="num">Pago</th></tr></thead>
                  <tbody>{plan.map((c) => (
                    <tr key={c.numero}><td>{c.numero}</td><td>{fechaCorta(c.fecha)}</td><td className="num">{money(c.capital)}</td><td className="num">{money(c.interes)}</td><td className="num">{money(c.total)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              <p className="nota">Vista previa. Si el administrador aprueba, la tabla definitiva la calcula el servidor.</p>
            </>
          )}
        </section>
      </div>
    </>
  );
}
