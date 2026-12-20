import type { Sport } from '../core/types';

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 40 40" aria-hidden>
      <circle cx="20" cy="20" r="20" fill="#3d8b37" />
      <path d="M5 27 Q12 17 18 22 T35 19" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <path d="M5 31 H35" stroke="#cfe8c9" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SportIcon({ sport }: { sport: Sport }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 32 24" width="30" height="22" aria-hidden>
      <circle cx="7" cy="16" r="5.5" {...common} />
      <circle cx="25" cy="16" r="5.5" {...common} />
      {sport === 'road' ? (
        <path d="M7 16 L13 7 H22 L25 16 M13 7 L16 16 L22 7 M20 4 H24 Q26 4 26 6" {...common} />
      ) : (
        <path d="M7 16 L12 8 H21 L25 16 M12 8 L16 16 L21 8 M11 5 H14 M20 5 L21 8" {...common} />
      )}
      {sport === 'ebike' && <path d="M15 1 L13 5 H16 L14 9" {...common} stroke="#f9a825" />}
      {sport === 'gravel' && <path d="M1 22.5 H31" {...common} strokeDasharray="1.5 2.5" />}
    </svg>
  );
}
