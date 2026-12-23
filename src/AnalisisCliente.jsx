import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import { evaluarCliente, fechaCorta, money } from './lib.js';
import { Estado, MsgError } from './components.jsx';

// Pequeño análisis del cliente para decidir si se autoriza el crédito
export default function AnalisisCliente({ clienteId, monto = 0 }) {
  const [a, setA] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setA(null); setErr('');
    supabase.rpc('analisis_cliente', { p_cliente: clienteId }).then(({ data, error }) => {
      if (error) setErr(error.message); else setA(data);
    });
  }, [clienteId]);

  if (err) return <MsgError>{err}</MsgError>;
  if (!a) return <p className="vacio">Analizando historial…</p>;
  const ev = evaluarCliente(a, Number(monto));
  const p = a.prestamos, c = a.cuotas;
  const pct = Number(c.pagadas) ? Math.round((Number(c.a_tiempo) / Number(c.pagadas)) * 100) : null;

  return (
    <section className="analisis" aria-label="Análisis del cliente">
      <h3><span className={`semaforo sem-${ev.nivel}`}>{ev.titulo}</span></h3>
      <ul className="alertas">{ev.alertas.map((t) => <li key={t}>{t}</li>)}</ul>

      {Number(p.total) > 0 && (
        <>
          <dl className="mini-cifras">
            <div><dt>Préstamos anteriores</dt><dd>{p.total} ({p.pagados} pagados)</dd></div>
            <div><dt>Total prestado</dt><dd>{money(p.monto_total)}</dd></div>
            <div><dt>Préstamo más grande</dt><dd>{money(p.mayor)}</dd></div>
            <div><dt>Debe hoy</dt><dd>{money(p.saldo_actual)}</dd></div>
            <div><dt>Pagos a tiempo</dt><dd>{pct === null ? '—' : `${pct}% (${c.a_tiempo} de ${c.pagadas})`}</dd></div>
            <div><dt>Retraso promedio</dt><dd>{Number(c.tarde) ? `${c.prom_tarde} días` : 'Sin retrasos'}</dd></div>
            <div><dt>Mayor retraso</dt><dd>{Number(c.max_tarde) ? `${c.max_tarde} días` : '—'}</dd></div>
            <div><dt>Cliente desde</dt><dd>{fechaCorta(p.primer_prestamo)}</dd></div>
          </dl>
          <div className="tabla-wrap">
            <table>
              <thead><tr><th>Folio</th><th>Fecha</th><th className="num">Monto</th><th>Estado</th><th className="num">Saldo</th><th className="num">Pagos tardíos</th></tr></thead>
              <tbody>{a.historial.map((h) => (
                <tr key={h.folio}><td>{h.folio}</td><td>{fechaCorta(h.fecha)}</td><td className="num">{money(h.capital)}</td><td><Estado v={h.estado} /></td>
                  <td className="num">{Number(h.saldo) > 0 ? money(h.saldo) : '—'}</td><td className="num">{h.pagos_tarde}{Number(h.vencidas) ? ` · ${h.vencidas} vencida(s)` : ''}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      <p className="nota">Semáforo orientativo con el historial de pagos del cliente. La decisión final es del administrador.</p>
    </section>
  );
}
