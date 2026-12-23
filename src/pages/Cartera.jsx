import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { money } from '../lib.js';
import { Estado, MsgError, Vacio } from '../components.jsx';

export default function Cartera() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('abiertos');
  const nav = useNavigate();

  useEffect(() => {
    supabase.from('v_cartera').select('*').order('folio', { ascending: false }).then(({ data, error }) => {
      if (error) setErr(error.message); else setRows(data);
    });
  }, []);

  const lista = useMemo(() => (rows || []).filter((r) =>
    (estado === 'todos' || (estado === 'abiertos' ? ['activo', 'vencido'].includes(r.estado) : r.estado === estado)) &&
    (r.cliente.toLowerCase().includes(q.toLowerCase()) || String(r.folio).includes(q))
  ), [rows, q, estado]);

  const abiertos = (rows || []).filter((r) => ['activo', 'vencido'].includes(r.estado));
  const saldo = abiertos.reduce((s, r) => s + Number(r.saldo_total), 0);
  const vencido = abiertos.filter((r) => r.estado === 'vencido');
  const enMora = vencido.reduce((s, r) => s + Number(r.saldo_total), 0);

  return (
    <>
      <div className="titulo"><h1>Cartera</h1></div>
      {rows && (
        <div className="cifras">
          <div><span>Saldo en la calle</span><b>{money(saldo)}</b></div>
          <div><span>Préstamos vencidos</span><b>{vencido.length}</b><small>de {abiertos.length} abiertos</small></div>
          <div><span>Saldo de vencidos</span><b className="rojo">{money(enMora)}</b></div>
        </div>
      )}
      <div className="filtros">
        <input type="search" placeholder="Buscar por cliente o folio" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Filtrar por estado">
          <option value="abiertos">Abiertos</option><option value="vencido">Vencidos</option>
          <option value="pagado">Pagados</option><option value="todos">Todos</option>
        </select>
      </div>
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando cartera…</Vacio>}
      {rows && !lista.length && <Vacio>No hay préstamos con ese filtro.</Vacio>}
      {lista.length > 0 && (
        <div className="tabla-wrap">
          <table>
            <thead><tr><th>Folio</th><th>Cliente</th><th>Estado</th><th className="num">Capital</th><th className="num">Saldo</th><th className="num">Atraso</th></tr></thead>
            <tbody>
              {lista.map((r) => (
                <tr key={r.prestamo_id} onClick={() => nav(`/prestamos/${r.prestamo_id}`)} className="clic">
                  <td>{r.folio}</td><td>{r.cliente}</td><td><Estado v={r.estado} /></td>
                  <td className="num">{money(r.capital)}</td><td className="num">{money(r.saldo_total)}</td>
                  <td className="num">{r.dias_atraso > 0 ? `${r.dias_atraso} d` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
