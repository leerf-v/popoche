import type { SqliteDatabase } from '@popoche/db';
import {
  ZERO,
  dec,
  invalidPattern,
  ruleMatcher,
  unclassifiedKey,
  type Rule,
  type RuleItemT,
  type UnclassifiedT,
} from '@popoche/core';
import { bump, newId, type Deps } from '../deps';
import { ApiFailure } from '../errors';
import { runDetection } from './detection';
import { loadMarket } from './market';
import { eur } from '../read/portfolio';

interface RuleRow {
  id: string;
  position: number;
  pattern: string;
  is_regex: number;
  category_key: string | null;
  merchant: string | null;
  amount_min: string | null;
  amount_max: string | null;
  account_id: string | null;
  kind: 'depense' | 'revenu' | null;
}

const rows = (sqlite: SqliteDatabase) =>
  sqlite
    .prepare(
      'SELECT r.*, c.kind FROM rules r LEFT JOIN categories c ON c.key = r.category_key ORDER BY r.position, r.created_at',
    )
    .all() as RuleRow[];

const toRule = (r: RuleRow): Rule => ({
  id: r.id,
  pattern: r.pattern,
  isRegex: r.is_regex === 1,
  category: r.category_key ? { key: r.category_key, kind: r.kind ?? 'depense' } : null,
  merchant: r.merchant,
  amountMin: r.amount_min,
  amountMax: r.amount_max,
  accountId: r.account_id,
});

/** Règles dans leur ordre d'essai (D87). */
export const loadRules = (sqlite: SqliteDatabase): Rule[] => rows(sqlite).map(toRule);

interface LineRow {
  id: string;
  type: string;
  amount: string;
  account_id: string;
  label: string | null;
  merchant: string | null;
  category_key: string | null;
  category_overridden: number;
  raw_category_key: string | null;
  raw_merchant: string | null;
}

/** Catégorie et marchand d'une ligne après règles : la règle l'emporte, sinon la valeur ingérée. */
export function classify(
  match: ReturnType<typeof ruleMatcher>,
  line: {
    type: string;
    label: string | null;
    rawCategory: string | null;
    rawMerchant: string | null;
    amount?: string | null;
    accountId?: string | null;
  },
): { rule: Rule | null; category: string | null; merchant: string | null } {
  const rule = match({
    type: line.type,
    label: line.label,
    merchant: line.rawMerchant,
    amount: line.amount,
    accountId: line.accountId,
  });
  const fallback = line.rawCategory ?? (line.type === 'depense' ? 'a_classer' : null);
  return {
    rule,
    category: rule?.category?.key ?? fallback,
    merchant: rule?.merchant ?? line.rawMerchant,
  };
}

const lines = (sqlite: SqliteDatabase) =>
  sqlite
    .prepare(
      "SELECT id, type, amount, account_id, label, merchant, category_key, category_overridden, raw_category_key, raw_merchant FROM transactions WHERE type IN ('depense', 'revenu')",
    )
    .all() as LineRow[];

/** Réapplique les règles à tout l'historique (rétroactif). Renvoie le nombre de lignes modifiées. */
export function applyRules(sqlite: SqliteDatabase): number {
  const match = ruleMatcher(loadRules(sqlite));
  const set = sqlite.prepare('UPDATE transactions SET category_key = ?, merchant = ? WHERE id = ?');
  let changed = 0;
  sqlite.transaction(() => {
    for (const l of lines(sqlite)) {
      const r = classify(match, {
        type: l.type,
        label: l.label,
        rawCategory: l.raw_category_key,
        rawMerchant: l.raw_merchant,
        amount: l.amount,
        accountId: l.account_id,
      });
      const category = l.category_overridden ? l.category_key : r.category;
      if (category !== l.category_key || r.merchant !== l.merchant) {
        set.run(category, r.merchant, l.id);
        changed += 1;
      }
    }
  })();
  return changed;
}

export function listRules(deps: Deps): RuleItemT[] {
  const { sqlite } = deps.handle;
  const rules = loadRules(sqlite);
  const match = ruleMatcher(rules);
  const count = new Map<string, number>();
  for (const l of lines(sqlite)) {
    const r = match({
      type: l.type,
      label: l.label,
      merchant: l.raw_merchant,
      amount: l.amount,
      accountId: l.account_id,
    });
    if (r) count.set(r.id, (count.get(r.id) ?? 0) + 1);
  }
  return rows(sqlite).map((r) => ({
    id: r.id,
    position: r.position,
    pattern: r.pattern,
    is_regex: r.is_regex === 1,
    category: r.category_key,
    merchant: r.merchant,
    amount_min: r.amount_min,
    amount_max: r.amount_max,
    account_id: r.account_id,
    matches: count.get(r.id) ?? 0,
  }));
}

export interface RuleFields {
  pattern?: string;
  is_regex?: boolean;
  category?: string | null;
  merchant?: string | null;
  amount_min?: string | null;
  amount_max?: string | null;
  account_id?: string | null;
  position?: number;
}

type CheckFields = Pick<Required<RuleFields>, 'pattern' | 'is_regex' | 'category' | 'merchant'>;

function check(deps: Deps, r: CheckFields): void {
  const bad = invalidPattern(r.pattern, r.is_regex);
  if (bad)
    throw new ApiFailure(400, 'invalid_pattern', `Motif invalide : ${bad}`, undefined, 'pattern');
  if (!r.category && !r.merchant?.trim())
    throw new ApiFailure(
      400,
      'empty_rule',
      'Une règle impose une catégorie, un marchand, ou les deux.',
      'Renseignez category et/ou merchant.',
    );
  if (
    r.category &&
    !deps.handle.sqlite.prepare('SELECT 1 FROM categories WHERE key = ?').get(r.category)
  )
    throw new ApiFailure(
      400,
      'unknown_category',
      `Catégorie « ${r.category} » inconnue.`,
      'Liste : GET /v1/categories.',
      'category',
    );
}

