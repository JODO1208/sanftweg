import { balanceToWeight } from '../core/optimize';
import { num0, num1 } from '../core/format';
import type { OptimizePrefs, RouteCandidate } from '../core/types';

interface Props {
  routes: RouteCandidate[];
  front: RouteCandidate[];
  activeId: string | null;
  bestId: string | null;
  prefs: OptimizePrefs;
  onSelect: (id: string) => void;
}

const W = 340;
const H = 190;
const M = { l: 44, r: 12, t: 12, b: 30 };

/**
 * Streudiagramm Distanz ↔ Höhenmeter. Die Pareto-Front ist als Linie
 * verbunden; die gestrichelte Linie zeigt gleiche „Kosten“ gemäß Regler –
 * die empfohlene Route liegt auf der niedrigsten solchen Linie.
 */
export function TradeoffChart({ routes, front, activeId, bestId, prefs, onSelect }: Props) {
  const xs = routes.map((r) => r.distance / 1000);
  const ys = routes.map((r) => r.ascent);
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let y0 = Math.min(...ys);
  let y1 = Math.max(...ys);
  const padX = Math.max(0.5, (x1 - x0) * 0.12);
  const padY = Math.max(20, (y1 - y0) * 0.12);
  x0 -= padX;
  x1 += padX;
  y0 = Math.max(0, y0 - padY);
  y1 += padY;
  const sx = (x: number) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const sy = (y: number) => H - M.b - ((y - y0) / (y1 - y0)) * (H - M.t - M.b);
  const frontIds = new Set(front.map((r) => r.id));
  const best = routes.find((r) => r.id === bestId);

  // Iso-Kostenlinie durch die Empfehlung: km + w·Hm/100 = const
  const w = balanceToWeight(prefs.balance);
  let iso: string | null = null;
  if (best && w > 0 && w < 1e3) {
    const c = best.distance / 1000 + (w * best.ascent) / 100;
    const yAt = (x: number) => ((c - x) * 100) / w;
    iso = `M${sx(x0)},${sy(yAt(x0))} L${sx(x1)},${sy(yAt(x1))}`;
  } else if (best && w >= 1e3) {
    iso = `M${sx(x0)},${sy(best.ascent)} L${sx(x1)},${sy(best.ascent)}`;
  } else if (best) {
    iso = `M${sx(best.distance / 1000)},${sy(y0)} L${sx(best.distance / 1000)},${sy(y1)}`;
  }

  const ticks = (a: number, b: number, n: number) => {
    const step = niceStep((b - a) / n);
    const out: number[] = [];
    for (let v = Math.ceil(a / step) * step; v <= b; v += step) out.push(v);
    return out;
  };

  return (
    <figure className="tradeoff">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Abwägung Distanz gegen Höhenmeter">
        <defs>
          <clipPath id="plot">
            <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} />
          </clipPath>
        </defs>
        {ticks(y0, y1, 4).map((v) => (
          <g key={`y${v}`}>
            <line x1={M.l} x2={W - M.r} y1={sy(v)} y2={sy(v)} className="grid" />
            <text x={M.l - 6} y={sy(v) + 4} textAnchor="end" className="tick">
              {num0(v)}
            </text>
          </g>
        ))}
        {ticks(x0, x1, 4).map((v) => (
          <text key={`x${v}`} x={sx(v)} y={H - M.b + 16} textAnchor="middle" className="tick">
            {num1(v)}
          </text>
        ))}
        <text x={W - M.r} y={H - 2} textAnchor="end" className="axis">
          Distanz (km) →
        </text>
        <text x={4} y={M.t - 2} className="axis">
          ↑ Hm
        </text>
        <g clipPath="url(#plot)">
          {iso && <path d={iso} className="iso" />}
          <polyline
            className="front"
            points={front.map((r) => `${sx(r.distance / 1000)},${sy(r.ascent)}`).join(' ')}
          />
        </g>
        {routes.map((r) => {
          const on = r.id === activeId;
          const isFront = frontIds.has(r.id);
          return (
            <g key={r.id} className="pt" onClick={() => onSelect(r.id)} style={{ cursor: 'pointer' }}>
              <title>
                {r.strategy}: {num1(r.distance / 1000)} km, {num0(r.ascent)} Hm
              </title>
              <circle
                cx={sx(r.distance / 1000)}
                cy={sy(r.ascent)}
                r={on ? 7.5 : isFront ? 5.5 : 4}
                className={`${isFront ? 'front-pt' : 'dom-pt'} ${on ? 'on' : ''} ${r.engine}`}
              />
              {r.id === bestId && (
                <text x={sx(r.distance / 1000) + 9} y={sy(r.ascent) - 8} className="best-label">
                  ★ Empfehlung
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span className="lg front-pt" /> optimal <span className="lg dom-pt" /> verworfen{' '}
        <span className="lg-line" /> gleiche Bewertung
      </figcaption>
    </figure>
  );
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
}
