import { describe, expect, it } from 'vitest';
import { detectSubscriptions, type ChargeInput } from './subscriptions';

let n = 0;
const c = (date: string, merchant: string, amount: string): ChargeInput => ({
  id: `c${n++}`,
  date,
  merchant,
  amount,
  category: null,
});
const months = (merchant: string, amount: string, days: string[]) =>
  days.map((d) => c(d, merchant, amount));

describe('détection des charges récurrentes (D92)', () => {
  it('variantes d’un même marchand regroupées (même premier mot, même prix)', () => {
    const found = detectSubscriptions(
      [
        ...months('NUAGE.COM/BILL OMEGA', '2.99', ['2026-01-26', '2026-02-26']),
        ...months('Nuage.com/bill', '2.99', ['2026-03-26']),
        ...months('NUAGE OMEGA', '2.99', ['2026-04-26', '2026-05-26', '2026-06-26']),
        // Deux magasins d'une même enseigne, montants variables : pas fusionnés, pas détectés.
        ...months('EPICERIE BETA CENTRE', '7.46', ['2026-01-03']),
        ...months('EPICERIE BETA GARE', '52.10', ['2026-01-10']),
      ],
      '2026-07-01',
    );
    expect(found.map((f) => [f.merchant, f.occurrences, f.frequency])).toEqual([
      ['NUAGE OMEGA', 6, 'mensuel'],
    ]);
  });

  it('un achat ponctuel au même marchand ne coupe pas la série', () => {
    const found = detectSubscriptions(
      [
        ...months('NUAGE OMEGA', '2.99', ['2026-03-26', '2026-04-26', '2026-05-26']),
        c('2026-04-26', 'NUAGE OMEGA', '44.99'),
        c('2026-05-28', 'NUAGE OMEGA', '4.99'),
      ],
      '2026-06-01',
    );
    expect(found[0]).toMatchObject({ occurrences: 3, amount: '2.99' });
  });

  it('un mois sauté ne coupe pas la série (paiement absent des relevés)', () => {
    const found = detectSubscriptions(
      months('Pass Transport Sigma', '90.8', [
        '2026-06-03',
        '2026-07-03',
        '2026-08-03',
        '2026-09-03',
        '2026-11-03',
        '2026-12-03',
      ]),
      '2026-12-21',
    );
    expect(found[0]).toMatchObject({ occurrences: 6, frequency: 'mensuel', overdue: false });
  });

  it('arrêtée seulement après deux échéances manquées', () => {
    const subs = months('SERVICE KAPPA', '21.6', ['2026-09-07', '2026-10-07', '2026-11-07']);
    expect(detectSubscriptions(subs, '2026-12-21')[0]!.overdue).toBe(false); // décembre en retard
    expect(detectSubscriptions(subs, '2027-01-20')[0]!.overdue).toBe(true); // décembre et janvier
  });

  it('hausse de prix au fil des ans : la série actuelle compte, pas l’ancien prix', () => {
    const found = detectSubscriptions(
      [
        ...months('Operateur Delta', '3', ['2024-10-14', '2024-11-14', '2024-12-14', '2025-01-14']),
        ...months('Operateur Delta', '6', ['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-15']),
      ],
      '2026-12-21',
    );
    expect(found[0]).toMatchObject({ amount: '6', occurrences: 4, overdue: false });
  });
});
