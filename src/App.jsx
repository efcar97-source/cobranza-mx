import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { configurado } from './supabase.js';
import Layout from './Layout.jsx';
import Login from './pages/Login.jsx';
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
  return (
    <main className="aviso">
      <h1>{titulo}</h1>
      <p>{children}</p>
    </main>
  );
}

export default function App() {
  const { session, perfil, staff, admin, loading, salir } = useAuth();

  if (!configurado) {
    return <Aviso titulo="Falta conectar Supabase">Copia <code>.env.example</code> a <code>.env</code> y escribe la URL y la llave pública de tu proyecto.</Aviso>;
  }
  if (loading) return <Aviso titulo="Cargando…" />;
  if (!session) return <Login />;
  if (!perfil) {
    return (
      <Aviso titulo="Tu usuario no tiene perfil">
        Pide al administrador que te dé de alta en la empresa. <button className="link" onClick={salir}>Cerrar sesión</button>
      </Aviso>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/cobros" replace />} />
        <Route path="/cobros" element={<Cobros />} />
        <Route path="/clientes" element={<Clientes />} />
        <Route path="/prestamos/:id" element={<PrestamoDetalle />} />
        <Route path="/caja" element={<Caja />} />
        <Route path="/entregas" element={<Entregas />} />
        {staff && <Route path="/rutas" element={<Rutas />} />}
        {staff && <Route path="/cartera" element={<Cartera />} />}
        {perfil.rol !== 'lectura' && <Route path="/solicitudes/nueva" element={<NuevaSolicitud />} />}
        {perfil.rol !== 'lectura' && <Route path="/solicitudes" element={<Solicitudes />} />}
        {perfil.rol !== 'lectura' && <Route path="/solicitudes/:id" element={<SolicitudDetalle />} />}
        {admin && <Route path="/usuarios" element={<Usuarios />} />}
        {admin && <Route path="/planes" element={<Planes />} />}
        <Route path="*" element={<Navigate to="/cobros" replace />} />
      </Routes>
    </Layout>
  );
}
