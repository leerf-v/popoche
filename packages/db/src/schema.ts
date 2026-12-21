import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * Schéma Popoche. Décimaux en TEXT (jamais de REAL), dates en TEXT ISO.
 * Types portables vers PostgreSQL (text, integer).
 * Toute entité importable porte source + external_id (unique par source) + import_batch_id.
 */

const importable = {
  source: text('source').notNull(),
  externalId: text('external_id').notNull(),
  importBatchId: text('import_batch_id'),
};

export const institutions = sqliteTable(
  'institutions',
  {
    id: text('id').primaryKey(),
    ...importable,
    name: text('name').notNull(),
    type: text('type'),
  },
  (t) => [uniqueIndex('institutions_source_ext').on(t.source, t.externalId)],
);

export const assetClasses = sqliteTable('asset_classes', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const categories = sqliteTable('categories', {
  key: text('key').primaryKey(),
  kind: text('kind', { enum: ['depense', 'revenu'] }).notNull(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    ...importable,
    institutionId: text('institution_id').references(() => institutions.id),
    name: text('name').notNull(),
    envelope: text('envelope'),
    role: text('role', { enum: ['courant', 'epargne', 'investissement', 'dette'] }).notNull(),
    currency: text('currency').notNull(),
    assetClassKey: text('asset_class_key')
      .notNull()
      .references(() => assetClasses.key),
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    /** Quote-part de détention datée, JSON [{ from, share }] (D75). */
    ownership: text('ownership').notNull().default('[]'),
  },
  (t) => [uniqueIndex('accounts_source_ext').on(t.source, t.externalId)],
);

export const liabilities = sqliteTable('liabilities', {
  accountId: text('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  initialCapital: text('initial_capital').notNull(),
  rate: text('rate'),
  durationMonths: integer('duration_months'),
  startDate: text('start_date'),
  /** JSON : [{ date, capital_remaining }] */
  schedule: text('schedule'),
});

export const assets = sqliteTable(
  'assets',
  {
    id: text('id').primaryKey(),
    ...importable,
    name: text('name').notNull(),
    isin: text('isin'),
    ticker: text('ticker'),
    symbol: text('symbol'),
    assetClassKey: text('asset_class_key')
      .notNull()
      .references(() => assetClasses.key),
    currency: text('currency').notNull(),
    valuationMode: text('valuation_mode', { enum: ['marche', 'declare'] }).notNull(),
  },
  (t) => [uniqueIndex('assets_source_ext').on(t.source, t.externalId)],
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    ...importable,
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    date: text('date').notNull(),
    type: text('type').notNull(),
    assetId: text('asset_id').references(() => assets.id),
    quantity: text('quantity'),
    unitPrice: text('unit_price'),
    amount: text('amount').notNull(),
    currency: text('currency').notNull(),
    label: text('label'),
    merchant: text('merchant'),
    categoryKey: text('category_key').references(() => categories.key),
    /** Catégorie et marchand tels qu'ingérés, avant les règles (D87) : une règle retirée les restaure. */
    rawCategoryKey: text('raw_category_key'),
    rawMerchant: text('raw_merchant'),
    /** Catégorie modifiée à la main : une ré-ingestion ne l'écrase pas. */
    categoryOverridden: integer('category_overridden', { mode: 'boolean' })
      .notNull()
      .default(false),
    transferGroup: text('transfer_group'),
  },
  (t) => [
    uniqueIndex('transactions_source_ext').on(t.source, t.externalId),
    index('transactions_account_date').on(t.accountId, t.date),
    index('transactions_date').on(t.date),
    index('transactions_transfer').on(t.transferGroup),
  ],
);

export const prices = sqliteTable(
  'prices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    /** Horodatage ISO UTC. */
    ts: text('ts').notNull(),
    /** Date calendaire Europe/Paris de l'horodatage. */
    date: text('date').notNull(),
    price: text('price').notNull(),
    granularity: text('granularity', { enum: ['horaire', 'quotidien'] }).notNull(),
    /** `ingest:<source>` (prioritaire) ou `simule`. */
    origin: text('origin').notNull(),
    importBatchId: text('import_batch_id'),
  },
  (t) => [
    uniqueIndex('prices_asset_ts').on(t.assetId, t.ts),
    index('prices_asset_date').on(t.assetId, t.date),
  ],
);

export const fxRates = sqliteTable(
  'fx_rates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    ts: text('ts').notNull(),
    date: text('date').notNull(),
    rate: text('rate').notNull(),
    origin: text('origin').notNull(),
    importBatchId: text('import_batch_id'),
  },
  (t) => [uniqueIndex('fx_pair_ts').on(t.base, t.quote, t.ts)],
);

