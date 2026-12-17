import { test } from '@playwright/test';

/** Captures de chaque page : clair et sombre, desktop (1440 px) et mobile (390 px) → docs/screenshots/. */
const PAGES = [
  { name: 'patrimoine', path: '/?range=1A' },
  { name: 'investissements', path: '/investissements?range=1A' },
  { name: 'investissements-comparer', path: '/investissements?range=1A&view=comparer' },
  { name: 'flux', path: '/flux?range=1A' },
  { name: 'abonnements', path: '/abonnements?range=1A' },
  { name: 'reglages', path: '/reglages?range=1A' },
];
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 1000 },
  { name: '390', width: 390, height: 844 },
];

for (const theme of ['light', 'dark'] as const) {
  for (const vp of VIEWPORTS) {
    test(`captures ${theme} ${vp.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        storageState: 'test-results/.auth.json',
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.width < 600 ? 3 : 2,
        colorScheme: theme,
        reducedMotion: 'reduce',
        locale: 'fr-FR',
        timezoneId: 'Europe/Paris',
      });
      await context.addInitScript((t) => {
        localStorage.setItem('popoche.theme', t);
        localStorage.setItem('popoche.discreet', '0');
      }, theme);
      const page = await context.newPage();
      for (const p of PAGES) {
        await page.goto(p.path);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `docs/screenshots/${p.name}-${theme}-${vp.name}.png`,
          fullPage: true,
        });
      }
      await context.close();
    });
  }
}
