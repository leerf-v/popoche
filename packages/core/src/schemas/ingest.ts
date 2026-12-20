import { z } from 'zod';
import {
  ACCOUNT_ROLES,
  FREQUENCIES,
  PRICE_GRANULARITIES,
  SUBSCRIPTION_STATUSES,
  TRANSACTION_TYPES,
  VALUATION_MODES,
} from '../enums';
import { isIsoDate } from '../dates';

/** Décimal transmis en chaîne (jamais en nombre JSON) : "1234.56", "-0.5". */
export const DecimalString = z.string().regex(/^-?\d+(\.\d+)?$/, {
  message:
    'Décimal attendu en chaîne, ex. "1234.56". Pas de nombre JSON, pas de séparateur de milliers, point décimal.',
});

export const PositiveDecimalString = DecimalString.refine((s) => !s.startsWith('-'), {
  message: 'Valeur positive ou nulle attendue.',
});

export const IsoDateString = z
  .string()
  .refine(isIsoDate, { message: 'Date attendue au format AAAA-MM-JJ, ex. "2026-03-31".' });

export const IsoTimestampString = z
  .string()
  .refine((s) => isIsoDate(s) || (!Number.isNaN(Date.parse(s)) && /^\d{4}-\d{2}-\d{2}T/.test(s)), {
    message:
      'Horodatage ISO 8601 attendu, ex. "2026-03-31T17:30:00Z" (ou une date seule pour une clôture).',
  });

export const CurrencyCode = z
  .string()
  .regex(/^[A-Z0-9]{3,5}$/, { message: 'Code devise en majuscules attendu, ex. "EUR", "USD".' });

export const ExternalId = z
  .string()
  .min(1)
  .max(200)
  .describe('Identifiant stable côté source ; unique par source.');
export const TaxonomyKey = z
  .string()
  .regex(/^[a-z0-9_]+$/, { message: 'Clé de taxonomie attendue, ex. "crypto".' });

export const IngestInstitution = z.object({
  external_id: ExternalId,
  name: z.string().min(1),
  type: z
    .string()
    .optional()
    .describe('Type libre : banque, courtier, exchange, wallet, assureur…'),
});

export const IngestLiability = z.object({
  initial_capital: PositiveDecimalString,
  rate: DecimalString.optional().describe('Taux annuel en pourcent, ex. "3.2".'),
  duration_months: z.number().int().positive().optional(),
  start_date: IsoDateString.optional(),
  schedule: z
    .array(z.object({ date: IsoDateString, capital_remaining: PositiveDecimalString }))
    .optional()
    .describe('Échéancier optionnel : capital restant dû après chaque échéance.'),
});

export const ShareString = DecimalString.refine((s) => !s.startsWith('-') && Number(s) <= 1, {
  message: 'Quote-part attendue entre "0" et "1", ex. "0.5" pour 50 %.',
});

export const Ownership = z
  .array(z.object({ from: IsoDateString, share: ShareString }))
  .refine((l) => new Set(l.map((p) => p.from)).size === l.length, {
    message: 'Une seule quote-part par date de début.',
  })
  .describe(
    'Quote-part de détention datée : [{ from, share }]. Avant la première date (ou sans période) : 100 %. Tous les chiffres affichés sont ramenés à cette part.',
  );

export const IngestAccount = z.object({
  external_id: ExternalId,
  institution_external_id: z.string().optional().describe('Absent pour un wallet self-custody.'),
  name: z.string().min(1),
  envelope: z
    .string()
    .optional()
    .describe('Enveloppe libre : PEA, CTO, PEE, livret, courant, exchange, wallet…'),
  role: z.enum(ACCOUNT_ROLES),
  currency: CurrencyCode.default('EUR'),
  asset_class: TaxonomyKey.optional().describe(
    'Classe de la ligne « trésorerie / valeur déclarée » du compte. Défaut selon le rôle (courant → liquidites, epargne → epargne).',
  ),
  hidden: z.boolean().optional(),
  ownership: Ownership.optional().describe(
    'Quote-part de détention datée (défaut 100 %). Comme le rôle et la visibilité, réglée ensuite dans l’interface : une ré-ingestion ne la modifie plus.',
  ),
  liability: IngestLiability.optional().describe('Uniquement pour role = dette.'),
});

export const IngestAsset = z.object({
  external_id: ExternalId,
  name: z.string().min(1),
  isin: z.string().optional(),
  ticker: z.string().optional(),
  symbol: z.string().optional(),
  asset_class: TaxonomyKey,
  currency: CurrencyCode.describe('Devise de cotation.'),
  valuation_mode: z.enum(VALUATION_MODES).default('marche'),
});

