import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { addDias, diasEntre, encolarPago, enviarPago, esErrorDeRed, fechaCorta, fechaHora, fechaLarga, hoyMX, mensajeError, money, pendienteCuota, posicionActual, round2, telWhatsApp } from '../lib.js';
import { Campo, Estado, Modal, MsgError, Vacio } from '../components.jsx';
import { TicketEntrega, TicketPago, VistaTicket, armarEntrega, cargarRecibo, datosEmpresa } from '../Tickets.jsx';

function PagoForm({ prestamo, cuotas, cliente, onDone }) {
  const { perfil } = useAuth();
  const hoy = hoyMX();
  const abiertas = cuotas.filter((c) => c.estado !== 'pagada');
  const vencido = round2(abiertas.filter((c) => c.fecha_vencimiento <= hoy).reduce((s, c) => s + pendienteCuota(c), 0));
  const proxima = abiertas.length ? pendienteCuota(abiertas[0]) : 0;
  const saldo = round2(abiertas.reduce((s, c) => s + pendienteCuota(c), 0));
  const [monto, setMonto] = useState(String(vencido > 0 ? vencido : proxima));
  const [metodo, setMetodo] = useState('efectivo');
  const [ref, setRef] = useState('');
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const [listo, setListo] = useState(null);
  const [ticket, setTicket] = useState(null);
  const idem = useRef(crypto.randomUUID()); // misma llave si se reintenta: no duplica el cobro

  const enviar = async (e) => {
    e.preventDefault(); setEnvio(true); setErr('');
    const pos = await posicionActual();
    const pago = { prestamo: prestamo.id, monto: Number(monto), metodo, referencia: ref, fecha: new Date().toISOString(),
      lat: pos ? round2(pos.lat * 1e4) / 1e4 : null, lng: pos ? round2(pos.lng * 1e4) / 1e4 : null, idem: idem.current };
    const { data, error } = await enviarPago(pago);
    setEnvio(false);
    if (!error) return setListo({ enviado: true, pagoId: data, pago });
    if (esErrorDeRed(error)) { encolarPago(pago); return setListo({ enviado: false, pago }); }
    setErr(mensajeError(error));
  };

  const verRecibo = async () => {
    const empresa = datosEmpresa(perfil);
    if (listo.enviado) {
      try { setTicket(await cargarRecibo(listo.pagoId, empresa)); } catch (e) { setErr(mensajeError(e)); }
    } else {
      const p = listo.pago;
      setTicket({ empresa, provisional: true, fecha: p.fecha, cliente: `${cliente.nombres} ${cliente.apellidos}`.trim(),
        folio: prestamo.folio, monto: p.monto, metodo: p.metodo, referencia: p.referencia, cobrador: perfil.nombre });
    }
  };

  if (listo) {
    const tel = telWhatsApp(cliente?.telefono);
    const texto = encodeURIComponent(`Recibimos tu pago de ${money(listo.pago.monto)} del préstamo folio ${prestamo.folio}. ¡Gracias!`);
    return (
      <div className="confirma">
        <h3>{listo.enviado ? `Pago de ${money(listo.pago.monto)} registrado` : `Pago de ${money(listo.pago.monto)} guardado en el teléfono`}</h3>
        {!listo.enviado && <p>No hay internet. Se enviará solo cuando regrese la conexión. Puedes imprimir un recibo provisional.</p>}
        <MsgError>{err}</MsgError>
        <button className="boton" onClick={verRecibo}>Imprimir recibo</button>
        {tel && <a className="boton" target="_blank" rel="noreferrer" href={`https://wa.me/${tel}?text=${texto}`}>Enviar comprobante por WhatsApp</a>}
        <button className="primario" onClick={onDone}>Listo</button>
        {ticket && <VistaTicket titulo="Recibo de pago" onClose={() => setTicket(null)}><TicketPago r={ticket} /></VistaTicket>}
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="form">
      <div className="atajos">
        {vencido > 0 && <button type="button" onClick={() => setMonto(String(vencido))}>Vencido hoy {money(vencido)}</button>}
        {proxima > 0 && <button type="button" onClick={() => setMonto(String(proxima))}>Próxima cuota {money(proxima)}</button>}
        {saldo > 0 && <button type="button" onClick={() => setMonto(String(saldo))}>Liquidar {money(saldo)}</button>}
      </div>
      <Campo label="Monto recibido"><input className="grande" required autoFocus type="number" min="0.01" step="0.01" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} /></Campo>
      <Campo label="Forma de pago">
        <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>
          <option value="efectivo">Efectivo</option><option value="spei">Transferencia SPEI</option>
          <option value="transferencia">Otra transferencia</option><option value="deposito">Depósito</option>
          <option value="tarjeta">Tarjeta</option><option value="otro">Otro</option>
        </select>
      </Campo>
      {metodo !== 'efectivo' && <Campo label="Clave de rastreo o referencia"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Campo>}
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Registrando…' : 'Registrar pago'}</button>
    </form>
  );
}

