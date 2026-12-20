import type { LatLon, Waypoint } from '../core/types';

let wpSeq = 0;
export const newWaypoint = (pos: LatLon | null = null, label = ''): Waypoint => ({
  id: `wp${++wpSeq}`,
  pos,
  label,
});
