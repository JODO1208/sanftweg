const nf1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

export const km = (m: number) => `${nf1.format(m / 1000)} km`;
export const hm = (m: number) => `${nf0.format(Math.round(m))} m`;
export const num0 = (x: number) => nf0.format(Math.round(x));
export const num1 = (x: number) => nf1.format(x);
export const signed = (x: number, digits = 1) =>
  `${x > 0 ? '+' : x < 0 ? '−' : '±'}${digits ? nf1.format(Math.abs(x)) : nf0.format(Math.abs(Math.round(x)))}`;

export function duration(s: number): string {
  const total = Math.round(s / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}:${String(m).padStart(2, '0')} h`;
}
