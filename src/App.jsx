import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { configurado } from './supabase.js';
import Layout from './Layout.jsx';
import Login from './pages/Login.jsx';
import ActivarCuenta from './pages/ActivarCuenta.jsx';
import Cobros from './pages/Cobros.jsx';
import Cartera from './pages/Cartera.jsx';
import Clientes from './pages/Clientes.jsx';
import NuevaSolicitud from './pages/NuevaSolicitud.jsx';
import Solicitudes from './pages/Solicitudes.jsx';
import SolicitudDetalle from './pages/SolicitudDetalle.jsx';
import Usuarios from './pages/Usuarios.jsx';
import Planes from './pages/Planes.jsx';
import PrestamoDetalle from './pages/PrestamoDetalle.jsx';
import Caja from './pages/Caja.jsx';
import Rutas from './pages/Rutas.jsx';
import Entregas from './pages/Entregas.jsx';

function Aviso({ titulo, children }) {
  return <main className="aviso"><h1>{titulo}</h1><p>{children}</p></main>;
}

export default function App() {
  const { session, perfil, puede, loading, salir } = useAuth();
  const location = useLocation();

  if (!configurado) return <Aviso titulo="Falta conectar Supabase">Copia <code>.env.example</code> a <code>.env</code> y escribe la URL y la llave pública de tu proyecto.</Aviso>;
  if (loading) return <Aviso titulo="Cargando…" />;
  if (!session) return location.pathname === '/activar-cuenta' ? <Aviso titulo="Invitación pendiente">Abre el enlace de invitación que recibiste por correo para activar tu cuenta.</Aviso> : <Login />;
  if (location.pathname === '/activar-cuenta') return <ActivarCuenta />;
  if (!perfil) return <Aviso titulo="Tu usuario no tiene perfil">Pide al administrador que te dé de alta en la empresa. <button className="link" onClick={salir}>Cerrar sesión</button></Aviso>;

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to={puede('cobros') ? '/cobros' : '/clientes'} replace />} />
        {puede('cobros') && <Route path="/cobros" element={<Cobros />} />}
        {puede('clientes') && <Route path="/clientes" element={<Clientes />} />}
        {puede('cobros') && <Route path="/prestamos/:id" element={<PrestamoDetalle />} />}
        {puede('caja') && <Route path="/caja" element={<Caja />} />}
        {puede('entregas') && <Route path="/entregas" element={<Entregas />} />}
        {puede('rutas') && <Route path="/rutas" element={<Rutas />} />}
        {puede('cartera') && <Route path="/cartera" element={<Cartera />} />}
        {puede('solicitudes') && <Route path="/solicitudes/nueva" element={<NuevaSolicitud />} />}
        {puede('solicitudes') && <Route path="/solicitudes" element={<Solicitudes />} />}
        {puede('solicitudes') && <Route path="/solicitudes/:id" element={<SolicitudDetalle />} />}
        {puede('usuarios') && <Route path="/usuarios" element={<Usuarios />} />}
        {puede('planes') && <Route path="/planes" element={<Planes />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
