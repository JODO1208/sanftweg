import { buildProfile } from './elevation';
import type { Rider, Sport, TrackPoint } from './types';

interface BikeModel {
  mass: number; // Fahrer + Rad + Gepäck, kg
  crr: number; // Rollwiderstand
  cda: number; // Luftwiderstandsfläche, m²
  vMax: number; // km/h, Bremsgrenze bergab
  assist?: { power: number; until: number }; // E-Bike-Unterstützung (W bis km/h)
}

export const BIKES: Record<Sport, BikeModel> = {
  touring: { mass: 95, crr: 0.007, cda: 0.55, vMax: 40 },
  road: { mass: 82, crr: 0.0045, cda: 0.32, vMax: 55 },
  gravel: { mass: 88, crr: 0.0065, cda: 0.42, vMax: 45 },
  ebike: { mass: 110, crr: 0.007, cda: 0.55, vMax: 40, assist: { power: 140, until: 25 } },
};

/** Dauerleistung am Pedal je Fitnessstufe (W). */
export const FITNESS_POWER = [0, 85, 115, 145, 185, 235];
export const FITNESS_LABEL = ['', 'Gemütlich', 'Locker', 'Normal', 'Sportlich', 'Sehr sportlich'];

const G = 9.81;
const RHO = 1.2;
const DRIVETRAIN = 0.96;
/** Pausen, Ampeln, Kreuzungen – Faustwert, damit Zeiten realistisch bleiben. */
const REAL_WORLD = 0.92;

/** Stationäre Geschwindigkeit (m/s) bei gegebener Leistung und Steigung (%). */
export function speedFor(power: number, gradePct: number, bike: BikeModel): number {
  const theta = Math.atan(gradePct / 100);
  const fGrav = bike.mass * G * Math.sin(theta);
  const fRoll = bike.mass * G * Math.cos(theta) * bike.crr;
  const vMax = bike.vMax / 3.6;
  const required = (v: number) => {
    let p = (fGrav + fRoll) * v + 0.5 * RHO * bike.cda * v ** 3;
    if (bike.assist && v * 3.6 < bike.assist.until) p -= bike.assist.power;
    return p / DRIVETRAIN;
  };
  // Bergab: Fahrer rollt, solange Hangabtrieb ausreicht – Obergrenze vMax
  if (required(vMax) <= power) return vMax;
  let lo = 0;
  let hi = vMax;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (required(mid) > power) hi = mid;
    else lo = mid;
  }
  // Schieben ist nie langsamer als ~4 km/h
  return Math.max(lo, 4 / 3.6);
}

export function estimateDuration(points: TrackPoint[], rider: Rider): number {
  const bike = BIKES[rider.sport];
  const power = FITNESS_POWER[Math.min(5, Math.max(1, Math.round(rider.fitness)))];
  const p = buildProfile(points, 50, 150);
  let t = 0;
  for (const g of p.grade) t += p.step / speedFor(power, g, bike);
  return t / REAL_WORLD;
}
