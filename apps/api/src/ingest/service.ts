import type { SqliteDatabase, SqliteStatement } from '@popoche/db';
import {
  DEFAULT_CASH_CLASS,
  INGEST_ENTITIES,
  INGEST_ITEM_SCHEMAS,
  IngestPayload,
  checkTransactionSigns,
  ruleMatcher,
  isIsoDate,
  merchantKey,
  nextChargeDate,
  parisDate,
  parisMidnight,
  type IngestAccountT,
  type IngestAssetT,
  type IngestEntity,
  type IngestFxRateT,
  type IngestInstitutionT,
  type IngestPriceT,
  type IngestResultT,
  type IngestSubscriptionT,
  type IngestTransactionT,
  type IngestValuationT,
  sortOwnership,
} from '@popoche/core';
import { bump, newId, type Deps } from '../deps';
import { ApiFailure, zodToFailure } from '../errors';
import { runDetection } from '../engine/detection';
import { classify, loadRules } from '../engine/rules';
import { AUTO_GROUP, linkTransfers } from '../engine/transfers';
import {
  accountsHoldingAssets,
  accountsWithCurrency,
  recomputeSnapshots,
} from '../engine/snapshots';

type Row = Record<string, string | number | null>;
type Outcome = 'created' | 'updated' | 'unchanged';

class ItemError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint?: string,
    readonly path?: string,
  ) {
    super(message);
  }
}

class Rollback extends Error {}

const PK: Record<string, string> = {
  institutions: 'id',
  accounts: 'id',
  liabilities: 'account_id',
  assets: 'id',
  transactions: 'id',
  prices: 'id',
  fx_rates: 'id',
  valuations: 'id',
  subscriptions: 'id',
};

/** Contexte d'un lot : accès SQL brut (noms de colonnes snake_case), journal des changements. */
class BatchWriter {
  private stmts = new Map<string, SqliteStatement>();
  readonly touchedAccounts = new Set<string>();
  readonly touchedAssets = new Set<string>();
  readonly touchedCurrencies = new Set<string>();
  transactionsChanged = false;
  subscriptionsChanged = false;
  /** Règles de classement (D87), lues une fois par lot. */
  readonly match: ReturnType<typeof ruleMatcher>;

  constructor(
    readonly sqlite: SqliteDatabase,
    readonly batchId: string,
    readonly source: string,
  ) {
    this.match = ruleMatcher(loadRules(sqlite));
  }

  stmt(sql: string): SqliteStatement {
    let s = this.stmts.get(sql);
    if (!s) this.stmts.set(sql, (s = this.sqlite.prepare(sql)));
    return s;
  }

  get(sql: string, ...params: (string | number | null)[]): Row | undefined {
    return this.stmt(sql).get(...params) as Row | undefined;
  }

  idByExternal(table: string, externalId: string | undefined): string | null {
    if (!externalId) return null;
    const r = this.get(
      `SELECT id FROM ${table} WHERE source = ? AND external_id = ?`,
      this.source,
      externalId,
    );
    return r ? String(r.id) : null;
  }

