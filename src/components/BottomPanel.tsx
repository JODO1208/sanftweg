import { useState } from 'react';
import { downloadText, gpxFilename, toGpx } from '../core/gpx';
import { compareToShortest } from '../core/optimize';
import { duration, km, num0, num1, signed } from '../core/format';
import type { RouteCandidate, Waypoint } from '../core/types';
import { ElevationProfile } from './ElevationProfile';
import { Breakdowns } from './Breakdowns';

interface Props {
  route: RouteCandidate;
  shortest: RouteCandidate | null;
  waypoints: Waypoint[];
  hoverD: number | null;
  onHoverD: (d: number | null) => void;
  open: boolean;
  setOpen: (v: boolean) => void;
  computing: boolean;
}

export function BottomPanel({ route, shortest, waypoints, hoverD, onHoverD, open, setOpen, computing }: Props) {
  const [withRte, setWithRte] = useState(false);
  const set = waypoints.filter((w) => w.pos);
  const from = set[0]?.label || 'Start';
  const to = set[set.length - 1]?.label || 'Ziel';
  const name = `${from.split(',')[0]} → ${to.split(',')[0]}`;
  const cmp = shortest && shortest.id !== route.id ? compareToShortest(route, shortest) : null;

  const exportGpx = () => {
    const gpx = toGpx(route, { name, waypoints: set, includeRoute: withRte, creatorVersion: __APP_VERSION__ });
    downloadText(gpx, gpxFilename(from, to));
  };

  return (
    <section className={`bottom ${open ? 'open' : 'closed'}`} aria-label="Tourdetails">
      <div className="tour-head">
        <button className="collapse" onClick={() => setOpen(!open)} aria-label={open ? 'Einklappen' : 'Ausklappen'}>
          {open ? '▾' : '▴'}
        </button>
        <div className="tour-title">
          <h3>{name}</h3>
          <span className="muted">
            {route.strategy}
            {computing && ' · weitere Varianten werden berechnet …'}
          </span>
        </div>
        <div className="export">
          <button className="primary" onClick={exportGpx} title="Track mit Höhen als GPX-Datei herunterladen">
            ⤓ GPX exportieren
          </button>
          <label className="check small">
            <input type="checkbox" checked={withRte} onChange={(e) => setWithRte(e.target.checked)} /> inkl. Routenpunkte
          </label>
        </div>
        <div className="stats">
          <Stat label="Dauer" value={duration(route.duration)} />
          <Stat label="Distanz" value={km(route.distance)} />
          <Stat label="Bergauf" value={`↑ ${num0(route.ascent)} m`} />
          <Stat label="Bergab" value={`↓ ${num0(route.descent)} m`} />
          <Stat label="Max. Steigung" value={`${num1(route.maxGradient)} %`} />
        </div>
      </div>
      {open && (
        <div className="tour-body">
          {cmp && (
            <p className="compare">
              Gegenüber der kürzesten Route: <strong>{signed(cmp.dKm)} km</strong> ({signed(cmp.dKmPct, 0)} %),{' '}
              <strong className={cmp.dHm <= 0 ? 'good' : ''}>{signed(cmp.dHm, 0)} Hm</strong> ({signed(cmp.dHmPct, 0)} %)
              {route.steepDistance > 0 && <> · {num1(route.steepDistance / 1000)} km steile Abschnitte</>}
            </p>
          )}
          <div className="tour-grid">
            <ElevationProfile route={route} hoverD={hoverD} onHoverD={onHoverD} />
            <Breakdowns route={route} />
          </div>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-v">{value}</span>
      <span className="stat-l">{label}</span>
    </div>
  );
}
