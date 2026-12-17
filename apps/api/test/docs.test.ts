import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

const doc = readFileSync(join(__dirname, '../../../docs/INGESTION.md'), 'utf8');
const blocks = (lang: string) =>
  [...doc.matchAll(new RegExp('```' + lang + '\\n([\\s\\S]*?)```', 'g'))].map((m) => m[1]!);

describe('docs/INGESTION.md : les exemples sont valides', () => {
  it('l’exemple JSON passe en dry-run sans erreur', async () => {
    const { call } = await makeApp();
    const example = JSON.parse(blocks('json')[0]!) as J;
    const r = (await call('POST', '/v1/ingest?dry_run=true', example)).json as J;
    expect(r.errors).toEqual([]);
    expect(r.stats.transactions.created).toBe(5);
  });

  it('les exemples CSV passent sans erreur', async () => {
    const { call } = await makeApp();
    const example = JSON.parse(blocks('json')[0]!) as J;
    await call('POST', '/v1/ingest', example);
    const [tx, prices, accounts] = blocks('csv');
    await call('POST', '/v1/ingest', {
      source: 'ma-banque',
      institutions: [{ external_id: 'bk', name: 'Ma Banque' }],
    });
    for (const [entity, csv] of [
      ['accounts', accounts],
      ['transactions', tx],
      ['prices', prices],
    ] as const) {
      const r = (
        await call(
          'POST',
          `/v1/ingest/csv?entity=${entity}&source=ma-banque`,
          csv!,
          undefined,
          'text/csv',
        )
      ).json as J;
      expect(r.errors, entity).toEqual([]);
    }
  });
});