export const IngestTransaction = z.object({
  external_id: ExternalId,
  account_external_id: z.string().min(1),
  date: IsoDateString,
  type: z.enum(TRANSACTION_TYPES),
  asset_external_id: z.string().optional(),
  quantity: DecimalString.optional().describe(
    'Variation signée de la détention : positive = entrée (achat), négative = sortie (vente).',
  ),
  unit_price: PositiveDecimalString.optional().describe(
    'Prix unitaire, dans la devise de la transaction. Sert aux apports et retraits de titres ("0" pour une quantité reçue sans paiement). Pour un achat ou une vente, le coût est le montant.',
  ),
  amount: DecimalString.describe(
    'Impact signé sur la trésorerie du compte : négatif = sortie (dépense, achat), positif = entrée (revenu, vente). Pour un achat, c’est le coût réel (PRU frais inclus).',
  ),
  currency: CurrencyCode.optional().describe('Devise du montant ; défaut = devise du compte.'),
  label: z.string().optional(),
  merchant: z.string().optional(),
  category: TaxonomyKey.optional().describe(
    'Clé de catégorie (dépenses et revenus). Absente → « a_classer » pour une dépense.',
  ),
  transfer_group: z
    .string()
    .optional()
    .describe('Relie les deux jambes d’un virement interne (même valeur sur chaque jambe).'),
});

export const IngestPrice = z.object({
  asset_external_id: z.string().min(1),
  timestamp: IsoTimestampString,
  price: PositiveDecimalString.describe('Prix unitaire dans la devise de cotation de l’actif.'),
  granularity: z
    .enum(PRICE_GRANULARITIES)
    .optional()
    .describe('Défaut : quotidien si date seule, horaire sinon.'),
  external_id: z.string().optional(),
});

export const IngestFxRate = z.object({
  base: CurrencyCode,
  quote: CurrencyCode,
  timestamp: IsoTimestampString,
  rate: PositiveDecimalString.describe(
    'Unités de `quote` pour 1 unité de `base` (USD→EUR : 0.92).',
  ),
  external_id: z.string().optional(),
});

export const IngestValuation = z.object({
  external_id: ExternalId,
  account_external_id: z.string().min(1),
  asset_external_id: z
    .string()
    .optional()
    .describe(
      'Si présent : valeur unitaire déclarée de l’actif (ex. valeur liquidative). Sinon : solde total du compte en fin de journée.',
    ),
  date: IsoDateString,
  value: DecimalString,
});

export const IngestSubscription = z.object({
  external_id: ExternalId,
  merchant: z.string().min(1),
  name: z.string().optional(),
  category: TaxonomyKey.optional(),
  amount: PositiveDecimalString,
  currency: CurrencyCode.default('EUR'),
  frequency: z.enum(FREQUENCIES),
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  last_date: IsoDateString.optional(),
});

export const IngestPayload = z.object({
  source: z
    .string()
    .min(1)
    .max(100)
    .describe('Nom de la source (addon, agent, banque…). Les external_id sont uniques par source.'),
  label: z.string().optional().describe('Libellé du lot dans le journal des imports.'),
  institutions: z.array(z.unknown()).optional(),
  accounts: z.array(z.unknown()).optional(),
  assets: z.array(z.unknown()).optional(),
  transactions: z.array(z.unknown()).optional(),
  prices: z.array(z.unknown()).optional(),
  fx_rates: z.array(z.unknown()).optional(),
  valuations: z.array(z.unknown()).optional(),
  subscriptions: z.array(z.unknown()).optional(),
});

/** Schémas par entité (validation élément par élément : un élément invalide ne bloque pas les autres). */
export const INGEST_ITEM_SCHEMAS = {
  institutions: IngestInstitution,
  accounts: IngestAccount,
  assets: IngestAsset,
  transactions: IngestTransaction,
  prices: IngestPrice,
  fx_rates: IngestFxRate,
  valuations: IngestValuation,
  subscriptions: IngestSubscription,
} as const;

/** Schéma « strict » documenté (JSON Schema exposé aux agents). */
export const IngestPayloadDocumented = z.object({
  source: IngestPayload.shape.source,
  label: IngestPayload.shape.label,
  institutions: z.array(IngestInstitution).optional(),
  accounts: z.array(IngestAccount).optional(),
  assets: z.array(IngestAsset).optional(),
  transactions: z.array(IngestTransaction).optional(),
  prices: z.array(IngestPrice).optional(),
  fx_rates: z.array(IngestFxRate).optional(),
  valuations: z.array(IngestValuation).optional(),
  subscriptions: z.array(IngestSubscription).optional(),
});

