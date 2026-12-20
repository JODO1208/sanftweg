import type { LatLon } from '../core/types';
import { PHOTON_URL } from './config';
import { fetchJson } from './http';

export interface Place {
  pos: LatLon;
  title: string;
  subtitle: string;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function featureToPlace(f: PhotonFeature): Place | null {
  const c = f.geometry?.coordinates;
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const p = f.properties ?? {};
  const street = [str(p.street), str(p.housenumber)].filter(Boolean).join(' ');
  const name = str(p.name) || street || str(p.city) || 'Unbenannter Ort';
  const locality = str(p.district) && str(p.city) && str(p.district) !== name ? `${str(p.district)}, ${str(p.city)}` : str(p.city);
  const sub = [name !== street ? street : '', locality !== name ? locality : '', str(p.state), str(p.country)]
    .filter(Boolean)
    .join(', ');
  return { pos: { lat: c[1], lon: c[0] }, title: name.slice(0, 120), subtitle: sub.slice(0, 160) };
}

export async function searchPlaces(query: string, near?: LatLon, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim().slice(0, 200);
  if (q.length < 3) return [];
  const params = new URLSearchParams({ q, lang: 'de', limit: '6' });
  if (near) {
    params.set('lat', near.lat.toFixed(3));
    params.set('lon', near.lon.toFixed(3));
  }
  const res = await fetchJson<{ features?: PhotonFeature[] }>(`${PHOTON_URL}/api/?${params}`, { signal, timeoutMs: 10000 });
  return (res.features ?? []).map(featureToPlace).filter((p): p is Place => p !== null);
}

export async function reverseGeocode(pos: LatLon, signal?: AbortSignal): Promise<string> {
  const params = new URLSearchParams({ lat: pos.lat.toFixed(5), lon: pos.lon.toFixed(5), lang: 'de', limit: '1' });
  try {
    const res = await fetchJson<{ features?: PhotonFeature[] }>(`${PHOTON_URL}/reverse?${params}`, { signal, timeoutMs: 8000 });
    const place = res.features?.[0] ? featureToPlace(res.features[0]) : null;
    if (place) return place.subtitle ? `${place.title}, ${place.subtitle.split(', ').slice(0, 1).join('')}` : place.title;
  } catch {
    /* Koordinaten als Rückfall */
  }
  return `${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)}`;
}
