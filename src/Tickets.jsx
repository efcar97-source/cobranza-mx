import { createPortal } from 'react-dom';
import { supabase } from './supabase.js';
import { fechaCorta, fechaHora, fechaLarga, money } from './lib.js';
import { Modal } from './components.jsx';

const METODOS = { efectivo: 'Efectivo', spei: 'Transferencia SPEI', transferencia: 'Transferencia', deposito: 'Depósito', tarjeta: 'Tarjeta', otro: 'Otro' };
const PERIODOS = { diario: 'diario', semanal: 'semanal', quincenal: 'quincenal', mensual: 'mensual' };

export const datosEmpresa = (perfil) => {
  const e = perfil?.empresas || {};
  return { nombre: e.nombre, razon_social: e.razon_social, rfc: e.rfc, tel: e.config?.telefono, pie: e.config?.ticket_pie, direccion: e.config?.direccion };
};

// Vista previa + impresión en papel térmico de 80 mm (ancho útil ≈ 72 mm)
export function VistaTicket({ titulo, onClose, children }) {
  return (
    <>
      <Modal titulo={titulo} onClose={onClose}>
        <div className="preview-ticket"><div className="t80">{children}</div></div>
        <button className="primario" style={{ width: '100%' }} onClick={() => window.print()}>Imprimir</button>
        <p className="nota">En el cuadro de impresión elige tu impresora térmica, papel de 80 mm y márgenes en «Ninguno».</p>
      </Modal>
      {createPortal(<div id="ticket-print"><div className="t80">{children}</div></div>, document.body)}
    </>
  );
}

const Fila = ({ a, b, fuerte }) => <div className={`fila ${fuerte ? 'fuerte' : ''}`}><span>{a}</span><span>{b}</span></div>;

function Cabecera({ e }) {
  return (
    <div className="centro">
      <div className="empresa">{e?.nombre}</div>
      {e?.razon_social && <div>{e.razon_social}</div>}
      {e?.rfc && <div>RFC: {e.rfc}</div>}
      {e?.direccion && <div>{e.direccion}</div>}
      {e?.tel && <div>Tel. {e.tel}</div>}
    </div>
  );
}

export function TicketPago({ r }) {
  return (
    <>
      <Cabecera e={r.empresa} />
      <hr />
      <div className="centro titulo-t">RECIBO DE PAGO</div>
      {r.provisional && <div className="centro sello">PROVISIONAL · pendiente de sincronizar</div>}
      {r.copia && <div className="centro sello">REIMPRESIÓN</div>}
      {r.id && <Fila a="Recibo" b={r.id} />}
      <Fila a="Fecha" b={fechaHora(r.fecha)} />
      <Fila a="Cliente" b={r.cliente} />
      <Fila a="Préstamo folio" b={r.folio} />
      <hr />
      <div className="centro">PAGO RECIBIDO</div>
      <div className="centro grande">{money(r.monto)}</div>
      <Fila a="Forma de pago" b={METODOS[r.metodo] || r.metodo} />
      {r.referencia && <Fila a="Referencia" b={r.referencia} />}
      {!r.provisional && (
        <>
          <hr />
          <div>Aplicado a:</div>
          {r.mora > 0 && <Fila a="  Mora" b={money(r.mora)} />}
          <Fila a="  Interés" b={money(r.interes)} />
          <Fila a="  Capital" b={money(r.capital)} />
          <hr />
          <Fila a={r.copia ? 'Saldo a hoy' : 'Saldo pendiente'} b={money(r.saldo)} fuerte />
          {r.proxima ? <Fila a={`Próximo pago ${fechaCorta(r.proxima.fecha)}`} b={money(r.proxima.monto)} /> : <div className="centro">PRÉSTAMO LIQUIDADO</div>}
        </>
      )}
      <hr />
      {r.cobrador && <div>Atendió: {r.cobrador}</div>}
      <div className="centro pie">{r.empresa?.pie || '¡Gracias por su pago!'}</div>
      <div className="centro pie">Conserve este recibo.</div>
    </>
  );
}

