import type { Dispatch, SetStateAction } from 'react';
import type { Progress } from '../App';
import { newWaypoint } from '../state/waypoints';
import { balanceToWeight, type Selection } from '../core/optimize';
import { FITNESS_LABEL } from '../core/timeModel';
import type { LatLon, OptimizePrefs, RouteCandidate, Rider, Sport, Waypoint } from '../core/types';
import { num0, num1 } from '../core/format';
import { SearchField } from './SearchField';
import { TradeoffChart } from './TradeoffChart';
import { BalanceStrip } from './BalanceStrip';
import { AlternativesList } from './AlternativesList';
import { Logo, SportIcon } from './Icons';

interface Props {
  waypoints: Waypoint[];
  setWaypoints: Dispatch<SetStateAction<Waypoint[]>>;
  setWaypointPos: (id: string, pos: LatLon, label?: string) => void;
  rider: Rider;
  setRider: Dispatch<SetStateAction<Rider>>;
  prefs: OptimizePrefs;
  setPrefs: Dispatch<SetStateAction<OptimizePrefs>>;
  useBRouter: boolean;
  setUseBRouter: (v: boolean) => void;
  candidates: RouteCandidate[];
  rawCount: number;
  selection: Selection;
  active: RouteCandidate | null;
  onSelect: (id: string) => void;
  manual: boolean;
  progress: Progress | null;
  refining: string | null;
  warnings: string[];
  error: string | null;
}

const SPORTS: { id: Sport; label: string }[] = [
  { id: 'touring', label: 'Fahrrad' },
  { id: 'road', label: 'Rennrad' },
  { id: 'gravel', label: 'Gravel' },
  { id: 'ebike', label: 'E-Bike' },
];

