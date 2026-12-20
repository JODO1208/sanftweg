import { useEffect, useMemo, useRef, useState } from 'react';
import { buildProfile, GRADE_CLASSES, gradeColor } from '../core/elevation';
import { num0, num1 } from '../core/format';
import type { RouteCandidate } from '../core/types';

interface Props {
  route: RouteCandidate;
  hoverD: number | null;
  onHoverD: (d: number | null) => void;
}

const H = 130;
const M = { l: 46, r: 10, t: 10, b: 24 };

/** Höhenprofil mit Steigungsfarben; Hover ist mit der Karte synchronisiert. */
export function ElevationProfile({ route, hoverD, onHoverD }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // viewBox = echte Pixelbreite, damit Schrift und Linien nicht verzerrt werden
  const [W, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const prof = useMemo(() => buildProfile(route.points, Math.max(25, route.distance / 800), 150), [route]);
  const total = prof.d[prof.d.length - 1] || 1;
  const eMin = Math.min(...prof.ele);
  const eMax = Math.max(...prof.ele);
  const span = Math.max(50, eMax - eMin);
  const y0 = Math.floor((eMin - span * 0.1) / 10) * 10;
  const y1 = Math.ceil((eMax + span * 0.15) / 10) * 10;
  const sx = (d: number) => M.l + (d / total) * (W - M.l - M.r);
  const sy = (e: number) => H - M.b - ((e - y0) / (y1 - y0)) * (H - M.t - M.b);

  // Flächen je Steigungsklasse zusammenfassen
  const areas = useMemo(() => {
    const out: { color: string; d: string }[] = [];
    let i = 0;
    while (i < prof.grade.length) {
      const color = gradeColor(prof.grade[i]);
      let j = i;
      while (j + 1 < prof.grade.length && gradeColor(prof.grade[j + 1]) === color) j++;
      let path = `M${sx(prof.d[i])},${sy(y0)}`;
      for (let k = i; k <= j + 1; k++) path += ` L${sx(prof.d[k])},${sy(prof.ele[k])}`;
      path += ` L${sx(prof.d[j + 1])},${sy(y0)} Z`;
      out.push({ color, d: path });
      i = j + 1;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prof, y0, y1, W]);

  const line = prof.d.map((d, i) => `${i ? 'L' : 'M'}${sx(d)},${sy(prof.ele[i])}`).join(' ');
  const yTicks = niceTicks(y0, y1, 4);
  const xTicks = niceTicks(0, total / 1000, Math.max(3, Math.floor(W / 90)));

  let hover: { x: number; y: number; ele: number; grade: number; d: number } | null = null;
  if (hoverD != null) {
    const idx = Math.min(prof.d.length - 1, Math.max(0, Math.round((hoverD / total) * (prof.d.length - 1))));
    hover = {
      x: sx(prof.d[idx]),
      y: sy(prof.ele[idx]),
      ele: prof.ele[idx],
      grade: prof.grade[Math.min(idx, prof.grade.length - 1)] ?? 0,
      d: prof.d[idx],
    };
  }

  const onMove = (e: React.PointerEvent) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return;
    const x = ((e.clientX - r.left) / r.width) * W;
    const d = ((x - M.l) / (W - M.l - M.r)) * total;
    onHoverD(Math.min(total, Math.max(0, d)));
  };

  return (
    <div className="profile" ref={box}>
      <div className="profile-head">
        <h4>Höhenprofil</h4>
        <div className="legend">
          {GRADE_CLASSES.map((c) => (
            <span key={c.label}>
              <i style={{ background: c.color }} />
              {c.label}
            </span>
          ))}
        </div>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="profile-svg"
        onPointerMove={onMove}
        onPointerLeave={() => onHoverD(null)}
        role="img"
        aria-label={`Höhenprofil von ${num0(eMin)} bis ${num0(eMax)} m`}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={sy(v)} y2={sy(v)} className="grid" />
            <text x={M.l - 6} y={sy(v) + 4} textAnchor="end" className="tick">
              {num0(v)} m
            </text>
          </g>
        ))}
        {xTicks.map((v) => (
          <text key={v} x={sx(v * 1000)} y={H - 6} textAnchor="middle" className="tick">
            {num0(v)} km
          </text>
        ))}
        {areas.map((a, i) => (
          <path key={i} d={a.d} fill={a.color} opacity={0.85} />
        ))}
        <path d={line} fill="none" stroke="#2b2b2b" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
        {hover && (
          <g className="cursor">
            <line x1={hover.x} x2={hover.x} y1={M.t} y2={H - M.b} vectorEffect="non-scaling-stroke" />
            <circle cx={hover.x} cy={hover.y} r={4} />
          </g>
        )}
      </svg>
      {hover && (
        <div className="profile-tip" style={{ left: `${(hover.x / W) * 100}%` }}>
          <strong>{num1(hover.d / 1000)} km</strong> · {num0(hover.ele)} m · {hover.grade >= 0 ? '↗' : '↘'}{' '}
          {num1(Math.abs(hover.grade))} %
        </div>
      )}
    </div>
  );
}

function niceTicks(a: number, b: number, n: number): number[] {
  const raw = (b - a) / n;
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const m = raw / p;
  const step = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}
