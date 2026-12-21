import { z } from 'zod';
import {
  ACCOUNT_ROLES,
  CATEGORY_KINDS,
  FREQUENCIES,
  SUBSCRIPTION_STATUSES,
  TOKEN_SCOPES,
  TRANSACTION_TYPES,
  VALUATION_MODES,
} from '../enums';
import { RANGES } from '../period';
import { IsoDateString, Ownership } from './ingest';

/** Montant exposé : chaîne décimale au centime + devise. */
export const Money = z.object({
  amount: z.string().describe('Chaîne décimale, 2 décimales, ex. "12345.67".'),
  currency: z.string().describe('Toujours "EUR" (devise de référence).'),
});
export type MoneyT = z.infer<typeof Money>;

/** Pourcentage en unités de pourcent (2 décimales) : "3.42" = 3,42 %. null si non défini. */
export const Pct = z
  .string()
  .nullable()
  .describe('Pourcentage, 2 décimales, ex. "3.42" pour 3,42 %. null si non défini (base nulle).');

export const RangeEnum = z.enum(RANGES);

export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    path: z.string().optional(),
    hint: z.string().optional(),
  }),
});
export type ApiErrorT = z.infer<typeof ApiError>;

export const Summary = z.object({
  as_of: z.string().describe('Date (Europe/Paris) de la valeur de fin.'),
  range: RangeEnum,
  start_date: z
    .string()
    .nullable()
    .describe('Clôture de référence du début de période (null pour TOUT : départ à zéro).'),
  net: Money.describe('Patrimoine net = brut − dettes.'),
  gross: Money.describe('Patrimoine brut = somme des actifs.'),
  debts: Money.describe('Dettes = somme des capitaux restant dus (positif).'),
  start_net: Money.describe(
    'Patrimoine net au début de période (0 pour TOUT sans date de départ).',
  ),
  change: Money.describe(
    'Évolution (€) = net fin − net début = net_flows + variation, au centime.',
  ),
  net_flows: Money.describe(
    'Épargne et apports nets : flux externes de la période (revenus − dépenses, apports − retraits…).',
  ),
  variation: Money.describe(
    'Performance des placements (€) = change − net_flows : cours, intérêts, dividendes, frais.',
  ),
  variation_pct: Pct.describe('TWR chaîné jour par jour sur le patrimoine net.'),
});
export type SummaryT = z.infer<typeof Summary>;

export const HistoryPoint = z.object({
  t: z.string(),
  value: z.string(),
  contributed: z
    .string()
    .nullable()
    .describe(
      'Capital apporté = valeur de début + flux nets cumulés depuis le début de période ; value − contributed = performance des placements. null en 1J.',
    ),
});
export const History = z.object({
  range: RangeEnum,
  metric: z.enum(['net', 'brut']),
  granularity: z.enum(['heure', 'jour', 'semaine']),
  currency: z.literal('EUR'),
  start_value: z.string().describe('Valeur au début de période (ligne de référence).'),
  points: z.array(HistoryPoint),
});
export type HistoryT = z.infer<typeof History>;

export const BreakdownSeries = z.object({
  key: z.string(),
  name: z.string(),
  sublabel: z.string().nullable(),
  color: z.string().describe('Couleur de la classe (les lignes d’une classe la partagent).'),
  kind: z
    .enum(['class', 'line', 'other', 'rest'])
    .describe('class · line · other (petites lignes regroupées) · rest (reste du patrimoine).'),
});
export const BreakdownPoint = z.object({
  t: z.string(),
  total: z.string().describe('Total des actifs (hors dettes) à cette date.'),
  class_total: z.string().nullable().describe('Avec `class` : total de la classe à cette date.'),
  values: z.array(z.string()).describe('Valeur de chaque série, dans l’ordre de `series`.'),
  pcts: z.array(z.string()).describe('Part de chaque série dans le total des actifs (%).'),
});
export const HistoryBreakdown = z.object({
  range: RangeEnum,
  granularity: z.enum(['jour', 'semaine']),
  currency: z.literal('EUR'),
  class: z.object({ key: z.string(), name: z.string(), color: z.string() }).nullable(),
  series: z
    .array(BreakdownSeries)
    .describe('Du bas vers le haut de la pile : plus grande valeur actuelle d’abord.'),
  points: z.array(BreakdownPoint),
});
export type HistoryBreakdownT = z.infer<typeof HistoryBreakdown>;