export function Sidebar(p: Props) {
  const { waypoints, setWaypoints, prefs, setPrefs, rider, setRider } = p;
  const near = waypoints.find((w) => w.pos)?.pos ?? undefined;
  const w = balanceToWeight(prefs.balance);
  const set = <K extends keyof OptimizePrefs>(k: K, v: OptimizePrefs[K]) => setPrefs((s) => ({ ...s, [k]: v }));

  const maxAscentSlider = (() => {
    const s = p.selection;
    const lo = Math.floor((s.flattest?.ascent ?? 0) / 50) * 50;
    const hi = Math.ceil(Math.max(s.shortest?.ascent ?? 2000, lo + 100) / 50) * 50;
    return { lo: Math.max(0, lo - 100), hi: hi + 100 };
  })();

  return (
    <aside className="sidebar">
      <header className="brand">
        <Logo />
        <div>
          <h1>Sanftweg</h1>
          <p>Fahrrad-Routen mit Höhenmeter-Optimum</p>
        </div>
      </header>

      <section className="card">
        <div className="sports" role="radiogroup" aria-label="Sportart">
          {SPORTS.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={rider.sport === s.id}
              className={`sport ${rider.sport === s.id ? 'on' : ''}`}
              onClick={() => setRider((r) => ({ ...r, sport: s.id }))}
            >
              <SportIcon sport={s.id} />
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <div className="waypoints">
          {waypoints.map((wp, i) => (
            <div className="wp-row" key={wp.id}>
              <SearchField
                value={wp.label}
                marker={i === 0 ? 'start' : i === waypoints.length - 1 ? 'end' : 'via'}
                placeholder={i === 0 ? 'Startpunkt suchen' : i === waypoints.length - 1 ? 'Ziel suchen' : 'Zwischenziel'}
                near={near}
                onPick={(pl) => p.setWaypointPos(wp.id, pl.pos, pl.subtitle ? `${pl.title}, ${pl.subtitle.split(', ')[0]}` : pl.title)}
                onClear={
                  waypoints.length > 2 && i > 0 && i < waypoints.length - 1
                    ? () => setWaypoints((ws) => ws.filter((x) => x.id !== wp.id))
                    : wp.pos
                      ? () => setWaypoints((ws) => ws.map((x) => (x.id === wp.id ? { ...x, pos: null, label: '' } : x)))
                      : undefined
                }
              />
            </div>
          ))}
          <div className="wp-actions">
            <button
              className="link-btn"
              onClick={() => setWaypoints((ws) => [...ws.slice(0, -1), newWaypoint(), ws[ws.length - 1]])}
            >
              + Zwischenziel
            </button>
            <button className="link-btn" onClick={() => setWaypoints((ws) => [...ws].reverse())} title="Richtung umkehren">
              ⇅ Umkehren
            </button>
          </div>
          {waypoints.every((x) => !x.pos) && (
            <p className="hint">Tipp: Start und Ziel suchen oder direkt in die Karte klicken.</p>
          )}
        </div>

        <label className="row-label">
          <span>Fitness</span>
          <strong>{FITNESS_LABEL[rider.fitness]}</strong>
        </label>
        <input
          type="range"
          min={1}
          max={5}
          step={1}
          value={rider.fitness}
          onChange={(e) => setRider((r) => ({ ...r, fitness: Number(e.target.value) }))}
          aria-label="Fitness"
        />
      </section>

      <section className="card optimizer">
        <h2>Höhenmeter-Optimierung</h2>
        <div className="balance-labels">
          <span>Kürzeste</span>
          <span>Ausgewogen</span>
          <span>Flachste</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={prefs.balance}
          onChange={(e) => set('balance', Number(e.target.value))}
          aria-label="Abwägung kürzeste gegen flachste Route"
          className="balance"
        />
        {p.candidates.length > 1 && (
          <BalanceStrip routes={p.candidates} prefs={prefs} onPick={(b) => set('balance', b)} />
        )}
        <p className="explain">
          {prefs.balance === 0 ? (
            <>Höhenmeter spielen keine Rolle – kürzeste Variante.</>
          ) : prefs.balance >= 100 ? (
            <>So wenig Höhenmeter wie möglich – Umweg egal.</>
          ) : (
            <>
              100 Hm weniger sind mir bis zu <strong>{num1(w)} km</strong> Umweg wert.
            </>
          )}
        </p>

        <Toggle
          label="Höhenmeter-Limit"
          on={prefs.maxAscent != null}
          onChange={(on) =>
            set('maxAscent', on ? Math.round(((p.selection.shortest?.ascent ?? 800) * 0.8) / 50) * 50 : null)
          }
        >
          <div className="slider-row">
            <input
              type="range"
              min={maxAscentSlider.lo}
              max={maxAscentSlider.hi}
              step={10}
              value={prefs.maxAscent ?? 0}
              onChange={(e) => set('maxAscent', Number(e.target.value))}
              aria-label="Maximale Höhenmeter"
            />
            <input
              className="num"
              type="number"
              min={0}
              max={20000}
              step={10}
              value={prefs.maxAscent ?? 0}
              onChange={(e) => set('maxAscent', Math.max(0, Math.min(20000, Number(e.target.value) || 0)))}
              aria-label="Maximale Höhenmeter (Zahl)"
            />
            <span>Hm</span>
          </div>
        </Toggle>

        <Toggle
          label="Maximaler Umweg"
          on={prefs.maxDetourPct != null}
          onChange={(on) => set('maxDetourPct', on ? 15 : null)}
        >
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={60}
              value={prefs.maxDetourPct ?? 0}
              onChange={(e) => set('maxDetourPct', Number(e.target.value))}
              aria-label="Maximaler Umweg in Prozent"
            />
            <span className="val">+{prefs.maxDetourPct} %</span>
          </div>
        </Toggle>

        <Toggle label="Steile Rampen extra meiden" on={prefs.avoidSteep} onChange={(on) => set('avoidSteep', on)}>
          <div className="slider-row">
            <span>ab</span>
            <input
              type="range"
              min={4}
              max={16}
              value={prefs.steepThreshold}
              onChange={(e) => set('steepThreshold', Number(e.target.value))}
              aria-label="Steil ab Prozent"
            />
            <span className="val">{prefs.steepThreshold} %</span>
          </div>
          <p className="explain small">
            Höhenmeter auf steileren Abschnitten zählen mehrfach – je steiler, desto mehr (bei {prefs.steepThreshold * 2} %
            dreifach).
          </p>
        </Toggle>

        <details className="advanced">
          <summary>Routing-Engines</summary>
          <label className="check">
            <input type="checkbox" checked disabled /> Valhalla (FOSSGIS) – 7 Varianten
          </label>
          <label className="check">
            <input type="checkbox" checked={p.useBRouter} onChange={(e) => p.setUseBRouter(e.target.checked)} /> BRouter –
            4 zusätzliche Varianten (öffentlicher Server oft ausgelastet, langsamer)
          </label>
        </details>
      </section>

      {(p.progress || p.candidates.length > 0 || p.error) && (
        <section className="card results">
          <h2>
            Varianten
            {p.candidates.length > 0 && <span className="badge">{p.selection.front.length} optimal</span>}
          </h2>
          {p.progress && (
            <div className="progress" aria-live="polite">
              <div className="bar">
                <div style={{ width: `${(100 * p.progress.done) / Math.max(1, p.progress.total)}%` }} />
              </div>
              <span>
                {p.progress.done}/{p.progress.total} · {p.progress.label}
              </span>
            </div>
          )}
          {!p.progress && p.refining && (
            <div className="refining" aria-live="polite">
              <span className="spinner small" /> Optimiere weiter um die gewählte Route: {p.refining}
            </div>
          )}
          {p.error && <p className="error">{p.error}</p>}
          {p.selection.warning && <p className="warn">{p.selection.warning}</p>}
          {p.warnings.map((m) => (
            <p className="warn subtle" key={m}>
              {m}
            </p>
          ))}
          {p.candidates.length > 0 && (
            <>
              <TradeoffChart
                routes={p.candidates}
                front={p.selection.front}
                activeId={p.active?.id ?? null}
                bestId={p.selection.best?.id ?? null}
                prefs={prefs}
                onSelect={p.onSelect}
              />
              <AlternativesList
                front={p.selection.front}
                shortest={p.selection.shortest}
                activeId={p.active?.id ?? null}
                bestId={p.selection.best?.id ?? null}
                onSelect={p.onSelect}
                manual={p.manual}
              />
              <p className="explain small">
                {p.rawCount} Routen berechnet
                {p.rawCount > p.candidates.length && `, ${p.rawCount - p.candidates.length} davon praktisch identisch`},{' '}
                {p.candidates.length - p.selection.front.length} verworfen, weil eine andere Variante kürzer <em>und</em>{' '}
                flacher ist. Bewertung:{' '}
                {prefs.balance >= 100 ? 'minimale Höhenmeter' : `km + ${num1(w)} km je 100 Hm`}
                {prefs.avoidSteep ? ` (Hm über ${num0(prefs.steepThreshold)} % mehrfach)` : ''}.
              </p>
            </>
          )}
        </section>
      )}

      <footer className="credits">
        Kartendaten © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
        -Mitwirkende · Routing: <a href="https://valhalla1.openstreetmap.de" target="_blank" rel="noreferrer">Valhalla/FOSSGIS</a>,{' '}
        <a href="https://brouter.de" target="_blank" rel="noreferrer">BRouter</a> · Suche:{' '}
        <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">Photon</a>
      </footer>
    </aside>
  );
}

function Toggle(props: { label: string; on: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <div className={`toggle-block ${props.on ? 'on' : ''}`}>
      <label className="toggle">
        <span>{props.label}</span>
        <input type="checkbox" checked={props.on} onChange={(e) => props.onChange(e.target.checked)} />
        <span className="switch" aria-hidden />
      </label>
      {props.on && <div className="toggle-body">{props.children}</div>}
    </div>
  );
}