  /** Crée ou met à jour une ligne ; journalise l'état précédent pour l'annulation du lot. */
  write(table: string, existing: Row | undefined, values: Row): { outcome: Outcome; key: string } {
    const pk = PK[table]!;
    if (existing) {
      const changed = Object.keys(values).filter(
        (k) => k !== pk && norm(existing[k]) !== norm(values[k]),
      );
      const key = String(existing[pk]);
      if (changed.length === 0) return { outcome: 'unchanged', key };
      this.stmt(
        `UPDATE ${table} SET ${changed.map((c) => `${c} = @${c}`).join(', ')} WHERE ${pk} = @__pk`,
      ).run({
        ...Object.fromEntries(changed.map((c) => [c, values[c] ?? null])),
        __pk: existing[pk] ?? null,
      });
      this.journal(table, key, 'update', JSON.stringify(existing));
      return { outcome: 'updated', key };
    }
    const cols = Object.keys(values);
    const info = this.stmt(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`,
    ).run(values);
    const key = values[pk] !== undefined ? String(values[pk]) : String(info.lastInsertRowid);
    this.journal(table, key, 'create', null);
    return { outcome: 'created', key };
  }

  private journal(
    table: string,
    key: string,
    op: 'create' | 'update',
    previous: string | null,
  ): void {
    this.stmt(
      'INSERT INTO import_changes (batch_id, table_name, row_key, op, previous) VALUES (?, ?, ?, ?, ?)',
    ).run(this.batchId, table, key, op, previous);
  }

  requireKey(table: 'asset_classes' | 'categories', key: string, path: string): void {
    if (this.get(`SELECT key FROM ${table} WHERE key = ?`, key)) return;
    const valid = (this.stmt(`SELECT key FROM ${table} ORDER BY sort_order`).all() as Row[])
      .map((r) => r.key)
      .join(', ');
    throw new ItemError(
      table === 'categories' ? 'unknown_category' : 'unknown_asset_class',
      `Clé « ${key} » inconnue.`,
      `Clés valides : ${valid}.`,
      path,
    );
  }
}

function norm(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function missing(entity: string, field: string, ext: string): ItemError {
  return new ItemError(
    'reference_not_found',
    `${entity} « ${ext} » introuvable pour cette source.`,
    `Déclarez-le d'abord (même lot ou lot antérieur, même source) ou corrigez ${field}.`,
    field,
  );
}

function normalizeTs(ts: string): { ts: string; date: string; dateOnly: boolean } {
  // Date seule : valeur du jour, horodatée à minuit (Paris) ; un point horaire ultérieur du même jour la complète.
  if (isIsoDate(ts)) return { ts: parisMidnight(ts).toISOString(), date: ts, dateOnly: true };
  const d = new Date(ts);
  return { ts: d.toISOString(), date: parisDate(d), dateOnly: false };
}

// ——— Écritures par entité ———

function writeInstitution(w: BatchWriter, it: IngestInstitutionT): Outcome {
  const existing = w.get(
    'SELECT * FROM institutions WHERE source = ? AND external_id = ?',
    w.source,
    it.external_id,
  );
  return w.write('institutions', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    name: it.name,
    type: it.type ?? null,
  }).outcome;
}

function writeAccount(w: BatchWriter, it: IngestAccountT): Outcome {
  const institutionId = w.idByExternal('institutions', it.institution_external_id);
  if (it.institution_external_id && !institutionId)
    throw missing('Établissement', 'institution_external_id', it.institution_external_id);
  const classKey = it.asset_class ?? DEFAULT_CASH_CLASS[it.role]!;
  w.requireKey('asset_classes', classKey, 'asset_class');
  if (it.liability && it.role !== 'dette')
    throw new ItemError(
      'invalid_liability',
      'Un passif n’est possible que pour role = dette.',
      'Retirez liability ou passez role à "dette".',
      'liability',
    );
  const existing = w.get(
    'SELECT * FROM accounts WHERE source = ? AND external_id = ?',
    w.source,
    it.external_id,
  );
  const { outcome, key } = w.write('accounts', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    institution_id: institutionId,
    name: it.name,
    envelope: it.envelope ?? null,
    // rôle, visibilité et quote-part appartiennent à l'utilisateur après création (D18b, D75)
    role: existing ? String(existing.role) : it.role,
    currency: it.currency,
    asset_class_key: classKey,
    hidden: existing ? Number(existing.hidden) : it.hidden ? 1 : 0,
    ownership: existing
      ? String(existing.ownership)
      : JSON.stringify(sortOwnership(it.ownership ?? [])),
  });
  let result = outcome;
  if (it.liability) {
    const l = it.liability;
    const prev = w.get('SELECT * FROM liabilities WHERE account_id = ?', key);
    const r = w.write('liabilities', prev, {
      account_id: key,
      initial_capital: l.initial_capital,
      rate: l.rate ?? null,
      duration_months: l.duration_months ?? null,
      start_date: l.start_date ?? null,
      schedule: l.schedule ? JSON.stringify(l.schedule) : null,
    });
    if (result === 'unchanged' && r.outcome !== 'unchanged') result = 'updated';
  }
  if (result !== 'unchanged') w.touchedAccounts.add(key);
  return result;
}

function writeAsset(w: BatchWriter, it: IngestAssetT): Outcome {
  w.requireKey('asset_classes', it.asset_class, 'asset_class');
  const existing = w.get(
    'SELECT * FROM assets WHERE source = ? AND external_id = ?',
    w.source,
    it.external_id,
  );
  const { outcome, key } = w.write('assets', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    name: it.name,
    isin: it.isin ?? null,
    ticker: it.ticker ?? null,
    symbol: it.symbol ?? null,
    asset_class_key: it.asset_class,
    currency: it.currency,
    valuation_mode: it.valuation_mode,
  });
  if (outcome !== 'unchanged') w.touchedAssets.add(key);
  return outcome;
}

