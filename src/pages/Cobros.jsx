import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase.js';
import { money, fechaCorta, ordenarPorCercania, posicionActual, tramosGoogleMaps } from '../lib.js';
import { MsgError, Vacio } from '../components.jsx';
const MapaRuta = lazy(() => import('../MapaRuta.jsx')); // el mapa se descarga solo al abrirlo

export default function Cobros() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [ruta, setRuta] = useState('todas');
  const [vista, setVista] = useState('lista');
  const [cercania, setCercania] = useState(false);
  const [yo, setYo] = useState(null);
  const [sinGps, setSinGps] = useState(false);

  useEffect(() => {
    supabase.from('v_cobros_pendientes').select('*').then(({ data, error }) => {
      if (error) setErr(error.message); else setRows(data);
    });
  }, []);

  const rutas = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) if (r.ruta_id) m.set(r.ruta_id, r.ruta_nombre);
    return [...m].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [rows]);

  // Se cobra por cliente: un cliente con varios préstamos es una sola parada
  const paradas = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) {
      if (ruta === 'sin' ? r.ruta_id : ruta !== 'todas' && r.ruta_id !== ruta) continue;
      const g = m.get(r.cliente_id) || { id: r.cliente_id, cliente: r.cliente, tel: r.telefono, dir: r.direccion, colonia: r.colonia,
        municipio: r.municipio, lat: r.latitud, lng: r.longitud, orden: r.orden_ruta, rutaNombre: r.ruta_nombre,
        total: 0, atraso: 0, desde: r.fecha_vencimiento, prestamos: new Map() };
      const monto = Number(r.por_cobrar);
      g.total += monto; g.atraso = Math.max(g.atraso, r.dias_atraso);
      if (r.fecha_vencimiento < g.desde) g.desde = r.fecha_vencimiento;
      const pr = g.prestamos.get(r.prestamo_id) || { id: r.prestamo_id, folio: r.folio, monto: 0, atraso: 0 };
      pr.monto += monto; pr.atraso = Math.max(pr.atraso, r.dias_atraso);
      g.prestamos.set(r.prestamo_id, pr); m.set(r.cliente_id, g);
    }
    let lista = [...m.values()]
      .map((g) => ({ ...g, prestamos: [...g.prestamos.values()].sort((a, b) => b.atraso - a.atraso), lat: g.lat == null ? null : Number(g.lat), lng: g.lng == null ? null : Number(g.lng) }))
      .filter((g) => g.cliente.toLowerCase().includes(q.toLowerCase()) || g.prestamos.some((p) => String(p.folio).includes(q)));
    lista.sort((a, b) => (a.orden ?? 9999) - (b.orden ?? 9999) || b.atraso - a.atraso || a.cliente.localeCompare(b.cliente));
    if (cercania && yo) lista = ordenarPorCercania(lista, yo);
    return lista;
  }, [rows, ruta, q, cercania, yo]);

  const activarCercania = async () => {
    if (cercania) return setCercania(false);
    const p = await posicionActual();
    if (!p) return setSinGps(true);
    setSinGps(false); setYo(p); setCercania(true);
  };

  const total = paradas.reduce((s, g) => s + g.total, 0);
  const sinUbicacion = paradas.filter((g) => g.lat == null).length;
  const sinNada = paradas.filter((g) => g.lat == null && !g.dir).length;
  const tramos = useMemo(() => tramosGoogleMaps(paradas), [paradas]);
  const pines = paradas.map((g) => ({ ...g, etiqueta: `${money(g.total)} por cobrar`, href: `/prestamos/${g.prestamos[0].id}` }));

  return (
    <>
      <div className="titulo">
        <h1>Cobros de hoy</h1>
        {rows && <p className="resumen"><strong>{money(total)}</strong> por cobrar a {paradas.length} cliente(s)</p>}
      </div>

      <div className="barra-ruta">
        <select value={ruta} onChange={(e) => setRuta(e.target.value)} aria-label="Ruta">
          <option value="todas">Todas las rutas</option>
          {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          <option value="sin">Clientes sin ruta</option>
        </select>
        <button className={`chip ${cercania ? 'on' : ''}`} style={{ cursor: 'pointer' }} onClick={activarCercania}>
          {cercania ? 'Orden por cercanía ✓' : 'Ordenar por cercanía'}
        </button>
      </div>
      {sinGps && <p className="aviso-suave">No pude obtener tu ubicación. Permite el acceso a la ubicación en el navegador.</p>}
      <input className="buscar" type="search" placeholder="Buscar por cliente o folio" value={q} onChange={(e) => setQ(e.target.value)} />

      <div className="vistas" role="tablist">
        <button className={vista === 'lista' ? 'on' : ''} onClick={() => setVista('lista')}>Lista</button>
        <button className={vista === 'mapa' ? 'on' : ''} onClick={() => setVista('mapa')}>Mapa</button>
      </div>

      {tramos.length > 0 && (
        <div className="barra-ruta">
          {tramos.map((t) => (
            <a key={t.url} className="chip" target="_blank" rel="noreferrer" href={t.url}>
              {tramos.length > 1 ? `Abrir en Google Maps: paradas ${t.desde}–${t.hasta}` : 'Abrir ruta en Google Maps'}
            </a>
          ))}
        </div>
      )}
      {sinUbicacion > 0 && vista === 'mapa' && <p className="aviso-suave">{sinUbicacion} cliente(s) no tienen ubicación guardada y no aparecen en el mapa. Agrégala en Clientes → editar.</p>}
      {sinNada > 0 && <p className="aviso-suave">{sinNada} cliente(s) no tienen dirección ni ubicación, así que quedan fuera de la ruta de Google Maps.</p>}

      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando cobros…</Vacio>}
      {rows && !paradas.length && <Vacio>No hay cobros pendientes en esta ruta.</Vacio>}

      {vista === 'mapa' && paradas.length > 0 && <Suspense fallback={<Vacio>Cargando mapa…</Vacio>}><MapaRuta paradas={pines} yo={yo} /></Suspense>}

      {vista === 'lista' && (
        <ul className="tickets">
          {paradas.map((g, i) => (
            <li key={g.id}>
              <Link to={`/prestamos/${g.prestamos[0].id}`} className={`ticket ${g.atraso > 0 ? 'atrasado' : ''}`}>
                <div className="ticket-info">
                  <strong><span className="num-parada">{i + 1}</span>{g.cliente}{g.rutaNombre && ruta === 'todas' && <span className="pastilla">{g.rutaNombre}</span>}</strong>
                  <span>Desde {fechaCorta(g.desde)}{g.prestamos.length === 1 ? ` · Folio ${g.prestamos[0].folio}` : ` · ${g.prestamos.length} préstamos`}</span>
                  {(g.dir || g.colonia) && <span className="dir">{[g.dir, g.colonia].filter(Boolean).join(', ')}</span>}
                </div>
                <div className="ticket-monto">
                  <b>{money(g.total)}</b>
                  <span>{g.atraso > 0 ? `${g.atraso} día(s) de atraso` : 'Vence hoy'}</span>
                </div>
              </Link>
              {g.prestamos.length > 1 && (
                <div className="otros-folios">{g.prestamos.map((p) => <Link key={p.id} to={`/prestamos/${p.id}`} style={{ marginRight: 12 }}>Folio {p.folio} · {money(p.monto)}</Link>)}</div>
              )}
              <div className="acciones-mini">
                {g.tel && <a href={`tel:${g.tel}`}>Llamar</a>}
                {g.lat != null ? <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lng}`}>Ir al domicilio</a>
                  : g.dir ? <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([g.dir, g.colonia, g.municipio].filter(Boolean).join(', '))}`}>Ver en mapa</a> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
