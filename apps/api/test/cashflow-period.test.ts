import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

const line = (id: string, date: string, type: string, amount: string, category: string) => ({
  external_id: id,
  account_external_id: 'cc',
  date,
  type,
  amount,
  category,
});

describe('flux sur une période (D88)', () => {
  it('moyenne mensuelle des mois complets, taux sur le total, année civile', async () => {
    const { call } = await makeApp('2026-06-15T10:00:00Z');
    await call('POST', '/v1/ingest', {
      source: 'banque-alpha',
      accounts: [{ external_id: 'cc', name: 'Compte courant', role: 'courant', currency: 'EUR' }],
      transactions: [
        line('s4', '2026-04-25', 'revenu', '3000', 'salaire'),
        line('d4', '2026-04-26', 'depense', '-1000', 'alimentation'),
        line('s5', '2026-05-25', 'revenu', '2000', 'salaire'),
        line('d5', '2026-05-26', 'depense', '-2000', 'alimentation'),
        line('d6', '2026-06-02', 'depense', '-500', 'alimentation'), // mois en cours : exclu des moyennes
      ],
    });
    const m = (await call('GET', '/v1/cashflow?month=2026-05')).json as J;
    expect(m).toMatchObject({ months: 1, from_month: '2026-05', income: { amount: '2000.00' } });

    const avg = (await call('GET', '/v1/cashflow?months=2')).json as J;
    expect(avg).toMatchObject({
      from_month: '2026-04',
      month: '2026-05',
      months: 2,
      income: { amount: '2500.00' },
      expenses: { amount: '1500.00' },
      saved: { amount: '1000.00' },
      savings_rate_pct: '40.00', // 2 000 / 5 000, et non la moyenne des taux (67 % et 0 %)
    });
    expect(avg.expenses_by_category[0]).toMatchObject({
      key: 'alimentation',
      value: { amount: '1500.00' },
    });

    const year = (await call('GET', '/v1/cashflow?year=2026')).json as J;
    expect(year).toMatchObject({
      from_month: '2026-01',
      month: '2026-05',
      months: 5,
      income: { amount: '1000.00' },
    });
  });
});