function writeTransaction(w: BatchWriter, it: IngestTransactionT): Outcome {
  const accountId = w.idByExternal('accounts', it.account_external_id);
  if (!accountId) throw missing('Compte', 'account_external_id', it.account_external_id);
  const assetId = w.idByExternal('assets', it.asset_external_id);
  if (it.asset_external_id && !assetId)
    throw missing('Actif', 'asset_external_id', it.asset_external_id);
  const sign = checkTransactionSigns(it);
  if (sign) throw new ItemError('sign_mismatch', sign.message, sign.hint, sign.path);
  const rawCategory = it.category ?? (it.type === 'depense' ? 'a_classer' : null);
  if (rawCategory) w.requireKey('categories', rawCategory, 'category');
  const ruled = classify(w.match, {
    type: it.type,
    label: it.label ?? null,
    rawCategory,
    rawMerchant: it.merchant ?? null,
    amount: it.amount,
    accountId,
  });
  const account = w.get('SELECT currency FROM accounts WHERE id = ?', accountId)!;
  const existing = w.get(
    'SELECT * FROM transactions WHERE source = ? AND external_id = ?',
    w.source,
    it.external_id,
  );
  const overridden = existing ? Number(existing.category_overridden) === 1 : false;
  const { outcome } = w.write('transactions', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    account_id: accountId,
    date: it.date,
    type: it.type,
    asset_id: assetId,
    quantity: it.quantity ?? null,
    unit_price: it.unit_price ?? null,
    amount: it.amount,
    currency: it.currency ?? String(account.currency),
    label: it.label ?? null,
    merchant: ruled.merchant,
    category_key: overridden ? (existing!.category_key as string | null) : ruled.category,
    category_overridden: overridden ? 1 : 0,
    raw_category_key: rawCategory,
    raw_merchant: it.merchant ?? null,
    // Une paire trouvée par Popoche (D86) survit à la réingestion d'une jambe seule.
    transfer_group:
      it.transfer_group ??
      (String(existing?.transfer_group ?? '').startsWith(AUTO_GROUP)
        ? String(existing!.transfer_group)
        : null),
  });
  if (outcome !== 'unchanged') {
    w.touchedAccounts.add(accountId);
    if (existing && existing.account_id !== accountId)
      w.touchedAccounts.add(String(existing.account_id));
    w.transactionsChanged = true;
  }
  return outcome;
}

function writePrice(w: BatchWriter, it: IngestPriceT): Outcome {
  const assetId = w.idByExternal('assets', it.asset_external_id);
  if (!assetId) throw missing('Actif', 'asset_external_id', it.asset_external_id);
  const t = normalizeTs(it.timestamp);
  const existing = w.get('SELECT * FROM prices WHERE asset_id = ? AND ts = ?', assetId, t.ts);
  const values: Row = {
    asset_id: assetId,
    ts: t.ts,
    date: t.date,
    price: it.price,
    granularity: it.granularity ?? (t.dateOnly ? 'quotidien' : 'horaire'),
    origin: `ingest:${w.source}`,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
  };
  if (existing) values.id = existing.id ?? null;
  const { outcome } = w.write('prices', existing, values);
  if (outcome !== 'unchanged') w.touchedAssets.add(assetId);
  return outcome;
}

function writeFx(w: BatchWriter, it: IngestFxRateT): Outcome {
  if (it.base === it.quote)
    throw new ItemError(
      'invalid_pair',
      'Paire de devises identiques.',
      'base et quote doivent différer.',
      'quote',
    );
  const t = normalizeTs(it.timestamp);
  const existing = w.get(
    'SELECT * FROM fx_rates WHERE base = ? AND quote = ? AND ts = ?',
    it.base,
    it.quote,
    t.ts,
  );
  const values: Row = {
    base: it.base,
    quote: it.quote,
    ts: t.ts,
    date: t.date,
    rate: it.rate,
    origin: `ingest:${w.source}`,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
  };
  if (existing) values.id = existing.id ?? null;
  const { outcome } = w.write('fx_rates', existing, values);
  if (outcome !== 'unchanged') {
    if (it.base !== 'EUR') w.touchedCurrencies.add(it.base);
    if (it.quote !== 'EUR') w.touchedCurrencies.add(it.quote);
  }
  return outcome;
}

