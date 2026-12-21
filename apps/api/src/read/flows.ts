import { and, asc, desc, eq, gte, inArray, like, lte, or, sql } from 'drizzle-orm';
import {
  ONE,
  ZERO,
  addDays,
  addMonthsToMonth,
  annualCost,
  computeCashflow,
  dec,
  dueDates,
  inferDueDay,
  inferDueMonth,
  merchantKey,
  periodOf,
  money,
  monthBounds,
  nextChargeDate,
  ownershipTransfers,
  parseOwnership,
  pct,
  ratio,
  shareAt,
  type AccountRole,
  type CashflowT,
  type CashflowTrendT,
  type CashflowTx,
  type Dec,
  type DueRule,
  type Frequency,
  type SubscriptionListT,
  type TransactionListT,
  type TransactionType,
} from '@popoche/core';
import {
  accounts,
  assetClasses,
  assets,
  categories,
  dailySnapshots,
  subscriptions,
  transactions,
  type Db,
} from '@popoche/db';
import { memo, type Deps } from '../deps';
import { eur, marketOf } from './portfolio';

function categoryMap(db: Db) {
  return new Map(
    db
      .select()
      .from(categories)
      .all()
      .map((c) => [c.key, c]),
  );
}

type Instalment = {
  due: string;
  month: string;
  status: 'payee' | 'montant_different' | 'manquante' | 'en_attente';
  amount: string | null;
  /** Date du (dernier) paiement rattaché. */
  paid_on: string | null;
  /** Montant de comparaison : l'attendu s'il est renseigné, sinon l'échéance payée précédente. */
  reference: string | null;
};

const PERIOD_DAYS = { hebdomadaire: 7, mensuel: 31, trimestriel: 92, annuel: 366 } as const;

/**
 * Échéances d'une charge récurrente (D91, D93), les 12 dernières au plus : payée ; montant différent
 * (de l'attendu s'il est renseigné, sinon de plus de 15 % par rapport à l'échéance précédente, pour
 * suivre les hausses de prix) ; manquante ; ou en attente, si l'échéance est récente (moins d'une
 * période) ou postérieure aux dernières données du compte : le paiement peut ne pas être encore
 * dans les relevés (carte à débit différé, export plus ancien).
 */
function schedule(
  charges: { date: string; amount: string; due?: string | null }[],
  rule: DueRule,
  expected: string | null,
  until: string,
  today: string,
  dataUntil: string | null,
): { items: Instalment[]; extra: number } {
  const paid = new Map<string, { v: Dec; on: string }>();
  let extra = 0;
  for (const c of charges) {
    if (!c.due) {
      if (dec(c.amount).gt(0)) extra += 1;
      continue;
    }
    const cur = paid.get(c.due);
    paid.set(c.due, {
      v: (cur?.v ?? ZERO).plus(dec(c.amount)),
      on: cur && cur.on > c.date ? cur.on : c.date,
    });
  }
  if (paid.size === 0) return { items: [], extra };
  const first = [...paid.keys()].sort()[0]!;
  const lastPaid = [...paid.keys()].sort().at(-1)!;
  const end = lastPaid > until ? lastPaid : until;
  const recent = addDays(today, -PERIOD_DAYS[rule.frequency]);
  let previous: Dec | null = null;
  const items = dueDates(rule, first, end)
    .filter((d) => d >= first && d <= end)
    .map((d): Instalment => {
      const p = paid.get(d);
      const month = periodOf(d, rule.frequency).slice(0, 7);
      if (!p) {
        const pending = d > recent || (dataUntil !== null && d > dataUntil);
        return {
          due: d,
          month,
          status: pending ? 'en_attente' : 'manquante',
          amount: null,
          paid_on: null,
          reference: expected,
        };
      }
      const ref = expected ? dec(expected) : previous;
      const differs = expected
        ? p.v.minus(dec(expected)).abs().gte(dec('0.01'))
        : ref !== null && !ref.isZero() && p.v.minus(ref).abs().div(ref).gt(dec('0.15'));
      previous = p.v;
      return {
        due: d,
        month,
        status: differs ? 'montant_different' : 'payee',
        amount: p.v.toFixed(2),
        paid_on: p.on,
        reference: ref ? ref.toFixed(2) : null,
      };
    });
  return { items: items.slice(-12), extra };
}

