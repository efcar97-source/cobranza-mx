import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';
import { mensajeError, parseCoords, posicionActual } from '../lib.js';
import { Campo, Modal, MsgError, Vacio } from '../components.jsx';

const BASE = { nombres: '', apellidos: '', telefono: '', direccion: '', colonia: '', municipio: '', codigo_postal: '', curp: '', negocio: '', ruta_id: '', orden_ruta: '', cobrador_id: '', lat: '', lng: '' };

const aForm = (c) => c ? {
  ...BASE, ...Object.fromEntries(Object.keys(BASE).map((k) => [k, c[k] == null ? '' : String(c[k])])),
  lat: c.latitud != null ? String(c.latitud) : '', lng: c.longitud != null ? String(c.longitud) : ''
} : BASE;

function FormCliente({ cliente, rutas, cobradores, onDone }) {
  const { perfil, staff } = useAuth();
  const [f, setF] = useState(() => ({ ...aForm(cliente), cobrador_id: cliente ? (cliente.cobrador_id || '') : (staff ? '' : perfil.id) }));
  const [err, setErr] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const rutasDisponibles = staff ? rutas : rutas.filter((r) => r.cobrador_id === perfil.id);
  const elegirRuta = (e) => {
    const r = rutas.find((x) => x.id === e.target.value);
    setF({ ...f, ruta_id: e.target.value, cobrador_id: staff && r?.cobrador_id ? r.cobrador_id : f.cobrador_id });
  };
  const usarMiUbicacion = async () => {
    setBuscando(true);
    const p = await posicionActual();
    setBuscando(false);
    if (p) setF({ ...f, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) }); else setErr('No pude obtener tu ubicación. Permite el acceso en el navegador.');
  };

  const guardar = async (e) => {
    e.preventDefault(); setErr('');
    const hayLat = f.lat.trim() !== '', hayLng = f.lng.trim() !== '';
    let pos = null;
    if (hayLat || hayLng) {
      const la = Number(f.lat), ln = Number(f.lng);
      if (!hayLat || !hayLng || Number.isNaN(la) || Number.isNaN(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) {
        return setErr('Escribe latitud y longitud válidas, por ejemplo 19.043210 y -98.198765.');
      }
      pos = { lat: la, lng: ln };
    }
    const t = (v) => (v.trim() === '' ? null : v.trim());
    const fila = {
      nombres: f.nombres.trim(), apellidos: f.apellidos.trim(), telefono: t(f.telefono), direccion: t(f.direccion), colonia: t(f.colonia),
      municipio: t(f.municipio), codigo_postal: t(f.codigo_postal), curp: t(f.curp)?.toUpperCase() ?? null, negocio: t(f.negocio),
      ruta_id: f.ruta_id || null, orden_ruta: f.orden_ruta === '' ? null : Number(f.orden_ruta),
      latitud: pos?.lat ?? null, longitud: pos?.lng ?? null
    };
    if (staff || !cliente) fila.cobrador_id = f.cobrador_id || null;
    setGuardando(true);
    const { error } = cliente ? await supabase.from('clientes').update(fila).eq('id', cliente.id) : await supabase.from('clientes').insert(fila);
    setGuardando(false);
    if (error) setErr(mensajeError(error)); else onDone();
  };

  return (
    <form onSubmit={guardar} className="form">
      <div className="fila2">
        <Campo label="Nombre(s)"><input required value={f.nombres} onChange={set('nombres')} /></Campo>
        <Campo label="Apellidos"><input value={f.apellidos} onChange={set('apellidos')} /></Campo>
      </div>
      <Campo label="Teléfono celular"><input type="tel" inputMode="tel" value={f.telefono} onChange={set('telefono')} /></Campo>

      <Campo label="Ruta de cobro">
        <select value={f.ruta_id} onChange={elegirRuta}>
          <option value="">Sin ruta</option>
          {rutasDisponibles.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
        </select>
      </Campo>
      {f.ruta_id && <Campo label="Número de visita en la ruta" ayuda="1 = primero. Déjalo vacío si el orden no importa."><input type="number" min="1" inputMode="numeric" value={f.orden_ruta} onChange={set('orden_ruta')} /></Campo>}

      <Campo label="Calle y número"><input value={f.direccion} onChange={set('direccion')} /></Campo>
      <div className="fila2">
        <Campo label="Colonia"><input value={f.colonia} onChange={set('colonia')} /></Campo>
        <Campo label="Municipio"><input value={f.municipio} onChange={set('municipio')} /></Campo>
      </div>
      <fieldset className="ubicacion">
        <legend>Ubicación del cliente (coordenadas)</legend>
        <div className="fila2">
          <Campo label="Latitud"><input inputMode="decimal" placeholder="19.043210" value={f.lat} onChange={set('lat')} /></Campo>
          <Campo label="Longitud"><input inputMode="decimal" placeholder="-98.198765" value={f.lng} onChange={set('lng')} /></Campo>
        </div>
        <Campo label="O pega las coordenadas de Google Maps" ayuda="En Google Maps toca el punto sin soltar y copia los números de arriba, como 19.043210, -98.198765.">
          <input placeholder="19.043210, -98.198765" value={f.pegar || ''} onChange={(e) => {
            const c = parseCoords(e.target.value);
            setF(c ? { ...f, pegar: '', lat: String(c.lat), lng: String(c.lng) } : { ...f, pegar: e.target.value });
          }} />
        </Campo>
        <div className="botones">
          <button type="button" className="atajo" onClick={usarMiUbicacion} disabled={buscando}>{buscando ? 'Buscando…' : 'Usar mi ubicación actual'}</button>
          {f.lat && f.lng && !Number.isNaN(Number(f.lat)) && <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lng}`}>Ver en mapa</a>}
        </div>
      </fieldset>

      <div className="fila2">
        <Campo label="Código postal"><input inputMode="numeric" maxLength={5} value={f.codigo_postal} onChange={set('codigo_postal')} /></Campo>
        <Campo label="CURP (opcional)"><input maxLength={18} value={f.curp} onChange={set('curp')} /></Campo>
      </div>
      <Campo label="Negocio u ocupación"><input value={f.negocio} onChange={set('negocio')} /></Campo>
      {staff && (
        <Campo label="Cobrador asignado" ayuda="Se llena solo con el cobrador de la ruta.">
          <select value={f.cobrador_id} onChange={set('cobrador_id')}>
            <option value="">Sin asignar</option>
            {cobradores.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </Campo>
      )}
      <MsgError>{err}</MsgError>
      <button className="primario" disabled={guardando}>{guardando ? 'Guardando…' : cliente ? 'Guardar cambios' : 'Guardar cliente'}</button>
    </form>
  );
}

export default function Clientes() {
  const { staff } = useAuth();
  const [rows, setRows] = useState(null);
  const [rutas, setRutas] = useState([]);
  const [cobradores, setCobradores] = useState([]);
  const [q, setQ] = useState('');
  const [filtroRuta, setFiltroRuta] = useState('todas');
  const [modal, setModal] = useState(null); // 'nuevo' | cliente
  const [err, setErr] = useState('');

  const cargar = () => supabase.from('clientes').select('*').eq('activo', true).order('nombres')
    .then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); });

  useEffect(() => {
    cargar();
    supabase.from('rutas').select('id,nombre,cobrador_id').eq('activa', true).order('nombre').then(({ data }) => setRutas(data || []));
    if (staff) supabase.from('perfiles').select('id,nombre').in('rol', ['cobrador', 'supervisor', 'admin', 'owner']).eq('activo', true).then(({ data }) => setCobradores(data || []));
  }, []);

  const nombreRuta = (id) => rutas.find((r) => r.id === id)?.nombre;
  const lista = useMemo(() => (rows || []).filter((c) =>
    (filtroRuta === 'todas' || (filtroRuta === 'sin' ? !c.ruta_id : c.ruta_id === filtroRuta)) &&
    `${c.nombres} ${c.apellidos} ${c.telefono || ''}`.toLowerCase().includes(q.toLowerCase())
  ).sort((a, b) => (a.orden_ruta ?? 9999) - (b.orden_ruta ?? 9999) || a.nombres.localeCompare(b.nombres)), [rows, q, filtroRuta]);

  return (
    <>
      <div className="titulo">
        <h1>Clientes</h1>
        <button className="primario chico" onClick={() => setModal('nuevo')}>Agregar cliente</button>
      </div>
      <div className="filtros">
        <input type="search" placeholder="Buscar por nombre o teléfono" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filtroRuta} onChange={(e) => setFiltroRuta(e.target.value)} aria-label="Filtrar por ruta">
          <option value="todas">Todas las rutas</option>
          {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          <option value="sin">Sin ruta</option>
        </select>
      </div>
      <MsgError>{err}</MsgError>
      {rows === null && !err && <Vacio>Cargando clientes…</Vacio>}
      {rows && !lista.length && <Vacio>No hay clientes con ese filtro.</Vacio>}
      <ul className="lista">
        {lista.map((c) => (
          <li key={c.id}>
            <div>
              <strong>{c.orden_ruta ? `${c.orden_ruta}. ` : ''}{c.nombres} {c.apellidos}{nombreRuta(c.ruta_id) && <span className="pastilla">{nombreRuta(c.ruta_id)}</span>}</strong>
              <span>{[c.direccion, c.colonia].filter(Boolean).join(', ') || 'Sin domicilio'}{c.latitud == null ? ' · sin ubicación en mapa' : ''}</span>
            </div>
            <button className="link" onClick={() => setModal(c)}>Editar</button>
          </li>
        ))}
      </ul>
      {modal && (
        <Modal titulo={modal === 'nuevo' ? 'Nuevo cliente' : 'Editar cliente'} onClose={() => setModal(null)}>
          <FormCliente cliente={modal === 'nuevo' ? null : modal} rutas={rutas} cobradores={cobradores} onDone={() => { setModal(null); cargar(); }} />
        </Modal>
      )}
    </>
  );
}