/** Après un changement de règle : historique reclassé, abonnements redétectés. */
function refresh(deps: Deps): void {
  applyRules(deps.handle.sqlite);
  runDetection(deps.handle.db, deps.clock.today());
  bump(deps);
}

const byId = (deps: Deps, id: string) => {
  const r = listRules(deps).find((x) => x.id === id);
  if (!r)
    throw new ApiFailure(404, 'not_found', `Règle ${id} introuvable.`, 'Liste : GET /v1/rules.');
  return r;
};

/** Range les règles dans l'ordre donné, positions 0, 1, 2… */
function reorder(sqlite: SqliteDatabase, ids: string[]): void {
  const set = sqlite.prepare('UPDATE rules SET position = ? WHERE id = ?');
  ids.forEach((id, i) => set.run(i, id));
}

export function createRule(deps: Deps, input: CheckFields & RuleFields): RuleItemT {
  const { sqlite } = deps.handle;
  const fields = {
    ...input,
    merchant: input.merchant?.trim() || null,
    amount_min: input.amount_min || null,
    amount_max: input.amount_max || null,
    account_id: input.account_id || null,
  };
  check(deps, fields);
  const id = newId();
  sqlite.transaction(() => {
    sqlite
      .prepare(
        'INSERT INTO rules (id, position, pattern, is_regex, category_key, merchant, amount_min, amount_max, account_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        1e9,
        fields.pattern,
        fields.is_regex ? 1 : 0,
        fields.category,
        fields.merchant,
        fields.amount_min,
        fields.amount_max,
        fields.account_id,
        deps.clock.now().toISOString(),
      );
    const ids = rows(sqlite)
      .map((r) => r.id)
      .filter((x) => x !== id);
    ids.splice(Math.min(input.position ?? ids.length, ids.length), 0, id);
    reorder(sqlite, ids);
  })();
  refresh(deps);
  return byId(deps, id);
}

export function updateRule(deps: Deps, id: string, patch: RuleFields): RuleItemT {
  const { sqlite } = deps.handle;
  const cur = byId(deps, id);
  const next = {
    pattern: patch.pattern ?? cur.pattern,
    is_regex: patch.is_regex ?? cur.is_regex,
    category: patch.category !== undefined ? patch.category : cur.category,
    merchant: patch.merchant !== undefined ? patch.merchant?.trim() || null : cur.merchant,
    amount_min: patch.amount_min !== undefined ? patch.amount_min || null : cur.amount_min,
    amount_max: patch.amount_max !== undefined ? patch.amount_max || null : cur.amount_max,
    account_id: patch.account_id !== undefined ? patch.account_id || null : cur.account_id,
  };
  check(deps, next);
  sqlite.transaction(() => {
    sqlite
      .prepare(
        'UPDATE rules SET pattern = ?, is_regex = ?, category_key = ?, merchant = ?, amount_min = ?, amount_max = ?, account_id = ? WHERE id = ?',
      )
      .run(
        next.pattern,
        next.is_regex ? 1 : 0,
        next.category,
        next.merchant,
        next.amount_min,
        next.amount_max,
        next.account_id,
        id,
      );
    if (patch.position !== undefined) {
      const ids = rows(sqlite)
        .map((r) => r.id)
        .filter((x) => x !== id);
      ids.splice(Math.max(0, Math.min(patch.position, ids.length)), 0, id);
      reorder(sqlite, ids);
    }
  })();
  refresh(deps);
  return byId(deps, id);
}

export function deleteRule(deps: Deps, id: string): void {
  byId(deps, id);
  const { sqlite } = deps.handle;
  sqlite.prepare('DELETE FROM rules WHERE id = ?').run(id);
  reorder(
    sqlite,
    rows(sqlite).map((r) => r.id),
  );
  refresh(deps);
}

/** Dépenses « à classer » des comptes courants visibles, regroupées par libellé (D87). */
export function getUnclassified(deps: Deps, from: string | null, to: string | null): UnclassifiedT {
  const { sqlite, db } = deps.handle;
  const market = loadMarket(db);
  const found = sqlite
    .prepare(
      `SELECT t.date, t.amount, t.currency, t.label, t.raw_merchant FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE a.role = 'courant' AND a.hidden = 0 AND t.type = 'depense' AND (t.category_key = 'a_classer' OR t.category_key IS NULL)
       AND (? IS NULL OR t.date >= ?) AND (? IS NULL OR t.date <= ?)`,
    )
    .all(from, from, to, to) as {
    date: string;
    amount: string;
    currency: string;
    label: string | null;
    raw_merchant: string | null;
  }[];
  const groups = new Map<
    string,
    { example: string; count: number; total: ReturnType<typeof dec>; last: string }
  >();
  let total = ZERO;
  for (const r of found) {
    const v = dec(r.amount).times(market.fx(r.currency, r.date) ?? dec('1'));
    total = total.plus(v);
    const key = unclassifiedKey(r.label, r.raw_merchant);
    const g = groups.get(key) ?? { example: r.label ?? key, count: 0, total: ZERO, last: r.date };
    g.count += 1;
    g.total = g.total.plus(v);
    if (r.date > g.last) g.last = r.date;
    groups.set(key, g);
  }
  return {
    from,
    to,
    count: found.length,
    total: eur(total),
    items: [...groups.entries()]
      .sort((a, b) => a[1].total.comparedTo(b[1].total) || a[0].localeCompare(b[0]))
      .map(([key, g]) => ({
        key,
        example: g.example,
        count: g.count,
        total: eur(g.total),
        last_date: g.last,
      })),
  };
}