export function TicketEntrega({ r }) {
  return (
    <>
      <Cabecera e={r.empresa} />
      <hr />
      <div className="centro titulo-t">COMPROBANTE DE ENTREGA<br />DE PRÉSTAMO</div>
      {r.entregado && <div className="centro sello">ENTREGADO el {fechaLarga(r.fechaEntrega)}</div>}
      <Fila a="Folio" b={r.folio} />
      <Fila a="Fecha programada" b={fechaCorta(r.fechaProgramada)} />
      <hr />
      <div>Cliente: <b>{r.cliente}</b></div>
      {r.telefono && <div>Tel. {r.telefono}</div>}
      {r.direccion && <div>{r.direccion}</div>}
      <hr />
      <Fila a="Monto del préstamo" b={money(r.capital)} />
      {r.comision > 0 && <Fila a="Comisión por apertura" b={`-${money(r.comision)}`} />}
      <div className="centro">MONTO A ENTREGAR</div>
      <div className="centro grande">{money(r.entregar)}</div>
      <hr />
      <Fila a="Pagos" b={`${r.nCuotas} ${PERIODOS[r.periodicidad]}es`.replace('diarioes', 'diarios').replace('mensuales', 'mensuales')} />
      <Fila a="Monto de cada pago" b={money(r.montoCuota)} />
      <Fila a="Primer pago" b={fechaCorta(r.primerPago)} />
      <Fila a="Total a pagar" b={money(r.totalPagar)} fuerte />
      {r.mora > 0 && <div className="chico">Mora: {r.mora}% diario sobre el saldo vencido{r.gracia > 0 ? `, tras ${r.gracia} día(s) de gracia` : ''}.</div>}
      <hr />
      <div>Entrega: {r.asignado || '________________'}</div>
      {r.entregado && r.recibidoPor && <div>Recibió: {r.recibidoPor}</div>}
      <div className="firma">Firma de conformidad del cliente</div>
      <div className="firma">Firma de quien entrega</div>
      <div className="centro pie">Conserve este comprobante.</div>
    </>
  );
}

export function armarEntrega({ p, cuotas, d, cliente, asignadoNombre, empresa }) {
  const primera = cuotas[0];
  return {
    empresa, folio: p.folio, fechaProgramada: d?.fecha_programada || p.fecha_desembolso,
    cliente: `${cliente.nombres} ${cliente.apellidos}`.trim(), telefono: cliente.telefono, direccion: cliente.direccion,
    capital: Number(p.capital), comision: Number(p.comision_apertura), entregar: Number(d?.monto_entregar ?? p.capital - p.comision_apertura),
    nCuotas: p.num_cuotas, periodicidad: p.periodicidad, montoCuota: primera ? primera.capital + primera.interes : 0,
    primerPago: p.fecha_primera_cuota, totalPagar: Number(p.total_a_pagar), mora: Number(p.mora_pct_diaria), gracia: p.dias_gracia,
    asignado: asignadoNombre, entregado: d?.estado === 'entregado', fechaEntrega: d?.entregado_at ? d.entregado_at.slice(0, 10) : null,
    recibidoPor: d?.recibido_por
  };
}

// Arma los datos del recibo desde la base de datos (para el recibo definitivo y las reimpresiones)
export async function cargarRecibo(pagoId, empresa, copia = false) {
  const { data: pg, error } = await supabase.from('pagos')
    .select('*, prestamos(folio, saldo_total, clientes(nombres, apellidos))').eq('id', pagoId).single();
  if (error) throw error;
  const [ap, prox, cob] = await Promise.all([
    supabase.from('pago_aplicaciones').select('monto_mora, monto_interes, monto_capital').eq('pago_id', pagoId),
    supabase.from('cuotas').select('numero, fecha_vencimiento, capital, interes, mora_acumulada, pagado_capital, pagado_interes, pagado_mora')
      .eq('prestamo_id', pg.prestamo_id).neq('estado', 'pagada').order('numero').limit(1),
    pg.cobrador_id ? supabase.from('perfiles').select('nombre').eq('id', pg.cobrador_id).maybeSingle() : Promise.resolve({ data: null })
  ]);
  const suma = (k) => (ap.data || []).reduce((s, x) => s + Number(x[k]), 0);
  const c = prox.data?.[0];
  const cl = pg.prestamos.clientes;
  return {
    empresa, copia, id: pg.id.slice(0, 8).toUpperCase(), fecha: pg.fecha_pago, cliente: `${cl.nombres} ${cl.apellidos}`.trim(),
    folio: pg.prestamos.folio, monto: Number(pg.monto), metodo: pg.metodo, referencia: pg.referencia,
    mora: suma('monto_mora'), interes: suma('monto_interes'), capital: suma('monto_capital'),
    saldo: Number(pg.prestamos.saldo_total),
    proxima: c ? { fecha: c.fecha_vencimiento, monto: Math.round((c.capital + c.interes + c.mora_acumulada - c.pagado_capital - c.pagado_interes - c.pagado_mora) * 100) / 100 } : null,
    cobrador: cob.data?.nombre
  };
}
