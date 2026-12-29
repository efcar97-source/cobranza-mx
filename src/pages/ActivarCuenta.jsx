import { useState } from 'react';
import { supabase } from '../supabase.js';
import { useAuth } from '../auth.jsx';

export default function ActivarCuenta() {
  const { salir } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async (e) => {
    e.preventDefault(); setError('');
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
    if (password !== confirmar) return setError('Las contraseñas no coinciden.');
    setGuardando(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setGuardando(false);
    if (err) setError(err.message);
    else window.location.replace('/');
  };
  return (
    <main className="login">
      <form onSubmit={guardar}>
        <h1>Activa tu cuenta</h1>
        <p className="sub">Define una contraseña para ingresar a Cobranza.</p>
        <label className="campo"><span>Nueva contraseña</span><input type="password" minLength={8} autoComplete="new-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <label className="campo"><span>Confirma tu contraseña</span><input type="password" minLength={8} autoComplete="new-password" required value={confirmar} onChange={e => setConfirmar(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <button className="primario" disabled={guardando}>{guardando ? 'Guardando…' : 'Definir contraseña'}</button>
        <button type="button" className="link" onClick={salir}>Salir</button>
      </form>
    </main>
  );
}
