import {
  FREQUENCIES,
  invalidPattern,
  merchantKey,
  ruleMatcher,
  type Frequency,
} from '@popoche/core';
import { bump, newId, type Deps } from '../deps';
import { ApiFailure } from '../errors';
import { runDetection } from './detection';
import { applyRules, createRule, deleteRule, updateRule } from './rules';

/** Champs d'une charge récurrente (D91) ; la règle de reconnaissance est portée à part (D87). */
export interface ChargeFields {
  name?: string;
  category?: string | null;
  frequency?: Frequency;
  due_day?: number | null;
  due_month?: number | null;
  expected_amount?: string | null;
  split?: boolean;
  ended_on?: string | null;
}

export interface MatchFields {
  pattern: string;
  is_regex: boolean;
  amount_min: string | null;
  amount_max: string | null;
  account_id: string | null;
}

function checkCharge(c: ChargeFields): void {
  if (c.name !== undefined && !c.name.trim())
    throw new ApiFailure(400, 'empty_name', 'Nom de la charge requis.', undefined, 'name');
  if (c.frequency && !FREQUENCIES.includes(c.frequency))
    throw new ApiFailure(400, 'invalid_frequency', `Récurrence inconnue : ${c.frequency}.`);
  const max = c.frequency === 'hebdomadaire' ? 7 : 31;
  if (c.due_day != null && (c.due_day < 1 || c.due_day > max))
    throw new ApiFailure(
      400,
      'invalid_due_day',
      `Jour d'échéance entre 1 et ${max}.`,
      undefined,
      'due_day',
    );
  if (c.due_month != null && (c.due_month < 1 || c.due_month > 12))
    throw new ApiFailure(
      400,
      'invalid_due_month',
      'Mois d’échéance entre 1 et 12.',
      undefined,
      'due_month',
    );
}

/** Après un changement : classement, détection et rattachement des échéances recalculés. */
function refresh(deps: Deps): void {
  applyRules(deps.handle.sqlite);
  runDetection(deps.handle.db, deps.clock.today());
  bump(deps);
}

const row = (deps: Deps, id: string) => {
  const s = deps.handle.sqlite.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as
    | { id: string; merchant: string; merchant_key: string; origin: string; status: string }
    | undefined;
  if (!s) throw new ApiFailure(404, 'not_found', `Charge ${id} introuvable.`);
  return s;
};

/**
 * Déclare une charge récurrente (D90, D91) : la dépense réelle (règle sur le libellé, et en option
 * compte et plage de montant) devient la dépense logique (nom, catégorie, récurrence, échéance).
 */
export function createCharge(
  deps: Deps,
  c: ChargeFields & MatchFields & { name: string },
): { id: string } {
  checkCharge(c);
  const name = c.name.trim();
  const { sqlite } = deps.handle;
  const key = merchantKey(name);
  const existing = sqlite
    .prepare('SELECT id FROM subscriptions WHERE merchant_key = ?')
    .get(key) as { id: string } | undefined;
  const id = existing?.id ?? newId();
  if (existing)
    sqlite
      .prepare(
        "UPDATE subscriptions SET name = ?, category_key = ?, frequency = ?, due_day = ?, due_month = ?, expected_amount = ?, split = ?, ended_on = ?, origin = 'declaration', status = 'actif' WHERE id = ?",
      )
      .run(
        name,
        c.category ?? null,
        c.frequency ?? 'mensuel',
        c.due_day ?? null,
        c.due_month ?? null,
        c.expected_amount ?? null,
        c.split ? 1 : 0,
        c.ended_on ?? null,
        id,
      );
  else
    sqlite
      .prepare(
        "INSERT INTO subscriptions (id, merchant, merchant_key, name, category_key, amount, currency, frequency, status, origin, expected_amount, due_day, due_month, split, ended_on, history, charges) VALUES (?, ?, ?, ?, ?, ?, 'EUR', ?, 'actif', 'declaration', ?, ?, ?, ?, ?, '[]', '[]')",
      )
      .run(
        id,
        name,
        key,
        name,
        c.category ?? null,
        c.expected_amount ?? '0',
        c.frequency ?? 'mensuel',
        c.expected_amount ?? null,
        c.due_day ?? null,
        c.due_month ?? null,
        c.split ? 1 : 0,
        c.ended_on ?? null,
      );
  try {
    createRule(deps, { ...matchOf(c), category: c.category ?? null, merchant: name });
  } catch (e) {
    if (!existing) sqlite.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
    throw e;
  }
  refresh(deps);
  return { id };
}

const matchOf = (m: MatchFields) => ({
  pattern: m.pattern,
  is_regex: m.is_regex,
  amount_min: m.amount_min,
  amount_max: m.amount_max,
  account_id: m.account_id,
});

/**
 * Modifie une charge et, si fournie, sa règle de reconnaissance (créée si la charge n'en avait pas :
 * charge détectée automatiquement). Fixer une échéance ou une récurrence en fait une charge déclarée.
 */
