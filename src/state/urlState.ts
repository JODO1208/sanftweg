import type { OptimizePrefs, Rider, Sport, Waypoint } from '../core/types';

/** Teilbarer Zustand im URL-Hash: #p=lat,lon,label;lat,lon,label&s=touring&f=3&b=50&h=600&u=15&st=8&as=1 */
export interface SharedState {
  waypoints: Waypoint[];
  rider: Rider;
  prefs: OptimizePrefs;
}

const SPORTS: Sport[] = ['touring', 'road', 'gravel', 'ebike'];

export function encodeState(s: SharedState): string {
  const p = s.waypoints
    .filter((w) => w.pos)
    .map((w) => `${w.pos!.lat.toFixed(5)},${w.pos!.lon.toFixed(5)},${encodeURIComponent(w.label.slice(0, 60))}`)
    .join(';');
  const q = new URLSearchParams();
  if (p) q.set('p', p);
  q.set('s', s.rider.sport);
  q.set('f', String(s.rider.fitness));
  q.set('b', String(Math.round(s.prefs.balance)));
  if (s.prefs.maxAscent != null) q.set('h', String(Math.round(s.prefs.maxAscent)));
  if (s.prefs.maxDetourPct != null) q.set('u', String(Math.round(s.prefs.maxDetourPct)));
  q.set('st', String(s.prefs.steepThreshold));
  q.set('as', s.prefs.avoidSteep ? '1' : '0');
  return q.toString();
}

const num = (v: string | null, min: number, max: number): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};

/** Defensives Parsen: alles aus der URL ist untrusted Input. */
export function decodeState(hash: string, fallback: SharedState): SharedState {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const waypoints: Waypoint[] = [];
  for (const part of (q.get('p') ?? '').split(';').slice(0, 10)) {
    const [la, lo, ...rest] = part.split(',');
    const lat = num(la, -90, 90);
    const lon = num(lo, -180, 180);
    if (lat == null || lon == null) continue;
    let label = '';
    try {
      label = decodeURIComponent(rest.join(',')).slice(0, 60);
    } catch {
      label = '';
    }
    waypoints.push({ id: `w${waypoints.length}-${Date.now()}`, pos: { lat, lon }, label });
  }
  while (waypoints.length < 2) waypoints.push({ id: `w${waypoints.length}-e`, pos: null, label: '' });
  const sport = q.get('s') as Sport;
  return {
    waypoints: q.get('p') ? waypoints : fallback.waypoints,
    rider: {
      sport: SPORTS.includes(sport) ? sport : fallback.rider.sport,
      fitness: num(q.get('f'), 1, 5) ?? fallback.rider.fitness,
    },
    prefs: {
      balance: num(q.get('b'), 0, 100) ?? fallback.prefs.balance,
      maxAscent: q.has('h') ? num(q.get('h'), 0, 20000) : fallback.prefs.maxAscent,
      maxDetourPct: q.has('u') ? num(q.get('u'), 0, 200) : fallback.prefs.maxDetourPct,
      steepThreshold: num(q.get('st'), 3, 25) ?? fallback.prefs.steepThreshold,
      avoidSteep: q.has('as') ? q.get('as') === '1' : fallback.prefs.avoidSteep,
    },
  };
}
