import { supabase } from './supabase.js';

export const APP_NAME = 'Cobranza';

const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const money = (n) => fmt.format(Number(n || 0));
export const round2 = (x) => Math.round((Number(x) + Number.EPSILON) * 100) / 100;

export const hoyMX = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
export const fechaCorta = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '';
export const fechaLarga = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
export const fechaHora = (t) => new Date(t).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Mismas reglas que fecha_n() en SQL (el mes se ajusta al último día si hace falta)
export function addPeriodo(base, per, n) {
  const [y, m, day] = base.split('-').map(Number);
  if (per === 'mensual') {
    const total = (m - 1) + n;
    const yy = y + Math.floor(total / 12), mm = ((total % 12) + 12) % 12;
    const ultimo = new Date(yy, mm + 1, 0).getDate();
    return ymd(new Date(yy, mm, Math.min(day, ultimo)));
  }
  const d = new Date(y, m - 1, day);
  d.setDate(d.getDate() + (per === 'diario' ? n : per === 'semanal' ? 7 * n : 15 * n));
  return ymd(d);
}

// Vista previa de la tabla de amortización (la oficial la genera el servidor)
export function calcPlan({ capital, tasa, per, n, tipo, primera }) {
  capital = Number(capital); n = Number(n); const t = Number(tasa) / 100;
  if (!(capital > 0) || !(n > 0) || !primera) return [];
  const out = []; let saldo = capital, intAcum = 0;
  const totalInt = round2(capital * t * n);
  const cuotaFr = t === 0 ? round2(capital / n) : round2(capital * t / (1 - Math.pow(1 + t, -n)));
  for (let i = 1; i <= n; i++) {
    let cap, int;
    if (tipo === 'simple_total') {
      cap = round2(capital / n); int = round2(totalInt / n);
      if (i === n) { cap = round2(saldo); int = round2(totalInt - intAcum); }
    } else {
      int = round2(saldo * t); cap = round2(cuotaFr - int);
      if (i === n) cap = round2(saldo);
    }
    out.push({ numero: i, fecha: addPeriodo(primera, per, i - 1), capital: cap, interes: int, total: round2(cap + int) });
    saldo = round2(saldo - cap); intAcum = round2(intAcum + int);
  }
  return out;
}

export const pendienteCuota = (c) =>
  round2(c.capital + c.interes + c.mora_acumulada - c.pagado_capital - c.pagado_interes - c.pagado_mora);

export function telWhatsApp(tel) {
  const d = String(tel || '').replace(/\D/g, '');
  if (d.length === 10) return '52' + d;
  return d || null;
}

const ERRORES = {
  clientes_curp_check: 'La CURP no es válida. Debe tener 18 caracteres en mayúsculas.',
  clientes_codigo_postal_check: 'El código postal debe tener 5 dígitos.',
  clientes_empresa_id_codigo_key: 'Ya existe un cliente con ese código.'
};
export function mensajeError(error) {
  if (!error) return '';
  const m = error.message || String(error);
  for (const k of Object.keys(ERRORES)) if (m.includes(k)) return ERRORES[k];
  return m;
}

// ---------- Cola de pagos sin conexión ----------
const KEY = 'pagos_pendientes_v1';
export const leerCola = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const guardarCola = (q) => { localStorage.setItem(KEY, JSON.stringify(q)); window.dispatchEvent(new Event('cola-pagos')); };

export const esErrorDeRed = (error) =>
  !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed/i.test(error?.message || '');

export async function enviarPago(p) {
  return supabase.rpc('registrar_pago', {
    p_prestamo: p.prestamo, p_monto: p.monto, p_metodo: p.metodo, p_referencia: p.referencia || null,
    p_fecha: p.fecha, p_lat: p.lat ?? null, p_lng: p.lng ?? null, p_idem: p.idem
  });
}
export function encolarPago(p) { guardarCola([...leerCola(), p]); }