export const AllocationItem = z.object({
  key: z.string().describe('Clé de classe, ou identifiant de ligne "compte:actif".'),
  name: z.string(),
  sublabel: z.string().nullable(),
  color: z.string(),
  value: Money,
  pct: z.string().describe('Part du total du niveau parent, en pourcent.'),
});
export const Allocation = z.object({
  level: z.enum(['class', 'asset']),
  class: z.object({ key: z.string(), name: z.string(), color: z.string() }).nullable(),
  total: Money,
  items: z.array(AllocationItem),
});
export type AllocationT = z.infer<typeof Allocation>;

const Metrics = {
  value: Money.describe('Ma part : valeur × quote-part. Seule cette valeur entre dans les totaux.'),
  gain: Money.describe(
    '+/− value latente (€) : valeur − base de coût. Indépendante de la période.',
  ),
  gain_pct: Pct,
  variation: Money.describe('Variation sur la période (€) : fin − début − flux nets.'),
  variation_pct: Pct.describe('TWR sur la période.'),
  allocation_pct: Pct.describe('Part de la valeur du niveau parent.'),
};

export const PositionLine = z.object({
  id: z.string().describe('"<account_id>:<asset_id|cash>"'),
  name: z.string(),
  institution: z.string().nullable(),
  envelope: z.string().nullable(),
  account_id: z.string(),
  asset_id: z.string().nullable(),
  quantity: z.string().nullable().describe('Ma quantité (quantité du compte × quote-part).'),
  unit_cost: Money.nullable().describe(
    'PRU (prix de revient unitaire, frais inclus, en EUR) : moyenne pondérée des entrées. null pour une ligne sans instrument.',
  ),
  total_value: Money.describe('Valeur totale de la ligne sur le compte, avant quote-part.'),
  share_pct: z.string().describe('Ma quote-part du jour, en pourcent ("100.00" par défaut).'),
  ...Metrics,
});
export type PositionLineT = z.infer<typeof PositionLine>;

export const PositionClass = z.object({
  key: z.string(),
  name: z.string(),
  color: z.string(),
  ...Metrics,
  lines: z.array(PositionLine),
});
export type PositionClassT = z.infer<typeof PositionClass>;

export const Positions = z.object({
  range: RangeEnum,
  start_date: z.string().nullable(),
  total: z.object(Metrics),
  classes: z.array(PositionClass),
});
export type PositionsT = z.infer<typeof Positions>;

export const CategoryAmount = z.object({
  key: z.string(),
  name: z.string(),
  color: z.string(),
  value: Money,
  pct: Pct,
});
export const SankeyNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  color: z.string(),
  side: z.enum(['source', 'center', 'target']),
  value: z.string(),
});
export const SankeyLinkSchema = z.object({
  source: z.string(),
  target: z.string(),
  value: z.string(),
});

export const Cashflow = z.object({
  month: z.string().describe('AAAA-MM : dernier mois de la période.'),
  from_month: z.string().describe('AAAA-MM : premier mois de la période.'),
  months: z
    .number()
    .int()
    .describe('Nombre de mois. Au-delà de 1, montants = moyenne mensuelle ; taux = sur le total.'),
  income: Money.describe(
    'Revenus : transactions de type revenu sur les comptes courants, à ma quote-part.',
  ),
  expenses: Money.describe(
    'Dépenses : transactions de type dépense sur les comptes courants, à ma quote-part.',
  ),
  saved: Money.describe('Épargné = revenus − dépenses − pour autrui.'),
  savings_rate_pct: Pct.describe('Épargné / revenus.'),
  invested: Money.describe(
    'Virements nets des comptes courants vers les comptes d’épargne et d’investissement.',
  ),
  investment_rate_pct: Pct.describe('investi / revenus.'),
  for_others: Money.describe(
    'Net versé pour autrui via les comptes partagés (négatif = reçu d’autrui) : part d’autrui de mes versements − ma part des apports d’autrui + cessions de quote-part.',
  ),
  income_by_category: z.array(CategoryAmount),
  expenses_by_category: z.array(CategoryAmount),
  sankey: z.object({ nodes: z.array(SankeyNodeSchema), links: z.array(SankeyLinkSchema) }),
});
export type CashflowT = z.infer<typeof Cashflow>;

