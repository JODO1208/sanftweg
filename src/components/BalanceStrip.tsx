import { useMemo } from 'react';
import { balanceSegments } from '../core/optimize';
import { num0, num1 } from '../core/format';
import type { OptimizePrefs, RouteCandidate } from '../core/types';

const SHADES = ['#2e7d32', '#558b2f', '#7cb342', '#9ccc65', '#c5e1a5', '#00897b', '#26a69a', '#80cbc4'];

/**
 * Leiste unter dem Regler: zeigt, in welchem Bereich welche Route gewählt
 * wird und wo der Regler tatsächlich umschaltet.
 */
export function BalanceStrip({
  routes,
  prefs,
  onPick,
}: {
  routes: RouteCandidate[];
  prefs: OptimizePrefs;
  onPick: (balance: number) => void;
}) {
  const segs = useMemo(() => balanceSegments(routes, prefs), [routes, prefs]);
  if (segs.length === 0) return null;
  const current = segs.find((s) => prefs.balance >= s.from && prefs.balance <= s.to);
  return (
    <div className="bstrip">
      <div className="bstrip-bar" role="list" aria-label="Routen je Reglerbereich">
        {segs.map((s, i) => (
          <button
            key={`${s.route.id}-${s.from}`}
            role="listitem"
            className={`bstrip-seg ${s === current ? 'on' : ''}`}
            style={{ flexGrow: s.to - s.from + 1, background: SHADES[i % SHADES.length] }}
            title={`Regler ${s.from}–${s.to}: ${num1(s.route.distance / 1000)} km, ${num0(s.route.ascent)} Hm`}
            onClick={() => onPick(Math.round((s.from + s.to) / 2))}
          />
        ))}
      </div>
      <p className="explain small">
        {segs.length === 1 ? (
          <>Bei diesen Routen und Grenzen gewinnt auf dem ganzen Regler dieselbe Variante.</>
        ) : (
          <>
            {segs.length} verschiedene Routen über den Regler verteilt
            {current && (
              <>
                {' '}
                – aktuell {num1(current.route.distance / 1000)} km / {num0(current.route.ascent)} Hm (Bereich{' '}
                {current.from}–{current.to})
              </>
            )}
            . Klick auf einen Abschnitt springt dorthin.
          </>
        )}
      </p>
    </div>
  );
}
