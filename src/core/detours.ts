import { buildProfile } from './elevation';
import { pointAtDistance } from './geo';
import type { LatLon, TrackPoint } from './types';

export interface Climb {
  startD: number;
  endD: number;
  gain: number;
}

/**
 * Findet zusammenhängende Anstiege (Höhengewinn, kurze Gegenanstiege
 * ≤ `tolerance` Meter werden überbrückt) und sortiert sie nach Höhengewinn.
 */
export function findClimbs(points: TrackPoint[], minGain = 40, tolerance = 15): Climb[] {
  const p = buildProfile(points, 50, 200);
  const climbs: Climb[] = [];
  let lowIdx = 0;
  let highIdx = 0;
  for (let i = 1; i < p.ele.length; i++) {
    if (p.ele[i] > p.ele[highIdx]) highIdx = i;
    if (p.ele[i] < p.ele[lowIdx] && highIdx <= lowIdx) {
      lowIdx = i;
      highIdx = i;
    }
    // Anstieg endet, wenn es deutlich unter den bisherigen Gipfel geht
    if (p.ele[highIdx] - p.ele[i] > tolerance || i === p.ele.length - 1) {
      const gain = p.ele[highIdx] - p.ele[lowIdx];
      if (highIdx > lowIdx && gain >= minGain) climbs.push({ startD: p.d[lowIdx], endD: p.d[highIdx], gain });
      lowIdx = i;
      highIdx = i;
    }
  }
  return climbs.sort((a, b) => b.gain - a.gain);
}

/**
 * Schlägt Umgehungspunkte vor: links und rechts eines Anstiegs, senkrecht
 * zur Gesamtrichtung Start→Ziel, im Abstand `offsetM`.
 */
export function detourPoints(points: TrackPoint[], climb: Climb, offsetM: number): LatLon[] {
  const mid = pointAtDistance(points, (climb.startD + climb.endD) / 2);
  const a = points[0];
  const b = points[points.length - 1];
  const kLon = Math.cos((mid.lat * Math.PI) / 180);
  // Richtung in lokalen Metern
  const dx = (b.lon - a.lon) * kLon * 111195;
  const dy = (b.lat - a.lat) * 111195;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return [1, -1].map((side) => ({
    lat: mid.lat + (side * ny * offsetM) / 111195,
    lon: mid.lon + (side * nx * offsetM) / (111195 * kLon),
  }));
}
