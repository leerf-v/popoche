export const ACCOUNT_ROLES = ['courant', 'epargne', 'investissement', 'dette'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const TRANSACTION_TYPES = [
  'achat',
  'vente',
  'apport',
  'retrait',
  'virement_interne',
  'dividende',
  'interet',
  'frais',
  'revenu',
  'depense',
  'remboursement_dette',
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const VALUATION_MODES = ['marche', 'declare'] as const;
export type ValuationMode = (typeof VALUATION_MODES)[number];

export const PRICE_GRANULARITIES = ['horaire', 'quotidien'] as const;
export type PriceGranularity = (typeof PRICE_GRANULARITIES)[number];

export const SUBSCRIPTION_STATUSES = ['detecte', 'actif', 'a_arreter', 'arrete', 'ignore'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const FREQUENCIES = ['hebdomadaire', 'mensuel', 'trimestriel', 'annuel'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const CATEGORY_KINDS = ['depense', 'revenu'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const TOKEN_SCOPES = ['read', 'write'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const INGEST_ENTITIES = [
  'institutions',
  'accounts',
  'assets',
  'transactions',
  'prices',
  'fx_rates',
  'valuations',
  'subscriptions',
] as const;
export type IngestEntity = (typeof INGEST_ENTITIES)[number];

/** Libellés français (UI, documentation). */
export const ROLE_LABELS: Record<AccountRole, string> = {
  courant: 'Courant',
  epargne: 'Épargne',
  investissement: 'Investissement',
  dette: 'Dette',
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  hebdomadaire: 'hebdomadaire',
  mensuel: 'mensuel',
  trimestriel: 'trimestriel',
  annuel: 'annuel',
};

export const OCCURRENCES_PER_YEAR: Record<Frequency, number> = {
  hebdomadaire: 52,
  mensuel: 12,
  trimestriel: 4,
  annuel: 1,
};
