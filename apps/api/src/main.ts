import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { openDb } from '@popoche/db';
import { createApp } from './app';
import { hashPassword } from './auth';
import { systemClock, type Deps } from './deps';
import { ensureSnapshotsFresh, startScheduler } from './engine/jobs';

const isProd = process.env.NODE_ENV === 'production';
const password = process.env.POPOCHE_PASSWORD ?? (isProd ? undefined : 'popoche');
if (!password) {
  console.error('POPOCHE_PASSWORD est obligatoire en production.');
  process.exit(1);
}
if (!process.env.POPOCHE_PASSWORD)
  console.warn(
    '[popoche] POPOCHE_PASSWORD non défini : mot de passe de développement « popoche ».',
  );

const dbPath = resolve(process.env.POPOCHE_DB ?? join(process.cwd(), '../../data/popoche.db'));
const handle = openDb(dbPath);
const deps: Deps = {
  handle,
  clock: systemClock,
  version: { value: 0 },
  cache: new Map(),
  passwordHash: await hashPassword(password),
  secureCookies: process.env.POPOCHE_SECURE_COOKIES === 'true',
  // Connecteurs et boîte de dépôt à côté de la base (hors dépôt git, volume en prod).
  imports: {
    connectorsDir: resolve(
      process.env.POPOCHE_CONNECTORS_DIR ?? join(dirname(dbPath), 'connectors'),
    ),
    inboxDir: resolve(process.env.POPOCHE_INBOX_DIR ?? join(dirname(dbPath), 'inbox')),
  },
};

const app = createApp(deps);

// En production, l'API sert le front buildé.
const webDist = resolve(process.env.POPOCHE_WEB_DIST ?? join(process.cwd(), '../web/dist'));
if (existsSync(webDist)) {
  const index = readFileSync(join(webDist, 'index.html'), 'utf8');
  app.use('/assets/*', serveStatic({ root: webDist }));
  app.use('/fonts/*', serveStatic({ root: webDist }));
  app.get('/favicon.svg', serveStatic({ path: join(webDist, 'favicon.svg') }));
  app.get('*', (c) => (c.req.path.startsWith('/v1/') ? c.notFound() : c.html(index)));
}

ensureSnapshotsFresh(deps);
// Aucun cours inventé par défaut, y compris en dev (la base locale est une copie réelle).
// Démo uniquement : POPOCHE_SIMULATED_MARKET=on hors production.
const simulatedMarket = !isProd && process.env.POPOCHE_SIMULATED_MARKET === 'on';
const stop =
  process.env.POPOCHE_SCHEDULER === 'off' ? () => {} : startScheduler(deps, { simulatedMarket });
if (!simulatedMarket)
  console.log('[popoche] cours simulés désactivés : prix et taux viennent de l’ingestion.');

const port = Number(process.env.POPOCHE_PORT ?? process.env.PORT ?? 8787);
const server = serve(
  { fetch: app.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' },
  (info) => {
    console.log(`[popoche] API sur http://localhost:${info.port} — base ${dbPath}`);
  },
);

const shutdown = () => {
  stop();
  server.close();
  handle.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
