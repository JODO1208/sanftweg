import { analyzeElevation } from '../core/elevation';
import { corridorPoints, detourPoints, findClimbs, orderAlongRoute, viaKey } from '../core/detours';
import { refineUseHills } from '../core/optimize';
import { estimateDuration } from '../core/timeModel';
import type { Breakdown, LatLon, OptimizePrefs, RouteCandidate, Rider, TrackPoint } from '../core/types';
import { brouterRoute } from './brouter';
import { encodePolyline, removeSpurs } from '../core/geo';
import { valhallaHeights, valhallaRoute, type RouteLocation } from './valhalla';

export interface PlanRequest {
  locations: LatLon[];
  rider: Rider;
  prefs: OptimizePrefs;
  useBRouter: boolean;
}

export interface PlanCallbacks {
  onCandidate: (r: RouteCandidate) => void;
  onProgress: (done: number, total: number, label: string) => void;
  onWarning: (msg: string) => void;
}

let seq = 0;

export function makeCandidate(
  engine: RouteCandidate['engine'],
  strategy: string,
  points: TrackPoint[],
  rider: Rider,
  steepThreshold: number,
  extra: { wayTypes?: Breakdown; surfaces?: Breakdown; encodedShape?: string; useHills?: number; vias?: LatLon[] } = {},
): RouteCandidate {
  const stats = analyzeElevation(points, steepThreshold);
  return {
    id: `${engine}-${++seq}`,
    engine,
    strategy,
    points,
    distance: points.length ? points[points.length - 1].d : 0,
    ...stats,
    duration: estimateDuration(points, rider),
    ...extra,
  };
}

/** use_hills-Stufen: von „Berge egal“ bis „Berge maximal meiden“. */
const VALHALLA_SWEEP: { useHills: number; useRoads?: number; label: string }[] = [
  { useHills: 1, label: 'Direkt (Berge egal)' },
  { useHills: 0.6, label: 'Leicht hügelscheu' },
  { useHills: 0.35, label: 'Hügelscheu' },
  { useHills: 0.15, label: 'Sehr hügelscheu' },
  { useHills: 0, label: 'Maximal flach' },
  { useHills: 0, useRoads: 0.9, label: 'Flach, auch über Landstraßen' },
  { useHills: 0.5, useRoads: 0.05, label: 'Ruhige Wege, mäßig hügelscheu' },
];

/** Wie viele der größten Anstiege links/rechts umgangen werden … */
const DETOUR_CLIMBS = 2;
/** … in welchen Abständen (Anteil der Routenlänge, begrenzt auf 2–15 km). */
const DETOUR_OFFSETS = [0.05, 0.1];
/** Seitliche Korridore (Anteil der Luftlinie), nur bei Start→Ziel ohne Zwischenziele. */
const CORRIDORS = [0.12, 0.25];

const offsetFor = (routeLen: number, f: number) => Math.min(15000, Math.max(2000, routeLen * f));

/**
 * Valhalla-Ergebnis einer Route mit Hilfspunkten bereinigen: Stichwege und
 * Schleifen, die nur durch den Hilfspunkt entstehen, werden entfernt.
 */
function cleanViaRoute(
  raw: { points: TrackPoint[]; encodedShape: string },
  userLocations: LatLon[],
  label: string,
): { points: TrackPoint[]; encodedShape: string; label: string } {
  const { points, removed } = removeSpurs(raw.points, userLocations);
  if (removed === 0) return { ...raw, label };
  return { points, encodedShape: encodePolyline(points, 6), label: `${label} (Stichweg entfernt)` };
}

/** Fügt Durchgangspunkte an der passenden Stelle zwischen die Nutzer-Wegpunkte ein. */
function withVias(route: TrackPoint[], locations: LatLon[], vias: LatLon[]): RouteLocation[] {
  return orderAlongRoute<RouteLocation>(
    route,
    locations.map((l) => ({ ...l })),
    vias.map((v) => ({ ...v, through: true })),
  );
}

