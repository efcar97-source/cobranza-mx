import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined);
  const [perfil, setPerfil] = useState(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session === undefined) return;
    if (!session) { setPerfil(null); return; }
    setPerfil(undefined);
    supabase.from('perfiles').select('*, empresas(nombre, razon_social, rfc, config)').eq('id', session.user.id).maybeSingle()
      .then(({ data }) => setPerfil(data ?? null));
  }, [session]);

  const staff = ['owner', 'admin', 'supervisor'].includes(perfil?.rol);
  const admin = ['owner', 'admin'].includes(perfil?.rol);
  const puede = (modulo) => {
    if (!perfil?.activo) return false;
    if (admin) return true;
    if (perfil.permisos && Object.prototype.hasOwnProperty.call(perfil.permisos, modulo)) return perfil.permisos[modulo] === true;
    // Compatibilidad temporal si la migración de permisos aún no se ha ejecutado.
    const defaults = {
      supervisor: ['cobros','entregas','solicitudes','cartera','clientes','rutas','caja'],
      cobrador: ['cobros','entregas','solicitudes','clientes','caja'],
      lectura: ['cobros','clientes']
    };
    return (defaults[perfil.rol] || []).includes(modulo);
  };
  const loading = session === undefined || (session && perfil === undefined);

  return (
    <Ctx.Provider value={{ session, perfil, staff, admin, puede, loading, salir: () => supabase.auth.signOut() }}>
      {children}
    </Ctx.Provider>
  );
}
