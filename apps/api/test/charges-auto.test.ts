import { describe, expect, it } from 'vitest';
import { displayName } from '@popoche/core';
import { makeApp } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

const pay = (
  id: string,
  date: string,
  amount: string,
  merchant: string,
  category = 'a_classer',
) => ({
  external_id: id,
  account_external_id: 'cc',
  date,
  type: 'depense',
  amount,
  merchant,
  label: `PRLV ${merchant}`,
  category,
});
const months = (
  prefix: string,
  from: number,
  to: number,
  amount: string,
  merchant: string,
  cat?: string,
) =>
  Array.from({ length: to - from + 1 }, (_, i) => {
    const m = String(from + i).padStart(2, '0');
    return pay(`${prefix}${m}`, `2026-${m}-05`, amount, merchant, cat);
  });

async function setup(now: string, transactions: J[]) {
  const ctx = await makeApp(now);
  await ctx.call('POST', '/v1/ingest', {
    source: 'banque-alpha',
    accounts: [{ external_id: 'cc', name: 'Compte courant', role: 'courant', currency: 'EUR' }],
    transactions,
  });
  const subs = async () => ((await ctx.call('GET', '/v1/subscriptions')).json as J).items as J[];
  return { ...ctx, subs };
}

describe('charges automatiques (D94)', () => {
  it('nom par défaut : le libellé nettoyé, sans table de noms', () => {
    expect(displayName('SERVICE KAPPA* ABO 20260105')).toBe('Service Kappa Abo');
    expect(displayName('Opérateur Delta -')).toBe('Opérateur Delta');
  });

  it('activée d’elle-même au 4e paiement régulier, proposée avant', async () => {
    const three = await setup('2026-04-10T10:00:00Z', months('a', 1, 3, '-9.99', 'STREAM OMEGA'));
    expect((await three.subs())[0]).toMatchObject({ name: 'Stream Omega', status: 'detecte' });
    const four = await setup('2026-05-10T10:00:00Z', months('a', 1, 4, '-9.99', 'STREAM OMEGA'));
    expect((await four.subs())[0]).toMatchObject({ status: 'actif' });
  });

  it('nouveau libellé ou nouvelle banque : la charge continue, sans doublon', async () => {
    const { subs, call } = await setup('2026-09-10T10:00:00Z', [
      ...months('a', 1, 4, '-30', 'OPERATEUR DELTA'),
      ...months('b', 5, 9, '-30', 'DELTA TELECOM SA'),
    ]);
    const list = (await subs()).filter((s) => s.status !== 'ignore');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Operateur Delta', status: 'actif' });
    expect(list[0]!.schedule.map((e: J) => e.status)).toEqual(Array(9).fill('payee'));
    const rules = (await call('GET', '/v1/rules')).json as unknown as J[];
    expect(rules[0]).toMatchObject({ pattern: 'DELTA TELECOM SA', merchant: 'OPERATEUR DELTA' });
  });

  it('fin automatique après deux échéances manquées, même pour une charge déclarée', async () => {
    const { subs, call } = await setup(
      '2026-09-20T10:00:00Z',
      months('a', 1, 6, '-40', 'CLUB SIGMA'),
    );
    const id = (await subs())[0]!.id;
    await call('PATCH', `/v1/subscriptions/${id}`, { name: 'Salle de sport', due_day: 5 });
    expect((await subs())[0]).toMatchObject({ origin: 'declaration', status: 'arrete' });
  });

  it('la catégorie de la charge s’applique à ses paiements dans Flux', async () => {
    const { subs, call } = await setup(
      '2026-05-10T10:00:00Z',
      months('a', 1, 4, '-9.99', 'STREAM OMEGA'),
    );
    const id = (await subs())[0]!.id;
    await call('PATCH', `/v1/subscriptions/${id}`, { category: 'loisirs_culture' });
    const cf = (await call('GET', '/v1/cashflow?month=2026-03')).json as J;
    expect(cf.expenses_by_category.map((c: J) => c.key)).toEqual(['loisirs_culture']);
  });
});
