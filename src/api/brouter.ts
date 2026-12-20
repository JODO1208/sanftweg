import { cumulative } from '../core/geo';
import { addTo, parseTagString, surfaceFromOsm, wayTypeFromOsm } from '../core/wayTypes';
import type { Breakdown, LatLon, Sport, TrackPoint } from '../core/types';
import { BROUTER_URL } from './config';
import { SerialQueue, ServiceError, fetchJson, withRetry } from './http';

// brouter.de bricht parallele/zu dichte Anfragen ab („thread-priority-watchdog“)
const queue = new SerialQueue(1500);

const PROFILE: Record<Sport, string> = { touring: 'trekking', road: 'fastbike', gravel: 'trekking', ebike: 'trekking' };

export interface BRouterOptions {
  sport: Sport;
  /** Kosten je Höhenmeter oberhalb von uphillcutoff (BRouter-Profilvariable). */
  uphillcost: number;
  /** Steigungen darunter (in %) werden nicht bestraft. */
  uphillcutoff: number;
}

interface BRouterGeoJson {
  features: {
    properties: { messages?: string[][] };
    geometry: { coordinates: [number, number, number?][] };
  }[];
}

export async function brouterRoute(
  locations: LatLon[],
  opts: BRouterOptions,
  signal?: AbortSignal,
): Promise<{ points: TrackPoint[]; wayTypes: Breakdown; surfaces: Breakdown }> {
  const params = new URLSearchParams({
    lonlats: locations.map((l) => `${l.lon.toFixed(6)},${l.lat.toFixed(6)}`).join('|'),
    profile: PROFILE[opts.sport],
    alternativeidx: '0',
    format: 'geojson',
    'profile:consider_elevation': 'true',
    'profile:uphillcost': String(Math.round(opts.uphillcost)),
    'profile:uphillcutoff': String(opts.uphillcutoff),
    // Ab- und Aufstieg hängen bei fester Start/Ziel-Höhe zusammen; nur uphill steuern
    'profile:downhillcost': '0',
  });
  const res = await queue.run(
    () =>
      withRetry(() => fetchJson<BRouterGeoJson>(`${BROUTER_URL}?${params}`, { signal, timeoutMs: 90000 }), {
        attempts: 4,
        baseMs: 2500,
        signal,
      }),
    signal,
  );
  const f = res?.features?.[0];
  if (!f?.geometry?.coordinates?.length) throw new ServiceError('BRouter hat keine Route geliefert');
  const coords = f.geometry.coordinates;
  const ll = coords.map(([lon, lat]) => ({ lat, lon }));
  const d = cumulative(ll);
  let lastEle = coords.find((c) => c[2] != null)?.[2] ?? 0;
  const points: TrackPoint[] = coords.map(([lon, lat, ele], i) => {
    if (ele != null && Number.isFinite(ele)) lastEle = ele;
    return { lat, lon, ele: lastEle, d: d[i] };
  });

  const wayTypes: Breakdown = {};
  const surfaces: Breakdown = {};
  const msgs = f.properties.messages ?? [];
  const header = msgs[0] ?? [];
  const iDist = header.indexOf('Distance');
  const iTags = header.indexOf('WayTags');
  if (iDist >= 0 && iTags >= 0) {
    for (const row of msgs.slice(1)) {
      const tags = parseTagString(row[iTags] ?? '');
      const m = Number(row[iDist]) || 0;
      addTo(wayTypes, wayTypeFromOsm(tags), m);
      addTo(surfaces, surfaceFromOsm(tags), m);
    }
  }
  return { points, wayTypes, surfaces };
}