export type IngestInstitutionT = z.infer<typeof IngestInstitution>;
export type IngestAccountT = z.infer<typeof IngestAccount>;
export type IngestAssetT = z.infer<typeof IngestAsset>;
export type IngestTransactionT = z.infer<typeof IngestTransaction>;
export type IngestPriceT = z.infer<typeof IngestPrice>;
export type IngestFxRateT = z.infer<typeof IngestFxRate>;
export type IngestValuationT = z.infer<typeof IngestValuation>;
export type IngestSubscriptionT = z.infer<typeof IngestSubscription>;
export type IngestPayloadT = z.infer<typeof IngestPayloadDocumented>;

/** Règles de cohérence type ↔ signes (renvoient un message + hint, ou null). */
export function checkTransactionSigns(
  t: IngestTransactionT,
): { message: string; hint: string; path: string } | null {
  const amt = t.amount;
  const neg = amt.startsWith('-');
  const zero = /^-?0+(\.0+)?$/.test(amt);
  const q = t.quantity;
  const qNeg = q?.startsWith('-') ?? false;
  const qZero = q === undefined || /^-?0+(\.0+)?$/.test(q);
  switch (t.type) {
    case 'achat':
      if (!t.asset_external_id)
        return {
          path: 'asset_external_id',
          message: 'Un achat porte sur un actif.',
          hint: 'Renseignez asset_external_id.',
        };
      if (qZero || qNeg)
        return {
          path: 'quantity',
          message: 'Quantité d’achat positive attendue.',
          hint: 'Un achat augmente la détention : quantity > 0.',
        };
      if (neg === false && !zero)
        return {
          path: 'amount',
          message: 'Montant d’achat négatif attendu.',
          hint: 'Un achat sort de la trésorerie : amount = −coût payé.',
        };
      return null;
    case 'vente':
      if (!t.asset_external_id)
        return {
          path: 'asset_external_id',
          message: 'Une vente porte sur un actif.',
          hint: 'Renseignez asset_external_id.',
        };
      if (qZero || !qNeg)
        return {
          path: 'quantity',
          message: 'Quantité de vente négative attendue.',
          hint: 'Une vente diminue la détention : quantity < 0.',
        };
      if (neg)
        return {
          path: 'amount',
          message: 'Montant de vente positif attendu.',
          hint: 'Une vente fait entrer de la trésorerie : amount = montant reçu.',
        };
      return null;
    case 'revenu':
    case 'interet':
      if (neg)
        return {
          path: 'amount',
          message: `Montant positif attendu pour « ${t.type} ».`,
          hint: 'Une entrée d’argent a un montant positif.',
        };
      return null;
    case 'dividende':
      if (neg)
        return {
          path: 'amount',
          message: 'Montant positif attendu pour un dividende.',
          hint: 'Le dividende crédite la trésorerie.',
        };
      return null;
    case 'frais':
    case 'remboursement_dette':
      if (!neg && !zero)
        return {
          path: 'amount',
          message: `Montant négatif attendu pour « ${t.type} ».`,
          hint: 'Une sortie d’argent a un montant négatif.',
        };
      return null;
    case 'apport':
      if (neg)
        return {
          path: 'amount',
          message: 'Montant positif ou nul attendu pour un apport.',
          hint: 'Un apport fait entrer de la valeur sur le compte.',
        };
      if (t.asset_external_id && (qZero || qNeg))
        return {
          path: 'quantity',
          message: 'Quantité positive attendue pour un apport de titres.',
          hint: 'quantity > 0.',
        };
      return null;
    case 'retrait':
      if (!neg && !zero)
        return {
          path: 'amount',
          message: 'Montant négatif ou nul attendu pour un retrait.',
          hint: 'Un retrait fait sortir de la valeur du compte.',
        };
      if (t.asset_external_id && (qZero || !qNeg))
        return {
          path: 'quantity',
          message: 'Quantité négative attendue pour un retrait de titres.',
          hint: 'quantity < 0.',
        };
      return null;
    case 'virement_interne':
      if (!t.transfer_group)
        return {
          path: 'transfer_group',
          message: 'Un virement interne relie deux jambes.',
          hint: 'Donnez la même valeur transfer_group aux deux jambes.',
        };
      return null;
    case 'depense':
      return null; // un remboursement marchand peut être positif
  }
}