const RESULTADOS = { promesa_pago: 'Prometió pagar', no_localizado: 'No estaba', sin_fondos: 'No tenía dinero', rechazo: 'Se negó a pagar', otro: 'Otro' };

function VisitaForm({ prestamoId, onDone }) {
  const [resultado, setResultado] = useState('promesa_pago');
  const [fecha, setFecha] = useState('');
  const [nota, setNota] = useState('');
  const [err, setErr] = useState('');
  const guardar = async (e) => {
    e.preventDefault();
    const pos = await posicionActual();
    const { error } = await supabase.from('gestiones_cobro').insert({
      prestamo_id: prestamoId, resultado, fecha_promesa: resultado === 'promesa_pago' && fecha ? fecha : null,
      nota: nota.trim() || null, latitud: pos?.lat ?? null, longitud: pos?.lng ?? null });
    if (error) setErr(mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="¿Qué pasó en la visita?">
        <select value={resultado} onChange={(e) => setResultado(e.target.value)}>
          {Object.entries(RESULTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Campo>
      {resultado === 'promesa_pago' && <Campo label="Fecha prometida"><input type="date" required min={hoyMX()} value={fecha} onChange={(e) => setFecha(e.target.value)} /></Campo>}
      <Campo label="Nota (opcional)"><textarea rows={3} value={nota} onChange={(e) => setNota(e.target.value)} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario">Guardar visita</button>
    </form>
  );
}

function ConfirmarEntrega({ prestamo, desembolso, cliente, onDone }) {
  const hoy = hoyMX();
  const delta = diasEntre(prestamo.fecha_desembolso, hoy);
  const [recibio, setRecibio] = useState(`${cliente.nombres} ${cliente.apellidos}`.trim());
  const [nota, setNota] = useState('');
  const [err, setErr] = useState('');
  const [envio, setEnvio] = useState(false);
  const confirmar = async (e) => {
    e.preventDefault(); setEnvio(true); setErr('');
    const pos = await posicionActual();
    const { error } = await supabase.rpc('confirmar_desembolso', { p_prestamo: prestamo.id, p_recibido_por: recibio, p_nota: nota, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null });
    setEnvio(false);
    if (error) setErr(mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={confirmar} className="form">
      <p>Vas a confirmar que entregaste <strong>{money(desembolso.monto_entregar)}</strong> a {cliente.nombres} {cliente.apellidos}. El dinero se descuenta de caja y el préstamo queda activo para cobrar.</p>
      {delta !== 0 && <p className="aviso-suave">La entrega estaba programada para el {fechaCorta(prestamo.fecha_desembolso)}. Al entregar hoy, el calendario de pagos se recorre {Math.abs(delta)} día(s) y el primer pago será el {fechaCorta(addDias(prestamo.fecha_primera_cuota, delta))}.</p>}
      <Campo label="Nombre de quien recibió el dinero"><input required value={recibio} onChange={(e) => setRecibio(e.target.value)} /></Campo>
      <Campo label="Nota (opcional)"><textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} /></Campo>
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={envio}>{envio ? 'Confirmando…' : 'Confirmar que ya entregué'}</button>
    </form>
  );
}

function AsignarEntrega({ prestamoId, actual, personas, onDone }) {
  const [id, setId] = useState(actual || '');
  const [err, setErr] = useState('');
  const guardar = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('asignar_desembolso', { p_prestamo: prestamoId, p_asignado: id });
    if (error) setErr(mensajeError(error)); else onDone();
  };
  return (
    <form onSubmit={guardar} className="form">
      <Campo label="Quién entrega el dinero">
        <select required value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Elige una persona</option>
          {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </Campo>
      <MsgError>{err}</MsgError>
      <button className="primario">Guardar asignación</button>
    </form>
  );
}

export default function PrestamoDetalle() {
  const { id } = useParams();
  const { perfil, admin, staff } = useAuth();
  const [p, setP] = useState(null);
  const [cuotas, setCuotas] = useState([]);
  const [pagos, setPagos] = useState([]);
  const [gest, setGest] = useState([]);
  const [des, setDes] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [modal, setModal] = useState(null);
  const [ticket, setTicket] = useState(null); // { tipo: 'pago'|'entrega', r }
  const [err, setErr] = useState('');
  const hoy = hoyMX();
  const empresa = datosEmpresa(perfil);

  const cargar = useCallback(async () => {
    const [a, b, c, d, e] = await Promise.all([
      supabase.from('prestamos').select('*, clientes(nombres,apellidos,telefono,direccion,latitud,longitud)').eq('id', id).single(),
      supabase.from('cuotas').select('*').eq('prestamo_id', id).order('numero'),
      supabase.from('pagos').select('*').eq('prestamo_id', id).order('fecha_pago', { ascending: false }),
      supabase.from('gestiones_cobro').select('*').eq('prestamo_id', id).order('created_at', { ascending: false }).limit(10),
      supabase.from('desembolsos').select('*').eq('prestamo_id', id).maybeSingle()
    ]);
    if (a.error) return setErr(a.error.message);
    setP(a.data); setCuotas(b.data || []); setPagos(c.data || []); setGest(d.data || []); setDes(e.data);
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { supabase.from('perfiles').select('id,nombre,rol').eq('activo', true).then(({ data }) => setPersonas(data || [])); }, []);

  const nombre = (pid) => personas.find((x) => x.id === pid)?.nombre;
  const posiblesEntregadores = personas.filter((x) => x.rol !== 'lectura');

  const anular = async (pg) => {
    const motivo = window.prompt(`Anular el pago de ${money(pg.monto)}. ¿Cuál es el motivo?`);
    if (!motivo || !motivo.trim()) return;
    const { error } = await supabase.rpc('anular_pago', { p_pago: pg.id, p_motivo: motivo.trim() });
    if (error) setErr(mensajeError(error)); else cargar();
  };
  const cancelarEntrega = async () => {
    const motivo = window.prompt('Cancelar esta entrega. El préstamo quedará cancelado. ¿Cuál es el motivo?');
    if (!motivo || !motivo.trim()) return;
    const { error } = await supabase.rpc('cancelar_desembolso', { p_prestamo: id, p_motivo: motivo.trim() });
    if (error) setErr(mensajeError(error)); else cargar();
  };
  const reimprimirPago = async (pg) => {
    try { setTicket({ tipo: 'pago', r: await cargarRecibo(pg.id, empresa, true) }); } catch (e) { setErr(mensajeError(e)); }
  };

  if (err && !p) return <MsgError>{err}</MsgError>;
  if (!p) return <Vacio>Cargando préstamo…</Vacio>;
  const cli = p.clientes;
  const abierto = ['activo', 'vencido'].includes(p.estado);
  const porEntregar = p.estado === 'por_entregar';
  const puedeConfirmar = porEntregar && des && (admin || des.asignado_a === perfil.id);
  const verFormato = () => setTicket({ tipo: 'entrega', r: armarEntrega({ p, cuotas, d: des, cliente: cli, asignadoNombre: nombre(des?.asignado_a), empresa }) });

  return (
    <>
      <p className="migas"><Link to={porEntregar ? '/entregas' : '/cobros'}>← Volver</Link></p>
      <div className="titulo">
        <div>
          <h1>{cli.nombres} {cli.apellidos}</h1>
          <p className="sub">Folio {p.folio} · programado para el {fechaLarga(p.fecha_desembolso)} · {porEntregar ? <span className="estado e-parcial">Por entregar</span> : <Estado v={p.estado} />}</p>
        </div>
        {abierto && <button className="cobrar" onClick={() => setModal('pago')}>Cobrar</button>}
      </div>

      {porEntregar && des && (
        <section className="caja-entrega">
          <h3>Pendiente de entrega: {money(des.monto_entregar)}</h3>
          <p>Entrega: <strong>{nombre(des.asignado_a) || 'sin asignar'}</strong>{cli.direccion ? ` · ${cli.direccion}` : ''}</p>
          <p className="nota">Todavía no se pueden registrar cobros. El dinero sale de caja cuando se confirma la entrega.</p>
          <div className="botones">
            {puedeConfirmar && <button className="primario" onClick={() => setModal('entrega')}>Confirmar entrega</button>}
            <button className="boton" onClick={verFormato}>Imprimir formato de entrega</button>
            {staff && <button className="link" onClick={() => setModal('asignar')}>Cambiar responsable</button>}
            {staff && <button className="link" onClick={cancelarEntrega}>Cancelar entrega</button>}
          </div>
        </section>
      )}
      {des?.estado === 'entregado' && (
        <p className="aviso-suave">Entregado el {fechaHora(des.entregado_at)} por {nombre(des.entregado_por) || '—'}{des.recibido_por ? ` · recibió ${des.recibido_por}` : ''}. <button className="link" onClick={verFormato}>Reimprimir comprobante</button></p>
      )}

      <dl className="datos">
        <div><dt>Debe en total</dt><dd className={p.estado === 'vencido' ? 'rojo' : ''}>{money(p.saldo_total)}</dd></div>
        <div><dt>Capital pendiente</dt><dd>{money(p.saldo_capital)}</dd></div>
        <div><dt>Préstamo</dt><dd>{money(p.capital)}</dd></div>
        <div><dt>Total a pagar</dt><dd>{money(p.total_a_pagar)}</dd></div>
      </dl>
      <MsgError>{err}</MsgError>
      <div className="acciones-mini">
        {cli.telefono && <a href={`tel:${cli.telefono}`}>Llamar</a>}
        {cli.latitud != null && <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${cli.latitud},${cli.longitud}`}>Ir al domicilio</a>}
        {abierto && <button className="link" onClick={() => setModal('visita')}>Anotar visita</button>}
      </div>

      <h2>Cuotas</h2>
      <div className="tabla-wrap">
        <table>
          <thead><tr><th>#</th><th>Vence</th><th>Estado</th><th className="num">Cuota</th><th className="num">Mora</th><th className="num">Falta</th></tr></thead>
          <tbody>{cuotas.map((c) => (
            <tr key={c.id} className={c.estado === 'vencida' ? 'fila-roja' : ''}>
              <td>{c.numero}</td><td>{fechaCorta(c.fecha_vencimiento)}{c.fecha_vencimiento === hoy ? ' (hoy)' : ''}</td><td><Estado v={c.estado} /></td>
              <td className="num">{money(c.capital + c.interes)}</td><td className="num">{c.mora_acumulada > 0 ? money(c.mora_acumulada) : '—'}</td>
              <td className="num">{c.estado === 'pagada' ? '—' : money(pendienteCuota(c))}</td>
            </tr>))}
          </tbody>
        </table>
      </div>

      <h2>Pagos</h2>
      {!pagos.length ? <Vacio>Todavía no hay pagos registrados.</Vacio> : (
        <ul className="lista">
          {pagos.map((pg) => (
            <li key={pg.id} className={pg.anulado ? 'anulado' : ''}>
              <div>
                <strong>{money(pg.monto)}{pg.anulado && ' · anulado'}</strong>
                <span>{fechaHora(pg.fecha_pago)} · {pg.metodo}{pg.referencia ? ` · ${pg.referencia}` : ''}</span>
                {pg.anulado && <span>Motivo: {pg.motivo_anulacion}</span>}
              </div>
              <div className="acciones-fila">
                {!pg.anulado && <button className="link" onClick={() => reimprimirPago(pg)}>Recibo</button>}
                {admin && !pg.anulado && <button className="link" onClick={() => anular(pg)}>Anular</button>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {gest.length > 0 && (<>
        <h2>Visitas</h2>
        <ul className="lista">
          {gest.map((g) => (
            <li key={g.id}><div>
              <strong>{RESULTADOS[g.resultado] || g.resultado}{g.fecha_promesa ? ` el ${fechaCorta(g.fecha_promesa)}` : ''}</strong>
              <span>{fechaHora(g.created_at)}{g.nota ? ` · ${g.nota}` : ''}</span>
            </div></li>
          ))}
        </ul>
      </>)}

      {modal === 'pago' && <Modal titulo="Registrar pago" onClose={() => { setModal(null); cargar(); }}><PagoForm prestamo={p} cuotas={cuotas} cliente={cli} onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {modal === 'visita' && <Modal titulo="Anotar visita" onClose={() => setModal(null)}><VisitaForm prestamoId={p.id} onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {modal === 'entrega' && <Modal titulo="Confirmar entrega" onClose={() => setModal(null)}><ConfirmarEntrega prestamo={p} desembolso={des} cliente={cli} onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {modal === 'asignar' && <Modal titulo="Cambiar responsable" onClose={() => setModal(null)}><AsignarEntrega prestamoId={p.id} actual={des?.asignado_a} personas={posiblesEntregadores} onDone={() => { setModal(null); cargar(); }} /></Modal>}
      {ticket && (
        <VistaTicket titulo={ticket.tipo === 'entrega' ? 'Comprobante de entrega' : 'Recibo de pago'} onClose={() => setTicket(null)}>
          {ticket.tipo === 'entrega' ? <TicketEntrega r={ticket.r} /> : <TicketPago r={ticket.r} />}
        </VistaTicket>
      )}
    </>
  );
}