/** Mois couvert par chaque paiement d'une charge récurrente (D90), par transaction. */
function fixedCharges(deps: Deps): Map<string, { month: string; category: string | null }> {
  return memo(deps, 'fixed-charges', () => {
    const map = new Map<string, { month: string; category: string | null }>();
    for (const s of deps.handle.db
      .select({
        charges: subscriptions.charges,
        status: subscriptions.status,
        category: subscriptions.categoryKey,
      })
      .from(subscriptions)
      .all()) {
      if (s.status === 'ignore') continue;
      // La catégorie d'une charge s'applique à ses paiements (D94).
      for (const c of JSON.parse(s.charges) as { id: string; date: string; month?: string }[])
        map.set(c.id, { month: c.month ?? c.date.slice(0, 7), category: s.category });
    }
    return map;
  });
}

/** Quote-parts datées de tous les comptes (triées). */
function ownershipMap(db: Db) {
  return new Map(
    db
      .select({ id: accounts.id, ownership: accounts.ownership })
      .from(accounts)
      .all()
      .map((a) => [a.id, parseOwnership(a.ownership)]),
  );
}

/**
 * Flux sur les comptes courants visibles, à ma quote-part (D75, D76) : un mois, ou la moyenne mensuelle
 * de `fromMonth` à `month` inclus (D88). Les taux portent sur le total de la période.
 */
export function getCashflow(deps: Deps, month: string, fromMonth: string = month): CashflowT {
  return memo(deps, `cashflow:${fromMonth}:${month}`, () => {
    const { db } = deps.handle;
    const from = monthBounds(fromMonth).from;
    const to = monthBounds(month).to;
    let n = 0;
    for (let m = fromMonth; m <= month; m = addMonthsToMonth(m, 1)) n += 1;
    const avg = (v: typeof ZERO) => v.div(n);
    const accts = db.select().from(accounts).all();
    const acctMap = new Map(accts.map((a) => [a.id, a]));
    const classes = new Map(
      db
        .select()
        .from(assetClasses)
        .all()
        .map((c) => [c.key, c]),
    );
    const courant = accts.filter((a) => a.role === 'courant' && !a.hidden).map((a) => a.id);
    const cats = categoryMap(db);
    const market = marketOf(deps);
    // Une échéance de charge fixe compte pour le mois qu'elle couvre, pas pour le jour du paiement (D90).
    const fixed = fixedCharges(deps);
    const coveredMonth = (r: { id: string; date: string }) =>
      fixed.get(r.id)?.month ?? r.date.slice(0, 7);
    const rows =
      courant.length === 0
        ? []
        : db
            .select()
            .from(transactions)
            .where(
              and(
                inArray(transactions.accountId, courant),
                gte(transactions.date, addDays(from, -31)),
                lte(transactions.date, addDays(to, 31)),
              ),
            )
            .all()
            .filter((r) => {
              const m = coveredMonth(r);
              return m >= fromMonth && m <= month;
            });
    const groups = [...new Set(rows.map((r) => r.transferGroup).filter((g): g is string => !!g))];
    const legs =
      groups.length === 0
        ? []
        : db
            .select({
              id: transactions.id,
              accountId: transactions.accountId,
              group: transactions.transferGroup,
              date: transactions.date,
              amount: transactions.amount,
              currency: transactions.currency,
            })
            .from(transactions)
            .where(inArray(transactions.transferGroup, groups))
            .all();

    const owners = ownershipMap(db);
    const shareOf = (accountId: string, date: string) => shareAt(owners.get(accountId) ?? [], date);
    const courantSet = new Set(courant);
    const txs: CashflowTx[] = rows.map((r) => {
      const other = r.transferGroup
        ? legs.find((l) => l.group === r.transferGroup && l.accountId !== r.accountId)
        : undefined;
      const fx = market.fx(r.currency, r.date) ?? dec('1');
      const s = shareOf(r.accountId, r.date);
      const role = other
        ? ((acctMap.get(other.accountId)?.role ?? null) as AccountRole | null)
        : null;
      // Montant de la jambe opposée à sa quote-part : vers l'épargne, ou entre comptes courants visibles.
      const cpAmount =
        other && role && (role !== 'courant' || courantSet.has(other.accountId))
          ? dec(other.amount)
              .times(market.fx(other.currency, other.date) ?? dec('1'))
              .times(shareOf(other.accountId, other.date))
              .toFixed()
          : null;
      return {
        type: r.type as TransactionType,
        amountEur: dec(r.amount).times(fx).times(s).toFixed(),
        category:
          r.type === 'depense' && !r.categoryOverridden
            ? (fixed.get(r.id)?.category ?? r.categoryKey)
            : r.categoryKey,
        shared: !s.eq(ONE),
        counterpartAccountId: other?.accountId ?? null,
        counterpartRole: role,
        counterpartAmountEur: cpAmount,
      };
    });
    // Cessions de quote-part du mois : (s_avant − s_après) × valeur totale du compte la veille.
    let ownershipOut = ZERO;
    for (const a of accts) {
      const periods = owners.get(a.id) ?? [];
      if (a.hidden || periods.length === 0) continue;
      ownershipOut = ownershipOut.plus(
        ownershipTransfers(periods, from, to, (date) =>
          db
            .select({ v: dailySnapshots.totalEur })
            .from(dailySnapshots)
            .where(
              and(eq(dailySnapshots.accountId, a.id), eq(dailySnapshots.date, addDays(date, -1))),
            )
            .all()
            .reduce((acc, x) => acc.plus(x.v), ZERO),
        ),
      );
    }
    const cfLabels = {
      category: (k: string) => {
        const c = cats.get(k);
        return { name: c?.name ?? k, color: c?.color ?? '#8A8A8B' };
      },
      account: (id: string) => {
        const a = acctMap.get(id);
        return {
          name: a?.name ?? id,
          color: (a && classes.get(a.assetClassKey)?.color) ?? '#7A8494',
        };
      },
    };
    const cf = computeCashflow(txs, cfLabels, ownershipOut);
    const withCat = (list: { key: string; value: typeof ZERO }[], total: typeof ZERO) =>
      list.map((x) => {
        const c = cats.get(x.key);
        return {
          key: x.key,
          name: c?.name ?? x.key,
          color: c?.color ?? '#8A8A8B',
          value: eur(x.value),
          pct: pct(ratio(x.value, total)),
        };
      });
    return {
      month,
      from_month: fromMonth,
      months: n,
      income: eur(avg(cf.income)),
      expenses: eur(avg(cf.expenses)),
      saved: eur(avg(cf.saved)),
      savings_rate_pct: pct(cf.savingsRate),
      invested: eur(avg(cf.invested)),
      investment_rate_pct: pct(cf.investmentRate),
      for_others: eur(avg(cf.forOthers)),
      income_by_category: withCat(
        cf.incomeByCategory.map((x) => ({ ...x, value: avg(x.value) })),
        avg(cf.income),
      ),
      expenses_by_category: withCat(
        cf.expensesByCategory.map((x) => ({ ...x, value: avg(x.value) })),
        avg(cf.expenses),
      ),
      sankey: {
        nodes: cf.nodes.map((node) => ({
          id: node.id,
          label: node.label,
          color: node.color,
          side: node.side,
          value: money(avg(node.value)),
        })),
        links: cf.links.map((l) => ({
          source: l.source,
          target: l.target,
          value: money(avg(l.value)),
        })),
      },
    };
  });
}

