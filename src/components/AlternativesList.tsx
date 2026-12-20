import { compareToShortest } from '../core/optimize';
import { duration, km, num0, signed } from '../core/format';
import type { RouteCandidate } from '../core/types';

interface Props {
  front: RouteCandidate[];
  shortest: RouteCandidate | null;
  activeId: string | null;
  bestId: string | null;
  manual: boolean;
  onSelect: (id: string) => void;
}

export function AlternativesList({ front, shortest, activeId, bestId, manual, onSelect }: Props) {
  if (!shortest) return null;
  return (
    <ul className="alts">
      {front.map((r) => {
        const c = compareToShortest(r, shortest);
        const isShortest = r.id === shortest.id;
        return (
          <li key={r.id}>
            <button className={`alt ${r.id === activeId ? 'on' : ''}`} onClick={() => onSelect(r.id)}>
              <div className="alt-top">
                <span className="alt-title">
                  {r.id === bestId && <span className="star">★</span>}
                  {r.strategy}
                </span>
                <span className={`engine ${r.engine}`}>{r.engine === 'valhalla' ? 'Valhalla' : 'BRouter'}</span>
              </div>
              <div className="alt-stats">
                <span>{km(r.distance)}</span>
                <span>↑ {num0(r.ascent)} m</span>
                <span>{duration(r.duration)}</span>
                <span>max {num0(r.maxGradient)} %</span>
              </div>
              {!isShortest && (
                <div className="alt-delta">
                  <span className="up">
                    {signed(c.dKm)} km ({signed(c.dKmPct, 0)} %)
                  </span>
                  <span className={c.dHm <= 0 ? 'good' : 'up'}>
                    {signed(c.dHm, 0)} Hm ({signed(c.dHmPct, 0)} %)
                  </span>
                </div>
              )}
              {isShortest && <div className="alt-delta muted">kürzeste Variante</div>}
            </button>
          </li>
        );
      })}
      {manual && (
        <li className="manual-hint">
          Manuell gewählt – ★ markiert die berechnete Empfehlung.{' '}
          <button className="link-btn" onClick={() => bestId && onSelect(bestId)}>
            Zur Empfehlung
          </button>
        </li>
      )}
    </ul>
  );
}
