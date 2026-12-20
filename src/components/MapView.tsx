import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { buildProfile, gradeColor } from '../core/elevation';
import { nearestIndex, pointAtDistance } from '../core/geo';
import type { LatLon, RouteCandidate, Waypoint } from '../core/types';

interface Props {
  waypoints: Waypoint[];
  routes: RouteCandidate[];
  activeId: string | null;
  hoverD: number | null;
  onMapClick: (p: LatLon) => void;
  onWaypointMove: (id: string, p: LatLon) => void;
  onRemoveWaypoint: (id: string) => void;
  onHoverD: (d: number | null) => void;
  onSelectRoute: (id: string) => void;
  /** true, solange Varianten berechnet werden – danach wird einmal neu eingepasst. */
  computing: boolean;
}

const LAYERS = {
  'OSM Standard': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
  }),
  CyclOSM: L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', {
    maxZoom: 20,
    subdomains: 'abc',
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende · Stil <a href="https://www.cyclosm.org">CyclOSM</a>',
  }),
  OpenTopoMap: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17,
    subdomains: 'abc',
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende, SRTM · Stil © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
  }),
};

function pinIcon(kind: 'start' | 'via' | 'end', n?: number) {
  return L.divIcon({
    className: '',
    html: `<div class="pin pin-${kind}">${kind === 'via' ? String(n ?? '') : kind === 'start' ? 'A' : 'B'}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export function MapView(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const wpLayer = useRef<L.LayerGroup | null>(null);
  const hoverMarker = useRef<L.CircleMarker | null>(null);
  const fittedFor = useRef<string>('');
  const userMoved = useRef(false);
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, zoomSnap: 0.25, layers: [LAYERS['OSM Standard']] }).setView([48.83, 9.18], 10);
    L.control.zoom({ position: 'topright' }).addTo(m);
    L.control.layers(LAYERS, undefined, { position: 'topright' }).addTo(m);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(m);
    m.on('dragstart', () => (userMoved.current = true));
    el.current.addEventListener('wheel', () => (userMoved.current = true), { passive: true });
    m.on('click', (e: L.LeafletMouseEvent) => cb.current.onMapClick({ lat: e.latlng.lat, lon: e.latlng.lng }));
    routeLayer.current = L.layerGroup().addTo(m);
    wpLayer.current = L.layerGroup().addTo(m);
    hoverMarker.current = L.circleMarker([0, 0], {
      radius: 7,
      color: '#fff',
      weight: 3,
      fillColor: '#1d3b1a',
      fillOpacity: 1,
      interactive: false,
    });
    map.current = m;
    if (import.meta.env.DEV) (window as unknown as { __map: L.Map }).__map = m;
    // Größenänderungen des Containers (Fenster, Seitenleiste) an Leaflet melden
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Routen zeichnen: Alternativen grau, aktive Route nach Steigung eingefärbt
  useEffect(() => {
    const layer = routeLayer.current;
    const m = map.current;
    if (!layer || !m) return;
    layer.clearLayers();
    const active = props.routes.find((r) => r.id === props.activeId);
    for (const r of props.routes) {
      if (r.id === props.activeId) continue;
      const line = L.polyline(
        r.points.map((p) => [p.lat, p.lon] as L.LatLngTuple),
        { color: '#5f6b7a', weight: 4, opacity: 0.45, className: 'alt-line' },
      );
      line.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onSelectRoute(r.id);
      });
      line.bindTooltip(`${r.strategy}: ${(r.distance / 1000).toFixed(1)} km, ${Math.round(r.ascent)} Hm`, { sticky: true });
      layer.addLayer(line);
    }
    if (active) {
      const ll = active.points.map((p) => [p.lat, p.lon] as L.LatLngTuple);
      layer.addLayer(L.polyline(ll, { color: '#ffffff', weight: 9, opacity: 0.95, interactive: false }));
      // Nach Steigungsklasse in Teilstücke zerlegen (100-m-Profil)
      const prof = buildProfile(active.points, 100, 150);
      let segStart = 0;
      let segColor = gradeColor(prof.grade[0] ?? 0);
      const flush = (endIdx: number) => {
        const a = pointAtDistance(active.points, prof.d[segStart]);
        const b = pointAtDistance(active.points, prof.d[endIdx]);
        const inner = active.points.filter((p) => p.d > a.d && p.d < b.d);
        const pts = [a, ...inner, b].map((p) => [p.lat, p.lon] as L.LatLngTuple);
        layer.addLayer(L.polyline(pts, { color: segColor, weight: 5, opacity: 1, interactive: false }));
      };
      for (let i = 1; i < prof.grade.length; i++) {
        const c = gradeColor(prof.grade[i]);
        if (c !== segColor) {
          flush(i);
          segStart = i;
          segColor = c;
        }
      }
      flush(prof.d.length - 1);
      // Unsichtbare, breite Linie für Hover → Höhenprofil
      const hit = L.polyline(ll, { weight: 18, opacity: 0, className: 'hit-line' });
      hit.on('mousemove', (e: L.LeafletMouseEvent) => {
        const i = nearestIndex(active.points, { lat: e.latlng.lat, lon: e.latlng.lng });
        cb.current.onHoverD(active.points[i].d);
      });
      hit.on('mouseout', () => cb.current.onHoverD(null));
      layer.addLayer(hit);

      // Einpassen: beim ersten Ergebnis und nochmals nach Abschluss der Berechnung
      // (alle Varianten sichtbar), außer der Nutzer hat die Karte inzwischen bewegt.
      const key =
        props.waypoints.map((w) => (w.pos ? `${w.pos.lat},${w.pos.lon}` : '')).join('|') +
        (props.computing ? '' : '#fertig');
      if (fittedFor.current !== key) {
        const newPoints = !fittedFor.current.startsWith(key.replace('#fertig', ''));
        if (newPoints) userMoved.current = false;
        fittedFor.current = key;
        if (!userMoved.current) {
          m.invalidateSize();
          const bounds = L.latLngBounds(ll);
          if (!props.computing) for (const r of props.routes) for (const p of r.points) bounds.extend([p.lat, p.lon]);
          const h = m.getSize().y;
          const bottom = Math.round(Math.min(300, h * (h < 500 ? 0.3 : 0.42)));
          m.fitBounds(bounds, { paddingTopLeft: [30, 30], paddingBottomRight: [70, bottom], animate: false });
        }
      }
    }
  }, [props.routes, props.activeId, props.waypoints, props.computing]);

  // Wegpunkte
  useEffect(() => {
    const layer = wpLayer.current;
    if (!layer) return;
    layer.clearLayers();
    const n = props.waypoints.length;
    props.waypoints.forEach((w, i) => {
      if (!w.pos) return;
      const kind = i === 0 ? 'start' : i === n - 1 ? 'end' : 'via';
      const mk = L.marker([w.pos.lat, w.pos.lon], {
        draggable: true,
        icon: pinIcon(kind, i),
        title: w.label || kind,
        keyboard: true,
      });
      mk.on('dragend', () => {
        const p = mk.getLatLng();
        cb.current.onWaypointMove(w.id, { lat: p.lat, lon: p.lng });
      });
      mk.on('contextmenu', () => cb.current.onRemoveWaypoint(w.id));
      mk.bindTooltip(`${w.label || ''}${kind === 'via' ? ' · Rechtsklick entfernt' : ''}`, { direction: 'top', offset: [0, -14] });
      layer.addLayer(mk);
    });
    // Ohne Route: auf gesetzte Punkte zoomen
    const set = props.waypoints.filter((w) => w.pos);
    if (set.length === 1 && map.current && !props.activeId) map.current.setView([set[0].pos!.lat, set[0].pos!.lon], 13);
  }, [props.waypoints, props.activeId]);

  // Hover-Marker
  useEffect(() => {
    const m = map.current;
    const hm = hoverMarker.current;
    if (!m || !hm) return;
    const active = props.routes.find((r) => r.id === props.activeId);
    if (props.hoverD == null || !active) {
      hm.remove();
      return;
    }
    const p = pointAtDistance(active.points, props.hoverD);
    hm.setLatLng([p.lat, p.lon]);
    if (!m.hasLayer(hm)) hm.addTo(m);
  }, [props.hoverD, props.activeId, props.routes]);

  return <div ref={el} className="map" aria-label="Karte" />;
}
