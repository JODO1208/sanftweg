import { km } from '../core/format';
import { WAYTYPE_COLORS } from '../core/wayTypes';
import type { Breakdown, RouteCandidate } from '../core/types';

export function Breakdowns({ route }: { route: RouteCandidate }) {
  return (
    <div className="breakdowns">
      <Bar title="Wegtypen" data={route.wayTypes} />
      <Bar title="Beläge" data={route.surfaces} />
    </div>
  );
}

function Bar({ title, data }: { title: string; data?: Breakdown }) {
  if (!data) {
    return (
      <div className="bd">
        <h4>{title}</h4>
        <div className="bd-bar loading" />
        <p className="muted small">wird geladen …</p>
      </div>
    );
  }
  const entries = Object.entries(data)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  return (
    <div className="bd">
      <h4>{title}</h4>
      <div className="bd-bar">
        {entries.map(([k, v]) => (
          <span key={k} style={{ width: `${(100 * v) / total}%`, background: WAYTYPE_COLORS[k] ?? '#999' }} title={k} />
        ))}
      </div>
      <ul className="bd-list">
        {entries.slice(0, 6).map(([k, v]) => (
          <li key={k}>
            <i style={{ background: WAYTYPE_COLORS[k] ?? '#999' }} />
            <span>{k}</span>
            <span className="muted">{km(v)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
