import { defineConfig, devices } from '@playwright/test';

const PORT = 8798;
export const BASE_URL = `http://localhost:${PORT}`;

/**
 * E2E sur le build de production (API qui sert le front), base dédiée peuplée par le seed via l'API.
 * `pnpm build` doit avoir été lancé (fait par `pnpm test:e2e`).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: BASE_URL,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    reducedMotion: 'reduce',
    storageState: 'test-results/.auth.json',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    },
  ],
  webServer: {
    command: `rm -f data/e2e.db data/e2e.db-wal data/e2e.db-shm && cd apps/api && NODE_ENV=production POPOCHE_PASSWORD=e2e-secret POPOCHE_PORT=${PORT} POPOCHE_DB=../../data/e2e.db POPOCHE_SCHEDULER=off POPOCHE_WEB_DIST=../web/dist node dist/main.mjs`,
    url: `${BASE_URL}/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
