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
    // Évolution = épargne et apports + performance, au centime.
    const cents = (m: J) => Math.round(Number(m.amount) * 100);
    expect(cents(s.change)).toBe(cents(s.net) - cents(s.start_net));
    expect(cents(s.change)).toBe(cents(s.net_flows) + cents(s.variation));
    // Capital apporté : part de la valeur de début, l'écart final est la performance.
    const h = (await call('GET', '/v1/history?range=TOUT&metric=net')).json as J;
    const last = h.points[h.points.length - 1];
    expect(cents({ amount: last.value }) - cents({ amount: last.contributed })).toBe(
      cents(s.variation),
    );
  });

  it('positions : +/− value, variation, répartition par classe = 100 %', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const p = (await call('GET', '/v1/positions?range=TOUT')).json as J;
    const etf = p.classes.flatMap((c: J) => c.lines).find((l: J) => l.name === 'ETF Monde');
    // 10 × 110 = 1100 ; PRU frais inclus 100,1 → +99 (+9,89 %)
    expect(etf.value.amount).toBe('1100.00');
    expect(etf.unit_cost.amount).toBe('100.1');
    expect(etf.gain.amount).toBe('99.00');
    expect(etf.gain_pct).toBe('9.89');
    expect(etf.share_pct).toBe('100.00');
    expect(etf.total_value.amount).toBe('1100.00');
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

  it('évolution ventilée : par classe, puis par ligne avec le reste du patrimoine', async () => {
    const { call } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    const sum = (xs: string[]) => xs.reduce((a, x) => a + Number(x), 0);
    const root = (await call('GET', '/v1/history/breakdown?range=1A')).json as J;
    const series = root.series as J[];
    expect(series.every((s) => s.kind === 'class')).toBe(true);
    const last = (root.points as J[]).at(-1)!;
    const allocation = (await call('GET', '/v1/allocation?level=class')).json as J;
    expect(last.total).toBe((allocation.total as J).amount);
    expect(sum(last.values as string[])).toBeCloseTo(Number(last.total), 2);
    expect(last.class_total).toBeNull();

    const key = series[0]!.key as string;
    const one = (await call('GET', `/v1/history/breakdown?range=1A&class=${key}`)).json as J;
    expect((one.class as J).key).toBe(key);
    const kinds = (one.series as J[]).map((s) => s.kind);
    expect(kinds.filter((k) => k === 'rest').length).toBeLessThanOrEqual(1);
    const p = (one.points as J[]).at(-1)!;
    expect(sum(p.values as string[])).toBeCloseTo(Number(p.total), 2);
    expect(p.class_total).toBe((last.values as string[])[0]);
  });

  it('date de début d’analyse : borne la période TOUT, sans toucher aux données', async () => {
    const { call, tokens } = await makeApp();
    await call('POST', '/v1/ingest', miniBatch());
    expect((await call('GET', '/v1/settings')).json).toEqual({
      analysis_start: null,
      hidden_categories: [],
    });
    const before = (await call('GET', '/v1/summary?range=TOUT')).json as J;
    expect(before.start_date).toBeNull();

    const p = await call('PATCH', '/v1/settings', { analysis_start: '2026-03-01' });
    expect(p.json).toEqual({ analysis_start: '2026-03-01', hidden_categories: [] });
    const hc = await call('PATCH', '/v1/settings', { hidden_categories: ['primes'] });
    expect(hc.json).toEqual({ analysis_start: '2026-03-01', hidden_categories: ['primes'] });
    await call('PATCH', '/v1/settings', { hidden_categories: [] });
    expect(
      (await call('PATCH', '/v1/settings', { analysis_start: '2026-03-01' }, tokens.read)).status,
    ).toBe(403);
    const after = (await call('GET', '/v1/summary?range=TOUT')).json as J;
    expect(after.start_date).toBe('2026-03-01');
    expect((after.net as J).amount).toBe((before.net as J).amount);
    const h = (await call('GET', '/v1/history?range=TOUT')).json as J;
    expect(((h.points as J[])[0] as J).t).toBe('2026-03-01');

    await call('PATCH', '/v1/settings', { analysis_start: null });
    expect(((await call('GET', '/v1/summary?range=TOUT')).json as J).start_date).toBeNull();
    expect((await call('PATCH', '/v1/settings', { analysis_start: '01/03/2026' })).status).toBe(
      400,
    );
  });

  it('quote-part datée : ma part partout, « Pour autrui » dans les flux', async () => {
    const { call } = await makeApp();
    const leg = (g: string, account: string, date: string, amount: string) => ({
      external_id: `${g}-${account}`,
      account_external_id: account,
      date,
      type: 'virement_interne',
      amount,
      transfer_group: g,
    });
    const r = await call('POST', '/v1/ingest', {
      source: 'test-quote-part',
      accounts: [
        { external_id: 'cc', name: 'Courant', role: 'courant' },
        {
          external_id: 'joint',
          name: 'Compte commun',
          role: 'courant',
          ownership: [{ from: '2026-03-01', share: '0.5' }],
        },
        {
          external_id: 'crypto',
          name: 'Crypto',
          role: 'investissement',
          ownership: [{ from: '2026-01-01', share: '0.8' }],
        },
      ],
      transactions: [
        {
          external_id: 'a',
          account_external_id: 'cc',
          date: '2026-02-01',
          type: 'apport',
          amount: '1000',
        },
        leg('v1', 'cc', '2026-02-02', '-200'),
        leg('v1', 'joint', '2026-02-02', '200'),
        leg('v2', 'cc', '2026-03-05', '-200'),
        leg('v2', 'joint', '2026-03-05', '200'),
        {
          external_id: 'co',
          account_external_id: 'joint',
          date: '2026-03-05',
          type: 'apport',
          amount: '200',
        },
        {
          external_id: 'd',
          account_external_id: 'joint',
          date: '2026-03-06',
          type: 'depense',
          amount: '-100',
          category: 'alimentation',
        },
        leg('v3', 'cc', '2026-04-02', '-100'),
        leg('v3', 'crypto', '2026-04-02', '100'),
      ],
    });
    expect((r.json as J).errors).toEqual([]);

    const accts = (await call('GET', '/v1/accounts')).json as unknown as J[];
    const joint = accts.find((a) => a.name === 'Compte commun')!;
    expect(joint.total_value.amount).toBe('500.00');
    expect(joint.share_pct).toBe('50.00');
    expect(joint.value.amount).toBe('250.00');
    const s = (await call('GET', '/v1/summary?range=TOUT')).json as J;
    expect(s.net.amount).toBe('830.00'); // 500 + 250 + 80

    const feb = (await call('GET', '/v1/cashflow?month=2026-02')).json as J;
    expect(feb.for_others.amount).toBe('0.00');
    const mar = (await call('GET', '/v1/cashflow?month=2026-03')).json as J;
    expect(mar.expenses.amount).toBe('50.00');
    // cession 100 + (200 versés − 100 à moi) − 100 reçus du co-titulaire
    expect(mar.for_others.amount).toBe('100.00');
    expect(mar.saved.amount).toBe('-150.00');
    const apr = (await call('GET', '/v1/cashflow?month=2026-04')).json as J;
    expect(apr.invested.amount).toBe('80.00');
    expect(apr.for_others.amount).toBe('20.00');
    expect(apr.sankey.nodes.find((n: J) => n.id === 'others').value).toBe('20.00');

    const tx = ((await call('GET', `/v1/transactions?account=${joint.id}`)).json as J).items;
    expect(tx.find((t: J) => t.type === 'depense').share_pct).toBe('50.00');

    const patched = (await call('PATCH', `/v1/accounts/${joint.id}`, { ownership: [] })).json as J;
    expect(patched.value.amount).toBe('500.00');
    expect(patched.share_pct).toBe('100.00');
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