/** BRouter: Kosten je Höhenmeter (plus Steilheits-Variante). */
function brouterSweep(steep: number) {
  return [
    { uphillcost: 0, uphillcutoff: 1.5, label: 'BRouter kürzeste' },
    { uphillcost: 60, uphillcutoff: 1.5, label: 'BRouter Hm-sparend' },
    { uphillcost: 200, uphillcutoff: 1.5, label: 'BRouter flach' },
    { uphillcost: 300, uphillcutoff: Math.max(2, steep - 2), label: `BRouter ohne Rampen > ${steep} %` },
  ];
}

/**
 * Erzeugt nacheinander Kandidaten mit unterschiedlicher Gewichtung der
 * Höhenmeter. Jeder Kandidat wird sofort gemeldet, damit die Karte live
 * aktualisiert werden kann.
 */
export async function planRoutes(req: PlanRequest, cb: PlanCallbacks, signal: AbortSignal): Promise<void> {
  const { locations, rider, prefs } = req;
  const bSweep = req.useBRouter ? brouterSweep(prefs.steepThreshold) : [];
  const detourCount = DETOUR_CLIMBS * DETOUR_OFFSETS.length * 2;
  const corridorCount = locations.length === 2 ? CORRIDORS.length * 2 : 0;
  let total = VALHALLA_SWEEP.length + detourCount + corridorCount + bSweep.length;
  let done = 0;
  let failures = 0;
  let direct: RouteCandidate | null = null;

  const runValhalla = async (
    useHills: number,
    useRoads: number | undefined,
    label: string,
    vias: LatLon[] = [],
    reference?: TrackPoint[],
  ): Promise<RouteCandidate | null> => {
    cb.onProgress(done, total, label);
    let result: RouteCandidate | null = null;
    try {
      const locs = vias.length && reference ? withVias(reference, locations, vias) : locations;
      const res = await valhallaRoute(locs, { useHills, useRoads, sport: rider.sport }, signal);
      const raw = vias.length ? cleanViaRoute(res, locations, label) : { ...res, label };
      const c = makeCandidate('valhalla', raw.label, raw.points, rider, prefs.steepThreshold, {
        encodedShape: raw.encodedShape,
        useHills: useRoads === undefined && vias.length === 0 ? useHills : undefined,
        vias: vias.length ? vias : undefined,
      });
      cb.onCandidate(c);
      result = c;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      failures++;
      if (failures === 1) cb.onWarning(`Valhalla: ${(e as Error).message}`);
    }
    done++;
    return result;
  };

  for (const s of VALHALLA_SWEEP) {
    const c = await runValhalla(s.useHills, s.useRoads, s.label);
    if (s.useHills === 1 && s.useRoads === undefined) direct = c;
  }

  // Umgehungssuche: an den größten Anstiegen der direkten Route in mehreren Abständen vorbei
  const climbs = direct ? findClimbs(direct.points).slice(0, DETOUR_CLIMBS) : [];
  total -= detourCount - climbs.length * DETOUR_OFFSETS.length * 2;
  for (const [ci, climb] of climbs.entries()) {
    for (const f of DETOUR_OFFSETS) {
      const off = offsetFor(direct!.distance, f);
      const [left, right] = detourPoints(direct!.points, climb, off);
      for (const [side, via] of [
        ['links', left],
        ['rechts', right],
      ] as const) {
        await runValhalla(
          0.25,
          undefined,
          `Umgehung Anstieg ${ci + 1} (${Math.round(climb.gain)} Hm) ${side}, ${Math.round(off / 1000)} km`,
          [via],
          direct!.points,
        );
      }
    }
  }

  // Korridore links/rechts der Luftlinie – findet ganz andere Täler
  if (corridorCount > 0 && direct) {
    for (const c of corridorPoints(locations[0], locations[1], CORRIDORS)) {
      await runValhalla(0.25, undefined, c.label, [c.via], direct.points);
    }
  } else total -= corridorCount;

  let bFail = 0;
  for (const s of bSweep) {
    cb.onProgress(done, total, s.label);
    try {
      const r = await brouterRoute(locations, { sport: rider.sport, ...s }, signal);
      // Gleiches Höhenmodell wie Valhalla → faire Vergleichbarkeit
      const pts = await valhallaHeights(r.points, signal).catch((e) => {
        if ((e as Error).name === 'AbortError') throw e;
        return r.points;
      });
      cb.onCandidate(
        makeCandidate('brouter', s.label, pts, rider, prefs.steepThreshold, {
          wayTypes: r.wayTypes,
          surfaces: r.surfaces,
        }),
      );
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      bFail++;
    }
    done++;
  }
  if (bFail > 0)
    cb.onWarning(
      `BRouter: ${bFail} von ${bSweep.length} Varianten nicht berechnet (öffentlicher Server ausgelastet). Valhalla-Ergebnisse sind vollständig.`,
    );
  cb.onProgress(total, total, 'Fertig');
}