function writeValuation(w: BatchWriter, it: IngestValuationT): Outcome {
  const accountId = w.idByExternal('accounts', it.account_external_id);
  if (!accountId) throw missing('Compte', 'account_external_id', it.account_external_id);
  const assetId = w.idByExternal('assets', it.asset_external_id);
  if (it.asset_external_id && !assetId)
    throw missing('Actif', 'asset_external_id', it.asset_external_id);
  const existing = w.get(
    'SELECT * FROM valuations WHERE source = ? AND external_id = ?',
    w.source,
    it.external_id,
  );
  const { outcome } = w.write('valuations', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    account_id: accountId,
    asset_id: assetId,
    date: it.date,
    value: it.value,
  });
  if (outcome !== 'unchanged') {
    w.touchedAccounts.add(accountId);
    if (assetId) w.touchedAssets.add(assetId);
  }
  return outcome;
}

function writeSubscription(w: BatchWriter, it: IngestSubscriptionT): Outcome {
  if (it.category) w.requireKey('categories', it.category, 'category');
  const key = merchantKey(it.merchant);
  // Un abonnement déjà détecté pour ce marchand est adopté par la déclaration.
  const existing =
    w.get(
      'SELECT * FROM subscriptions WHERE source = ? AND external_id = ?',
      w.source,
      it.external_id,
    ) ?? w.get('SELECT * FROM subscriptions WHERE merchant_key = ?', key);
  const lastDate = it.last_date ?? (existing?.last_date as string | null) ?? null;
  const { outcome } = w.write('subscriptions', existing, {
    id: existing ? String(existing.id) : newId(),
    source: w.source,
    external_id: it.external_id,
    import_batch_id: existing ? (existing.import_batch_id as string | null) : w.batchId,
    merchant: it.merchant,
    merchant_key: key,
    name: it.name ?? it.merchant,
    category_key: it.category ?? null,
    amount: it.amount,
    currency: it.currency,
    frequency: it.frequency,
    status: it.status ?? (existing ? String(existing.status) : 'actif'),
    origin: 'declaration',
    last_date: lastDate,
    next_date: lastDate ? nextChargeDate(lastDate, it.frequency) : null,
    history: existing ? String(existing.history) : '[]',
    charges: existing ? String(existing.charges) : '[]',
  });
  if (outcome !== 'unchanged') w.subscriptionsChanged = true;
  return outcome;
}

const WRITERS = {
  institutions: writeInstitution,
  accounts: writeAccount,
  assets: writeAsset,
  transactions: writeTransaction,
  prices: writePrice,
  fx_rates: writeFx,
  valuations: writeValuation,
  subscriptions: writeSubscription,
} as const satisfies Record<IngestEntity, (w: BatchWriter, it: never) => Outcome>;

export interface IngestOptions {
  dryRun: boolean;
  atomic: boolean;
  tokenName: string | null;
}

/**
 * Ingestion d'un lot (POST /v1/ingest). Idempotente par (source, external_id). Un élément invalide ne bloque
 * pas les autres (sauf `atomic`). `dry_run` exécute tout dans une transaction annulée.
 */
