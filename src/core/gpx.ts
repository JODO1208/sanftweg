import type { RouteCandidate, Waypoint } from './types';

export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c === "'" ? '&apos;' : '&quot;',
  );
}

const f6 = (x: number) => x.toFixed(6);
const f1 = (x: number) => x.toFixed(1);

export interface GpxOptions {
  name: string;
  waypoints: Waypoint[];
  /** Zusätzlich ein <rte> mit den Wegpunkten (manche Geräte nutzen das zum Navigieren). */
  includeRoute?: boolean;
  creatorVersion?: string;
  now?: Date;
}

/**
 * Erzeugt eine GPX-1.1-Datei mit Track (inkl. Höhe), Start/Ziel/Zwischenzielen
 * als Wegpunkten und einer Beschreibung der Kennzahlen. Kompatibel mit
 * Garmin, Wahoo, Komoot-Import, OsmAnd usw.
 */
export function toGpx(route: RouteCandidate, opts: GpxOptions): string {
  const now = (opts.now ?? new Date()).toISOString();
  const desc =
    `${(route.distance / 1000).toFixed(1)} km, ↑ ${Math.round(route.ascent)} Hm, ↓ ${Math.round(route.descent)} Hm, ` +
    `max. ${route.maxGradient.toFixed(1)} %. Strategie: ${route.strategy}`;
  const named = opts.waypoints.filter((w) => w.pos);
  const wptName = (i: number) => (i === 0 ? 'Start' : i === named.length - 1 ? 'Ziel' : `Zwischenziel ${i}`);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  const creator = ['Sanftweg', opts.creatorVersion].filter(Boolean).join(' ');
  lines.push(
    `<gpx version="1.1" creator="${escapeXml(creator)}" ` +
      'xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
  );
  lines.push('  <metadata>');
  lines.push(`    <name>${escapeXml(opts.name)}</name>`);
  lines.push(`    <desc>${escapeXml(desc)}</desc>`);
  lines.push('    <copyright author="OpenStreetMap-Mitwirkende"><license>https://opendatacommons.org/licenses/odbl/</license></copyright>');
  lines.push(`    <time>${now}</time>`);
  lines.push('  </metadata>');
  named.forEach((w, i) => {
    lines.push(`  <wpt lat="${f6(w.pos!.lat)}" lon="${f6(w.pos!.lon)}">`);
    lines.push(`    <name>${escapeXml(wptName(i))}</name>`);
    if (w.label) lines.push(`    <desc>${escapeXml(w.label)}</desc>`);
    lines.push('  </wpt>');
  });
  if (opts.includeRoute && named.length >= 2) {
    lines.push('  <rte>');
    lines.push(`    <name>${escapeXml(opts.name)}</name>`);
    named.forEach((w, i) => {
      lines.push(`    <rtept lat="${f6(w.pos!.lat)}" lon="${f6(w.pos!.lon)}"><name>${escapeXml(wptName(i))}</name></rtept>`);
    });
    lines.push('  </rte>');
  }
  lines.push('  <trk>');
  lines.push(`    <name>${escapeXml(opts.name)}</name>`);
  lines.push(`    <desc>${escapeXml(desc)}</desc>`);
  lines.push('    <type>cycling</type>');
  lines.push('    <trkseg>');
  for (const p of route.points) {
    lines.push(`      <trkpt lat="${f6(p.lat)}" lon="${f6(p.lon)}"><ele>${f1(p.ele)}</ele></trkpt>`);
  }
  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');
  return lines.join('\n') + '\n';
}

/** Dateiname ohne Sonderzeichen, z. B. „sanftweg_zuffenhausen-leutershausen.gpx“. */
export function gpxFilename(from: string, to: string): string {
  const slug = (s: string) =>
    s
      .split(',')[0]
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'punkt';
  return `sanftweg_${slug(from)}-${slug(to)}.gpx`;
}

export function downloadText(content: string, filename: string, mime = 'application/gpx+xml') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