/**
 * Hm-Limit gezielt treffen: Liegt das Limit zwischen zwei bekannten
 * Valhalla-Varianten, wird use_hills dazwischen halbiert (max. `rounds` Mal).
 */
export async function refineForBudget(
  req: Omit<PlanRequest, 'useBRouter'>,
  existing: RouteCandidate[],
  cb: Pick<PlanCallbacks, 'onCandidate' | 'onProgress'>,
  signal: AbortSignal,
  rounds = 2,
): Promise<void> {
  const samples = existing
    .filter((c) => c.useHills != null)
    .map((c) => ({ useHills: c.useHills!, ascent: c.ascent }));
  const tried = samples.map((s) => s.useHills);
  for (let i = 0; i < rounds; i++) {
    const next = refineUseHills(samples, req.prefs.maxAscent, tried);
    if (next == null) return;
    tried.push(next);
    const label = `Auf Hm-Limit abgestimmt (use_hills ${next.toFixed(2)})`;
    cb.onProgress(i, rounds, label);
    try {
      const raw = await valhallaRoute(req.locations, { useHills: next, sport: req.rider.sport }, signal);
      const c = makeCandidate('valhalla', label, raw.points, req.rider, req.prefs.steepThreshold, {
        encodedShape: raw.encodedShape,
        useHills: next,
      });
      samples.push({ useHills: next, ascent: c.ascent });
      cb.onCandidate(c);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      return;
    }
  }
}

/**
 * Lokale Verbesserung um die aktuell gewählte Route: Ihre größten
 * verbliebenen Anstiege werden in neuen Abständen umgangen; bisherige
 * Durchgangspunkte der Route bleiben erhalten (Umgehungen kombinieren sich).
 * Bereits probierte Punkte (`tried`) werden übersprungen.
 */
export async function refineAround(
  best: RouteCandidate,
  req: Omit<PlanRequest, 'useBRouter'>,
  tried: Set<string>,
  cb: Pick<PlanCallbacks, 'onCandidate' | 'onProgress'>,
  signal: AbortSignal,
  maxRequests = 4,
): Promise<number> {
  const climbs = findClimbs(best.points).slice(0, 3);
  const jobs: { via: LatLon; label: string }[] = [];
  // Erst alle Anstiege im kleinen Abstand, dann weiter draußen
  for (const f of [0.04, 0.08, 0.14]) {
    for (const climb of climbs) {
      const off = offsetFor(best.distance, f);
      const [left, right] = detourPoints(best.points, climb, off);
      for (const [side, via] of [
        ['links', left],
        ['rechts', right],
      ] as const) {
        const key = viaKey(via);
        if (tried.has(key)) continue;
        jobs.push({ via, label: `Verfeinert: ${Math.round(climb.gain)}-Hm-Anstieg ${side} umfahren (${Math.round(off / 1000)} km)` });
        tried.add(key);
      }
    }
  }
  const pick = jobs.slice(0, maxRequests);
  let n = 0;
  for (const job of pick) {
    cb.onProgress(n, pick.length, job.label);
    const vias = [...(best.vias ?? []), job.via];
    try {
      const locs = withVias(best.points, req.locations, vias);
      const raw = cleanViaRoute(
        await valhallaRoute(locs, { useHills: 0.25, sport: req.rider.sport }, signal),
        req.locations,
        job.label,
      );
      cb.onCandidate(
        makeCandidate('valhalla', raw.label, raw.points, req.rider, req.prefs.steepThreshold, {
          encodedShape: raw.encodedShape,
          vias,
        }),
      );
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
    }
    n++;
  }
  return n;
}
