export interface LatLon {
  lat: number;
  lon: number;
}

/** Ein Punkt des Tracks mit Höhe (m) und kumulierter Distanz ab Start (m). */
export interface TrackPoint extends LatLon {
  ele: number;
  d: number;
}

export type Sport = 'touring' | 'road' | 'gravel' | 'ebike';
export type Engine = 'valhalla' | 'brouter';

export interface Waypoint {
  id: string;
  pos: LatLon | null;
  label: string;
}

/** Anteil (Meter) je Kategorie, z. B. { Radweg: 12000, Straße: 3000 }. */
export type Breakdown = Record<string, number>;

export interface RouteCandidate {
  id: string;
  engine: Engine;
  /** Lesbare Beschreibung der Strategie, mit der die Route erzeugt wurde. */
  strategy: string;
  points: TrackPoint[];
  distance: number; // m
  ascent: number; // m
  descent: number; // m
  maxGradient: number; // %
  /**
   * Höhenmeter auf Abschnitten steiler als die Steil-Schwelle, gewichtet mit
   * Steigung/Schwelle (12 % bei Schwelle 8 % → Faktor 1,5).
   */
  steepAscent: number; // m
  /** Strecke (m), die steiler als die Steil-Schwelle bergauf führt. */
  steepDistance: number;
  duration: number; // s, aus dem Leistungsmodell
  wayTypes?: Breakdown;
  surfaces?: Breakdown;
  /** Valhalla-Parameter use_hills (für die Bisektion auf ein Hm-Limit). */
  useHills?: number;
  /** Durchgangspunkte, über die diese Variante erzwungen wurde (Umgehungen/Korridore). */
  vias?: LatLon[];
  /** Valhalla-Shape für spätere Attribut-Abfragen. */
  encodedShape?: string;
}

export interface OptimizePrefs {
  /** 0 = kürzeste Route, 100 = möglichst flach. */
  balance: number;
  /** Harte Obergrenze für Höhenmeter (null = aus). */
  maxAscent: number | null;
  /** Maximaler Umweg gegenüber der kürzesten Variante in Prozent (null = aus). */
  maxDetourPct: number | null;
  /** Ab dieser Steigung (in %) gilt ein Abschnitt als steil. */
  steepThreshold: number;
  /** Steile Höhenmeter zusätzlich bestrafen. */
  avoidSteep: boolean;
}

export interface Rider {
  sport: Sport;
  /** 1 (gemütlich) … 5 (sehr sportlich) */
  fitness: number;
}
