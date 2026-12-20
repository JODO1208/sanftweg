/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_VALHALLA_URL?: string;
  readonly VITE_BROUTER_URL?: string;
  readonly VITE_PHOTON_URL?: string;
}
