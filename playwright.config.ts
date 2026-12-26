import { defineConfig } from '@playwright/test';

const PORT = 4329;

/**
 * Por defecto corre contra el build de producción (`npm run build` primero), como en
 * CI. Con E2E_URL usa un servidor que ya está andando, por ejemplo el de desarrollo.
 */
const runningUrl = process.env.E2E_URL;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: runningUrl ?? `http://localhost:${PORT}`,
    channel: 'chrome',
    locale: 'es-AR',
    viewport: { width: 390, height: 844 },
    contextOptions: { reducedMotion: 'reduce' },
    launchOptions: { args: ['--mute-audio'] },
    trace: 'retain-on-failure',
  },
  webServer: runningUrl
    ? undefined
    : {
        command: 'npm run preview',
        port: PORT,
        reuseExistingServer: false,
      },
});
