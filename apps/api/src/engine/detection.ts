import { and, eq, isNotNull } from 'drizzle-orm';
import {
  dec,
  detectSubscriptions,
  nextChargeDate,
  type ChargeInput,
  type Frequency,
} from '@popoche/core';
import { accounts, subscriptions, transactions, type Db } from '@popoche/db';
import { newId } from '../deps';
import { loadMarket } from './market';

/**
 * Détection des abonnements sur les dépenses des comptes courants.
 * Crée les abonnements détectés (statut `detecte`, ou `arrete` s'ils ne sont plus prélevés),
 * met à jour montant, dates, historique et prélèvements rattachés des abonnements existants (détectés ou déclarés).
 * Ne modifie jamais un statut choisi par l'utilisateur, sauf actif/à arrêter → arrêté quand les prélèvements cessent.
 */
export function runDetection(db: Db, today: string): { detected: number; created: number } {
  const market = loadMarket(db);
  const rows = db
    .select({
      id: transactions.id,
      date: transactions.date,
      merchant: transactions.merchant,
      amount: transactions.amount,
      currency: transactions.currency,
      category: transactions.categoryKey,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(accounts.role, 'courant'),
        eq(transactions.type, 'depense'),
        isNotNull(transactions.merchant),
      ),
    )
    .all();

  const charges: ChargeInput[] = rows.map((r) => {
    const fx = market.fx(r.currency, r.date) ?? dec('1');
    return {
      id: r.id,
      date: r.date,
      merchant: r.merchant!,
      amount: dec(r.amount).neg().times(fx).toFixed(2),
      category: r.category,
    };
  });
  const detected = detectSubscriptions(charges, today);
  const existing = db.select().from(subscriptions).all();
  const byKey = new Map(existing.map((s) => [s.merchantKey, s]));
  let created = 0;

  db.transaction((tx) => {
    for (const d of detected) {
      const cur = byKey.get(d.merchantKey);
      const chargeList = d.chargeIds.map((id) => {
        const c = charges.find((x) => x.id === id)!;
        return { id, date: c.date, amount: c.amount };
      });
      const common = {
        amount: d.amount,
        lastDate: d.lastDate,
        nextDate: d.nextDate,
        history: JSON.stringify(d.history),
        charges: JSON.stringify(chargeList),
      };
      if (!cur) {
        tx.insert(subscriptions)
          .values({
            id: newId(),
            merchant: d.merchant,
            merchantKey: d.merchantKey,
            name: d.merchant,
            categoryKey: d.category,
            currency: 'EUR',
            frequency: d.frequency,
            status: d.overdue ? 'arrete' : 'detecte',
            origin: 'detection',
            ...common,
          })
          .run();
        created += 1;
      } else {
        const status =
          d.overdue &&
          (cur.status === 'actif' || cur.status === 'a_arreter' || cur.status === 'detecte')
            ? 'arrete'
            : cur.status;
        tx.update(subscriptions)
          .set({
            ...common,
            status,
            frequency: cur.origin === 'declaration' ? cur.frequency : d.frequency,
          })
          .where(eq(subscriptions.id, cur.id))
          .run();
      }
    }
    // Abonnements déclarés sans détection : prochaine date dérivée de la dernière.
    for (const s of existing) {
      if (detected.some((d) => d.merchantKey === s.merchantKey)) continue;
      if (s.lastDate) {
        tx.update(subscriptions)
          .set({ nextDate: nextChargeDate(s.lastDate, s.frequency as Frequency) })
          .where(eq(subscriptions.id, s.id))
          .run();
      }
    }
  });
  return { detected: detected.length, created };
}
