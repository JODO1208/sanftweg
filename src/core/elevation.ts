import { pointAtDistance } from './geo';
import type { TrackPoint } from './types';

export interface ElevationStats {
  ascent: number;
  descent: number;
  maxGradient: number;
  steepAscent: number;
  steepDistance: number;
}

/** Gleichmäßig abgetastetes, geglättetes Höhenprofil. */
export interface Profile {
  step: number;
  d: number[];
  ele: number[];
  /** Steigung in % je Abschnitt i → i+1 (Länge = d.length - 1). */
  grade: number[];
}

/**
 * Tastet den Track in festen Schritten ab und glättet die Höhe mit einem
 * gleitenden Mittel. Rohdaten aus SRTM/DEM rauschen um einige Meter, was
 * ungeglättet Höhenmeter stark überschätzt.
 */
export function buildProfile(points: TrackPoint[], step = 25, smoothWindow = 150): Profile {
  if (points.length < 2) return { step, d: [0], ele: [points[0]?.ele ?? 0], grade: [] };
  const total = points[points.length - 1].d;
  const n = Math.max(2, Math.ceil(total / step) + 1);
  const realStep = total / (n - 1);
  const d: number[] = [];
  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    const di = i * realStep;
    d.push(di);
    raw.push(pointAtDistance(points, di).ele);
  }
  const half = Math.max(0, Math.round(smoothWindow / realStep / 2));
  const ele = movingAverage(raw, half);
  const grade: number[] = [];
  for (let i = 0; i < n - 1; i++) grade.push(realStep > 0 ? ((ele[i + 1] - ele[i]) / realStep) * 100 : 0);
  return { step: realStep, d, ele, grade };
}

export function movingAverage(values: number[], half: number): number[] {
  if (half <= 0) return values.slice();
  const prefix = [0];
  for (const v of values) prefix.push(prefix[prefix.length - 1] + v);
  return values.map((_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(values.length - 1, i + half);
    return (prefix[b + 1] - prefix[a]) / (b - a + 1);
  });
}

/**
 * Summiert Anstiege mit Hysterese: Erst wenn sich die Höhe um mehr als
 * `threshold` Meter vom letzten Umkehrpunkt entfernt, zählt die Bewegung.
 */
export function ascentDescent(ele: number[], threshold = 3): { ascent: number; descent: number } {
  if (ele.length === 0) return { ascent: 0, descent: 0 };
  let ascent = 0;
  let descent = 0;
  let ref = ele[0];
  for (const e of ele) {
    const diff = e - ref;
    if (diff >= threshold) {
      ascent += diff;
      ref = e;
    } else if (diff <= -threshold) {
      descent -= diff;
      ref = e;
    }
  }
  return { ascent, descent };
}

/**
 * Maximale Steigung über ein Fenster (Standard 100 m), damit einzelne
 * Messfehler keine 30-%-Rampen erzeugen.
 */
export function maxGradient(p: Profile, window = 100): number {
  const k = Math.max(1, Math.round(window / p.step));
  let best = 0;
  for (let i = 0; i + k < p.ele.length; i++) {
    const g = ((p.ele[i + k] - p.ele[i]) / (p.d[i + k] - p.d[i])) * 100;
    if (g > best) best = g;
  }
  return best;
}

export function analyzeElevation(points: TrackPoint[], steepThreshold = 8): ElevationStats {
  const p = buildProfile(points);
  const { ascent, descent } = ascentDescent(p.ele);
  let steepAscent = 0;
  let steepDistance = 0;
  // Steilheit über 100-m-Fenster bewerten, Abschnitt i gehört zum Fenster ab i
  const k = Math.max(1, Math.round(100 / p.step));
  for (let i = 0; i < p.grade.length; i++) {
    const j = Math.min(p.ele.length - 1, i + k);
    const i0 = Math.max(0, j - k);
    const windowGrade = ((p.ele[j] - p.ele[i0]) / Math.max(1, p.d[j] - p.d[i0])) * 100;
    if (windowGrade >= steepThreshold && p.grade[i] > 0) {
      // Je steiler, desto schwerer: bei doppelter Schwelle zählt ein Hm doppelt so viel
      steepAscent += (p.ele[i + 1] - p.ele[i]) * (windowGrade / steepThreshold);
      steepDistance += p.step;
    }
  }
  return { ascent, descent, maxGradient: maxGradient(p), steepAscent, steepDistance };
}

/** Steigungsklassen für Farben auf Karte und Profil. */
export const GRADE_CLASSES = [
  { max: 3, color: '#7cb342', label: '< 3 %' },
  { max: 6, color: '#fbc02d', label: '3–6 %' },
  { max: 10, color: '#fb8c00', label: '6–10 %' },
  { max: 15, color: '#e53935', label: '10–15 %' },
  { max: Infinity, color: '#8e0000', label: '> 15 %' },
] as const;

export function gradeColor(grade: number): string {
  const g = Math.max(0, grade);
  return (GRADE_CLASSES.find((c) => g < c.max) ?? GRADE_CLASSES[GRADE_CLASSES.length - 1]).color;
}