export function getCashflowTrend(deps: Deps, months: number, end: string): CashflowTrendT {
  const list: CashflowTrendT['months'] = [];
  for (let i = months - 1; i >= 0; i--) {
    const m = addMonthsToMonth(end, -i);
    const cf = getCashflow(deps, m);
    list.push({
      month: m,
      income: cf.income,
      expenses: cf.expenses,
      saved: cf.saved,
      savings_rate_pct: cf.savings_rate_pct,
    });
  }
  return { months: list };
}

export interface TransactionQuery {
  q?: string;
  category?: string;
  account?: string;
  type?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit: number;
}

/** Rattachement prélèvement → abonnement (cache de la détection). */
function chargeIndex(deps: Deps): Map<string, string> {
  return memo(deps, 'charge-index', () => {
    const map = new Map<string, string>();
    for (const s of deps.handle.db
      .select({
        id: subscriptions.id,
        charges: subscriptions.charges,
        status: subscriptions.status,
      })
      .from(subscriptions)
      .all()) {
      if (s.status === 'ignore') continue;
      for (const c of JSON.parse(s.charges) as { id: string }[]) map.set(c.id, s.id);
    }
    return map;
  });
}

export function listTransactions(deps: Deps, q: TransactionQuery): TransactionListT {
  const { db } = deps.handle;
  const conds = [];
  if (q.q) {
    const pattern = `%${q.q.replace(/[%_]/g, '')}%`;
    conds.push(or(like(transactions.label, pattern), like(transactions.merchant, pattern)));
  }
  if (q.category)
    conds.push(
      q.category === 'none'
        ? sql`${transactions.categoryKey} IS NULL`
        : eq(transactions.categoryKey, q.category),
    );
  if (q.account) conds.push(eq(transactions.accountId, q.account));
  if (q.type) conds.push(eq(transactions.type, q.type));
  if (q.from) conds.push(gte(transactions.date, q.from));
  if (q.to) conds.push(lte(transactions.date, q.to));
  if (q.cursor) {
    const [d, id] = Buffer.from(q.cursor, 'base64url').toString().split('|');
    if (d && id)
      conds.push(
        or(
          sql`${transactions.date} < ${d}`,
          and(eq(transactions.date, d), sql`${transactions.id} < ${id}`),
        ),
      );
  }
  const rows = db
    .select({ t: transactions, a: accounts, asset: assets, c: categories })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(assets, eq(assets.id, transactions.assetId))
    .leftJoin(categories, eq(categories.key, transactions.categoryKey))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(q.limit + 1)
    .all();
  const market = marketOf(deps);
  const subIdx = chargeIndex(deps);
  const owners = ownershipMap(db);
  const page = rows.slice(0, q.limit);
  const lastRow = page[page.length - 1];
  return {
    items: page.map(({ t, a, asset, c }) => {
      const share = shareAt(owners.get(a.id) ?? [], t.date);
      return {
        id: t.id,
        date: t.date,
        account: { id: a.id, name: a.name, role: a.role },
        type: t.type as TransactionType,
        label: t.label,
        merchant: t.merchant,
        category: c ? { key: c.key, name: c.name, color: c.color } : null,
        amount: t.amount,
        currency: t.currency,
        amount_eur: eur(dec(t.amount).times(market.fx(t.currency, t.date) ?? dec('1'))),
        asset: asset ? { id: asset.id, name: asset.name } : null,
        quantity: t.quantity,
        share_pct: share.eq(ONE) ? null : pct(share),
        subscription_id: subIdx.get(t.id) ?? null,
        source: t.source,
        external_id: t.externalId,
      };
    }),
    next_cursor:
      rows.length > q.limit && lastRow
        ? Buffer.from(`${lastRow.t.date}|${lastRow.t.id}`).toString('base64url')
        : null,
  };
}

