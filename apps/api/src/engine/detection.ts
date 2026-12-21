import { and, eq, isNotNull } from 'drizzle-orm';
import {
  assignPayments,
  coverMonths,
  dec,
  inferDueDay,
  inferDueMonth,
  periodOf,
  merchantKey,
  detectSubscriptions,
  diffDays,
  displayName,
  addDays,
  dueDates,
  nextChargeDate,
  type ChargeInput,
  type Frequency,
} from '@popoche/core';
import { accounts, subscriptions, transactions, type Db, type SqliteDatabase } from '@popoche/db';
import { newId } from '../deps';
import { loadMarket } from './market';
import { applyRules } from './rules';

/**
 * Détection des abonnements sur les dépenses des comptes courants.
 * Crée les abonnements détectés (statut `detecte`, ou `arrete` s'ils ne sont plus prélevés),
 * met à jour montant, dates, historique et prélèvements rattachés des abonnements existants (détectés ou déclarés).
 * Ne modifie jamais un statut choisi par l'utilisateur, sauf actif/à arrêter → arrêté quand les prélèvements cessent.
 */
export function runDetection(
  db: Db,
  today: string,
  nested = false,
): { detected: number; created: number } {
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
  const relinks: { pattern: string; merchant: string; category: string | null }[] = [];
  // Charges connues, et séries arrêtées détectées dans ce même passage (premier import).
  const pool: Predecessor[] = [
    ...existing,
    ...detected
      .filter((x) => x.overdue && !byKey.has(x.merchantKey))
      .map((x) => ({
        merchant: x.merchant,
        merchantKey: x.merchantKey,
        frequency: x.frequency,
        amount: x.amount,
        expectedAmount: null,
        lastDate: x.lastDate,
        status: 'arrete' as const,
        endedOn: null,
        categoryKey: x.category,
      })),
  ];

  db.transaction((tx) => {
    for (const d of detected) {
      const cur = byKey.get(d.merchantKey);
      const found = d.chargeIds.map((id) => charges.find((x) => x.id === id)!);
      const months =
        d.frequency === 'mensuel'
          ? coverMonths(found.map((c) => c.date))
          : found.map((c) => c.date.slice(0, 7));
      const chargeList = found.map((c, i) => ({
        id: c.id,
        date: c.date,
        amount: c.amount,
        month: months[i]!,
      }));
      const common = {
        amount: d.amount,
        lastDate: d.lastDate,
        nextDate: d.nextDate,
        history: JSON.stringify(d.history),
        charges: JSON.stringify(chargeList),
      };
      // Même charge, nouveau libellé ou nouvelle banque (D94) : une charge connue s'est arrêtée
      // juste avant, à la même cadence et au même montant. Une règle relie le nouveau libellé.
      const heir = !cur ? successorOf(pool, d, found) : null;
      if (heir) {
        relinks.push({ pattern: d.merchant, merchant: heir.merchant, category: heir.categoryKey });
        continue;
      }
      if (!cur) {
        tx.insert(subscriptions)
          .values({
            id: newId(),
            merchant: d.merchant,
            merchantKey: d.merchantKey,
            name: displayName(d.merchant),
            categoryKey: dominantCategory(found) ?? d.category,
            currency: 'EUR',
            frequency: d.frequency,
            // Activation automatique (D94) : assez de paiements réguliers, aucun clic demandé.
            status: d.overdue ? 'arrete' : d.occurrences >= AUTO_ACTIVE ? 'actif' : 'detecte',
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
            : !d.overdue &&
                d.occurrences >= AUTO_ACTIVE &&
                (cur.status === 'detecte' || (cur.status === 'arrete' && !cur.endedOn))
              ? 'actif' // activée, ou reprise après un arrêt constaté par Popoche
              : !d.overdue && cur.status === 'arrete' && !cur.endedOn
                ? 'detecte'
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
    // Charges déclarées (D90) non détectées (paiements trop peu nombreux ou irréguliers) : tous les
    // paiements de leur marchand leur sont rattachés, au mois couvert ; prochaine date dérivée de la dernière.
    for (const s of existing) {
      if (detected.some((d) => d.merchantKey === s.merchantKey)) continue;
      const own = charges
        .filter((c) => merchantKey(c.merchant) === s.merchantKey && dec(c.amount).gt(0))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      if (s.origin === 'declaration' && own.length > 0) {
        const months =
          s.frequency === 'mensuel'
            ? coverMonths(own.map((c) => c.date))
            : own.map((c) => c.date.slice(0, 7));
        const last = own[own.length - 1]!;
        tx.update(subscriptions)
          .set({
            amount: last.amount,
            lastDate: last.date,
            nextDate: nextChargeDate(last.date, s.frequency as Frequency),
            charges: JSON.stringify(
              own.map((c, i) => ({ id: c.id, date: c.date, amount: c.amount, month: months[i]! })),
            ),
          })
          .where(eq(subscriptions.id, s.id))
          .run();
      } else if (s.lastDate) {
        tx.update(subscriptions)
          .set({ nextDate: nextChargeDate(s.lastDate, s.frequency as Frequency) })
          .where(eq(subscriptions.id, s.id))
          .run();
      }
    }
  });
  if (relinks.length && !nested) {
    const sqlite = (db as unknown as { $client: SqliteDatabase }).$client;
    const now = new Date().toISOString();
    for (const r of relinks)
      sqlite
        .prepare(
          'INSERT INTO rules (id, position, pattern, is_regex, category_key, merchant, created_at) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM rules), ?, 0, ?, ?, ?)',
        )
        .run(newId(), r.pattern, r.category, r.merchant, now);
    applyRules(sqlite);
    return runDetection(db, today, true);
  }
  assignDues(db, charges, today);
  return { detected: detected.length, created };
}

/** Seuil d'activation automatique : paiements réguliers d'une série (D94). */
const AUTO_ACTIVE = 4;

/** Catégorie la plus fréquente des paiements d'une charge. */
function dominantCategory(list: ChargeInput[]): string | null {
  const n = new Map<string, number>();
  for (const c of list) if (c.category) n.set(c.category, (n.get(c.category) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const PERIOD: Record<Frequency, number> = {
  hebdomadaire: 7,
  mensuel: 30.44,
  trimestriel: 91.31,
  annuel: 365.25,
};

/**
 * Charge existante que prolonge une série nouvellement détectée (D94) : même cadence, montant à
 * ±15 %, arrêtée (dernier paiement) avant le premier paiement de la série et à moins de trois
 * périodes. Une seule candidate, sinon aucune : on ne devine pas.
 */
type Predecessor = Pick<
  typeof subscriptions.$inferSelect,
  | 'merchant'
  | 'merchantKey'
  | 'frequency'
  | 'amount'
  | 'expectedAmount'
  | 'lastDate'
  | 'status'
  | 'endedOn'
  | 'categoryKey'
>;

function successorOf(
  pool: Predecessor[],
  d: { frequency: Frequency; amount: string; merchantKey: string },
  found: ChargeInput[],
): Predecessor | null {
  const first = found.map((c) => c.date).sort()[0]!;
  const matches = pool.filter((s) => {
    if (s.merchantKey === d.merchantKey) return false;
    if (s.status === 'ignore' || s.endedOn || s.frequency !== d.frequency || !s.lastDate)
      return false;
    if (s.lastDate >= first) return false;
    const ref = dec(s.expectedAmount ?? s.amount);
    if (ref.isZero() || dec(d.amount).minus(ref).abs().div(ref).gt(dec('0.15'))) return false;
    return diffDays(s.lastDate, first) <= PERIOD[d.frequency] * 3;
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** Montant le plus fréquent des 6 derniers paiements ; à égalité, le plus récent. */
function recentModal(list: ChargeInput[]): string {
  const recent = [...list].sort((a, b) => a.date.localeCompare(b.date)).slice(-6);
  const n = new Map<string, { count: number; last: number }>();
  recent.forEach((c, i) => {
    const k = dec(c.amount).toFixed(2);
    const cur = n.get(k) ?? { count: 0, last: -1 };
    n.set(k, { count: cur.count + 1, last: i });
  });
  return (
    [...n.entries()].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last)[0]?.[0] ?? '0'
  );
}

/**
 * Rattache chaque paiement d'une charge à son échéance théorique (D91) : jour d'échéance choisi ou
 * déduit (médiane circulaire), une échéance par paiement (sauf paiement en plusieurs fois), et les
 * remboursements du même marchand déduits de l'échéance la plus proche.
 */
function assignDues(db: Db, all: ChargeInput[], today: string): void {
  const refunds = new Map<string, ChargeInput[]>();
  for (const c of all)
    if (dec(c.amount).lt(0)) {
      const k = merchantKey(c.merchant);
      refunds.set(k, [...(refunds.get(k) ?? []), c]);
    }
  const byId = new Map(all.map((c) => [c.id, c]));
  db.transaction((tx) => {
    // Anti-doublons (D94) : un paiement n'appartient qu'à une charge. Priorité aux charges
    // déclarées, puis actives, puis à celles qui ont le plus de paiements.
    const rank = (s: typeof subscriptions.$inferSelect) =>
      (s.origin === 'declaration' ? 0 : 2) +
      (s.status === 'actif' || s.status === 'a_arreter' ? 0 : 1);
    const subs = tx
      .select()
      .from(subscriptions)
      .all()
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          (JSON.parse(b.charges) as unknown[]).length - (JSON.parse(a.charges) as unknown[]).length,
      );
    const used = new Set<string>();
    for (const s of subs) {
      const listed = (JSON.parse(s.charges) as { id: string }[])
        .map((c) => byId.get(c.id))
        .filter((c): c is ChargeInput => !!c && dec(c.amount).gt(0));
      // Tous les paiements du marchand, plus ceux retenus par la détection (variantes du libellé) :
      // une régularisation hors série (ex. 27,58 € au lieu de 35 €) reste une échéance (D93).
      const candidates = (
        s.status !== 'ignore'
          ? [
              ...new Map(
                [
                  ...listed,
                  ...all.filter(
                    (c) => dec(c.amount).gt(0) && merchantKey(c.merchant) === s.merchantKey,
                  ),
                ].map((c) => [c.id, c]),
              ).values(),
            ]
          : listed
      ).filter((c) => !used.has(c.id));
      // Un autre achat chez le même marchand (plateforme de paiement, magasin d'applications…)
      // n'est pas une échéance : seuls les paiements entre la moitié et une fois et demie du
      // montant de référence comptent (D93).
      const ref = s.expectedAmount ? dec(s.expectedAmount) : dec(recentModal(candidates));
      const paid = s.split
        ? candidates
        : candidates.filter(
            (c) => dec(c.amount).gte(ref.div(2)) && dec(c.amount).lte(ref.times(1.5)),
          );
      if (paid.length === 0) {
        // Doublon d'une autre charge : la détectée disparaît, sans toucher aux déclarées.
        if (listed.length > 0 && s.origin === 'detection' && s.status !== 'ignore')
          tx.update(subscriptions)
            .set({ status: 'ignore', charges: '[]' })
            .where(eq(subscriptions.id, s.id))
            .run();
        continue;
      }
      if (s.status !== 'ignore') for (const c of paid) used.add(c.id);
      const payments = [...paid, ...(refunds.get(s.merchantKey) ?? [])];
      const frequency = s.frequency as Frequency;
      const dates = paid.map((c) => c.date);
      const rule = {
        frequency,
        dueDay: s.dueDay ?? inferDueDay(dates, frequency),
        dueMonth: s.dueMonth ?? inferDueMonth(dates),
        split: s.split,
      };
      const assigned = assignPayments(payments, rule);
      const list = payments
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((c) => {
          const due = assigned.get(c.id)?.due ?? null;
          return {
            id: c.id,
            date: c.date,
            amount: c.amount,
            due,
            month: due ? periodOf(due, frequency).slice(0, 7) : c.date.slice(0, 7),
          };
        });
      // Fin automatique (D94), pour toutes les charges : deux échéances manquées après la dernière
      // payée (au-delà d'un délai d'une demi-période). Reprise si un paiement revient.
      const lastDue = list
        .map((c) => c.due)
        .filter((d): d is string => !!d)
        .sort()
        .at(-1);
      let status = s.status;
      if (lastDue && !s.endedOn) {
        const following = dueDates(rule, lastDue, addDays(today, 400)).filter((d) => d > lastDue);
        const grace = Math.ceil(PERIOD[frequency] / 2);
        const missed = following.filter((d) => addDays(d, grace) < today).length;
        if (missed >= 2 && (status === 'actif' || status === 'a_arreter' || status === 'detecte'))
          status = 'arrete';
        else if (missed < 2 && status === 'arrete')
          status = s.origin === 'declaration' ? 'actif' : status;
      }
      const lastPaid = paid
        .map((c) => c.date)
        .sort()
        .at(-1)!;
      tx.update(subscriptions)
        .set({ charges: JSON.stringify(list), status, lastDate: lastPaid })
        .where(eq(subscriptions.id, s.id))
        .run();
    }
  });
}
