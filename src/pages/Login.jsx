import { useState } from 'react';
import { supabase } from '../supabase.js';
import { APP_NAME } from '../lib.js';
import { Campo, MsgError } from '../components.jsx';

export default function Login() {
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [cargando, setCargando] = useState(false);

  const entrar = async (e) => {
    e.preventDefault();
    setCargando(true); setErr('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pass });
    if (error) setErr(error.message === 'Invalid login credentials' ? 'Correo o contraseña incorrectos.' : error.message);
    setCargando(false);
  };

  return (
    <main className="login">
      <form onSubmit={entrar}>
        <h1>{APP_NAME}</h1>
        <p>Entra con tu correo para ver tus cobros.</p>
        <Campo label="Correo"><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Campo>
        <Campo label="Contraseña"><input type="password" autoComplete="current-password" required value={pass} onChange={(e) => setPass(e.target.value)} /></Campo>
        <MsgError>{err}</MsgError>
        <button className="primario" disabled={cargando}>{cargando ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </main>
  );
}