const COUNTED = new Set(['actif', 'a_arreter']);

export function listSubscriptions(deps: Deps): SubscriptionListT {
  const today = deps.clock.today();
  return memo(deps, `subscriptions:${today}`, () => {
    const { db } = deps.handle;
    const cats = categoryMap(db);
    const rows = db
      .select()
      .from(subscriptions)
      .where(sql`${subscriptions.status} <> 'ignore'`)
      .orderBy(asc(subscriptions.name))
      .all();
    // Dernière donnée du compte qui porte la charge : au-delà, une échéance est « en attente ».
    const lastByAccount = new Map(
      (
        deps.handle.sqlite
          .prepare('SELECT account_id, MAX(date) AS d FROM transactions GROUP BY account_id')
          .all() as { account_id: string; d: string }[]
      ).map((r) => [r.account_id, r.d]),
    );
    const accountOfTx = (id: string) =>
      (
        deps.handle.sqlite.prepare('SELECT account_id FROM transactions WHERE id = ?').get(id) as
          { account_id: string } | undefined
      )?.account_id;
    const dataUntil = (list: { id?: string }[]) => {
      const lastId = list.at(-1)?.id;
      const acc = lastId ? accountOfTx(lastId) : undefined;
      return acc ? (lastByAccount.get(acc) ?? null) : null;
    };
    // Règles qui reconnaissent chaque charge : celles qui imposent son marchand (D87, D90).
    const ruleRows = deps.handle.sqlite
      .prepare(
        'SELECT id, pattern, is_regex, merchant, amount_min, amount_max, account_id FROM rules WHERE merchant IS NOT NULL ORDER BY position',
      )
      .all() as {
      id: string;
      pattern: string;
      is_regex: number;
      merchant: string;
      amount_min: string | null;
      amount_max: string | null;
      account_id: string | null;
    }[];
    const rulesOf = (key: string) =>
      ruleRows
        .filter((r) => merchantKey(r.merchant) === key)
        .map((r) => ({
          id: r.id,
          pattern: r.pattern,
          is_regex: r.is_regex === 1,
          amount_min: r.amount_min,
          amount_max: r.amount_max,
          account_id: r.account_id,
        }));
    // Quote-part du compte du dernier prélèvement rattaché (les prix historisés restent en total).
    const owners = ownershipMap(db);
    const chargeIds = rows.flatMap((s) => {
      const list = JSON.parse(s.charges) as { id: string }[];
      const lastCharge = list[list.length - 1];
      return lastCharge ? [lastCharge.id] : [];
    });
    const chargeAccount = new Map(
      chargeIds.length === 0
        ? []
        : db
            .select({ id: transactions.id, accountId: transactions.accountId })
            .from(transactions)
            .where(inArray(transactions.id, chargeIds))
            .all()
            .map((t) => [t.id, t.accountId] as const),
    );
    const items = rows
      .map((s) => {
        const list = JSON.parse(s.charges) as { id: string }[];
        const acct = chargeAccount.get(list[list.length - 1]?.id ?? '');
        const share = acct ? shareAt(owners.get(acct) ?? [], today) : ONE;
        const amount = dec(s.amount).times(share);
        const annual = annualCost(amount, s.frequency as Frequency);
        const history = (JSON.parse(s.history) as { date: string; from: string; to: string }[]).map(
          (h) => ({
            ...h,
            change_pct: pct(ratio(dec(h.to).minus(h.from), dec(h.from))),
          }),
        );
        const c = s.categoryKey ? cats.get(s.categoryKey) : undefined;
        return {
          id: s.id,
          merchant: s.merchant,
          name: s.name,
          category: c ? { key: c.key, name: c.name, color: c.color } : null,
          amount: eur(amount),
          share_pct: share.eq(ONE) ? null : pct(share),
          frequency: s.frequency as Frequency,
          annual_cost: eur(annual),
          monthly_cost: eur(annual.div(12)),
          last_date: s.lastDate,
          next_date: s.status === 'arrete' ? null : s.nextDate,
          status: s.status,
          origin: s.origin,
          expected_amount: s.expectedAmount,
          rules: rulesOf(s.merchantKey),
          ...(() => {
            const list = JSON.parse(s.charges) as {
              id?: string;
              date: string;
              amount: string;
              due?: string | null;
            }[];
            const freq = s.frequency as Frequency;
            const dates = list.filter((c) => dec(c.amount).gt(0)).map((c) => c.date);
            const rule: DueRule = {
              frequency: freq,
              dueDay: s.dueDay ?? inferDueDay(dates, freq),
              dueMonth: s.dueMonth ?? inferDueMonth(dates),
              split: s.split,
            };
            const until = s.endedOn ?? (s.status === 'arrete' ? (s.lastDate ?? today) : today);
            const sch = schedule(list, rule, s.expectedAmount, until, today, dataUntil(list));
            return {
              due_day: rule.dueDay,
              due_day_auto: s.dueDay === null,
              due_month: freq === 'annuel' || freq === 'trimestriel' ? rule.dueMonth! : null,
              split: s.split,
              ended_on: s.endedOn,
              schedule: sch.items,
              extra_payments: sch.extra,
              // Dernier changement de prix, lu sur les échéances rapprochées (pas sur des achats
              // ponctuels du même marchand).
              latest_change: (() => {
                const paid = sch.items.filter((e) => e.amount);
                for (let i = paid.length - 1; i > 0; i--) {
                  const a = dec(paid[i - 1]!.amount!);
                  const b = dec(paid[i]!.amount!);
                  if (!a.isZero() && b.minus(a).abs().div(a).gt(dec('0.01')))
                    return {
                      date: paid[i]!.paid_on ?? paid[i]!.due,
                      change_pct: pct(ratio(b.minus(a), a)),
                    };
                }
                return null;
              })(),
            };
          })(),
          history,
          charges: (JSON.parse(s.charges) as { date: string; amount: string }[]).map((x) => ({
            date: x.date,
            amount: x.amount,
          })),
          _annual: annual,
        };
      })
      .sort((a, b) => b._annual.comparedTo(a._annual) || a.name.localeCompare(b.name));
    const counted = items.filter((i) => COUNTED.has(i.status));
    const annualTotal = counted.reduce((a, i) => a.plus(i._annual), ZERO);
    const horizon = addDays(today, 30);
    const upcoming: SubscriptionListT['upcoming'] = [];
    for (const i of counted) {
      let d = i.next_date;
      while (d && d < today) d = nextChargeDate(d, i.frequency);
      while (d && d <= horizon) {
        upcoming.push({ date: d, subscription_id: i.id, name: i.name, amount: i.amount });
        d = nextChargeDate(d, i.frequency);
      }
    }
    upcoming.sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name),
    );
    return {
      totals: {
        monthly: eur(annualTotal.div(12)),
        annual: eur(annualTotal),
        active_count: counted.length,
      },
      items: items.map(({ _annual: _a, ...rest }) => rest),
      upcoming,
    };
  });
}
