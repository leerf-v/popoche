import { describe, expect, it } from 'vitest';
import { makeApp, miniBatch } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

describe('ingestion', () => {
  it('crée, puis ré-ingère sans doublon (idempotence)', async () => {
    const { call } = await makeApp();
    const r1 = await call('POST', '/v1/ingest', miniBatch());
    expect(r1.status).toBe(200);
    const j1 = r1.json as J;
    expect(j1.errors).toEqual([]);
    expect(j1.applied).toBe(true);
    expect(j1.stats.transactions.created).toBe(12);
    const r2 = await call('POST', '/v1/ingest', miniBatch());
    const j2 = r2.json as J;
    for (const s of Object.values(j2.stats) as J[]) {
      expect(s.created).toBe(0);
      expect(s.updated).toBe(0);
    }
    expect(j2.stats.transactions.unchanged).toBe(12);
  });

  it('dry-run : ne rien écrire et annoncer ce qui serait créé', async () => {
    const { call } = await makeApp();
    const r = (await call('POST', '/v1/ingest?dry_run=true', miniBatch())).json as J;
    expect(r.dry_run).toBe(true);
    expect(r.applied).toBe(false);
    expect(r.stats.accounts.created).toBe(4);
    const tx = (await call('GET', '/v1/transactions')).json as J;
    expect(tx.items).toHaveLength(0);
  });

  it('erreurs par élément avec hint ; atomic=true bloque tout', async () => {
    const { call } = await makeApp();
    const bad = miniBatch();
    bad.transactions.push({
      external_id: 'x',
      account_external_id: 'inconnu',
      date: '2026-01-01',
      type: 'depense',
      amount: '-1',
    });
    bad.transactions.push({
      external_id: 'y',
      account_external_id: 'cc',
      date: '2026-13-01',
      type: 'depense',
      amount: '-1',
    });
    bad.transactions.push({
      external_id: 'z',
      account_external_id: 'cto',
      date: '2026-01-05',
      type: 'achat',
      asset_external_id: 'etf',
      quantity: '-1',
      amount: '-10',
    });
    const atomic = (await call('POST', '/v1/ingest?atomic=true', bad)).json as J;
    expect(atomic.applied).toBe(false);
    expect(atomic.errors).toHaveLength(3);
    const codes = atomic.errors.map((e: J) => e.code);
    expect(codes).toEqual(['reference_not_found', 'validation_error', 'sign_mismatch']);
    for (const e of atomic.errors) expect(e.hint).toBeTruthy();
    expect(((await call('GET', '/v1/accounts')).json as unknown as J[]).length).toBe(0);
    const partial = (await call('POST', '/v1/ingest', bad)).json as J;
    expect(partial.applied).toBe(true);
    expect(partial.stats.transactions.created).toBe(12);
    expect(partial.stats.transactions.errors).toBe(3);
  });

  it('refuse un nombre JSON pour un montant, avec un message explicite', async () => {
    const { call } = await makeApp();
    const r = (
      await call('POST', '/v1/ingest', {
        source: 's',
        institutions: [{ external_id: 'b', name: 'B' }],
        accounts: [{ external_id: 'a', name: 'A', role: 'courant' }],
        transactions: [
          {
            external_id: 't',
            account_external_id: 'a',
            date: '2026-01-01',
            type: 'revenu',
            amount: 12.5,
          },
        ],
      })
    ).json as J;
    expect(r.errors[0].path).toBe('amount');
  });

  it('CSV équivalent au JSON', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', {
      source: 'csv',
      accounts: [{ external_id: 'cc', name: 'Courant', role: 'courant' }],
    });
    const csv =
      'external_id;account_external_id;date;type;amount;category;merchant;label\nt1;cc;2026-06-01;depense;-12.50;alimentation;Boulangerie;"Pain; croissants"\nt2;cc;2026-06-02;revenu;100;autres_revenus;;\n';
    const r = (
      await call(
        'POST',
        '/v1/ingest/csv?entity=transactions&source=csv',
        csv,
        undefined,
        'text/csv',
      )
    ).json as J;
    expect(r.errors).toEqual([]);
    expect(r.stats.transactions.created).toBe(2);
    const list = (await call('GET', '/v1/transactions')).json as J;
    expect(list.items.find((t: J) => t.external_id === 't1').label).toBe('Pain; croissants');
  });

  it('journal des imports et annulation complète d’un lot', async () => {
    const { call } = await makeApp();
    const r1 = (await call('POST', '/v1/ingest', miniBatch())).json as J;
    const update = miniBatch();
    update.transactions[1]!.amount = '-950';
    const r2 = (await call('POST', '/v1/ingest', update)).json as J;
    expect(r2.stats.transactions.updated).toBe(1);
    const batches = (await call('GET', '/v1/import-batches')).json as unknown as J[];
    expect(batches).toHaveLength(2);
    expect(batches[0]!.id).toBe(r2.batch_id);
    const c2 = await call('DELETE', `/v1/import-batches/${r2.batch_id}`);
    expect(c2.status).toBe(200);
    const tx = (await call('GET', '/v1/transactions?q=Loyer')).json as J;
    expect(tx.items[0].amount).toBe('-900');
    const c1 = await call('DELETE', `/v1/import-batches/${r1.batch_id}`);
    expect(c1.status).toBe(200);
    expect(((await call('GET', '/v1/transactions')).json as J).items).toHaveLength(0);
    expect((await call('DELETE', `/v1/import-batches/${r1.batch_id}`)).status).toBe(409);
  });
});

