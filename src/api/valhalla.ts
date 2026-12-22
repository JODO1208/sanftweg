import { attachSampledElevation, decodePolyline, encodePolyline, fillGaps } from '../core/geo';
import { addTo, surfaceFromValhalla, wayTypeFromValhalla } from '../core/wayTypes';
import type { Breakdown, LatLon, Sport, TrackPoint } from '../core/types';
import { VALHALLA_URL } from './config';
import { SerialQueue, ServiceError, fetchJson, withRetry } from './http';

const queue = new SerialQueue(350);
const ELEVATION_INTERVAL = 30;

export interface ValhallaOptions {
  useHills: number; // 0 = Berge meiden … 1 = egal
  useRoads?: number; // 0 = Straßen meiden … 1 = egal
  sport: Sport;
}

const BIKE_TYPE: Record<Sport, string> = { touring: 'Hybrid', road: 'Road', gravel: 'Cross', ebike: 'Hybrid' };
const SPEED: Record<Sport, number> = { touring: 18, road: 25, gravel: 20, ebike: 23 };

interface ValhallaLeg {
  shape: string;
  elevation?: (number | null)[];
}
interface ValhallaRoute {
  trip: { legs: ValhallaLeg[]; summary: { length: number; time: number } };
}

export interface RawRoute {
  points: TrackPoint[];
  encodedShape: string;
}

/** through = Durchgangspunkt ohne Etappenbruch (für Umgehungen). */
export type RouteLocation = LatLon & { through?: boolean };

export async function valhallaRoute(
  locations: RouteLocation[],
  opts: ValhallaOptions,
  signal?: AbortSignal,
): Promise<RawRoute> {
  const body = {
    locations: locations.map((l) =>
      l.through
        ? // Hilfspunkte nur an echten Straßen einrasten (keine Wald-/Feldweg-Sackgassen)
          { lat: l.lat, lon: l.lon, type: 'through', search_filter: { min_road_class: 'residential' } }
        : { lat: l.lat, lon: l.lon, type: 'break' },
    ),
    costing: 'bicycle',
    costing_options: {
      bicycle: {
        bicycle_type: BIKE_TYPE[opts.sport],
        cycling_speed: SPEED[opts.sport],
        use_hills: clamp01(opts.useHills),
        use_roads: clamp01(opts.useRoads ?? (opts.sport === 'road' ? 0.6 : 0.4)),
        avoid_bad_surfaces: opts.sport === 'road' ? 0.9 : opts.sport === 'gravel' ? 0.1 : 0.4,
      },
    },
    elevation_interval: ELEVATION_INTERVAL,
    units: 'kilometers',
    directions_type: 'none',
  };
  const res = await queue.run(
    () =>
      withRetry(
        () =>
          fetchJson<ValhallaRoute>(`${VALHALLA_URL}/route`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
          }),
        { signal },
      ),
    signal,
  );
  if (!res?.trip?.legs?.length) throw new ServiceError('Valhalla hat keine Route gefunden');
  // Mehrere Etappen (Zwischenziele) zu einem Track zusammenfügen
  const all: TrackPoint[] = [];
  const shapes: LatLon[] = [];
  for (const leg of res.trip.legs) {
    const shape = decodePolyline(leg.shape, 6);
    const pts = attachSampledElevation(shape, leg.elevation ?? [], ELEVATION_INTERVAL);
    const offset = all.length ? all[all.length - 1].d : 0;
    const start = all.length ? 1 : 0; // doppelten Etappen-Übergangspunkt weglassen
    for (let i = start; i < pts.length; i++) all.push({ ...pts[i], d: pts[i].d + offset });
    shapes.push(...shape.slice(start));
  }
  return { points: all, encodedShape: encodePolyline(shapes, 6) };
}

/** Wegtypen und Beläge entlang einer Route (eine zusätzliche Anfrage). */
export async function valhallaWayInfo(
  encodedShape: string,
  signal?: AbortSignal,
): Promise<{ wayTypes: Breakdown; surfaces: Breakdown }> {
  const body = {
    encoded_polyline: encodedShape,
    shape_match: 'edge_walk',
    costing: 'bicycle',
    filters: {
      attributes: ['edge.use', 'edge.road_class', 'edge.surface', 'edge.length', 'edge.cycle_lane'],
      action: 'include',
    },
  };
  const res = await queue.run(
    () =>
      withRetry(
        () =>
          fetchJson<{ edges?: { use?: string; road_class?: string; surface?: string; length?: number; cycle_lane?: string }[] }>(
            `${VALHALLA_URL}/trace_attributes`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal },
          ),
        { signal },
      ),
    signal,
  );
  const wayTypes: Breakdown = {};
  const surfaces: Breakdown = {};
  for (const e of res.edges ?? []) {
    const m = (e.length ?? 0) * 1000;
    addTo(wayTypes, wayTypeFromValhalla(e), m);
    addTo(surfaces, surfaceFromValhalla(e.surface), m);
  }
  return { wayTypes, surfaces };
}

function clamp01(x: number) {
  return Math.min(1, Math.max(0, x));
}

/**
 * Höhen eines fremden Tracks (z. B. BRouter) aus Valhallas Höhenmodell holen,
 * damit alle Varianten mit derselben Datenbasis verglichen werden.
 */
export async function valhallaHeights(points: TrackPoint[], signal?: AbortSignal): Promise<TrackPoint[]> {
  const body = { encoded_polyline: encodePolyline(points, 6), resample_distance: ELEVATION_INTERVAL, range: true };
  const res = await queue.run(
    () =>
      withRetry(
        () =>
          fetchJson<{ range_height?: [number, number | null][] }>(`${VALHALLA_URL}/height`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
          }),
        { signal },
      ),
    signal,
  );
  const rh = res.range_height ?? [];
  if (rh.length < 2) return points;
  const heights = fillGaps(rh.map((r) => r[1]));
  const dists = rh.map((r) => r[0]);
  const scale = points[points.length - 1].d / Math.max(1, dists[dists.length - 1]);
  let j = 0;
  return points.map((p) => {
    const target = p.d / scale;
    while (j < dists.length - 2 && dists[j + 1] < target) j++;
    const t = dists[j + 1] === dists[j] ? 0 : Math.min(1, Math.max(0, (target - dists[j]) / (dists[j + 1] - dists[j])));
    return { ...p, ele: heights[j] + (heights[j + 1] - heights[j]) * t };
  });
}