export const CashflowTrend = z.object({
  months: z.array(
    z.object({
      month: z.string(),
      income: Money,
      expenses: Money,
      saved: Money,
      savings_rate_pct: Pct,
    }),
  ),
});
export type CashflowTrendT = z.infer<typeof CashflowTrend>;

export const TransactionItem = z.object({
  id: z.string(),
  date: z.string(),
  account: z.object({ id: z.string(), name: z.string(), role: z.enum(ACCOUNT_ROLES) }),
  type: z.enum(TRANSACTION_TYPES),
  label: z.string().nullable(),
  merchant: z.string().nullable(),
  category: z.object({ key: z.string(), name: z.string(), color: z.string() }).nullable(),
  amount: z.string().describe('Montant signé dans la devise de la transaction.'),
  currency: z.string(),
  amount_eur: Money,
  asset: z.object({ id: z.string(), name: z.string() }).nullable(),
  quantity: z.string().nullable(),
  share_pct: z
    .string()
    .nullable()
    .describe(
      'Ma quote-part du compte à cette date, si elle n’est pas de 100 % (montants affichés = totaux).',
    ),
  subscription_id: z.string().nullable().describe('Abonnement auquel ce prélèvement est rattaché.'),
  source: z.string(),
  external_id: z.string(),
});
export type TransactionItemT = z.infer<typeof TransactionItem>;

export const TransactionList = z.object({
  items: z.array(TransactionItem),
  next_cursor: z.string().nullable(),
});
export type TransactionListT = z.infer<typeof TransactionList>;

