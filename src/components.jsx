import { useEffect } from 'react';

const ETIQ = { por_entregar: 'Por entregar', activo: 'Al corriente', vencido: 'Vencido', pagado: 'Pagado', castigado: 'Castigado', cancelado: 'Cancelado', refinanciado: 'Refinanciado',
  pendiente: 'Pendiente', parcial: 'Parcial', pagada: 'Pagada', vencida: 'Vencida' };
export const Estado = ({ v }) => <span className={`estado e-${v}`}>{ETIQ[v] || v}</span>;

export function Modal({ titulo, onClose, children }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="velo" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo}>
        <header><h2>{titulo}</h2><button className="link" onClick={onClose}>Cerrar</button></header>
        {children}
      </div>
    </div>
  );
}

export const Campo = ({ label, children, ayuda }) => (
  <label className="campo"><span>{label}</span>{children}{ayuda && <small>{ayuda}</small>}</label>
);

export const Vacio = ({ children }) => <p className="vacio">{children}</p>;
export const MsgError = ({ children }) => children ? <p className="error" role="alert">{children}</p> : null;
