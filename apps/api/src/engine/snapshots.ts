import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  applyOwnership,
  computeAccountSeries,
  decStr,
  parseOwnership,
  mergeDebtAnchors,
  type CoreAsset,
  type CoreTransaction,
  type TransactionType,
} from '@popoche/core';
import {
  accounts,
  assets,
  dailySnapshots,
  liabilities,
  transactions,
  valuations,
  type Db,
} from '@popoche/db';
import { loadMarket } from './market';

export interface RecomputeResult {
  accounts: number;
  rows: number;
  ms: number;
  errors: { accountId: string; message: string }[];
}

/**
 * Recalcule le cache des snapshots quotidiens des comptes donnés (tous si `accountIds` absent),
 * à partir de la source de vérité : mouvements, prix, taux, valorisations (D40).
 */
export function recomputeSnapshots(db: Db, today: string, accountIds?: string[]): RecomputeResult {
  const started = performance.now();
  const accountRows = accountIds
    ? accountIds.length === 0
      ? []
      : db.select().from(accounts).where(inArray(accounts.id, accountIds)).all()
    : db.select().from(accounts).all();
  if (accountRows.length === 0) return { accounts: 0, rows: 0, ms: 0, errors: [] };

  const market = loadMarket(db);
  const assetMap = new Map<string, CoreAsset>(
    db
      .select({ id: assets.id, currency: assets.currency })
      .from(assets)
      .all()
      .map((a) => [a.id, a]),
  );
  const ids = accountRows.map((a) => a.id);
  const txRows = db.select().from(transactions).where(inArray(transactions.accountId, ids)).all();
  const txByAccount = new Map<string, CoreTransaction[]>();
  for (const t of txRows) {
    const list = txByAccount.get(t.accountId) ?? [];
    list.push({
      id: t.id,
      accountId: t.accountId,
      date: t.date,
      type: t.type as TransactionType,
      assetId: t.assetId,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      amount: t.amount,
      currency: t.currency,
    });
    txByAccount.set(t.accountId, list);
  }
  const valRows = db
    .select()
    .from(valuations)
    .where(and(inArray(valuations.accountId, ids), isNull(valuations.assetId)))
    .all();
  const liabRows = db.select().from(liabilities).where(inArray(liabilities.accountId, ids)).all();
  const liabByAccount = new Map(liabRows.map((l) => [l.accountId, l]));

  const errors: RecomputeResult['errors'] = [];
  const rows: (typeof dailySnapshots.$inferInsert)[] = [];
  for (const account of accountRows) {
    let anchors = valRows
      .filter((v) => v.accountId === account.id)
      .map((v) => ({ date: v.date, value: v.value }));
    if (account.role === 'dette') {
      const l = liabByAccount.get(account.id);
      const schedule = l?.schedule
        ? (JSON.parse(l.schedule) as { date: string; capital_remaining: string }[]).map((s) => ({
            date: s.date,
            capital: s.capital_remaining,
          }))
        : [];
      if (l && l.startDate) schedule.unshift({ date: l.startDate, capital: l.initialCapital });
      anchors = mergeDebtAnchors(
        anchors,
        schedule.filter((s) => s.date <= today),
      );
    }
    try {
      const series = computeAccountSeries({
        account: { id: account.id, role: account.role, currency: account.currency },
        transactions: txByAccount.get(account.id) ?? [],
        assets: assetMap,
        anchors,
        market,
        to: today,
      });
      const ownership = parseOwnership(account.ownership);
      for (const raw of series) {
        const s = applyOwnership(raw, ownership);
        for (const p of s.points) {
          rows.push({
            date: p.date,
            accountId: account.id,
            assetId: s.assetId ?? '',
            quantity: decStr(p.quantity),
            valueCcy: decStr(p.valueCcy),
            valueEur: decStr(p.valueEur),
            flowEur: decStr(p.flowEur),
            costEur: decStr(p.costEur),
            share: decStr(p.share),
            totalEur: decStr(p.totalEur),
          });
        }
      }
    } catch (e) {
      errors.push({ accountId: account.id, message: e instanceof Error ? e.message : String(e) });
    }
  }

  db.transaction((tx) => {
    tx.delete(dailySnapshots).where(inArray(dailySnapshots.accountId, ids)).run();
    const chunk = 500;
    for (let i = 0; i < rows.length; i += chunk)
      tx.insert(dailySnapshots)
        .values(rows.slice(i, i + chunk))
        .run();
  });
  return {
    accounts: accountRows.length,
    rows: rows.length,
    ms: Math.round(performance.now() - started),
    errors,
  };
}

/** Comptes concernés par un changement de prix d'actifs ou de taux de devises. */
export function accountsHoldingAssets(db: Db, assetIds: string[]): string[] {
  if (assetIds.length === 0) return [];
  const rows = db
    .selectDistinct({ id: transactions.accountId })
    .from(transactions)
    .where(inArray(transactions.assetId, assetIds))
    .all();
  const vals = db
    .selectDistinct({ id: valuations.accountId })
    .from(valuations)
    .where(inArray(valuations.assetId, assetIds))
    .all();
  return [...new Set([...rows, ...vals].map((r) => r.id))];
}

export function accountsWithCurrency(db: Db, currencies: string[]): string[] {
  if (currencies.length === 0) return [];
  const direct = db
    .select({ id: accounts.id })
    .from(accounts)
    .where(inArray(accounts.currency, currencies))
    .all();
  const viaAssets = db
    .selectDistinct({ id: transactions.accountId })
    .from(transactions)
    .innerJoin(assets, eq(assets.id, transactions.assetId))
    .where(inArray(assets.currency, currencies))
    .all();
  const viaTx = db
    .selectDistinct({ id: transactions.accountId })
    .from(transactions)
    .where(inArray(transactions.currency, currencies))
    .all();
  return [...new Set([...direct, ...viaAssets, ...viaTx].map((r) => r.id))];
}
