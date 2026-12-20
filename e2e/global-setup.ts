import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from '@playwright/test';

const BASE_URL = 'http://localhost:8798';
export const PASSWORD = 'e2e-secret';

/** Peuple la base e2e de données fictives par le chemin agent (POST /v1/ingest), puis ouvre une session. */
export default async function globalSetup() {
  execFileSync('npx', ['tsx', 'scripts/seed/index.ts'], {
    stdio: 'inherit',
    env: { ...process.env, POPOCHE_E2E: '1', POPOCHE_URL: BASE_URL, POPOCHE_PASSWORD: PASSWORD },
  });
  const ctx = await request.newContext({ baseURL: BASE_URL });
  const res = await ctx.post('/v1/auth/login', { data: { password: PASSWORD } });
  if (!res.ok()) throw new Error(`Connexion e2e impossible : ${res.status()}`);
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/.auth.json', JSON.stringify(await ctx.storageState()));
  await ctx.dispose();
}
