/**
 * Données fictives des tests E2E et des captures : génère le jeu déterministe et l'injecte via
 * POST /v1/ingest (chemin agent), jamais directement en base. Lancé uniquement par e2e/global-setup,
 * vers l'instance E2E jetable : refuse de tourner sans POPOCHE_E2E=1 (jamais vers une vraie base).
 */
import { todayParis, type IngestResultT } from '@popoche/core';
import { generate } from './generate';

if (process.env.POPOCHE_E2E !== '1' || !process.env.POPOCHE_URL) {
  console.error('Données fictives réservées aux tests E2E (pnpm test:e2e).');
  process.exit(1);
}
const BASE = process.env.POPOCHE_URL;
const PASSWORD = process.env.POPOCHE_PASSWORD ?? 'popoche';
const SOURCE = 'demo';

async function request(
  path: string,
  init: RequestInit & { cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  if (init.body) headers.set('content-type', 'application/json');
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok)
    throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res;
}

/** Jeton fourni (POPOCHE_TOKEN), sinon session par mot de passe puis jeton dédié « seed ». */
async function getToken(): Promise<string> {
  const login = await request('/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password: PASSWORD }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Pas de cookie de session.');
  const tokens = (await (await request('/v1/tokens', { cookie })).json()) as {
    id: string;
    name: string;
  }[];
  for (const t of tokens.filter((x) => x.name === 'seed'))
    await request(`/v1/tokens/${t.id}`, { method: 'DELETE', cookie });
  const { token } = (await (
    await request('/v1/tokens', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ name: 'seed', scopes: ['read', 'write'] }),
    })
  ).json()) as { token: string };
  return token;
}

async function main() {
  // 1. Authentification (jeton d'agent, scope write).
  const token = await getToken();

  // 2. Génération déterministe puis ingestion par lots, dans l'ordre des dépendances.
  const today = todayParis();
  const data = generate(today);
  const batches = [
    { label: 'Référentiel (établissements, comptes, actifs, abonnements)', body: data.reference },
    { label: 'Marché (cours quotidiens et taux de change)', body: data.market },
    { label: 'Mouvements et valorisations', body: data.movements },
  ];
  let created = 0;
  let failed = 0;
  for (const b of batches) {
    const started = Date.now();
    const res = (await (
      await request('/v1/ingest', {
        method: 'POST',
        token,
        body: JSON.stringify({ source: SOURCE, label: b.label, ...b.body }),
      })
    ).json()) as IngestResultT;
    const line = Object.entries(res.stats)
      .map(
        ([k, s]) =>
          `${k} +${s.created} ~${s.updated} =${s.unchanged}${s.errors ? ` !${s.errors}` : ''}`,
      )
      .join(' · ');
    console.log(`✓ ${b.label} (${Date.now() - started} ms)\n  ${line}`);
    for (const s of Object.values(res.stats)) created += s.created;
    for (const e of res.errors.slice(0, 10))
      console.error(
        `  ✗ ${e.entity}[${e.index}] ${e.external_id ?? ''} ${e.code} : ${e.message} ${e.hint ?? ''}`,
      );
    failed += res.errors.length;
  }
  console.log(
    created === 0
      ? 'Aucune création : la base était déjà à jour (idempotence).'
      : `${created} éléments créés.`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  console.error(`L'API est-elle joignable sur ${BASE} ? (pnpm dev, ou POPOCHE_URL dans .env)`);
  process.exit(1);
});
