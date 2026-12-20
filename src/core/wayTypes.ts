import type { Breakdown } from './types';

/** OSM-Tags (BRouter „WayTags“) → Wegtyp in Komoot-ähnlichen Kategorien. */
export function wayTypeFromOsm(tags: Record<string, string>): string {
  const hw = tags.highway ?? '';
  if (hw === 'cycleway' || tags.bicycle === 'designated') return 'Radweg';
  if (['primary', 'primary_link', 'trunk', 'trunk_link'].includes(hw)) return 'Hauptstraße';
  if (['secondary', 'secondary_link', 'tertiary', 'tertiary_link'].includes(hw))
    return tags['cycleway'] || tags['cycleway:right'] || tags['cycleway:both'] ? 'Straße mit Radweg' : 'Straße';
  if (['residential', 'living_street', 'unclassified', 'service', 'road'].includes(hw)) return 'Nebenstraße';
  if (hw === 'track') return 'Wirtschaftsweg';
  if (['path', 'footway', 'bridleway', 'steps', 'pedestrian'].includes(hw)) return 'Pfad / Fußweg';
  return 'Sonstiges';
}

export function surfaceFromOsm(tags: Record<string, string>): string {
  const s = tags.surface ?? '';
  if (['asphalt', 'concrete', 'concrete:plates', 'chipseal'].includes(s)) return 'Asphalt';
  if (['paved', 'paving_stones', 'sett', 'cobblestone', 'unhewn_cobblestone', 'concrete:lanes'].includes(s))
    return 'Pflaster / befestigt';
  if (['compacted', 'fine_gravel', 'gravel', 'pebblestone'].includes(s)) return 'Schotter';
  if (['unpaved', 'ground', 'dirt', 'earth', 'grass', 'mud', 'sand', 'wood'].includes(s)) return 'Naturbelag';
  if (!s && tags.tracktype === 'grade1') return 'Asphalt';
  if (!s && ['grade2', 'grade3'].includes(tags.tracktype ?? '')) return 'Schotter';
  if (!s && ['primary', 'secondary', 'tertiary', 'residential', 'cycleway'].includes(tags.highway ?? ''))
    return 'Asphalt';
  return 'Unbekannt';
}

export function parseTagString(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(' ')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

/** Valhalla trace_attributes: edge.use / road_class / surface → Kategorien. */
export function wayTypeFromValhalla(e: { use?: string; road_class?: string; cycle_lane?: string }): string {
  const use = e.use ?? '';
  if (use === 'cycleway') return 'Radweg';
  if (['footway', 'path', 'pedestrian', 'steps', 'mountain_bike', 'bridleway', 'sidewalk'].includes(use))
    return 'Pfad / Fußweg';
  if (use === 'track') return 'Wirtschaftsweg';
  const rc = e.road_class ?? '';
  const lane = e.cycle_lane && e.cycle_lane !== 'none';
  if (['motorway', 'trunk', 'primary'].includes(rc)) return lane ? 'Straße mit Radweg' : 'Hauptstraße';
  if (['secondary', 'tertiary'].includes(rc)) return lane ? 'Straße mit Radweg' : 'Straße';
  if (['unclassified', 'residential', 'service_other'].includes(rc)) return 'Nebenstraße';
  return 'Sonstiges';
}

export function surfaceFromValhalla(surface?: string): string {
  switch (surface) {
    case 'paved_smooth':
    case 'paved':
      return 'Asphalt';
    case 'paved_rough':
      return 'Pflaster / befestigt';
    case 'compacted':
    case 'gravel':
      return 'Schotter';
    case 'dirt':
    case 'path':
    case 'impassable':
      return 'Naturbelag';
    default:
      return 'Unbekannt';
  }
}

export function addTo(b: Breakdown, key: string, meters: number) {
  b[key] = (b[key] ?? 0) + meters;
}

export const WAYTYPE_COLORS: Record<string, string> = {
  Radweg: '#2e7d32',
  'Straße mit Radweg': '#66bb6a',
  Nebenstraße: '#9ccc65',
  Wirtschaftsweg: '#c0a060',
  Straße: '#ffa726',
  Hauptstraße: '#e53935',
  'Pfad / Fußweg': '#8d6e63',
  Sonstiges: '#9e9e9e',
  Asphalt: '#546e7a',
  'Pflaster / befestigt': '#90a4ae',
  Schotter: '#c8a165',
  Naturbelag: '#8d6e63',
  Unbekannt: '#cfd8dc',
};
