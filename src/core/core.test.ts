import { describe, expect, it } from 'vitest';
import { corridorPoints, detourPoints, findClimbs, orderAlongRoute, viaKey } from './detours';
import { ascentDescent, analyzeElevation, buildProfile, movingAverage } from './elevation';
import { cumulative, decodePolyline, removeSpurs, encodePolyline, fillGaps, haversine, pointAtDistance } from './geo';
import { escapeXml, gpxFilename, toGpx } from './gpx';
import { balanceSegments, balanceToWeight, dedupe, paretoFront, refineUseHills, selectRoute } from './optimize';
import { BIKES, estimateDuration, speedFor } from './timeModel';
import { parseTagString, surfaceFromOsm, wayTypeFromOsm } from './wayTypes';
import { decodeState, encodeState } from '../state/urlState';
import type { OptimizePrefs, RouteCandidate, TrackPoint } from './types';

/** Gerader Track nach Norden mit Höhenfunktion f(d). */
function track(lengthM: number, f: (d: number) => number, step = 20, lonOffset = 0): TrackPoint[] {
  const pts: TrackPoint[] = [];
  const dLat = step / 111195;
  for (let i = 0; i * step <= lengthM; i++) {
    pts.push({ lat: 48.8 + i * dLat, lon: 9.17 + lonOffset, ele: f(i * step), d: i * step });
  }
  return pts;
}

function cand(id: string, distKm: number, ascent: number, extra: Partial<RouteCandidate> = {}): RouteCandidate {
  return {
    id,
    engine: 'valhalla',
    strategy: id,
    points: track(1000, () => 0, 100, Number(id.replace(/\D/g, '') || 0) * 0.01),
    distance: distKm * 1000,
    ascent,
    descent: ascent,
    maxGradient: 5,
    steepAscent: 0,
    steepDistance: 0,
    duration: distKm * 180,
    ...extra,
  };
}

const PREFS: OptimizePrefs = { balance: 50, maxAscent: null, maxDetourPct: null, steepThreshold: 8, avoidSteep: false };

describe('geo', () => {
  it('haversine: 1° Breite ≈ 111,2 km', () => {
    expect(haversine({ lat: 48, lon: 9 }, { lat: 49, lon: 9 })).toBeCloseTo(111195, -2);
  });

  it('Polyline-Kodierung ist umkehrbar (Präzision 6)', () => {
    const pts = [
      { lat: 48.830612, lon: 9.166734 },
      { lat: 48.831, lon: 9.17 },
      { lat: 49.298, lon: 10.413 },
    ];
    const back = decodePolyline(encodePolyline(pts, 6), 6);
    back.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(pts[i].lat, 6);
      expect(p.lon).toBeCloseTo(pts[i].lon, 6);
    });
  });

  it('fillGaps interpoliert Lücken linear und füllt Ränder', () => {
    expect(fillGaps([null, 10, null, 20, null])).toEqual([10, 10, 15, 20, 20]);
    expect(fillGaps([null, null])).toEqual([0, 0]);
  });

  it('pointAtDistance interpoliert Höhe', () => {
    const t = track(100, (d) => d, 50);
    expect(pointAtDistance(t, 25).ele).toBeCloseTo(25, 6);
    expect(cumulative(t)[2]).toBeCloseTo(100, 0);
  });
});

describe('Höhenmeter', () => {
  it('zählt einen sauberen Anstieg exakt', () => {
    const t = track(5000, (d) => 200 + d * 0.05); // 5 % über 5 km = 250 Hm
    const s = analyzeElevation(t);
    expect(s.ascent).toBeGreaterThan(235);
    expect(s.ascent).toBeLessThan(255);
    expect(s.descent).toBeLessThan(1);
    expect(s.maxGradient).toBeCloseTo(5, 0);
  });

  it('ignoriert Messrauschen (±2 m) dank Glättung und Hysterese', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 4;
    const t = track(20000, () => 300 + rnd(), 30);
    const naive = ascentDescent(t.map((p) => p.ele), 0).ascent;
    const s = analyzeElevation(t);
    expect(naive).toBeGreaterThan(200);
    expect(s.ascent).toBeLessThan(15);
  });

  it('erkennt steile Abschnitte über der Schwelle', () => {
    // 2 km flach, 1 km mit 12 %, 2 km flach
    const f = (d: number) => (d < 2000 ? 0 : d < 3000 ? (d - 2000) * 0.12 : 120);
    const s = analyzeElevation(track(5000, f), 8);
    expect(s.steepAscent).toBeGreaterThan(90);
    expect(s.steepDistance).toBeGreaterThan(700);
    expect(s.steepDistance).toBeLessThan(1200);
    expect(analyzeElevation(track(5000, f), 15).steepAscent).toBe(0);
  });

  it('movingAverage und Profil bleiben längentreu', () => {
    expect(movingAverage([0, 3, 6], 1)).toEqual([1.5, 3, 4.5]);
    const p = buildProfile(track(1000, () => 0), 25);
    expect(p.d[p.d.length - 1]).toBeCloseTo(1000, 0);
    expect(p.grade.length).toBe(p.d.length - 1);
  });
});

