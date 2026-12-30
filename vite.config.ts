import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

/**
 * El preview local sirve las mismas cabeceras globales que el hosting, para que
 * las pruebas e2e detecten una CSP demasiado estricta.
 */
function globalHeaders(): Record<string, string> {
  const lines = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8').split(/\r?\n/);
  const start = lines.indexOf('/*');
  const headers: Record<string, string> = {};
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith(' ')) break;
    const separator = line.indexOf(':');
    headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return headers;
}

/**
 * Tras un despliegue, el hosting puede servir unos segundos el sw.js nuevo con el
 * index.html viejo. Con su huella, esa instalación falla y se reintenta después,
 * en vez de guardar un HTML que apunta a archivos que ya no existen.
 */
function htmlIntegrity(): string {
  const html = readFileSync(new URL('./dist/index.html', import.meta.url));
  return `sha384-${createHash('sha384').update(html).digest('base64')}`;
}

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Los .wasm van siempre en su propio archivo: la CSP no deja leerlos como data:.
  build: { target: ['es2022', 'safari16.4', 'chrome111'], assetsInlineLimit: 0 },
  worker: { format: 'es' },
  // Solo las usan los workers, donde Vite no las encuentra hasta que se abren.
  optimizeDeps: { include: ['mpg123-decoder', 'wasm-media-encoders'] },
  server: { port: 5183, strictPort: true },
  preview: { port: 4329, strictPort: true, headers: globalHeaders() },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // El registro lo hace src/core/pwa/update.ts, que decide cuándo recargar.
      injectRegister: false,
      registerType: 'prompt',
      strategies: 'generateSW',
      includeAssets: ['icons/*', 'fonts/*.woff2', 'theme-init.js', 'boot-check.js'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg,png,wasm}'],
        globIgnores: ['assets/404.html'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Corre al generar sw.js, con el index.html ya escrito.
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((entry) => (entry.url === 'index.html' ? { ...entry, integrity: htmlIntegrity() } : entry)),
          }),
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/\.txt$/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
      },
      manifest: {
        id: '/',
        name: 'FinalRound Studio',
        short_name: 'FR Studio',
        description: 'Prepará la música de tus shows y clases, en tu dispositivo.',
        lang: 'es',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0e1633',
        theme_color: '#0e1633',
        categories: ['music', 'utilities'],
        icons: [
          { src: '/icons/studio-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/studio-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/studio-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Hay tests que renderizan audio de verdad y en una máquina cargada pasan los 5 s.
    testTimeout: 20_000,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
