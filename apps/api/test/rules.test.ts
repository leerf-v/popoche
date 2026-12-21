import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

const tx = (id: string, date: string, amount: string, label: string, extra: J = {}) => ({
  external_id: id,
  account_external_id: 'cc',
  date,
  type: amount.startsWith('-') ? 'depense' : 'revenu',
  amount,
  label,
  ...extra,
});

const lot = () => ({
  source: 'banque-alpha',
  accounts: [{ external_id: 'cc', name: 'Compte courant', role: 'courant', currency: 'EUR' }],
  transactions: [
    tx('t1', '2026-03-05', '-9.99', 'PRLV STREAMFLIX 0321'),
    tx('t2', '2026-04-05', '-9.99', 'PRLV STREAMFLIX 0421'),
    tx('t3', '2026-05-05', '-9.99', 'PRLV STREAMFLIX 0521'),
    tx('t4', '2026-05-10', '-42.10', 'CARTE PRIMEUR DU COIN 10/05'),
    tx('t5', '2026-05-12', '-18.30', 'CARTE PRIMEUR DU COIN 12/05'),
    tx('t6', '2026-05-15', '2500', 'VIR SALAIRE MAI', { category: 'salaire' }),
    tx('t7', '2026-05-20', '12', 'AVOIR PRIMEUR DU COIN', { category: 'remboursements' }),
  ],
});

async function setup() {
  const ctx = await makeApp('2026-06-15T10:00:00Z');
  await ctx.call('POST', '/v1/ingest', lot());
  const cat = () =>
    Object.fromEntries(
      (
        ctx.deps.handle.sqlite
          .prepare('SELECT external_id, category_key, merchant FROM transactions')
          .all() as J[]
      ).map((r) => [r.external_id, [r.category_key, r.merchant]]),
    );
  return { ...ctx, cat };
}

describe('règles de classement (D87)', () => {
  it('« à classer » regroupé par libellé, sans les numéros', async () => {
    const { call } = await setup();
    const u = (await call('GET', '/v1/unclassified?from=2026-05-01&to=2026-05-31')).json as J;
    expect(u).toMatchObject({ count: 3, total: { amount: '-70.39' } });
    expect(u.items.map((i: J) => [i.key, i.count])).toEqual([
      ['CARTE PRIMEUR DU COIN', 2],
      ['PRLV STREAMFLIX', 1],
    ]);
  });

  it('une règle reclasse tout l’historique, seulement les lignes de son type', async () => {
    const { call, cat } = await setup();
    const r = await call('POST', '/v1/rules', { pattern: 'primeur', category: 'alimentation' });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ position: 0, matches: 2 });
    const c = cat();
    expect(c.t4![0]).toBe('alimentation');
    expect(c.t5![0]).toBe('alimentation');
    expect(c.t7![0]).toBe('remboursements'); // revenu : une règle de dépense ne s'y applique pas

    // Réingérer le même lot ne défait rien et ne modifie rien.
    const again = (await call('POST', '/v1/ingest', lot())).json as J;
    expect(again.stats.transactions).toMatchObject({ updated: 0, unchanged: 7 });
    expect(cat().t4![0]).toBe('alimentation');

    // Supprimer la règle rend le classement d’origine.
    await call('DELETE', `/v1/rules/${r.json.id}`);
    expect(cat().t4![0]).toBe('a_classer');
  });

  it('un marchand imposé fait apparaître l’abonnement, rétroactivement', async () => {
    const { call, cat } = await setup();
    expect(((await call('GET', '/v1/subscriptions')).json as J).items).toHaveLength(0);
    await call('POST', '/v1/rules', {
      pattern: 'streamflix\\s+\\d{4}',
      is_regex: true,
      category: 'loisirs_culture',
      merchant: 'Streamflix',
    });
    expect(cat().t1).toEqual(['loisirs_culture', 'Streamflix']);
    const subs = ((await call('GET', '/v1/subscriptions')).json as J).items as J[];
    expect(subs.map((s) => [s.merchant, s.frequency])).toEqual([['Streamflix', 'mensuel']]);
  });

  it('ordre : la première règle l’emporte ; une catégorie choisie à la main reste', async () => {
    const { call, cat, deps } = await setup();
    await call('POST', '/v1/rules', { pattern: 'primeur', category: 'alimentation' });
    const first = await call('POST', '/v1/rules', {
      pattern: 'coin 12',
      category: 'restaurants_sorties',
      position: 0,
    });
    expect(cat().t5![0]).toBe('restaurants_sorties');
    expect(cat().t4![0]).toBe('alimentation');
    const id = (
      deps.handle.sqlite.prepare("SELECT id FROM transactions WHERE external_id = 't4'").get() as J
    ).id;
    await call('PATCH', `/v1/transactions/${id}`, { category: 'shopping' });
    await call('PATCH', `/v1/rules/${first.json.id}`, { position: 5 });
    expect(cat().t4![0]).toBe('shopping');
    expect(cat().t5![0]).toBe('alimentation');
  });

  it('refuse une regex invalide ou une règle sans effet', async () => {
    const { call } = await setup();
    expect(
      (await call('POST', '/v1/rules', { pattern: '(', is_regex: true, category: 'alimentation' }))
        .json,
    ).toMatchObject({ error: { code: 'invalid_pattern' } });
    expect((await call('POST', '/v1/rules', { pattern: 'x' })).json).toMatchObject({
      error: { code: 'empty_rule' },
    });
    expect(
      (await call('POST', '/v1/rules', { pattern: 'x', category: 'inconnue' })).json,
    ).toMatchObject({ error: { code: 'unknown_category' } });
  });
});