export const SubscriptionItem = z.object({
  id: z.string(),
  merchant: z.string(),
  name: z.string(),
  category: z.object({ key: z.string(), name: z.string(), color: z.string() }).nullable(),
  amount: Money.describe('Ma part du dernier montant prélevé.'),
  share_pct: z
    .string()
    .nullable()
    .describe(
      'Quote-part du compte prélevé, si elle n’est pas de 100 %. L’historique des prix reste en montants totaux.',
    ),
  frequency: z.enum(FREQUENCIES),
  annual_cost: Money.describe('Ma part × occurrences par an.'),
  monthly_cost: Money.describe('Coût annualisé / 12.'),
  last_date: z.string().nullable(),
  next_date: z.string().nullable(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  origin: z.enum(['detection', 'declaration']),
  expected_amount: z
    .string()
    .nullable()
    .describe(
      'Montant attendu par échéance, indicatif (D90) : sert au statut des échéances, jamais aux calculs. Null = dernier montant payé.',
    ),
  rules: z
    .array(
      z.object({
        id: z.string(),
        pattern: z.string(),
        is_regex: z.boolean(),
        amount_min: z.string().nullable(),
        amount_max: z.string().nullable(),
        account_id: z.string().nullable(),
      }),
    )
    .describe('Règles qui reconnaissent cette charge (GET /v1/rules).'),
  due_day: z
    .number()
    .int()
    .describe('Jour d’échéance (1–31 ; hebdomadaire : 1 = lundi), choisi ou déduit des paiements.'),
  due_day_auto: z.boolean().describe('Jour d’échéance déduit des paiements (non choisi).'),
  due_month: z.number().int().nullable().describe('Mois d’échéance (annuel, trimestriel).'),
  split: z
    .boolean()
    .describe('Paiement en plusieurs fois : les paiements d’une échéance s’additionnent.'),
  ended_on: z.string().nullable().describe('Charge terminée : plus d’échéance après cette date.'),
  schedule: z
    .array(
      z.object({
        due: z.string().describe('Échéance théorique (AAAA-MM-JJ).'),
        month: z.string().describe('Mois couvert par l’échéance (AAAA-MM).'),
        status: z
          .enum(['payee', 'montant_different', 'manquante', 'en_attente'])
          .describe(
            'en_attente : échéance récente ou postérieure aux dernières données du compte (paiement pas encore dans les relevés).',
          ),
        amount: z.string().nullable().describe('Montant payé pour cette échéance.'),
        paid_on: z.string().nullable().describe('Date du paiement rattaché.'),
        reference: z
          .string()
          .nullable()
          .describe('Montant de comparaison : l’attendu, sinon l’échéance payée précédente.'),
      }),
    )
    .describe(
      'Les 12 dernières échéances, chaque paiement rattaché à l’échéance la plus proche (D91).',
    ),
  extra_payments: z
    .number()
    .int()
    .describe('Paiements sans échéance libre à moins d’une demi-période (paiements en plus).'),
  history: z.array(
    z.object({ date: z.string(), from: z.string(), to: z.string(), change_pct: Pct }),
  ),
  charges: z
    .array(z.object({ date: z.string(), amount: z.string() }))
    .describe('Prélèvements rattachés (mini-courbe).'),
  latest_change: z
    .object({ date: z.string(), change_pct: Pct })
    .nullable()
    .describe('Dernière hausse ou baisse : badge « +x % depuis [date] ».'),
});
export type SubscriptionItemT = z.infer<typeof SubscriptionItem>;

export const SubscriptionList = z.object({
  totals: z.object({
    monthly: Money.describe('Somme des coûts mensuels des abonnements actifs et à arrêter.'),
    annual: Money,
    active_count: z.number().int(),
  }),
  items: z.array(SubscriptionItem).describe('Triés par coût annualisé décroissant.'),
  upcoming: z
    .array(
      z.object({ date: z.string(), subscription_id: z.string(), name: z.string(), amount: Money }),
    )
    .describe('Prélèvements attendus dans les 30 prochains jours.'),
});
export type SubscriptionListT = z.infer<typeof SubscriptionList>;

export const RuleItem = z.object({
  id: z.string(),
  position: z
    .number()
    .int()
    .describe('Ordre d’essai : la première règle qui correspond l’emporte.'),
  pattern: z.string(),
  is_regex: z.boolean(),
  category: z.string().nullable().describe('Clé de catégorie imposée.'),
  merchant: z
    .string()
    .nullable()
    .describe('Marchand imposé : regroupe les prélèvements d’un abonnement.'),
  amount_min: z.string().nullable().describe('Montant absolu minimal (filtre facultatif).'),
  amount_max: z.string().nullable().describe('Montant absolu maximal (filtre facultatif).'),
  account_id: z.string().nullable().describe('Compte précis (filtre facultatif).'),
  matches: z.number().int().describe('Dépenses et revenus classés par cette règle.'),
});
export type RuleItemT = z.infer<typeof RuleItem>;
export const RuleInput = z.object({
  pattern: z
    .string()
    .min(1)
    .describe('Texte cherché dans le libellé (sans casse ni accents), ou regex.'),
  is_regex: z.boolean().default(false),
  category: z.string().nullable().default(null),
  merchant: z.string().nullable().default(null),
  amount_min: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable()
    .default(null),
  amount_max: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable()
    .default(null),
  account_id: z.string().nullable().default(null),
  position: z.number().int().optional().describe('Défaut : en dernier.'),
});
export const RulePatch = RuleInput.partial();

export const UnclassifiedItem = z.object({
  key: z
    .string()
    .describe('Libellé regroupé (marchand, sinon libellé sans numéros) : motif proposé.'),
  example: z.string().describe('Un libellé complet de ce groupe.'),
  count: z.number().int(),
  total: Money,
  last_date: z.string(),
});
export const Unclassified = z.object({
  from: z.string().nullable(),
  to: z.string().nullable(),
  count: z.number().int(),
  total: Money,
  items: z.array(UnclassifiedItem),
});
export type UnclassifiedT = z.infer<typeof Unclassified>;

export const TaxonomyItem = z.object({
  key: z.string(),
  name: z.string(),
  color: z.string(),
  order: z.number().int(),
});
export const CategoryItem = TaxonomyItem.extend({ kind: z.enum(CATEGORY_KINDS) });
export const TaxonomyPatch = z.object({
  name: z.string().min(1).optional(),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, { message: 'Couleur #RRGGBB attendue.' })
    .optional(),
  order: z.number().int().optional(),
});

export const AccountItem = z.object({
  id: z.string(),
  name: z.string(),
  institution: z.string().nullable(),
  envelope: z.string().nullable(),
  role: z.enum(ACCOUNT_ROLES),
  currency: z.string(),
  asset_class: z.string(),
  hidden: z.boolean(),
  ownership: Ownership,
  share_pct: z.string().describe('Quote-part du jour, en pourcent.'),
  total_value: Money.describe('Valeur réelle du compte, avant quote-part.'),
  value: Money.describe('Ma part : valeur × quote-part.'),
  source: z.string(),
  external_id: z.string(),
});
export type AccountItemT = z.infer<typeof AccountItem>;
export const AccountPatch = z.object({
  role: z.enum(ACCOUNT_ROLES).optional(),
  hidden: z.boolean().optional(),
  ownership: Ownership.optional().describe('Remplace toutes les périodes ([] = 100 %).'),
});

