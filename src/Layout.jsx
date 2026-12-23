import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { APP_NAME, leerCola, procesarCola } from './lib.js';
import { supabase } from './supabase.js';

function ColaBanner() {
  const [n, setN] = useState(leerCola().length);
  const [msg, setMsg] = useState('');

  const sincronizar = async () => {
    if (!leerCola().length) return;
    const r = await procesarCola();
    setN(r.pendientes);
    if (r.enviados) setMsg(`${r.enviados} pago(s) enviados`);
    if (r.rechazados.length) setMsg(`${r.rechazados.length} pago(s) fueron rechazados: ${r.rechazados[0].motivo}`);
  };

  useEffect(() => {
    const act = () => setN(leerCola().length);
    window.addEventListener('cola-pagos', act);
    window.addEventListener('online', sincronizar);
    sincronizar();
    return () => { window.removeEventListener('cola-pagos', act); window.removeEventListener('online', sincronizar); };
  }, []);

  if (!n && !msg) return null;
  return (
    <div className="banner" role="status">
      {n > 0 ? `${n} pago(s) guardados en este teléfono, pendientes de enviar.` : msg}
      {n > 0 && <button onClick={sincronizar}>Reintentar</button>}
      {n === 0 && msg && <button onClick={() => setMsg('')}>Cerrar</button>}
    </div>
  );
}

export default function Layout({ children }) {
  const { perfil, staff, admin, salir } = useAuth();
  const [pendientes, setPendientes] = useState(0);
  useEffect(() => {
    if (!admin) return;
    const cargar = () => supabase.from('solicitudes_prestamo').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente').then(({ count }) => setPendientes(count || 0));
    cargar();
    const t = setInterval(cargar, 60000);
    return () => clearInterval(t);
  }, [admin]);
  const items = [
    { to: '/cobros', t: 'Cobros' },
    { to: '/entregas', t: 'Entregas' },
    perfil.rol !== 'lectura' && { to: '/solicitudes', t: 'Solicitudes', n: pendientes },
    staff && { to: '/cartera', t: 'Cartera' },
    { to: '/clientes', t: 'Clientes' },
    staff && { to: '/rutas', t: 'Rutas' },
    admin && { to: '/planes', t: 'Planes' },
    admin && { to: '/usuarios', t: 'Usuarios' },
    { to: '/caja', t: 'Caja' }
  ].filter(Boolean);

  return (
    <div className="shell">
      <aside className="nav">
        <div className="marca">
          <strong>{APP_NAME}</strong>
          <span>{perfil.empresas?.nombre}</span>
        </div>
        <nav>
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? 'on' : '')}>{i.t}{i.n > 0 && <span className="insignia">{i.n}</span>}</NavLink>
          ))}
        </nav>
        <div className="yo">
          <span>{perfil.nombre}</span>
          <button className="link" onClick={salir}>Salir</button>
        </div>
      </aside>
      <main className="contenido">
        <ColaBanner />
        {children}
      </main>
    </div>
  );
}
