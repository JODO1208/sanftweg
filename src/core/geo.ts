import type { LatLon, TrackPoint } from './types';

const R = 6371008.8;
const rad = (x: number) => (x * Math.PI) / 180;

/** Großkreisdistanz in Metern. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Dekodiert ein Google-Polyline mit wählbarer Präzision (Valhalla: 6). */
export function decodePolyline(str: string, precision = 6): LatLon[] {
  const factor = 10 ** precision;
  const out: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < str.length) {
    for (let k = 0; k < 2; k++) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (index >= str.length) throw new Error('Ungültiges Polyline');
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += delta;
      else lon += delta;
    }
    out.push({ lat: lat / factor, lon: lon / factor });
  }
  return out;
}

export function encodePolyline(points: LatLon[], precision = 6): string {
  const factor = 10 ** precision;
  let out = '';
  let pLat = 0;
  let pLon = 0;
  const enc = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (x >= 0x20) {
      s += String.fromCharCode((0x20 | (x & 0x1f)) + 63);
      x >>= 5;
    }
    return s + String.fromCharCode(x + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * factor);
    const lon = Math.round(p.lon * factor);
    out += enc(lat - pLat) + enc(lon - pLon);
    pLat = lat;
    pLon = lon;
  }
  return out;
}

/** Kumulierte Distanzen entlang einer Linie. */
export function cumulative(points: LatLon[]): number[] {
  const d = [0];
  for (let i = 1; i < points.length; i++) d.push(d[i - 1] + haversine(points[i - 1], points[i]));
  return d;
}

/**
 * Valhalla liefert Höhenwerte in festem Abstand (interval) entlang der Shape.
 * Hier werden die Höhen auf die Shape-Punkte interpoliert.
 */
export function attachSampledElevation(
  shape: LatLon[],
  samples: (number | null)[],
  interval: number,
): TrackPoint[] {
  const d = cumulative(shape);
  // Lücken (null) linear füllen
  const filled = fillGaps(samples);
  return shape.map((p, i) => {
    const pos = d[i] / interval;
    const k = Math.min(Math.floor(pos), filled.length - 1);
    const t = pos - k;
    const a = filled[Math.max(0, k)] ?? 0;
    const b = filled[Math.min(k + 1, filled.length - 1)] ?? a;
    return { lat: p.lat, lon: p.lon, d: d[i], ele: a + (b - a) * Math.min(1, t) };
  });
}

export function fillGaps(values: (number | null)[]): number[] {
  const out: number[] = new Array(values.length);
  let last: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      if (last === null) for (let j = 0; j < i; j++) out[j] = v;
      else {
        // lineare Interpolation über die Lücke
        let gapStart = i - 1;
        while (gapStart >= 0 && (values[gapStart] == null || !Number.isFinite(values[gapStart]!))) gapStart--;
        for (let j = gapStart + 1; j < i; j++)
          out[j] = last + ((v - last) * (j - gapStart)) / (i - gapStart);
      }
      out[i] = v;
      last = v;
    }
  }
  if (last === null) return values.map(() => 0);
  for (let i = values.length - 1; i >= 0 && out[i] === undefined; i--) out[i] = last;
  return out;
}

/** Punkt bei Distanz d (m) entlang des Tracks (linear interpoliert). */
export function pointAtDistance(points: TrackPoint[], d: number): TrackPoint {
  if (points.length === 0) throw new Error('leerer Track');
  if (d <= 0) return points[0];
  const last = points[points.length - 1];
  if (d >= last.d) return last;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].d <= d) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const t = b.d === a.d ? 0 : (d - a.d) / (b.d - a.d);
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lon: a.lon + (b.lon - a.lon) * t,
    ele: a.ele + (b.ele - a.ele) * t,
    d,
  };
}

/** Index des Trackpunkts, der einer Position am nächsten liegt (grobe planare Näherung). */
export function nearestIndex(points: LatLon[], p: LatLon): number {
  const k = Math.cos(rad(p.lat));
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const dx = (points[i].lon - p.lon) * k;
    const dy = points[i].lat - p.lat;
    const dd = dx * dx + dy * dy;
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
  }
  return best;
}

/**
 * Mittlere Abweichung zweier Routen: Abtastpunkte von A, jeweils nächster Punkt auf B.
 * Damit werden praktisch identische Varianten erkannt.
 */
export function routeDeviation(a: TrackPoint[], b: TrackPoint[], samples = 40): number {
  if (a.length < 2 || b.length < 2) return Infinity;
  const total = a[a.length - 1].d;
  let sum = 0;
  for (let i = 0; i <= samples; i++) {
    const p = pointAtDistance(a, (total * i) / samples);
    sum += haversine(p, b[nearestIndex(b, p)]);
  }
  return sum / (samples + 1);
}

/**
 * Entfernt Stichwege und Schleifen: Kommt der Track nach mindestens
 * `minLoop` Metern wieder bis auf `maxGap` Meter an eine frühere Stelle
 * zurück, wird das Stück dazwischen herausgeschnitten. So etwas entsteht,
 * wenn ein Durchgangspunkt in einer Sackgasse einrastet. Abschnitte, die
 * einen geschützten Punkt (Nutzer-Zwischenziel) enthalten, bleiben erhalten.
 */
export function removeSpurs(
  points: TrackPoint[],
  protectedPts: LatLon[] = [],
  maxGap = 15,
  minLoop = 400,
): { points: TrackPoint[]; removed: number } {
  if (points.length < 3) return { points, removed: 0 };
  const cell = maxGap / 111195; // Rastergröße in Grad (Breite)
  const kLon = Math.cos(rad(points[0].lat));
  const key = (p: LatLon, dx = 0, dy = 0) =>
    `${Math.floor(p.lat / cell) + dy},${Math.floor((p.lon * kLon) / cell) + dx}`;
  const grid = new Map<string, number[]>(); // Zelle → Original-Indizes
  const posOf = new Int32Array(points.length).fill(-1); // Original-Index → Position im Ergebnis
  const out: number[] = []; // Original-Indizes des Ergebnisses
  let cut = false;

  const isProtected = (from: number) => {
    for (let q = from; q < out.length; q++) {
      const p = points[out[q]];
      if (protectedPts.some((w) => haversine(w, p) < 60)) return true;
    }
    return false;
  };

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    let hit = -1;
    for (let dy = -1; dy <= 1 && hit < 0; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(key(p, dx, dy)) ?? []) {
          const pos = posOf[j];
          if (pos < 0) continue;
          if (p.d - points[j].d >= minLoop && haversine(points[j], p) <= maxGap && (hit < 0 || pos < hit)) hit = pos;
        }
      }
    }
    if (hit >= 0 && !isProtected(hit + 1)) {
      cut = true;
      for (let q = hit + 1; q < out.length; q++) posOf[out[q]] = -1;
      out.length = hit + 1;
      continue; // p liegt (fast) auf points[out[hit]]
    }
    posOf[i] = out.length;
    out.push(i);
    const k = key(p);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  if (!cut) return { points, removed: 0 };
  // Distanzen neu aufbauen
  const res: TrackPoint[] = [];
  for (const idx of out) {
    const p = points[idx];
    const d = res.length ? res[res.length - 1].d + haversine(res[res.length - 1], p) : 0;
    res.push({ ...p, d });
  }
  const removed = points[points.length - 1].d - res[res.length - 1].d;
  return { points: res, removed };
}
