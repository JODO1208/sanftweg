import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

/**
 * Content-Security-Policy nur im Produktions-Build setzen (der Dev-Server
 * braucht Inline-Skripte für Hot Reload). Erlaubt sind ausschließlich die
 * genutzten OSM-Dienste.
 */
function buildCsp(env: Record<string, string>): string {
  const origin = (u: string | undefined, fallback: string) => {
    try {
      return new URL(u || fallback).origin;
    } catch {
      return new URL(fallback).origin;
    }
  };
  const connect = [
    origin(env.VITE_VALHALLA_URL, 'https://valhalla1.openstreetmap.de'),
    origin(env.VITE_BROUTER_URL, 'https://brouter.de'),
    origin(env.VITE_PHOTON_URL, 'https://photon.komoot.io'),
  ];
  return [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile-cyclosm.openstreetmap.fr https://*.tile.opentopomap.org",
  `connect-src 'self' ${connect.join(' ')}`,
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  ].join('; ');
}

function cspPlugin(csp: string): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

// GitHub Pages liefert die App unter /sanftweg/ aus; lokal unter /.
export default defineConfig(({ command, mode, isPreview }) => ({
  base: command === 'build' || isPreview ? (process.env.BASE_PATH ?? '/sanftweg/') : '/',
  plugins: [react(), cspPlugin(buildCsp(loadEnv(mode, process.cwd(), 'VITE_')))],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5181, strictPort: true },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}));