export const valuations = sqliteTable(
  'valuations',
  {
    id: text('id').primaryKey(),
    ...importable,
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    assetId: text('asset_id').references(() => assets.id),
    date: text('date').notNull(),
    value: text('value').notNull(),
  },
  (t) => [
    uniqueIndex('valuations_source_ext').on(t.source, t.externalId),
    index('valuations_account').on(t.accountId, t.date),
  ],
);

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id').primaryKey(),
    /** Null pour un abonnement détecté (pas d'external_id). */
    source: text('source'),
    externalId: text('external_id'),
    importBatchId: text('import_batch_id'),
    merchant: text('merchant').notNull(),
    merchantKey: text('merchant_key').notNull(),
    name: text('name').notNull(),
    categoryKey: text('category_key').references(() => categories.key),
    amount: text('amount').notNull(),
    currency: text('currency').notNull(),
    frequency: text('frequency', {
      enum: ['hebdomadaire', 'mensuel', 'trimestriel', 'annuel'],
    }).notNull(),
    status: text('status', {
      enum: ['detecte', 'actif', 'a_arreter', 'arrete', 'ignore'],
    }).notNull(),
    origin: text('origin', { enum: ['detection', 'declaration'] }).notNull(),
    lastDate: text('last_date'),
    nextDate: text('next_date'),
    /** Cache recalculé par la détection : JSON [{ date, from, to }] */
    history: text('history').notNull().default('[]'),
    /** Cache : JSON [{ id, date, amount, month }] des prélèvements rattachés ; month = mois couvert (D90). */
    charges: text('charges').notNull().default('[]'),
    /** Montant attendu par échéance, indicatif (D90) : sert au statut des échéances, jamais aux calculs. */
    expectedAmount: text('expected_amount'),
    /** Jour d'échéance (1–31 ; hebdo : 1 = lundi) ; null = déduit des paiements (D91). */
    dueDay: integer('due_day'),
    /** Mois d'échéance (annuel, trimestriel : premier mois du cycle) ; null = déduit. */
    dueMonth: integer('due_month'),
    /** Les paiements d'une même échéance s'additionnent (paiement en plusieurs fois). */
    split: integer('split', { mode: 'boolean' }).notNull().default(false),
    /** Charge terminée : plus d'échéance attendue après cette date. */
    endedOn: text('ended_on'),
  },
  (t) => [uniqueIndex('subscriptions_merchant').on(t.merchantKey)],
);

/** Cache recalculable : un point par jour × compte × actif (`asset_id` = '' pour la trésorerie), à ma quote-part. */
export const dailySnapshots = sqliteTable(
  'daily_snapshots',
  {
    date: text('date').notNull(),
    accountId: text('account_id').notNull(),
    assetId: text('asset_id').notNull(),
    quantity: text('quantity').notNull(),
    valueCcy: text('value_ccy').notNull(),
    valueEur: text('value_eur').notNull(),
    flowEur: text('flow_eur').notNull(),
    costEur: text('cost_eur').notNull(),
    /** Quote-part du jour et valeur totale (avant quote-part) ; les autres montants sont ma part. */
    share: text('share').notNull().default('1'),
    totalEur: text('total_eur').notNull().default('0'),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.assetId, t.date] }),
    index('snapshots_date').on(t.date),
  ],
);

export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  label: text('label'),
  tokenName: text('token_name'),
  createdAt: text('created_at').notNull(),
  status: text('status', { enum: ['applique', 'annule'] }).notNull(),
  /** JSON { entité: { created, updated, unchanged, errors } } */
  stats: text('stats').notNull(),
});

export const importChanges = sqliteTable(
  'import_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: text('batch_id')
      .notNull()
      .references(() => importBatches.id),
    tableName: text('table_name').notNull(),
    rowKey: text('row_key').notNull(),
    op: text('op', { enum: ['create', 'update'] }).notNull(),
    /** JSON de la ligne avant modification (op = update). */
    previous: text('previous'),
  },
  (t) => [index('import_changes_batch').on(t.batchId)],
);

export const apiTokens = sqliteTable('api_tokens', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  hash: text('hash').notNull().unique(),
  prefix: text('prefix').notNull(),
  scopes: text('scopes').notNull(),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
});

/** Règles de classement (D87) : la première qui correspond au libellé l'emporte. */
export const rules = sqliteTable('rules', {
  id: text('id').primaryKey(),
  position: integer('position').notNull(),
  pattern: text('pattern').notNull(),
  isRegex: integer('is_regex', { mode: 'boolean' }).notNull().default(false),
  categoryKey: text('category_key').references(() => categories.key),
  /** Nom de marchand imposé : regroupe les prélèvements d'un abonnement. */
  merchant: text('merchant'),
  /** Filtres facultatifs (D91) : montant absolu entre min et max, compte précis. */
  amountMin: text('amount_min'),
  amountMax: text('amount_max'),
  accountId: text('account_id'),
  createdAt: text('created_at').notNull(),
});

/** Réglages globaux (clé → valeur JSON). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const jobLocks = sqliteTable('job_locks', {
  name: text('name').primaryKey(),
  lockedUntil: text('locked_until').notNull(),
  lastRunAt: text('last_run_at'),
  lastStatus: text('last_status'),
});

export const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