describe('authentification et scopes', () => {
  it('refuse sans jeton, refuse l’écriture à un jeton read', async () => {
    const { app, call, tokens } = await makeApp();
    const anon = await app.request('/v1/summary');
    expect(anon.status).toBe(401);
    const body = (await anon.json()) as J;
    expect(body.error.hint).toBeTruthy();
    expect((await call('GET', '/v1/summary', undefined, tokens.read)).status).toBe(200);
    expect((await call('POST', '/v1/ingest', miniBatch(), tokens.read)).status).toBe(403);
  });

  it('session par mot de passe', async () => {
    const { app } = await makeApp();
    const bad = await app.request('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password: 'x' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(bad.status).toBe(401);
    const ok = await app.request('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password: 'secret' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    expect((await app.request('/v1/summary', { headers: { cookie } })).status).toBe(200);
  });
});

describe('lecture', () => {
  it('résumé : net = brut − dettes, variation et TWR', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const s = (await call('GET', '/v1/summary?range=TOUT')).json as J;
    expect(s.debts.amount).toBe('9000.00');
    expect(Number(s.gross.amount) - Number(s.debts.amount)).toBeCloseTo(Number(s.net.amount), 2);
    expect(s.variation_pct).not.toBeNull();
  });

  it('positions : +/− value, variation, répartition par classe = 100 %', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const p = (await call('GET', '/v1/positions?range=TOUT')).json as J;
    const etf = p.classes.flatMap((c: J) => c.lines).find((l: J) => l.name === 'ETF Monde');
    // 10 × 110 = 1100 ; PRU 100 hors frais → +100 (+10 %)
    expect(etf.value.amount).toBe('1100.00');
    expect(etf.gain.amount).toBe('100.00');
    expect(etf.gain_pct).toBe('10.00');
    expect(etf.fees.amount).toBe('1.00');
    // ligne USD perdante : 8 × 40 × 0.92 = 294.40 ; coût 8 × 50 × 0.90 = 360
    const us = p.classes.flatMap((c: J) => c.lines).find((l: J) => l.name === 'Action US');
    expect(us.value.amount).toBe('294.40');
    expect(us.gain.amount).toBe('-65.60');
    const sum = p.classes.reduce((a: number, c: J) => a + Number(c.allocation_pct), 0);
    expect(sum).toBeCloseTo(100, 1);
  });

  it('flux : virements internes exclus, investi compté, Sankey équilibré', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const jan = (await call('GET', '/v1/cashflow?month=2026-01')).json as J;
    expect(jan.income.amount).toBe('0.00');
    expect(jan.invested.amount).toBe('1500.00');
    const jun = (await call('GET', '/v1/cashflow?month=2026-06')).json as J;
    expect(jun.expenses.amount).toBe('1020.40');
    const into = jun.sankey.links
      .filter((l: J) => l.target === 'center')
      .reduce((a: number, l: J) => a + Number(l.value), 0);
    const out = jun.sankey.links
      .filter((l: J) => l.source === 'center')
      .reduce((a: number, l: J) => a + Number(l.value), 0);
    expect(into).toBeCloseTo(out, 2);
  });

  it('recatégorisation : non écrasée par une ré-ingestion', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const t = ((await call('GET', '/v1/transactions?q=March')).json as J).items[0];
    const r = await call('PATCH', `/v1/transactions/${t.id}`, { category: 'restaurants_sorties' });
    expect((r.json as J).category.key).toBe('restaurants_sorties');
    await call('POST', '/v1/ingest', miniBatch());
    const again = ((await call('GET', '/v1/transactions?q=March')).json as J).items[0];
    expect(again.category.key).toBe('restaurants_sorties');
  });

  it('OpenAPI, schéma d’ingestion et llms.txt publics ou documentés', async () => {
    const { app, call } = await makeApp();
    const spec = (await (await app.request('/v1/openapi.json')).json()) as J;
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/v1/summary', '/v1/ingest', '/v1/positions']),
    );
    const schema = (await call('GET', '/v1/ingest/schema')).json as J;
    expect(schema.properties.transactions).toBeTruthy();
    expect(await (await app.request('/llms.txt')).text()).toContain('/v1/ingest');
  });

  it('erreur structurée sur paramètre invalide', async () => {
    const { call } = await makeApp();
    const r = await call('GET', '/v1/summary?range=2A');
    expect(r.status).toBe(400);
    expect((r.json as J).error.path).toBe('range');
  });
});
