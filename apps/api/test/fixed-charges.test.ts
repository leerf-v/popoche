import { describe, expect, it } from 'vitest';
import { coverMonths } from '@popoche/core';
import { makeApp } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

describe('charges fixes (D90)', () => {
  it('chaque échéance mensuelle couvre un mois distinct', () => {
    expect(coverMonths(['2026-01-01', '2026-01-30', '2026-02-27', '2026-03-30'])).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    expect(coverMonths(['2026-01-05', '2026-02-05'])).toEqual(['2026-01', '2026-02']);
  });

  it('loyer rangé au mois couvert ; échéances avec statut, montants réels dans Flux', async () => {
    const { call } = await makeApp('2026-04-10T10:00:00Z');
    const rent = (id: string, date: string) => ({
      external_id: id,
      account_external_id: 'cc',
      date,
      type: 'depense',
      amount: '-960',
      category: 'loyer',
      merchant: 'Loyer',
    });
    await call('POST', '/v1/ingest', {
      source: 'banque-alpha',
      accounts: [{ external_id: 'cc', name: 'Compte courant', role: 'courant', currency: 'EUR' }],
      transactions: [
        {
          external_id: 's',
          account_external_id: 'cc',
          date: '2026-02-25',
          type: 'revenu',
          amount: '3000',
          category: 'salaire',
        },
        rent('l1', '2026-01-01'),
        rent('l2', '2026-01-30'),
        rent('l3', '2026-02-27'),
        rent('l4', '2026-03-30'),
      ],
    });
    const loyer = (cf: J) =>
      cf.expenses_by_category.find((c: J) => c.key === 'loyer')?.value.amount;
    // Payé le 30/01 pour février : janvier et février comptent chacun un loyer.
    expect(loyer((await call('GET', '/v1/cashflow?month=2026-01')).json)).toBe('960.00');
    expect(loyer((await call('GET', '/v1/cashflow?month=2026-02')).json)).toBe('960.00');

    const sub = ((await call('GET', '/v1/subscriptions')).json as J).items[0];
    expect(sub).toMatchObject({ name: 'Loyer', expected_amount: null });
    // Jour d'échéance déduit (médiane circulaire des 1, 30, 27, 30) : le 30, une échéance par mois.
    expect(sub.due_day).toBe(30);
    expect(sub.schedule.map((e: J) => [e.month, e.status])).toEqual([
      ['2025-12', 'payee'],
      ['2026-01', 'payee'],
      ['2026-02', 'payee'],
      ['2026-03', 'payee'],
    ]);
    // Loyer dû le 1er : le paiement du 30/01 couvre février, celui du 30/03 avril.
    await call('PATCH', `/v1/subscriptions/${sub.id}`, { due_day: 1 });
    const due1 = ((await call('GET', '/v1/subscriptions')).json as J).items[0];
    expect(due1.schedule.map((e: J) => e.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    // Montant attendu : indicatif, il change le statut des échéances, jamais les montants de Flux.
    const p = await call('PATCH', `/v1/subscriptions/${sub.id}`, { expected_amount: '900' });
    expect(p.status).toBe(200);
    const after = ((await call('GET', '/v1/subscriptions')).json as J).items[0];
    expect(after).toMatchObject({ expected_amount: '900', status: 'actif' });
    expect(after.schedule[0]).toMatchObject({ status: 'montant_different', amount: '960.00' });
    expect(loyer((await call('GET', '/v1/cashflow?month=2026-02')).json)).toBe('960.00');
  });

  it('déclarer une charge : la dépense réelle (règle) devient la dépense logique, rapprochée', async () => {
    const { call } = await makeApp('2026-04-10T10:00:00Z');
    const pay = (id: string, date: string, amount: string) => ({
      external_id: id,
      account_external_id: 'cc',
      date,
      type: 'depense',
      amount,
      label: `VIR SEPA ASSUR HABITAT GAMMA ${id}`,
    });
    await call('POST', '/v1/ingest', {
      source: 'banque-alpha',
      accounts: [{ external_id: 'cc', name: 'Compte courant', role: 'courant', currency: 'EUR' }],
      // Deux paiements seulement, irréguliers : rien n'est détecté automatiquement.
      transactions: [pay('a1', '2026-01-28', '-25'), pay('a2', '2026-03-03', '-27')],
    });
    expect(((await call('GET', '/v1/subscriptions')).json as J).items).toHaveLength(0);

    const r = await call('POST', '/v1/subscriptions', {
      name: 'Assurance habitation',
      pattern: 'assur habitat',
      category: 'logement',
      frequency: 'mensuel',
      due_day: 1,
      expected_amount: '25',
    });
    expect(r.status).toBe(201);
    const sub = ((await call('GET', '/v1/subscriptions')).json as J).items[0];
    expect(sub).toMatchObject({
      name: 'Assurance habitation',
      origin: 'declaration',
      expected_amount: '25',
      rules: [{ pattern: 'assur habitat' }],
    });
    expect(sub.schedule.map((e: J) => [e.month, e.status])).toEqual([
      ['2026-02', 'payee'],
      ['2026-03', 'montant_different'],
      ['2026-04', 'en_attente'], // échéance du 01/04 récente : paiement peut-être pas encore relevé
    ]);
    const jan = (await call('GET', '/v1/cashflow?month=2026-02')).json as J;
    expect(jan.expenses_by_category.find((c: J) => c.key === 'logement').value.amount).toBe(
      '25.00',
    );
  });
});