export async function procesarCola() {
  const cola = leerCola(); const restantes = []; let enviados = 0; const rechazados = [];
  for (const p of cola) {
    const { error } = await enviarPago(p);
    if (!error) enviados++;
    else if (esErrorDeRed(error)) restantes.push(p);
    else rechazados.push({ pago: p, motivo: error.message });
  }
  guardarCola(restantes);
  return { enviados, rechazados, pendientes: restantes.length };
}

// ---------- Fechas y ubicación ----------
export function addDias(fecha, n) {
  const [y, m, d] = fecha.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

// Acepta "19.0414, -98.2063" (lo que copia Google Maps) o un enlace que lo contenga
export function parseCoords(txt) {
  const m = String(txt || '').match(/(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export function distKm(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Vecino más cercano desde el origen; las paradas sin coordenadas van al final
export function ordenarPorCercania(paradas, origen) {
  const con = paradas.filter((p) => p.lat != null), sin = paradas.filter((p) => p.lat == null);
  const out = []; let actual = origen;
  while (con.length) {
    let mejor = 0;
    for (let i = 1; i < con.length; i++) if (distKm(actual, con[i]) < distKm(actual, con[mejor])) mejor = i;
    const [p] = con.splice(mejor, 1); out.push(p); actual = p;
  }
  return [...out, ...sin];
}

const destino = (p) => p.lat != null ? `${p.lat},${p.lng}` : [p.dir, p.colonia, p.municipio].filter(Boolean).join(', ');

// Google Maps admite ~9 paradas intermedias por enlace: se parte la ruta en tramos de 10
export function tramosGoogleMaps(paradas, tamano = 10) {
  const utiles = paradas.filter((p) => destino(p));
  const tramos = [];
  for (let i = 0; i < utiles.length; i += tamano) {
    const grupo = utiles.slice(i, i + tamano);
    const q = new URLSearchParams({ api: '1', travelmode: 'driving', destination: destino(grupo[grupo.length - 1]) });
    if (grupo.length > 1) q.set('waypoints', grupo.slice(0, -1).map(destino).join('|'));
    if (i > 0) q.set('origin', destino(utiles[i - 1]));
    tramos.push({ desde: i + 1, hasta: i + grupo.length, url: `https://www.google.com/maps/dir/?${q}` });
  }
  return tramos;
}

export const posicionActual = () => new Promise((res) => {
  if (!navigator.geolocation) return res(null);
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { timeout: 8000, maximumAge: 60000 });
});

export const diasEntre = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

// ---------- Roles ----------
export const ROL_ETIQ = { owner: 'Dueño', admin: 'Administrador', supervisor: 'Colaborador', cobrador: 'Cobrador', lectura: 'Solo lectura' };

// ---------- Análisis del cliente: semáforo orientativo ----------
export function evaluarCliente(a, monto = 0) {
  const p = a.prestamos, c = a.cuotas, alertas = [];
  const num = (x) => Number(x || 0);
  if (!num(p.total)) {
    const alertasNuevo = ['No hay historial con ustedes: conviene un monto inicial bajo.'];
    if (num(a.gestiones_negativas) > 0) alertasNuevo.push(`Tiene ${a.gestiones_negativas} visita(s) de cobro sin éxito en los últimos 6 meses.`);
    return { nivel: 'nuevo', titulo: 'Cliente nuevo', alertas: alertasNuevo };
  }
  let nivel = 'verde';
  const sube = (n) => { const orden = ['verde', 'amarillo', 'rojo']; if (orden.indexOf(n) > orden.indexOf(nivel)) nivel = n; };
  const pctTarde = num(c.pagadas) ? num(c.tarde) / num(c.pagadas) : 0;

  if (num(p.castigados) > 0) { sube('rojo'); alertas.push(`Tiene ${p.castigados} préstamo(s) castigado(s).`); }
  if (num(c.atraso_actual) > 30) { sube('rojo'); alertas.push(`Hoy lleva ${c.atraso_actual} días de atraso en ${c.vencidas_hoy} cuota(s).`); }
  else if (num(c.vencidas_hoy) > 0) { sube('amarillo'); alertas.push(`Tiene ${c.vencidas_hoy} cuota(s) vencida(s) ahora (hasta ${c.atraso_actual} días de atraso).`); }
  if (num(c.max_tarde) > 30) { sube('rojo'); alertas.push(`Ha llegado a pagar con ${c.max_tarde} días de retraso.`); }
  if ((num(c.pagadas) >= 4 && pctTarde > 0.25) || (num(c.pagadas) >= 2 && pctTarde > 0.5)) { sube('amarillo'); alertas.push(`${Math.round(pctTarde * 100)}% de sus pagos fueron tardíos (promedio ${c.prom_tarde} días de retraso).`); }
  else if (num(c.tarde) > 0) alertas.push(`Pagó tarde ${c.tarde} de ${c.pagadas} cuotas (promedio ${c.prom_tarde} días de retraso).`);
  if (num(a.gestiones_negativas) >= 3) { sube('amarillo'); alertas.push(`${a.gestiones_negativas} visitas de cobro sin éxito en los últimos 6 meses.`); }
  if (monto > 0) {
    if (num(p.mayor) > 0 && monto > num(p.mayor) * 1.5) { sube('amarillo'); alertas.push(`El monto solicitado es mayor a 1.5 veces su préstamo más grande (${money(p.mayor)}).`); }
    if (num(p.saldo_actual) > 0) alertas.push(`Hoy debe ${money(p.saldo_actual)}; con esta solicitud su deuda sería ${money(num(p.saldo_actual) + monto)}.`);
  }
  if (!alertas.length) alertas.push('Sin atrasos ni pagos tardíos en su historial.');
  const titulos = { verde: 'Buen historial', amarillo: 'Revisar con cuidado', rojo: 'Riesgo alto' };
  return { nivel, titulo: titulos[nivel], alertas };
}

// ---------- Gestión de usuarios (Edge Function) ----------
export async function adminUsuarios(body) {
  const { data, error } = await supabase.functions.invoke('admin-usuarios', { body });
  if (error) {
    let msg = error.message;
    try {
      if (error.context?.status === 404) return { error: 'La función admin-usuarios todavía no está publicada en Supabase. Sigue los pasos del README.' };
      const j = await error.context.json();
      if (j?.error) msg = j.error;
    } catch { /* se queda el mensaje genérico */ }
    return { error: msg };
  }
  if (data?.error) return { error: data.error };
  return { data };
}

// ---------- Planes de crédito ----------
const DIAS_PERIODO = { diario: 1, semanal: 7, quincenal: 15, mensual: 30 };
export const duracionDias = (per, n) => DIAS_PERIODO[per] * Number(n);
export const cuotaPlan = (monto, totalPct, n) => round2(Number(monto) * (1 + Number(totalPct) / 100) / Number(n));
// Interés por pago con 8 decimales: así los centavos salen exactos (26 ÷ 21 = 1.23809524)
export const tasaPorPago = (totalPct, n) => Number((Number(totalPct) / Number(n)).toFixed(8));

// Tasa efectiva por periodo (TIR) de un plan con cuotas iguales
export function tirPeriodo(totalPct, n) {
  n = Number(n); const p = (1 + Number(totalPct) / 100) / n;
  if (!(p > 0) || n < 1) return 0;
  let lo = 1e-9, hi = 2;
  for (let i = 0; i < 100; i++) {
    const r = (lo + hi) / 2;
    const pv = p * (1 - Math.pow(1 + r, -n)) / r;
    if (pv > 1) lo = r; else hi = r;
  }
  return ((lo + hi) / 2) * 100;
}

export function nombrePlan(per, n, totalPct) {
  const pct = Number(totalPct) % 1 ? Number(totalPct).toFixed(2) : String(Number(totalPct));
  return per === 'diario' ? `${pct}% a ${n} días` : `${pct}% a ${n} pagos`;
}
