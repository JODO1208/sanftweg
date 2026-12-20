import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { planRoutes, refineAround, refineForBudget } from './api/planner';
import { reverseGeocode } from './api/photon';
import { valhallaWayInfo } from './api/valhalla';
import { analyzeElevation } from './core/elevation';
import { dedupe, selectRoute } from './core/optimize';
import { estimateDuration } from './core/timeModel';
import type { LatLon, OptimizePrefs, RouteCandidate, Rider, Waypoint } from './core/types';
import { decodeState, encodeState } from './state/urlState';
import { newWaypoint } from './state/waypoints';
import { Sidebar } from './components/Sidebar';
import { MapView } from './components/MapView';
import { BottomPanel } from './components/BottomPanel';


const DEFAULTS = {
  waypoints: [newWaypoint(), newWaypoint()],
  rider: { sport: 'touring', fitness: 3 } as Rider,
  prefs: { balance: 50, maxAscent: null, maxDetourPct: 15, steepThreshold: 8, avoidSteep: true } as OptimizePrefs,
};

/** Max. zusätzliche Anfragen für die Nachoptimierung je Start/Ziel. */
const REFINE_BUDGET = 24;

export interface Progress {
  done: number;
  total: number;
  label: string;
}

export default function App() {
  const initial = useMemo(() => decodeState(window.location.hash, DEFAULTS), []);
  const [waypoints, setWaypoints] = useState<Waypoint[]>(initial.waypoints);
  const [rider, setRider] = useState<Rider>(initial.rider);
  const [prefs, setPrefs] = useState<OptimizePrefs>(initial.prefs);
  const [useBRouter, setUseBRouter] = useState(false);
  const [raw, setRaw] = useState<RouteCandidate[]>([]);
  const [manualId, setManualId] = useState<string | null>(null);
  const [hoverD, setHoverD] = useState<number | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refining, setRefining] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 820);
  const abortRef = useRef<AbortController | null>(null);
  const wayInfoRequested = useRef(new Set<string>());

  // URL-Hash aktuell halten (teilbare Links)
  const writtenHash = useRef('');
  useEffect(() => {
    const h = `#${encodeState({ waypoints, rider, prefs })}`;
    writtenHash.current = h;
    history.replaceState(null, '', h);
  }, [waypoints, rider, prefs]);

  // Eingefügter/geänderter Link im selben Tab → Zustand übernehmen
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === writtenHash.current) return;
      const s = decodeState(window.location.hash, DEFAULTS);
      setWaypoints(s.waypoints);
      setRider(s.rider);
      setPrefs(s.prefs);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const locations = useMemo(
    () => waypoints.filter((w) => w.pos).map((w) => w.pos!) as LatLon[],
    [waypoints],
  );
  const routeKey = JSON.stringify([locations, rider.sport, useBRouter]);

  // Kandidaten neu berechnen, wenn sich Punkte, Radtyp oder Engine-Auswahl ändern
  useEffect(() => {
    abortRef.current?.abort();
    setManualId(null);
    setWarnings([]);
    setError(null);
    if (locations.length < 2) {
      setRaw([]);
      setProgress(null);
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const t = setTimeout(() => {
      setRaw([]);
      const found: RouteCandidate[] = [];
      planRoutes(
        { locations, rider, prefs, useBRouter },
        {
          onCandidate: (c) => {
            found.push(c);
            setRaw((r) => [...r, c]);
          },
          onProgress: (done, total, label) => setProgress({ done, total, label }),
          onWarning: (m) => setWarnings((w) => (w.includes(m) ? w : [...w, m])),
        },
        ctrl.signal,
      )
        .then(() => {
          if (!ctrl.signal.aborted && found.length === 0)
            setError('Es konnte keine Route berechnet werden. Liegen Start und Ziel auf befahrbaren Wegen?');
        })
        .catch((e) => {
          if ((e as Error).name !== 'AbortError') setError((e as Error).message);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setProgress(null);
        });
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const computing = progress !== null;

  // Steil-Schwelle und Fitness lokal nachrechnen – kein neuer Server-Aufruf
  const candidates = useMemo(
    () =>
      raw.map((c) => ({
        ...c,
        ...analyzeElevation(c.points, prefs.steepThreshold),
        duration: estimateDuration(c.points, rider),
      })),
    [raw, prefs.steepThreshold, rider],
  );
  const unique = useMemo(() => dedupe(candidates), [candidates]);
  const selection = useMemo(() => selectRoute(unique, prefs), [unique, prefs]);
  const active = unique.find((c) => c.id === manualId) ?? selection.best;

  /*
   * Nachoptimierung: Nach jeder Regleränderung (und wenn eine neue Route zur
   * Empfehlung wird) wird echt neu geroutet – Hm-Limit per Bisektion treffen
   * und die größten Anstiege der gewählten Route in neuen Abständen umfahren.
   * Begrenzt auf REFINE_BUDGET Anfragen je Start/Ziel (Fair Use).
   */
  const triedVias = useRef(new Set<string>());
  const refineUsed = useRef(0);
  useEffect(() => {
    triedVias.current = new Set();
    refineUsed.current = 0;
  }, [routeKey]);
  const prefsKey = JSON.stringify(prefs);
  const bestId = selection.best?.id;
  useEffect(() => {
    if (computing || !selection.best || raw.length < 2 || locations.length < 2) return;
    if (refineUsed.current >= REFINE_BUDGET) return;
    const best = selection.best;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const cb = {
        onCandidate: (c: RouteCandidate) => setRaw((r) => [...r, c]),
        onProgress: (_d: number, _t: number, label: string) => {
          refineUsed.current++; // jede gestartete Anfrage zählt aufs Budget
          setRefining(label);
        },
      };
      try {
        if (prefs.maxAscent != null && refineUsed.current < REFINE_BUDGET - 2)
          await refineForBudget({ locations, rider, prefs }, raw, cb, ctrl.signal);
        const left = Math.min(4, REFINE_BUDGET - refineUsed.current);
        if (left > 0) {
          await refineAround(best, { locations, rider, prefs }, triedVias.current, cb, ctrl.signal, left);
        }
      } catch {
        /* abgebrochen */
      } finally {
        if (!ctrl.signal.aborted) setRefining(null);
      }
    }, 800);
    return () => {
      clearTimeout(t);
      ctrl.abort();
      setRefining(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsKey, bestId, computing]);

  // Wegtypen/Beläge für die aktive Valhalla-Route nachladen
  useEffect(() => {
    if (!active || active.wayTypes || !active.encodedShape) return;
    if (wayInfoRequested.current.has(active.id)) return;
    wayInfoRequested.current.add(active.id);
    const id = active.id;
    valhallaWayInfo(active.encodedShape)
      .then((info) => setRaw((rs) => rs.map((r) => (r.id === id ? { ...r, ...info } : r))))
      .catch(() => wayInfoRequested.current.delete(id));
  }, [active]);

  const setWaypointPos = useCallback(async (id: string, pos: LatLon, label?: string) => {
    setWaypoints((ws) => ws.map((w) => (w.id === id ? { ...w, pos, label: label ?? 'Wird ermittelt …' } : w)));
    if (label === undefined) {
      const name = await reverseGeocode(pos);
      setWaypoints((ws) =>
        ws.map((w) => (w.id === id && w.pos?.lat === pos.lat && w.pos?.lon === pos.lon ? { ...w, label: name } : w)),
      );
    }
  }, []);

  const onMapClick = useCallback(
    (pos: LatLon) => {
      const empty = waypoints.find((w) => !w.pos);
      if (empty) {
        setWaypointPos(empty.id, pos);
        return;
      }
      // Weitere Klicks fügen ein Zwischenziel vor dem Ziel ein
      const wp = newWaypoint(pos, 'Wird ermittelt …');
      setWaypoints((ws) => [...ws.slice(0, -1), wp, ws[ws.length - 1]]);
      reverseGeocode(pos).then((name) =>
        setWaypoints((ws) => ws.map((w) => (w.id === wp.id ? { ...w, label: name } : w))),
      );
    },
    [waypoints, setWaypointPos],
  );

  return (
    <div className="app">
      <Sidebar
        waypoints={waypoints}
        setWaypoints={setWaypoints}
        setWaypointPos={setWaypointPos}
        rider={rider}
        setRider={setRider}
        prefs={prefs}
        setPrefs={setPrefs}
        useBRouter={useBRouter}
        setUseBRouter={setUseBRouter}
        candidates={unique}
        rawCount={raw.length}
        selection={selection}
        active={active}
        onSelect={(id) => setManualId(id === selection.best?.id ? null : id)}
        manual={manualId !== null}
        progress={progress}
        refining={refining}
        warnings={warnings}
        error={error}
      />
      <main className="main">
        <MapView
          waypoints={waypoints}
          routes={unique}
          activeId={active?.id ?? null}
          hoverD={hoverD}
          onMapClick={onMapClick}
          onWaypointMove={(id, pos) => setWaypointPos(id, pos)}
          onRemoveWaypoint={(id) =>
            setWaypoints((ws) =>
              ws.length > 2 ? ws.filter((w) => w.id !== id) : ws.map((w) => (w.id === id ? { ...w, pos: null, label: '' } : w)),
            )
          }
          onHoverD={setHoverD}
          computing={computing}
          onSelectRoute={(id) => setManualId(id === selection.best?.id ? null : id)}
        />
        {active && (
          <BottomPanel
            route={active}
            shortest={selection.shortest}
            waypoints={waypoints}
            hoverD={hoverD}
            onHoverD={setHoverD}
            open={panelOpen}
            setOpen={setPanelOpen}
            computing={progress !== null}
          />
        )}
      </main>
    </div>
  );
}
