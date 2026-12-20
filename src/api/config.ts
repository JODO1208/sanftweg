/**
 * Endpunkte der öffentlichen OSM-Dienste. Alle sind ohne API-Key nutzbar;
 * es gibt bewusst keine Secrets im Frontend. Für viel Verkehr eigene
 * Instanzen betreiben und per .env (VITE_…) eintragen.
 */
const trim = (s: string) => s.replace(/\/+$/, '');

export const VALHALLA_URL = trim(import.meta.env.VITE_VALHALLA_URL || 'https://valhalla1.openstreetmap.de');
export const BROUTER_URL = trim(import.meta.env.VITE_BROUTER_URL || 'https://brouter.de/brouter');
export const PHOTON_URL = trim(import.meta.env.VITE_PHOTON_URL || 'https://photon.komoot.io');