export const Settings = z.object({
  analysis_start: IsoDateString.nullable().describe(
    'Date de début d’analyse : la période TOUT part de cette date (null = depuis le premier mouvement).',
  ),
  hidden_categories: z
    .array(z.string())
    .describe(
      'Catégories masquées dans Flux (Sankey, dépenses par catégorie). Affichage seulement : totaux et taux inchangés.',
    ),
});
export type SettingsT = z.infer<typeof Settings>;
export const SettingsPatch = Settings.partial();

export const AssetItem = z.object({
  id: z.string(),
  name: z.string(),
  asset_class: z.string(),
  currency: z.string(),
  valuation_mode: z.enum(VALUATION_MODES),
});

export const TokenItem = z.object({
  id: z.string(),
  name: z.string(),
  scopes: z.array(z.enum(TOKEN_SCOPES)),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  prefix: z.string(),
});
export const TokenCreate = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(TOKEN_SCOPES)).min(1),
});
export const TokenCreated = TokenItem.extend({
  token: z.string().describe('Affiché une seule fois.'),
});

export const EntityStats = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  errors: z.number().int(),
});
export const ImportBatchItem = z.object({
  id: z.string(),
  source: z.string(),
  label: z.string().nullable(),
  token_name: z.string().nullable(),
  created_at: z.string(),
  status: z.enum(['applique', 'annule']),
  stats: z.record(EntityStats),
});
export type ImportBatchItemT = z.infer<typeof ImportBatchItem>;

export const IngestItemError = z.object({
  entity: z.string(),
  index: z.number().int(),
  external_id: z.string().nullable(),
  code: z.string(),
  message: z.string(),
  path: z.string().optional(),
  hint: z.string().optional(),
});
export const IngestResult = z.object({
  dry_run: z.boolean(),
  atomic: z.boolean(),
  batch_id: z.string().nullable(),
  applied: z.boolean().describe('false en dry-run, ou si atomic=true et au moins une erreur.'),
  stats: z.record(EntityStats),
  errors: z.array(IngestItemError),
});
export type IngestResultT = z.infer<typeof IngestResult>;

// ——— Boîte de dépôt, connecteurs, fraîcheur (D82–D85) ———

export const ConnectorItem = z.object({
  id: z.string().describe('Nom du dossier du connecteur = nom de sa boîte de dépôt.'),
  source: z.string().describe('`source` des lots produits.'),
  cadence_days: z.number().int().describe('Fréquence attendue des dépôts, en jours.'),
  readme: z.string().nullable().describe('Où obtenir le fichier, ce qu’il contient.'),
  pending: z.array(z.string()).describe('Fichiers déposés en attente de traitement.'),
  failed: z.array(z.string()).describe('Fichiers refusés (rapport `<fichier>.erreurs.json`).'),
  error: z.string().nullable().describe('Connecteur invalide : ses fichiers restent en attente.'),
});
export type ConnectorItemT = z.infer<typeof ConnectorItem>;

export const InboxResult = z.object({
  connector: z.string(),
  file: z.string(),
  status: z.enum(['ingere', 'refuse']),
  moved_to: z.string().describe('Chemin relatif à la boîte du connecteur (done/… ou failed/…).'),
  message: z.string().nullable(),
  ingest: IngestResult.nullable().describe(
    'Résultat de l’ingestion (null si le fichier est illisible).',
  ),
});
export type InboxResultT = z.infer<typeof InboxResult>;

export const FreshnessItem = z.object({
  account_id: z.string(),
  account: z.string(),
  institution: z.string().nullable(),
  source: z.string(),
  connectors: z.array(z.string()).describe('Connecteurs qui alimentent ce compte (même source).'),
  last_data_date: z
    .string()
    .nullable()
    .describe('Date de la dernière transaction ou valorisation.'),
  last_import_at: z.string().nullable().describe('Dernier lot appliqué pour cette source.'),
  cadence_days: z.number().int().nullable(),
  status: z
    .enum(['a_jour', 'a_rafraichir', 'sans_connecteur'])
    .describe(
      'a_rafraichir : ni donnée ni import depuis plus de cadence_days ; sans_connecteur : aucune cadence connue.',
    ),
});
export type FreshnessItemT = z.infer<typeof FreshnessItem>;
