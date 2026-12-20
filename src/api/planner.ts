import { analyzeElevation } from '../core/elevation';
import { detourPoints, findClimbs } from '../core/detours';
import { refineUseHills } from '../core/optimize';
import { estimateDuration } from '../core/timeModel';
import type { Breakdown, LatLon, OptimizePrefs, RouteCandidate, Rider, TrackPoint } from '../core/types';
import { brouterRoute } from './brouter';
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
  extra: { wayTypes?: Breakdown; surfaces?: Breakdown; encodedShape?: string; useHills?: number } = {},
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

/** Wie viele der größten Anstiege links/rechts umgangen werden. */
const DETOUR_CLIMBS = 2;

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
  const detourCount = locations.length === 2 ? DETOUR_CLIMBS * 2 : 0;
  let total = VALHALLA_SWEEP.length + detourCount + bSweep.length;
  let done = 0;
  let failures = 0;
  let direct: RouteCandidate | null = null;

  const runValhalla = async (
    useHills: number,
    useRoads: number | undefined,
    label: string,
    locs: RouteLocation[] = locations,
  ): Promise<RouteCandidate | null> => {
    cb.onProgress(done, total, label);
    let result: RouteCandidate | null = null;
    try {
      const raw = await valhallaRoute(locs, { useHills, useRoads, sport: rider.sport }, signal);
      const c = makeCandidate('valhalla', label, raw.points, rider, prefs.steepThreshold, {
        encodedShape: raw.encodedShape,
        useHills: useRoads === undefined && locs === locations ? useHills : undefined,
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

  // Umgehungssuche: an den größten Anstiegen der direkten Route seitlich vorbei
  if (detourCount > 0) {
    const climbs = direct ? findClimbs(direct.points).slice(0, DETOUR_CLIMBS) : [];
    total -= detourCount - climbs.length * 2;
    const offset = Math.min(8000, Math.max(2500, (direct?.distance ?? 0) * 0.06));
    for (const [ci, climb] of climbs.entries()) {
      const [left, right] = detourPoints(direct!.points, climb, offset);
      for (const [side, via] of [
        ['links', left],
        ['rechts', right],
      ] as const) {
        await runValhalla(0.25, undefined, `Umgehung Anstieg ${ci + 1} (${Math.round(climb.gain)} Hm) ${side}`, [
          locations[0],
          { ...via, through: true },
          locations[1],
        ]);
      }
    }
  }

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