export function updateCharge(
  deps: Deps,
  id: string,
  c: ChargeFields & { status?: string; match?: MatchFields | null },
): void {
  checkCharge(c);
  const s = row(deps, id);
  const { sqlite } = deps.handle;
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  const put = (col: string, v: string | number | null) => {
    sets.push(`${col} = ?`);
    vals.push(v);
  };
  if (c.name !== undefined) put('name', c.name.trim());
  if (c.category !== undefined) put('category_key', c.category);
  if (c.frequency !== undefined) put('frequency', c.frequency);
  if (c.due_day !== undefined) put('due_day', c.due_day);
  if (c.due_month !== undefined) put('due_month', c.due_month);
  if (c.expected_amount !== undefined) put('expected_amount', c.expected_amount);
  if (c.split !== undefined) put('split', c.split ? 1 : 0);
  if (c.ended_on !== undefined) {
    put('ended_on', c.ended_on);
    put('status', c.ended_on ? 'arrete' : 'actif');
  } else if (c.status !== undefined) put('status', c.status);
  if (c.frequency !== undefined || c.due_day !== undefined || c.match) put('origin', 'declaration');
  if (s.status === 'detecte' && c.status === undefined && c.ended_on === undefined)
    put('status', 'actif');
  if (sets.length)
    sqlite.prepare(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  if (c.match) {
    const rules = sqlite
      .prepare('SELECT id, merchant FROM rules WHERE merchant IS NOT NULL ORDER BY position')
      .all() as { id: string; merchant: string }[];
    const own = rules.find((r) => merchantKey(r.merchant) === s.merchant_key);
    const category = c.category !== undefined ? c.category : undefined;
    if (own)
      updateRule(deps, own.id, {
        ...matchOf(c.match),
        ...(category !== undefined ? { category } : {}),
      });
    else
      createRule(deps, {
        ...matchOf(c.match),
        category: category ?? null,
        merchant: s.merchant,
      });
  } else if (c.category !== undefined) {
    // La catégorie de la charge suit sa règle, s'il y en a une.
    const own = (
      sqlite.prepare('SELECT id, merchant FROM rules WHERE merchant IS NOT NULL').all() as {
        id: string;
        merchant: string;
      }[]
    ).find((r) => merchantKey(r.merchant) === s.merchant_key);
    if (own) updateRule(deps, own.id, { category: c.category });
  }
  refresh(deps);
}

/** Supprime une charge déclarée et sa règle ; une charge détectée est ignorée (elle ne revient pas). */
export function deleteCharge(deps: Deps, id: string): void {
  const s = row(deps, id);
  const { sqlite } = deps.handle;
  for (const r of sqlite
    .prepare('SELECT id, merchant FROM rules WHERE merchant IS NOT NULL')
    .all() as { id: string; merchant: string }[])
    if (merchantKey(r.merchant) === s.merchant_key) deleteRule(deps, r.id);
  if (s.origin === 'detection')
    sqlite.prepare("UPDATE subscriptions SET status = 'ignore' WHERE id = ?").run(id);
  else sqlite.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
  refresh(deps);
}

/**
 * Aperçu d'une règle (D91) : dépenses qu'elle reconnaîtrait (nombre, 5 dernières) et celles déjà
 * rattachées à une autre charge, avant d'enregistrer.
 */
export function previewMatch(deps: Deps, m: MatchFields, merchant: string | null) {
  const bad = invalidPattern(m.pattern, m.is_regex);
  if (bad)
    throw new ApiFailure(400, 'invalid_pattern', `Motif invalide : ${bad}`, undefined, 'pattern');
  const match = ruleMatcher([
    {
      id: 'preview',
      pattern: m.pattern,
      isRegex: m.is_regex,
      category: null,
      merchant: 'preview',
      amountMin: m.amount_min,
      amountMax: m.amount_max,
      accountId: m.account_id,
    },
  ]);
  const lines = deps.handle.sqlite
    .prepare(
      `SELECT t.date, t.amount, t.type, t.label, t.raw_merchant, t.merchant, t.account_id, a.name AS account
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.type IN ('depense', 'revenu') ORDER BY t.date DESC`,
    )
    .all() as {
    date: string;
    amount: string;
    type: string;
    label: string | null;
    raw_merchant: string | null;
    merchant: string | null;
    account_id: string;
    account: string;
  }[];
  const subs = new Map(
    (
      deps.handle.sqlite
        .prepare("SELECT merchant_key, name FROM subscriptions WHERE status <> 'ignore'")
        .all() as {
        merchant_key: string;
        name: string;
      }[]
    ).map((s) => [s.merchant_key, s.name]),
  );
  const own = merchant ? merchantKey(merchant) : null;
  const found = lines.filter((l) =>
    match({
      type: l.type,
      label: l.label,
      merchant: l.raw_merchant,
      amount: l.amount,
      accountId: l.account_id,
    }),
  );
  const others = new Map<string, number>();
  for (const l of found) {
    const k = l.merchant ? merchantKey(l.merchant) : null;
    const name = k && k !== own ? subs.get(k) : undefined;
    if (name) others.set(name, (others.get(name) ?? 0) + 1);
  }
  return {
    count: found.length,
    recent: found.slice(0, 5).map((l) => ({
      date: l.date,
      amount: l.amount,
      label: l.label ?? '',
      account: l.account,
    })),
    other_charges: [...others.entries()].map(([name, count]) => ({ name, count })),
  };
}