describe('Optimierung', () => {
  const routes = [
    cand('r1', 100, 1000), // kürzeste, bergig
    cand('r2', 104, 700),
    cand('r3', 110, 600),
    cand('r4', 130, 550), // flachste, weiter Umweg
    cand('r5', 112, 800), // dominiert von r2 und r3
  ];

  it('Pareto-Front entfernt dominierte Varianten', () => {
    expect(paretoFront(routes).map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('Regler ganz links = kürzeste, ganz rechts = flachste', () => {
    expect(selectRoute(routes, { ...PREFS, balance: 0 }).best?.id).toBe('r1');
    expect(selectRoute(routes, { ...PREFS, balance: 100 }).best?.id).toBe('r4');
  });

  it('Mittelstellung findet den Kompromiss statt eines Extrems', () => {
    // w ≈ 1,35 km/100 Hm: r2 = 104 + 9,45 = 113,45 < r1 = 113,5 < r3 = 118,1
    expect(balanceToWeight(50)).toBeCloseTo(1.35, 1);
    expect(selectRoute(routes, PREFS).best?.id).toBe('r2');
  });

  it('Hm-Limit wählt die kürzeste Variante unterhalb des Limits', () => {
    const s = selectRoute(routes, { ...PREFS, balance: 0, maxAscent: 650 });
    expect(s.best?.id).toBe('r3');
    expect(s.warning).toBeNull();
  });

  it('Umweg-Grenze schließt weite Varianten aus', () => {
    expect(selectRoute(routes, { ...PREFS, balance: 100, maxDetourPct: 12 }).best?.id).toBe('r3');
  });

  it('unerfüllbare Grenzen → nächstbeste Variante mit Warnung', () => {
    const s = selectRoute(routes, { ...PREFS, maxAscent: 100, maxDetourPct: 5 });
    expect(s.best).not.toBeNull();
    expect(s.warning).toMatch(/Hm-Limit/);
  });

  it('steile Höhenmeter können doppelt zählen', () => {
    const a = cand('a1', 100, 500, { steepAscent: 400 });
    const b = cand('b2', 103, 520, { steepAscent: 0 });
    expect(selectRoute([a, b], { ...PREFS, avoidSteep: false }).best?.id).toBe('a1');
    expect(selectRoute([a, b], { ...PREFS, avoidSteep: true }).best?.id).toBe('b2');
  });

  it('dedupe entfernt geometrisch identische Varianten', () => {
    const a = cand('x1', 100, 500);
    const b = { ...cand('x1', 100.2, 505), id: 'x2' };
    expect(dedupe([a, b]).length).toBe(1);
    expect(dedupe([a, cand('y9', 100, 500)]).length).toBe(2); // andere Geometrie
  });

  it('Bisektion schlägt use_hills zwischen den Budget-Nachbarn vor', () => {
    const samples = [
      { useHills: 0, ascent: 500 },
      { useHills: 0.5, ascent: 800 },
      { useHills: 1, ascent: 1000 },
    ];
    expect(refineUseHills(samples, 650, [0, 0.5, 1])).toBe(0.25);
    expect(refineUseHills(samples, null, [])).toBeNull();
    expect(refineUseHills(samples, 300, [])).toBeNull();
  });
});

describe('Zeitmodell', () => {
  it('liefert plausible Geschwindigkeiten', () => {
    const v = (g: number) => speedFor(145, g, BIKES.touring) * 3.6;
    expect(v(0)).toBeGreaterThan(20);
    expect(v(0)).toBeLessThan(27);
    expect(v(6)).toBeLessThan(11);
    expect(v(-6)).toBeLessThanOrEqual(40);
    expect(speedFor(145, 0, BIKES.road)).toBeGreaterThan(speedFor(145, 0, BIKES.touring));
  });

  it('Berge kosten Zeit, E-Bike hilft am Berg', () => {
    const flat = track(10000, () => 0, 50);
    const hill = track(10000, (d) => (d < 5000 ? d * 0.06 : 300 - (d - 5000) * 0.06), 50);
    const r = { sport: 'touring' as const, fitness: 3 };
    expect(estimateDuration(hill, r)).toBeGreaterThan(estimateDuration(flat, r) * 1.2);
    expect(estimateDuration(hill, { ...r, sport: 'ebike' })).toBeLessThan(estimateDuration(hill, r));
  });
});

describe('GPX', () => {
  const route = cand('g1', 1, 0, { points: track(100, (d) => 250 + d / 10, 50) });
  const xml = toGpx(route, {
    name: 'Zuffenhausen → Leutershausen <Test>',
    waypoints: [
      { id: 'a', pos: { lat: 48.83, lon: 9.17 }, label: 'Zuffenhausen' },
      { id: 'b', pos: { lat: 49.3, lon: 10.41 }, label: 'Leutershausen & Co' },
    ],
    includeRoute: true,
    creatorVersion: '0.1.0',
    now: new Date('2026-12-20T10:00:00Z'),
  });

  it('ist gültiges GPX 1.1 mit Höhen, Wegpunkten und Route', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<gpx version="1.1" creator="Sanftweg 0.1.0"');
    expect((xml.match(/<trkpt /g) ?? []).length).toBe(3);
    expect(xml).toContain('<ele>255.0</ele>');
    expect((xml.match(/<wpt /g) ?? []).length).toBe(2);
    expect(xml).toContain('<rtept');
    expect(xml).toContain('<time>2026-12-20T10:00:00.000Z</time>');
  });

  it('escaped Sonderzeichen', () => {
    expect(xml).toContain('&lt;Test&gt;');
    expect(xml).toContain('Leutershausen &amp; Co');
    expect(escapeXml(`"'`)).toBe('&quot;&apos;');
  });

  it('erzeugt sichere Dateinamen', () => {
    expect(gpxFilename('Zuffenhausen, Stuttgart', 'Leutershausen (Mittelfr.)')).toBe(
      'sanftweg_zuffenhausen-leutershausen-mittelfr.gpx',
    );
    expect(gpxFilename('../../etc', 'Ötisheim')).toBe('sanftweg_etc-oetisheim.gpx');
  });
});

describe('Wegtypen', () => {
  it('ordnet OSM-Tags zu', () => {
    const t = parseTagString('reversedirection=yes highway=tertiary surface=asphalt cycleway:both=no');
    expect(t.highway).toBe('tertiary');
    expect(wayTypeFromOsm({ highway: 'cycleway' })).toBe('Radweg');
    expect(wayTypeFromOsm({ highway: 'track' })).toBe('Wirtschaftsweg');
    expect(surfaceFromOsm({ surface: 'fine_gravel' })).toBe('Schotter');
    expect(surfaceFromOsm({ highway: 'track', tracktype: 'grade1' })).toBe('Asphalt');
  });
});

describe('URL-Zustand', () => {
  const fallback = {
    waypoints: [
      { id: 'a', pos: null, label: '' },
      { id: 'b', pos: null, label: '' },
    ],
    rider: { sport: 'touring' as const, fitness: 3 },
    prefs: PREFS,
  };

  it('Hin- und Rückweg', () => {
    const s = {
      waypoints: [
        { id: 'a', pos: { lat: 48.83, lon: 9.17 }, label: 'Zuffenhausen, Stuttgart' },
        { id: 'b', pos: { lat: 49.3, lon: 10.41 }, label: 'Leutershausen' },
      ],
      rider: { sport: 'road' as const, fitness: 4 },
      prefs: { ...PREFS, maxAscent: 600, balance: 70 },
    };
    const back = decodeState('#' + encodeState(s), fallback);
    expect(back.waypoints.map((w) => w.label)).toEqual(['Zuffenhausen, Stuttgart', 'Leutershausen']);
    expect(back.rider).toEqual(s.rider);
    expect(back.prefs.maxAscent).toBe(600);
    expect(back.prefs.balance).toBe(70);
  });

  it('verwirft ungültige Eingaben', () => {
    const back = decodeState('#p=999,abc,x;48,9,%E0%A4%A&s=rocket&f=99&b=-5', fallback);
    expect(back.waypoints[0].pos).toEqual({ lat: 48, lon: 9 });
    expect(back.waypoints[0].label).toBe('');
    expect(back.waypoints.length).toBe(2);
    expect(back.rider.sport).toBe('touring');
    expect(back.rider.fitness).toBe(5);
    expect(back.prefs.balance).toBe(0);
  });
});

describe('Umgehungssuche', () => {
  // 3 km flach, 2 km mit 6 % (120 Hm), 1 km flach, 1 km mit 4 % (40 Hm), Rest flach
  const f = (d: number) =>
    d < 3000 ? 0 : d < 5000 ? (d - 3000) * 0.06 : d < 6000 ? 120 : d < 7000 ? 120 + (d - 6000) * 0.04 : 160;
  const t = track(9000, f, 20);

  it('findet Anstiege und sortiert nach Höhengewinn', () => {
    const climbs = findClimbs(t, 30, 15);
    expect(climbs.length).toBeGreaterThanOrEqual(1);
    expect(climbs[0].gain).toBeGreaterThan(100);
    expect(climbs[0].startD).toBeLessThan(3600);
  });

  it('setzt Umgehungspunkte senkrecht zur Fahrtrichtung', () => {
    const [left, right] = detourPoints(t, { startD: 3000, endD: 5000, gain: 120 }, 4000);
    const mid = pointAtDistance(t, 4000);
    // Fahrtrichtung Nord → Punkte liegen west-/östlich, gleiche Breite
    expect(left.lat).toBeCloseTo(mid.lat, 4);
    expect(left.lon).toBeLessThan(mid.lon);
    expect(right.lon).toBeGreaterThan(mid.lon);
    expect(haversine(left, mid)).toBeCloseTo(4000, -1);
  });
});

describe('Regler-Abschnitte', () => {
  it('zeigt, wo der Regler die Route wechselt', () => {
    const routes = [cand('r1', 100, 1000), cand('r2', 104, 700), cand('r3', 110, 600), cand('r4', 130, 550)];
    const segs = balanceSegments(routes, PREFS);
    expect(segs[0].route.id).toBe('r1');
    expect(segs[0].from).toBe(0);
    expect(segs[segs.length - 1].route.id).toBe('r4');
    expect(segs[segs.length - 1].to).toBe(100);
    expect(segs.length).toBeGreaterThanOrEqual(3);
    // lückenlos
    segs.slice(1).forEach((s, i) => expect(s.from).toBe(segs[i].to + 1));
  });
});

describe('Korridore und Durchgangspunkte', () => {
  const t = track(10000, () => 0, 50);

  it('Korridorpunkte liegen beidseits der Luftlinie', () => {
    const c = corridorPoints(t[0], t[t.length - 1], [0.2]);
    expect(c).toHaveLength(2);
    expect(haversine(c[0].via, c[1].via)).toBeCloseTo(4000, -2);
    expect(c[0].label).toMatch(/links/);
  });

  it('ordnet Durchgangspunkte entlang der Route ein, Start/Ziel bleiben fest', () => {
    const a = t[0];
    const z = t[t.length - 1];
    const late = { lat: t[150].lat, lon: 9.2 };
    const early = { lat: t[20].lat, lon: 9.15 };
    const out = orderAlongRoute(t, [a, z], [late, early]);
    expect(out).toEqual([a, early, late, z]);
  });

  it('viaKey fasst nahe Punkte zusammen', () => {
    expect(viaKey({ lat: 48.8001, lon: 9.1701 })).toBe(viaKey({ lat: 48.8003, lon: 9.1703 }));
    expect(viaKey({ lat: 48.8, lon: 9.17 })).not.toBe(viaKey({ lat: 48.82, lon: 9.17 }));
  });
});

describe('Stichwege', () => {
  /** Baut einen Track aus Wegpunkten (lat/lon-Offsets in Metern), alle 20 m ein Punkt. */
  function path(legs: [number, number][]): TrackPoint[] {
    const pts: { lat: number; lon: number }[] = [];
    let x = 0;
    let y = 0;
    const k = Math.cos((48.8 * Math.PI) / 180);
    const at = () => ({ lat: 48.8 + y / 111195, lon: 9.17 + x / (111195 * k) });
    pts.push(at());
    for (const [dx, dy] of legs) {
      const n = Math.max(1, Math.round(Math.hypot(dx, dy) / 20));
      for (let i = 0; i < n; i++) {
        x += dx / n;
        y += dy / n;
        pts.push(at());
      }
    }
    const d = cumulative(pts);
    return pts.map((p, i) => ({ ...p, ele: 0, d: d[i] }));
  }

  it('schneidet einen Stichweg (hin und zurück) heraus', () => {
    const t = path([[0, 2000], [500, 0], [-500, 0], [0, 2000]]);
    const r = removeSpurs(t);
    expect(r.removed).toBeCloseTo(1000, -1);
    expect(r.points[r.points.length - 1].d).toBeCloseTo(4000, -1);
  });

  it('lässt Serpentinen und normale Routen in Ruhe', () => {
    const hairpin = path([[0, 300], [25, 0], [0, -300], [25, 0], [0, 300]]);
    expect(removeSpurs(hairpin).removed).toBe(0);
    const straight = path([[0, 3000]]);
    expect(removeSpurs(straight).points).toBe(straight);
  });

  it('behält Stichwege zu einem geschützten Zwischenziel', () => {
    const t = path([[0, 2000], [500, 0], [-500, 0], [0, 2000]]);
    const spurEnd = t.find((p) => p.d >= 2499)!;
    expect(removeSpurs(t, [spurEnd]).removed).toBe(0);
  });
});
