import { routeDeviation } from './geo';
import type { OptimizePrefs, RouteCandidate } from './types';

/**
 * Kernidee: Statt nur „Höhenmeter meiden: an/aus“ wird ein ganzes Feld an
 * Varianten berechnet (von „kürzeste“ bis „flachste“). Daraus bleiben nur
 * Pareto-optimale Routen übrig – also solche, zu denen es keine Variante gibt,
 * die gleichzeitig kürzer UND flacher ist. Aus dieser Front wählt eine
 * Kostenfunktion das persönliche Optimum:
 *
 *   Kosten = km + w · (Hm + Steil-Hm) / 100
 *
 * w = „Wie viele km Umweg ist es mir wert, 100 Hm zu sparen?“ (Schieberegler)
 * Steil-Hm = Hm auf Abschnitten über der Steil-Schwelle, gewichtet mit
 *            Steigung/Schwelle (nur wenn „Steile Rampen meiden“ aktiv ist).
 * Harte Grenzen (Hm-Budget, maximaler Umweg) filtern vorher.
 */

/**
 * Regler 0…100 → km Umweg pro 100 eingesparte Hm (0 … ~10, exponentiell).
 * Ganz rechts (100) heißt „flachste um jeden Preis“ → sehr hohes Gewicht.
 */
export function balanceToWeight(balance: number): number {
  if (balance >= 100) return 1e4;
  const b = Math.min(100, Math.max(0, balance)) / 100;
  return (Math.pow(41, b) - 1) / 4;
}

export function routeCost(r: RouteCandidate, prefs: OptimizePrefs): number {
  const w = balanceToWeight(prefs.balance);
  const effectiveHm = r.ascent + (prefs.avoidSteep ? r.steepAscent : 0);
  // Kleiner Zeit-Tiebreaker, damit bei w=0 nicht beliebig gewählt wird
  return r.distance / 1000 + (w * effectiveHm) / 100 + r.duration * 1e-6;
}

/** Entfernt Varianten, die praktisch dieselbe Strecke sind. */
export function dedupe(routes: RouteCandidate[], toleranceM = 60): RouteCandidate[] {
  const out: RouteCandidate[] = [];
  for (const r of routes) {
    const dup = out.find(
      (o) =>
        Math.abs(o.distance - r.distance) / Math.max(o.distance, 1) < 0.01 &&
        Math.abs(o.ascent - r.ascent) < Math.max(10, 0.03 * o.ascent) &&
        routeDeviation(r.points, o.points, 24) < toleranceM,
    );
    if (!dup) out.push(r);
  }
  return out;
}

/** Pareto-Front bzgl. Distanz und (ggf. gewichteter) Höhenmeter. */
export function paretoFront(routes: RouteCandidate[], prefs?: Pick<OptimizePrefs, 'avoidSteep'>): RouteCandidate[] {
  const hm = (r: RouteCandidate) => r.ascent + (prefs?.avoidSteep ? r.steepAscent : 0);
  return routes
    .filter(
      (r) =>
        !routes.some(
          (o) =>
            o !== r &&
            o.distance <= r.distance &&
            hm(o) <= hm(r) &&
            (o.distance < r.distance || hm(o) < hm(r)),
        ),
    )
    .sort((a, b) => a.distance - b.distance);
}

export interface Selection {
  best: RouteCandidate | null;
  front: RouteCandidate[];
  shortest: RouteCandidate | null;
  flattest: RouteCandidate | null;
  /** Grund, falls keine Variante alle harten Grenzen erfüllt. */
  warning: string | null;
}

export function selectRoute(routes: RouteCandidate[], prefs: OptimizePrefs): Selection {
  if (routes.length === 0) return { best: null, front: [], shortest: null, flattest: null, warning: null };
  const shortest = routes.reduce((a, b) => (b.distance < a.distance ? b : a));
  const flattest = routes.reduce((a, b) => (b.ascent < a.ascent ? b : a));
  const front = paretoFront(routes, prefs);

  const maxDist = prefs.maxDetourPct == null ? Infinity : shortest.distance * (1 + prefs.maxDetourPct / 100);
  const maxHm = prefs.maxAscent ?? Infinity;
  const feasible = front.filter((r) => r.distance <= maxDist + 1 && r.ascent <= maxHm);

  if (feasible.length > 0) {
    const best = feasible.reduce((a, b) => (routeCost(b, prefs) < routeCost(a, prefs) ? b : a));
    return { best, front, shortest, flattest, warning: null };
  }

  // Keine Variante erfüllt alle Grenzen → geringste relative Verletzung
  const violation = (r: RouteCandidate) =>
    Math.max(0, r.ascent - maxHm) / Math.max(maxHm, 1) +
    Math.max(0, r.distance - maxDist) / Math.max(maxDist, 1);
  const best = front.reduce((a, b) => (violation(b) < violation(a) ? b : a));
  const parts: string[] = [];
  if (best.ascent > maxHm) parts.push(`Hm-Limit (${Math.round(maxHm)} Hm)`);
  if (best.distance > maxDist) parts.push(`max. Umweg (+${prefs.maxDetourPct} %)`);
  return {
    best,
    front,
    shortest,
    flattest,
    warning: `Keine gefundene Variante erfüllt ${parts.join(' und ')}. Gezeigt wird die nächstbeste.`,
  };
}

/** Vergleichstext „+4,2 km (+3 %) · −310 Hm (−28 %)“ gegenüber der kürzesten Route. */
export function compareToShortest(r: RouteCandidate, shortest: RouteCandidate) {
  const dKm = (r.distance - shortest.distance) / 1000;
  const dHm = r.ascent - shortest.ascent;
  return {
    dKm,
    dKmPct: shortest.distance > 0 ? (100 * (r.distance - shortest.distance)) / shortest.distance : 0,
    dHm,
    dHmPct: shortest.ascent > 0 ? (100 * dHm) / shortest.ascent : 0,
  };
}

/**
 * Wählt für Valhalla nach einem ersten Durchlauf zusätzliche use_hills-Werte,
 * wenn das Hm-Budget zwischen zwei bekannten Varianten liegt (Bisektion).
 */
export function refineUseHills(
  samples: { useHills: number; ascent: number }[],
  maxAscent: number | null,
  tried: number[],
): number | null {
  if (maxAscent == null || samples.length < 2) return null;
  const sorted = [...samples].sort((a, b) => a.useHills - b.useHills);
  for (let i = 0; i < sorted.length - 1; i++) {
    const lo = sorted[i]; // eher flach
    const hi = sorted[i + 1]; // eher bergig
    if (lo.ascent <= maxAscent && hi.ascent > maxAscent) {
      const mid = Math.round(((lo.useHills + hi.useHills) / 2) * 1000) / 1000;
      if (hi.useHills - lo.useHills > 0.04 && !tried.some((t) => Math.abs(t - mid) < 0.01)) return mid;
    }
  }
  return null;
}

export interface BalanceSegment {
  from: number;
  to: number;
  route: RouteCandidate;
}

/** Für jede Reglerstellung 0…100: welche Route würde gewählt? */
export function balanceSegments(routes: RouteCandidate[], prefs: OptimizePrefs): BalanceSegment[] {
  const segs: BalanceSegment[] = [];
  for (let b = 0; b <= 100; b++) {
    const best = selectRoute(routes, { ...prefs, balance: b }).best;
    if (!best) continue;
    const last = segs[segs.length - 1];
    if (last && last.route.id === best.id) last.to = b;
    else segs.push({ from: b, to: b, route: best });
  }
  return segs;
}

