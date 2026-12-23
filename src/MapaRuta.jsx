import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Mapa de la ruta: pines numerados en el orden de visita (rojo = con atraso)
export default function MapaRuta({ paradas, yo }) {
  const el = useRef(null);
  const mapa = useRef(null);
  const capa = useRef(null);

  useEffect(() => {
    const m = L.map(el.current).setView([19.4326, -99.1332], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
    capa.current = L.layerGroup().addTo(m);
    mapa.current = m;
    return () => m.remove();
  }, []);

  useEffect(() => {
    const g = capa.current; g.clearLayers();
    const puntos = [];
    paradas.forEach((p, i) => {
      if (p.lat == null) return;
      const ll = [p.lat, p.lng]; puntos.push(ll);
      const icon = L.divIcon({ className: 'pin', html: `<span class="${p.atraso > 0 ? 'rojo' : ''}">${i + 1}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
      const pop = document.createElement('div');
      const n = document.createElement('strong'); n.textContent = p.cliente;
      const t = document.createElement('div'); t.textContent = p.etiqueta || '';
      pop.append(n, t);
      if (p.href) { const a = document.createElement('a'); a.href = p.href; a.textContent = 'Abrir'; pop.append(a); }
      L.marker(ll, { icon }).bindPopup(pop).addTo(g);
    });
    if (puntos.length > 1) L.polyline(puntos, { color: '#16233B', weight: 3, opacity: 0.55, dashArray: '6 8' }).addTo(g);
    if (yo) { L.circleMarker([yo.lat, yo.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#E39A0B', fillOpacity: 1 }).bindPopup('Tú estás aquí').addTo(g); puntos.push([yo.lat, yo.lng]); }
    if (puntos.length) mapa.current.fitBounds(L.latLngBounds(puntos).pad(0.2), { maxZoom: 16 });
  }, [paradas, yo]);

  return <div ref={el} className="mapa" />;
}