export function ingest(deps: Deps, raw: unknown, opts: IngestOptions): IngestResultT {
  const env = IngestPayload.safeParse(raw);
  if (!env.success) throw zodToFailure(env.error, 'Lot');
  const payload = env.data;
  const { sqlite, db } = deps.handle;
  const batchId = newId();
  const stats: IngestResultT['stats'] = {};
  const errors: IngestResultT['errors'] = [];
  const writer = new BatchWriter(sqlite, batchId, payload.source);
  let applied = false;

  const run = sqlite.transaction(() => {
    sqlite
      .prepare(
        'INSERT INTO import_batches (id, source, label, token_name, created_at, status, stats) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        batchId,
        payload.source,
        payload.label ?? null,
        opts.tokenName,
        deps.clock.now().toISOString(),
        'applique',
        '{}',
      );
    for (const entity of INGEST_ENTITIES) {
      const items = payload[entity];
      if (!items) continue;
      const s = (stats[entity] = { created: 0, updated: 0, unchanged: 0, errors: 0 });
      const schema = INGEST_ITEM_SCHEMAS[entity];
      const write = WRITERS[entity] as (w: BatchWriter, it: unknown) => Outcome;
      items.forEach((rawItem, index) => {
        const extId =
          typeof rawItem === 'object' && rawItem !== null && 'external_id' in rawItem
            ? String((rawItem as { external_id: unknown }).external_id)
            : null;
        const parsed = schema.safeParse(rawItem);
        if (!parsed.success) {
          const issue = parsed.error.issues[0]!;
          s.errors += 1;
          errors.push({
            entity,
            index,
            external_id: extId,
            code: 'validation_error',
            message: issue.message,
            path: issue.path.join('.') || undefined,
            hint: 'Schéma complet : GET /v1/ingest/schema.',
          });
          return;
        }
        try {
          const outcome = sqlite.transaction(() => write(writer, parsed.data))();
          s[outcome] += 1;
        } catch (e) {
          s.errors += 1;
          if (e instanceof ItemError) {
            errors.push({
              entity,
              index,
              external_id: extId,
              code: e.code,
              message: e.message,
              path: e.path,
              hint: e.hint,
            });
          } else {
            errors.push({
              entity,
              index,
              external_id: extId,
              code: 'db_error',
              message: e instanceof Error ? e.message : String(e),
              hint: 'Vérifiez les références et l’unicité des identifiants.',
            });
          }
        }
      });
    }
    if (opts.dryRun || (opts.atomic && errors.length > 0)) throw new Rollback();
    sqlite
      .prepare('UPDATE import_batches SET stats = ? WHERE id = ?')
      .run(JSON.stringify(stats), batchId);
    applied = true;
  });

  try {
    run();
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }

  if (applied) {
    const today = deps.clock.today();
    const accountsToRecompute = new Set([
      ...writer.touchedAccounts,
      ...accountsHoldingAssets(db, [...writer.touchedAssets]),
      ...accountsWithCurrency(db, [...writer.touchedCurrencies]),
    ]);
    if (accountsToRecompute.size > 0) recomputeSnapshots(db, today, [...accountsToRecompute]);
    if (writer.transactionsChanged) linkTransfers(sqlite);
    if (writer.transactionsChanged || writer.subscriptionsChanged) runDetection(db, today);
    bump(deps);
  }

  return {
    dry_run: opts.dryRun,
    atomic: opts.atomic,
    batch_id: applied ? batchId : null,
    applied,
    stats,
    errors,
  };
}

/** Annulation complète d'un lot : rejoue son journal à l'envers (D17). */
export function cancelBatch(deps: Deps, id: string): { cancelled: boolean; reverted: number } {
  const { sqlite, db } = deps.handle;
  const batch = sqlite.prepare('SELECT * FROM import_batches WHERE id = ?').get(id) as
    Row | undefined;
  if (!batch)
    throw new ApiFailure(
      404,
      'not_found',
      `Lot ${id} introuvable.`,
      'Liste des lots : GET /v1/import-batches.',
    );
  if (batch.status === 'annule')
    throw new ApiFailure(409, 'already_cancelled', 'Ce lot est déjà annulé.');
  const changes = sqlite
    .prepare('SELECT * FROM import_changes WHERE batch_id = ? ORDER BY id DESC')
    .all(id) as Row[];
  try {
    sqlite.transaction(() => {
      for (const c of changes) {
        const table = String(c.table_name);
        const pk = PK[table]!;
        if (c.op === 'create') {
          sqlite.prepare(`DELETE FROM ${table} WHERE ${pk} = ?`).run(String(c.row_key));
        } else {
          const prev = JSON.parse(String(c.previous)) as Row;
          const cols = Object.keys(prev).filter((k) => k !== pk);
          sqlite
            .prepare(
              `UPDATE ${table} SET ${cols.map((k) => `${k} = @${k}`).join(', ')} WHERE ${pk} = @${pk}`,
            )
            .run(prev);
        }
      }
      sqlite.prepare("UPDATE import_batches SET status = 'annule' WHERE id = ?").run(id);
    })();
  } catch (e) {
    if (e instanceof Error && /FOREIGN KEY/.test(e.message)) {
      throw new ApiFailure(
        409,
        'batch_in_use',
        'Des éléments créés par ce lot sont encore référencés par un autre lot.',
        'Annulez d’abord les lots plus récents qui s’appuient sur ce lot (même source).',
      );
    }
    throw e;
  }
  const today = deps.clock.today();
  // Les abonnements détectés sur lesquels l'utilisateur n'a pas statué sont redétectés à partir des données restantes.
  sqlite
    .prepare("DELETE FROM subscriptions WHERE origin = 'detection' AND status = 'detecte'")
    .run();
  linkTransfers(sqlite);
  recomputeSnapshots(db, today);
  runDetection(db, today);
  bump(deps);
  return { cancelled: true, reverted: changes.length };
}
