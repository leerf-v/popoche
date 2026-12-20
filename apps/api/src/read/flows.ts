import { and, asc, desc, eq, gte, inArray, like, lte, or, sql } from 'drizzle-orm';
import {
  ONE,
  ZERO,
  addDays,
  addMonthsToMonth,
  annualCost,
  computeCashflow,
  dec,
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

/** Flux d'un mois sur les comptes courants visibles, à ma quote-part (D75, D76). */
export function getCashflow(deps: Deps, month: string): CashflowT {
  return memo(deps, `cashflow:${month}`, () => {
    const { db } = deps.handle;
    const { from, to } = monthBounds(month);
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
    const rows =
      courant.length === 0
        ? []
        : db
            .select()
            .from(transactions)
            .where(
              and(
                inArray(transactions.accountId, courant),
                gte(transactions.date, from),
                lte(transactions.date, to),
              ),
            )
            .all();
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
        category: r.categoryKey,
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
    const cf = computeCashflow(
      txs,
      {
        category: (k) => {
          const c = cats.get(k);
          return { name: c?.name ?? k, color: c?.color ?? '#8A8A8B' };
        },
        account: (id) => {
          const a = acctMap.get(id);
          return {
            name: a?.name ?? id,
            color: (a && classes.get(a.assetClassKey)?.color) ?? '#7A8494',
          };
        },
      },
      ownershipOut,
    );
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
      income: eur(cf.income),
      expenses: eur(cf.expenses),
      saved: eur(cf.saved),
      savings_rate_pct: pct(cf.savingsRate),
      invested: eur(cf.invested),
      investment_rate_pct: pct(cf.investmentRate),
      for_others: eur(cf.forOthers),
      income_by_category: withCat(cf.incomeByCategory, cf.income),
      expenses_by_category: withCat(cf.expensesByCategory, cf.expenses),
      sankey: {
        nodes: cf.nodes.map((n) => ({
          id: n.id,
          label: n.label,
          color: n.color,
          side: n.side,
          value: money(n.value),
        })),
        links: cf.links.map((l) => ({ source: l.source, target: l.target, value: money(l.value) })),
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
        const latest = history[history.length - 1];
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
          history,
          charges: (JSON.parse(s.charges) as { date: string; amount: string }[]).map((x) => ({
            date: x.date,
            amount: x.amount,
          })),
          latest_change: latest ? { date: latest.date, change_pct: latest.change_pct } : null,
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
