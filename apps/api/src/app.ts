import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { swaggerUI } from '@hono/swagger-ui';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  AccountItem,
  AccountPatch,
  Allocation,
  AllocationItem,
  ApiError,
  Cashflow,
  CashflowTrend,
  CategoryItem,
  ConnectorItem,
  FreshnessItem,
  History,
  HistoryBreakdown,
  ImportBatchItem,
  InboxResult,
  IngestPayloadDocumented,
  IngestResult,
  Positions,
  RangeEnum,
  RuleInput,
  RuleItem,
  RulePatch,
  Unclassified,
  Settings,
  SettingsPatch,
  SUBSCRIPTION_STATUSES,
  FREQUENCIES,
  SubscriptionList,
  Summary,
  TaxonomyItem,
  TaxonomyPatch,
  TokenCreate,
  TokenCreated,
  TokenItem,
  TransactionItem,
  TransactionList,
  TRANSACTION_TYPES,
  ZERO,
  addMonthsToMonth,
  parseOwnership,
  pct,
  shareAt,
  sortOwnership,
  todayParis,
  type Range,
} from '@popoche/core';
import {
  accounts,
  apiTokens,
  assetClasses,
  assets,
  categories,
  fxRates,
  importBatches,
  institutions,
  liabilities,
  prices,
  subscriptions,
  transactions,
  valuations,
} from '@popoche/db';
import { authMiddleware, createToken, login, logout, sessionValid, type AppEnv } from './auth';
import { bump, type Deps } from './deps';
import { ApiFailure, errorBody, sendFailure } from './errors';
import { csvToItems } from './ingest/csv';
import { recomputeSnapshots } from './engine/snapshots';
import { createRule, deleteRule, getUnclassified, listRules, updateRule } from './engine/rules';
import { createCharge, deleteCharge, previewMatch, updateCharge } from './engine/charges';
import { cancelBatch, ingest } from './ingest/service';
import { getFreshness } from './imports/freshness';
import { deposit, listConnectors } from './imports/inbox';
import { llmsTxt } from './llms';
import { readSettings, writeSettings } from './settings';
import { getCashflow, getCashflowTrend, listSubscriptions, listTransactions } from './read/flows';
import {
  eur,
  getAllocation,
  getHistory,
  getHistoryBreakdown,
  getPositions,
  getSummary,
  loadPortfolio,
} from './read/portfolio';

const json = <T extends z.ZodTypeAny>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});
const errors = {
  400: json(ApiError, 'Requête invalide (code, message, path, hint).'),
  401: json(ApiError, 'Authentification requise.'),
  404: json(ApiError, 'Introuvable.'),
};

const RangeQuery = z.object({
  range: RangeEnum.default('1A').openapi({ description: 'Période : 1J 7J 1M 3M 6M YTD 1A TOUT.' }),
});
const Month = z.string().regex(/^\d{4}-\d{2}$/, { message: 'Mois attendu au format AAAA-MM.' });
const boolParam = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

export function createApp(deps: Deps): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0]!;
        return c.json(
          errorBody(
            'validation_error',
            issue.message,
            'Voir GET /v1/openapi.json pour les paramètres attendus.',
            issue.path.join('.') || undefined,
          ),
          400,
        );
      }
    },
  });

  app.onError((err, c) => {
    if (err instanceof ApiFailure) return sendFailure(c, err);
    console.error(err);
    return c.json(
      errorBody('internal_error', 'Erreur interne.', 'Consultez les journaux du serveur.'),
      500,
    );
  });
  app.notFound((c) =>
    c.json(
      errorBody(
        'not_found',
        `Route ${c.req.method} ${c.req.path} inconnue.`,
        'Liste des routes : GET /v1/openapi.json ou /llms.txt.',
      ),
      404,
    ),
  );

  // ——— Public ———
  app.get('/health', (c) => c.json({ ok: true }));
  app.get('/llms.txt', (c) => c.text(llmsTxt()));
  app.doc31('/v1/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'Popoche API',
      version: '1.0.0',
      description:
        'API agent-first de Popoche. Montants en chaînes décimales (EUR), dates ISO 8601. Authentification : Bearer <jeton> (scopes read/write). Résumé pour agents : /llms.txt.',
    },
    servers: [{ url: '/' }],
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
  });
  app.get('/docs', swaggerUI({ url: '/v1/openapi.json' }));

  app.post('/v1/auth/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
    if (typeof body.password !== 'string' || !(await login(deps, c, body.password))) {
      return c.json(
        errorBody(
          'invalid_credentials',
          'Mot de passe incorrect.',
          'Le mot de passe est défini par POPOCHE_PASSWORD.',
        ),
        401,
      );
    }
    return c.json({ authenticated: true });
  });
  app.post('/v1/auth/logout', (c) => {
    logout(deps, c);
    return c.json({ authenticated: false });
  });
  app.get('/v1/auth/session', (c) => c.json({ authenticated: sessionValid(deps, c) }));

  app.use('/v1/*', async (c, next) => {
    if (c.req.path === '/v1/openapi.json' || c.req.path.startsWith('/v1/auth/')) return next();
    return authMiddleware(deps)(c, next);
  });

  // ——— Lecture ———
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/summary',
      tags: ['Lecture'],
      summary: 'Patrimoine net, brut, dettes et variation sur la période',
      description:
        'Net = brut − dettes. Évolution (€) = fin − début = flux nets + variation. Variation (€) = fin − début − flux nets ; variation (%) = TWR chaîné jour par jour.',
      request: { query: RangeQuery },
      responses: { 200: json(Summary, 'Résumé'), ...errors },
    }),
    (c) => c.json(getSummary(deps, c.req.valid('query').range), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/history/breakdown',
      tags: ['Lecture'],
      summary: 'Évolution ventilée : par classe, ou par ligne d’une classe',
      description:
        'Actifs hors dettes. Sans `class` : une série par classe. Avec `class` : une série par ligne de la classe (petites lignes regroupées au-delà de 8) et « Reste du patrimoine ». Chaque point donne la valeur et la part du total des actifs. Quotidien, un point par semaine au-delà d’un an.',
      request: { query: RangeQuery.extend({ class: z.string().optional() }) },
      responses: { 200: json(HistoryBreakdown, 'Séries'), ...errors },
    }),
    (c) => {
      const q = c.req.valid('query');
      return c.json(getHistoryBreakdown(deps, q.range, q.class), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/history',
      tags: ['Lecture'],
      summary: 'Série temporelle du patrimoine',
      description: 'Horaire pour 1J, quotidienne sinon, un point par semaine au-delà d’un an.',
      request: { query: RangeQuery.extend({ metric: z.enum(['net', 'brut']).default('net') }) },
      responses: { 200: json(History, 'Série'), ...errors },
    }),
    (c) => {
      const q = c.req.valid('query');
      return c.json(getHistory(deps, q.range, q.metric), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/allocation',
      tags: ['Lecture'],
      summary: 'Répartition par classe d’actifs ou par ligne d’une classe',
      description:
        'Répartition (%) = valeur / total des actifs du niveau parent. Dettes exclues. `donut` regroupe, au-delà de 10 lignes, les parts < 2 % en « Autres (n) » ; `items` les liste toutes.',
      request: {
        query: z.object({
          level: z.enum(['class', 'asset']).default('class'),
          class: z.string().optional(),
        }),
      },
      responses: {
        200: json(Allocation.extend({ donut: z.array(AllocationItem) }), 'Répartition'),
        ...errors,
      },
    }),
    (c) => {
      const q = c.req.valid('query');
      if (q.level === 'asset' && !q.class)
        throw new ApiFailure(
          400,
          'validation_error',
          'Paramètre class requis pour level=asset.',
          'Ex. ?level=asset&class=crypto',
          'class',
        );
      return c.json(getAllocation(deps, q.level, q.class), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/positions',
      tags: ['Lecture'],
      summary: 'Arbre global → classes → lignes avec toutes les colonnes',
      description:
        '+/− value = valeur − quantité × PRU (indépendante de la période). Variation = performance du marché sur la période (TWR), hors apports/retraits. Chiffres à ma quote-part ; total_value = valeur réelle du compte.',
      request: { query: RangeQuery.extend({ group: z.enum(['class']).default('class') }) },
      responses: { 200: json(Positions, 'Positions'), ...errors },
    }),
    (c) => c.json(getPositions(deps, c.req.valid('query').range), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/cashflow',
      tags: ['Lecture'],
      summary:
        'Flux d’un mois ou moyenne mensuelle d’une période : revenus, dépenses, épargné, investi, Sankey',
      description:
        'month seul : ce mois (défaut : mois en cours). months=N : moyenne mensuelle des N mois finissant à month (défaut : dernier mois complet). year=AAAA : moyenne de l’année civile (mois écoulés et complets pour l’année en cours). Taux calculés sur le total de la période.',
      request: {
        query: z.object({
          month: Month.optional(),
          months: z.coerce.number().int().min(1).max(120).optional(),
          year: z
            .string()
            .regex(/^\d{4}$/, { message: 'Année attendue : AAAA.' })
            .optional(),
        }),
      },
      responses: { 200: json(Cashflow, 'Flux'), ...errors },
    }),
    (c) => {
      const q = c.req.valid('query');
      const current = deps.clock.today().slice(0, 7);
      const lastFull = addMonthsToMonth(current, -1);
      if (q.year) {
        const end = q.year === current.slice(0, 4) ? lastFull : `${q.year}-12`;
        const start = `${q.year}-01`;
        return c.json(getCashflow(deps, end < start ? current : end, start), 200);
      }
      if (q.months) {
        const end = q.month ?? lastFull;
        return c.json(getCashflow(deps, end, addMonthsToMonth(end, 1 - q.months)), 200);
      }
      return c.json(getCashflow(deps, q.month ?? current), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/cashflow/trend',
      tags: ['Lecture'],
      summary: 'Tendance mensuelle revenus / dépenses / taux d’épargne',
      request: {
        query: z.object({
          months: z.coerce.number().int().min(1).max(60).default(12),
          end: Month.optional(),
        }),
      },
      responses: { 200: json(CashflowTrend, 'Tendance'), ...errors },
    }),
    (c) => {
      const q = c.req.valid('query');
      return c.json(getCashflowTrend(deps, q.months, q.end ?? deps.clock.today().slice(0, 7)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/transactions',
      tags: ['Lecture'],
      summary: 'Transactions filtrables, pagination par curseur (date décroissante)',
      request: {
        query: z.object({
          q: z.string().optional().openapi({ description: 'Recherche dans libellé et marchand.' }),
          category: z.string().optional().openapi({ description: 'Clé de catégorie, ou "none".' }),
          account: z.string().optional(),
          type: z.enum(TRANSACTION_TYPES).optional(),
          from: z.string().optional(),
          to: z.string().optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(500).default(50),
        }),
      },
      responses: { 200: json(TransactionList, 'Page de transactions'), ...errors },
    }),
    (c) => c.json(listTransactions(deps, c.req.valid('query')), 200),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/transactions/{id}',
      tags: ['Écriture'],
      summary: 'Recatégoriser une transaction',
      description: 'La catégorie choisie ici n’est plus écrasée par une ré-ingestion.',
      request: {
        params: z.object({ id: z.string() }),
        body: {
          content: {
            'application/json': { schema: z.object({ category: z.string().nullable() }) },
          },
          required: true,
        },
      },
      responses: { 200: json(TransactionItem, 'Transaction'), ...errors },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const { category } = c.req.valid('json');
      const { db } = deps.handle;
      if (category && !db.select().from(categories).where(eq(categories.key, category)).get()) {
        throw new ApiFailure(
          400,
          'unknown_category',
          `Catégorie « ${category} » inconnue.`,
          'Liste : GET /v1/categories.',
          'category',
        );
      }
      const r = db
        .update(transactions)
        .set({ categoryKey: category, categoryOverridden: true })
        .where(eq(transactions.id, id))
        .run();
      if (r.changes === 0) throw new ApiFailure(404, 'not_found', `Transaction ${id} introuvable.`);
      bump(deps);
      const item = listTransactions(deps, {
        limit: 500,
        from: db.select().from(transactions).where(eq(transactions.id, id)).get()!.date,
      }).items.find((t) => t.id === id);
      return c.json(item!, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/subscriptions',
      tags: ['Lecture'],
      summary: 'Abonnements, totaux et prélèvements des 30 prochains jours',
      description:
        'Coût annualisé = montant × occurrences par an. Totaux sur les statuts actif et a_arreter. Prochain prélèvement = dernière date + intervalle.',
      responses: { 200: json(SubscriptionList, 'Abonnements'), ...errors },
    }),
    (c) => c.json(listSubscriptions(deps), 200),
  );

  const Amount = z.string().regex(/^\d+(\.\d{1,2})?$/, { message: 'Montant attendu, ex. "960".' });
  const Match = z.object({
    pattern: z
      .string()
      .min(1)
      .describe('Le libellé contient ce texte (sans casse ni accents), ou regex.'),
    is_regex: z.boolean().default(false),
    amount_min: Amount.nullable().default(null).describe('Montant minimal (valeur absolue).'),
    amount_max: Amount.nullable().default(null).describe('Montant maximal (valeur absolue).'),
    account_id: z
      .string()
      .nullable()
      .default(null)
      .describe('Seulement les paiements de ce compte.'),
  });
  const ChargeBody = z.object({
    name: z.string().min(1),
    category: z.string().nullable().optional(),
    frequency: z.enum(FREQUENCIES).optional(),
    due_day: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('Jour d’échéance (1–31 ; hebdomadaire : 1 = lundi) ; null = déduit des paiements.'),
    due_month: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('Mois d’échéance (annuel, trimestriel).'),
    expected_amount: Amount.nullable().optional().describe('Montant attendu, indicatif (D90).'),
    split: z
      .boolean()
      .optional()
      .describe('Paiement en plusieurs fois : les paiements d’une échéance s’additionnent.'),
    ended_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional()
      .describe('Charge terminée à cette date (null = active).'),
  });

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/subscriptions',
      tags: ['Écriture'],
      summary: 'Déclarer une charge récurrente (dépense logique + règle de reconnaissance)',
      description:
        'La règle relie la dépense réelle (libellé, et en option compte et plage de montant) à la charge. Chaque paiement est rattaché à l’échéance théorique la plus proche (D91). Les montants restent ceux des relevés.',
      request: {
        body: {
          content: { 'application/json': { schema: ChargeBody.merge(Match) } },
          required: true,
        },
      },
      responses: { 201: json(z.object({ id: z.string() }), 'Charge créée'), ...errors },
    }),
    (c) => c.json(createCharge(deps, c.req.valid('json')), 201),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/subscriptions/{id}',
      tags: ['Écriture'],
      summary: 'Modifier une charge récurrente : champs, échéance, fin, règle de reconnaissance',
      request: {
        params: z.object({ id: z.string() }),
        body: {
          content: {
            'application/json': {
              schema: ChargeBody.partial().extend({
                status: z.enum(SUBSCRIPTION_STATUSES).optional(),
                match: Match.nullable().optional(),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(z.object({ id: z.string() }), 'Mise à jour'), ...errors },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      updateCharge(deps, id, c.req.valid('json'));
      return c.json({ id }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/subscriptions/{id}',
      tags: ['Écriture'],
      summary: 'Supprimer une charge (et sa règle) ; une charge détectée est ignorée',
      request: { params: z.object({ id: z.string() }) },
      responses: { 200: json(z.object({ deleted: z.boolean() }), 'Supprimée'), ...errors },
    }),
    (c) => {
      deleteCharge(deps, c.req.valid('param').id);
      return c.json({ deleted: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/rules/preview',
      tags: ['Lecture'],
      summary: 'Aperçu d’une règle : paiements reconnus, et ceux déjà rattachés à une autre charge',
      request: {
        query: z.object({
          pattern: z.string().min(1),
          is_regex: boolParam,
          amount_min: Amount.optional(),
          amount_max: Amount.optional(),
          account_id: z.string().optional(),
          merchant: z
            .string()
            .optional()
            .describe('Charge en cours de modification (exclue des « autres »).'),
        }),
      },
      responses: {
        200: json(
          z.object({
            count: z.number().int(),
            recent: z.array(
              z.object({
                date: z.string(),
                amount: z.string(),
                label: z.string(),
                account: z.string(),
              }),
            ),
            other_charges: z.array(z.object({ name: z.string(), count: z.number().int() })),
          }),
          'Aperçu',
        ),
        ...errors,
      },
    }),
    (c) => {
      const q = c.req.valid('query');
      return c.json(
        previewMatch(
          deps,
          {
            pattern: q.pattern,
            is_regex: q.is_regex,
            amount_min: q.amount_min ?? null,
            amount_max: q.amount_max ?? null,
            account_id: q.account_id ?? null,
          },
          q.merchant ?? null,
        ),
        200,
      );
    },
  );

  // ——— Taxonomies et comptes ———
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/asset-classes',
      tags: ['Réglages'],
      summary: 'Classes d’actifs',
      responses: { 200: json(z.array(TaxonomyItem), 'Classes') },
    }),
    (c) =>
      c.json(
        deps.handle.db
          .select()
          .from(assetClasses)
          .orderBy(asc(assetClasses.sortOrder))
          .all()
          .map((r) => ({ key: r.key, name: r.name, color: r.color, order: r.sortOrder })),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/asset-classes/{key}',
      tags: ['Réglages'],
      summary: 'Modifier une classe (nom, couleur, ordre)',
      request: {
        params: z.object({ key: z.string() }),
        body: { content: { 'application/json': { schema: TaxonomyPatch } }, required: true },
      },
      responses: { 200: json(TaxonomyItem, 'Classe'), ...errors },
    }),
    (c) => {
      const { key } = c.req.valid('param');
      const p = c.req.valid('json');
      const { db } = deps.handle;
      const r = db
        .update(assetClasses)
        .set({
          ...(p.name ? { name: p.name } : {}),
          ...(p.color ? { color: p.color } : {}),
          ...(p.order !== undefined ? { sortOrder: p.order } : {}),
        })
        .where(eq(assetClasses.key, key))
        .run();
      if (r.changes === 0) throw new ApiFailure(404, 'not_found', `Classe ${key} introuvable.`);
      bump(deps);
      const row = db.select().from(assetClasses).where(eq(assetClasses.key, key)).get()!;
      return c.json({ key: row.key, name: row.name, color: row.color, order: row.sortOrder }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/categories',
      tags: ['Réglages'],
      summary: 'Catégories de dépenses et revenus',
      responses: { 200: json(z.array(CategoryItem), 'Catégories') },
    }),
    (c) =>
      c.json(
        deps.handle.db
          .select()
          .from(categories)
          .orderBy(asc(categories.sortOrder))
          .all()
          .map((r) => ({
            key: r.key,
            kind: r.kind,
            name: r.name,
            color: r.color,
            order: r.sortOrder,
          })),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/categories/{key}',
      tags: ['Réglages'],
      summary: 'Modifier une catégorie (nom, couleur, ordre)',
      request: {
        params: z.object({ key: z.string() }),
        body: { content: { 'application/json': { schema: TaxonomyPatch } }, required: true },
      },
      responses: { 200: json(CategoryItem, 'Catégorie'), ...errors },
    }),
    (c) => {
      const { key } = c.req.valid('param');
      const p = c.req.valid('json');
      const { db } = deps.handle;
      const r = db
        .update(categories)
        .set({
          ...(p.name ? { name: p.name } : {}),
          ...(p.color ? { color: p.color } : {}),
          ...(p.order !== undefined ? { sortOrder: p.order } : {}),
        })
        .where(eq(categories.key, key))
        .run();
      if (r.changes === 0) throw new ApiFailure(404, 'not_found', `Catégorie ${key} introuvable.`);
      bump(deps);
      const row = db.select().from(categories).where(eq(categories.key, key)).get()!;
      return c.json(
        { key: row.key, kind: row.kind, name: row.name, color: row.color, order: row.sortOrder },
        200,
      );
    },
  );

  // ——— Règles de classement (D87) ———
  const IsoDay = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date attendue : AAAA-MM-JJ.' });
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/rules',
      tags: ['Réglages'],
      summary: 'Règles de classement',
      description:
        'Essayées dans l’ordre sur le libellé de chaque dépense et revenu ; la première qui correspond impose sa catégorie et/ou son marchand (abonnement). Appliquées à l’import et à tout l’historique.',
      responses: { 200: json(z.array(RuleItem), 'Règles') },
    }),
    (c) => c.json(listRules(deps), 200),
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/rules',
      tags: ['Réglages'],
      summary: 'Créer une règle (appliquée aussitôt à tout l’historique)',
      request: { body: { content: { 'application/json': { schema: RuleInput } }, required: true } },
      responses: { 201: json(RuleItem, 'Règle créée'), ...errors },
    }),
    (c) => c.json(createRule(deps, c.req.valid('json')), 201),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/rules/{id}',
      tags: ['Réglages'],
      summary: 'Modifier ou déplacer une règle',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: RulePatch } }, required: true },
      },
      responses: { 200: json(RuleItem, 'Règle'), ...errors },
    }),
    (c) => c.json(updateRule(deps, c.req.valid('param').id, c.req.valid('json')), 200),
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/rules/{id}',
      tags: ['Réglages'],
      summary: 'Supprimer une règle (les lignes reprennent leur classement d’origine)',
      request: { params: z.object({ id: z.string() }) },
      responses: { 200: json(z.object({ deleted: z.boolean() }), 'Supprimée'), ...errors },
    }),
    (c) => {
      deleteRule(deps, c.req.valid('param').id);
      return c.json({ deleted: true }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/unclassified',
      tags: ['Lecture'],
      summary: 'Dépenses à classer, regroupées par libellé',
      description:
        'Dépenses des comptes courants sans catégorie, regroupées par marchand ou libellé : chaque groupe propose un motif de règle.',
      request: { query: z.object({ from: IsoDay.optional(), to: IsoDay.optional() }) },
      responses: { 200: json(Unclassified, 'À classer'), ...errors },
    }),
    (c) => {
      const q = c.req.valid('query');
      return c.json(getUnclassified(deps, q.from ?? null, q.to ?? null), 200);
    },
  );

  const accountList = () => {
    const { db } = deps.handle;
    const p = loadPortfolio(deps);
    const insts = new Map(
      db
        .select()
        .from(institutions)
        .all()
        .map((i) => [i.id, i.name]),
    );
    return db
      .select()
      .from(accounts)
      .orderBy(asc(accounts.name))
      .all()
      .map((a) => {
        const keys = p.metas.filter((m) => m.accountId === a.id).map((m) => m.key);
        const value = keys.reduce((acc, k) => acc.plus(p.values.get(k)![p.days - 1]!), ZERO);
        const total = keys.reduce((acc, k) => acc.plus(p.last.get(k)?.total ?? ZERO), ZERO);
        const ownership = parseOwnership(a.ownership);
        return {
          id: a.id,
          name: a.name,
          institution: a.institutionId ? (insts.get(a.institutionId) ?? null) : null,
          envelope: a.envelope,
          role: a.role,
          currency: a.currency,
          asset_class: a.assetClassKey,
          hidden: a.hidden,
          ownership,
          share_pct: pct(shareAt(ownership, p.today)) ?? '100.00',
          total_value: eur(total),
          value: eur(value),
          source: a.source,
          external_id: a.externalId,
        };
      });
  };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/accounts',
      tags: ['Réglages'],
      summary: 'Comptes (rôle, visibilité, valeur)',
      responses: { 200: json(z.array(AccountItem), 'Comptes') },
    }),
    (c) => c.json(accountList(), 200),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/accounts/{id}',
      tags: ['Réglages'],
      summary: 'Modifier le rôle, la visibilité ou la quote-part d’un compte',
      description:
        'Un compte masqué est exclu du patrimoine, des positions et des flux. La quote-part datée ramène tous les chiffres du compte à ma part.',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: AccountPatch } }, required: true },
      },
      responses: { 200: json(AccountItem, 'Compte'), ...errors },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const p = c.req.valid('json');
      const r = deps.handle.db
        .update(accounts)
        .set({
          ...(p.role ? { role: p.role } : {}),
          ...(p.hidden !== undefined ? { hidden: p.hidden } : {}),
          ...(p.ownership ? { ownership: JSON.stringify(sortOwnership(p.ownership)) } : {}),
        })
        .where(eq(accounts.id, id))
        .run();
      if (r.changes === 0) throw new ApiFailure(404, 'not_found', `Compte ${id} introuvable.`);
      // le rôle (dette ↔ actif) et la quote-part changent les séries : recalcul
      if (p.role || p.ownership) recomputeSnapshots(deps.handle.db, deps.clock.today(), [id]);
      bump(deps);
      return c.json(
        accountList().find((a) => a.id === id)!,
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/settings',
      tags: ['Réglages'],
      summary: 'Réglages globaux (date de début d’analyse)',
      responses: { 200: json(Settings, 'Réglages') },
    }),
    (c) => c.json(readSettings(deps.handle.db), 200),
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/settings',
      tags: ['Réglages'],
      summary: 'Modifier les réglages globaux',
      description:
        'analysis_start : la période TOUT part de cette date (null = depuis le premier mouvement). Ne modifie aucune donnée.',
      request: {
        body: { content: { 'application/json': { schema: SettingsPatch } }, required: true },
      },
      responses: { 200: json(Settings, 'Réglages'), ...errors },
    }),
    (c) => {
      writeSettings(deps.handle.db, c.req.valid('json'));
      bump(deps);
      return c.json(readSettings(deps.handle.db), 200);
    },
  );

  // ——— Ingestion ———
  const ingestQuery = z.object({ dry_run: boolParam, atomic: boolParam });
  app.openAPIRegistry.registerPath({
    method: 'post',
    path: '/v1/ingest',
    tags: ['Ingestion'],
    summary: 'Ingérer un lot JSON (idempotent par source + external_id)',
    description:
      'Contient tout ou partie de institutions, accounts, assets, transactions, prices, fx_rates, valuations, subscriptions. Références croisées par external_id. dry_run=true : valide sans écrire. atomic=true : tout ou rien. Un élément invalide ne bloque pas les autres.',
    request: {
      query: ingestQuery,
      body: { content: { 'application/json': { schema: IngestPayloadDocumented } } },
    },
    responses: { 200: json(IngestResult, 'Résultat'), ...errors },
  });
  app.post('/v1/ingest', async (c) => {
    const q = ingestQuery.safeParse(c.req.query());
    if (!q.success)
      throw new ApiFailure(
        400,
        'validation_error',
        'Paramètres invalides.',
        'dry_run et atomic : true ou false.',
      );
    const body = await c.req.json().catch(() => {
      throw new ApiFailure(
        400,
        'invalid_json',
        'Corps JSON illisible.',
        'Envoyez un objet JSON avec Content-Type: application/json.',
      );
    });
    const principal = c.get('principal');
    return c.json(
      ingest(deps, body, {
        dryRun: q.data.dry_run,
        atomic: q.data.atomic,
        tokenName: principal.kind === 'token' ? principal.name : 'interface',
      }),
    );
  });

  const csvQuery = ingestQuery.extend({
    entity: z.string(),
    source: z.string().min(1),
    label: z.string().optional(),
  });
  app.openAPIRegistry.registerPath({
    method: 'post',
    path: '/v1/ingest/csv',
    tags: ['Ingestion'],
    summary: 'Ingérer un CSV d’une entité (mêmes champs que le JSON, à plat)',
    description:
      'Paramètres : entity (institutions, accounts, assets, transactions, prices, fx_rates, valuations, subscriptions), source. Corps : text/csv. Colonnes : docs/INGESTION.md.',
    request: { query: csvQuery, body: { content: { 'text/csv': { schema: z.string() } } } },
    responses: { 200: json(IngestResult, 'Résultat'), ...errors },
  });
  app.post('/v1/ingest/csv', async (c) => {
    const q = csvQuery.safeParse(c.req.query());
    if (!q.success) {
      const issue = q.error.issues[0]!;
      throw new ApiFailure(
        400,
        'validation_error',
        `Paramètre ${issue.path.join('.')} : ${issue.message}`,
        'Ex. /v1/ingest/csv?entity=transactions&source=ma-banque',
        issue.path.join('.'),
      );
    }
    const { entity, items } = csvToItems(q.data.entity, await c.req.text());
    const principal = c.get('principal');
    return c.json(
      ingest(
        deps,
        { source: q.data.source, label: q.data.label, [entity]: items },
        {
          dryRun: q.data.dry_run,
          atomic: q.data.atomic,
          tokenName: principal.kind === 'token' ? principal.name : 'interface',
        },
      ),
    );
  });

  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/v1/ingest/schema',
    tags: ['Ingestion'],
    summary: 'Schéma JSON du format d’ingestion',
    responses: { 200: json(z.object({}).passthrough(), 'JSON Schema') },
  });
  app.get('/v1/ingest/schema', (c) => {
    // Schéma tiré de la spécification OpenAPI générée (même source Zod que la validation).
    const doc = app.getOpenAPI31Document({
      openapi: '3.1.0',
      info: { title: 'Popoche', version: '1' },
    });
    const op = doc.paths?.['/v1/ingest']?.post as
      { requestBody?: { content?: Record<string, { schema?: unknown }> } } | undefined;
    const schema = op?.requestBody?.content?.['application/json']?.schema ?? {};
    return c.json({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Popoche — lot d’ingestion',
      ...(schema as Record<string, unknown>),
    });
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/import-batches',
      tags: ['Ingestion'],
      summary: 'Journal des imports',
      responses: { 200: json(z.array(ImportBatchItem), 'Lots') },
    }),
    (c) =>
      c.json(
        deps.handle.db
          .select()
          .from(importBatches)
          .orderBy(desc(importBatches.createdAt), desc(sql`rowid`))
          .limit(200)
          .all()
          .map((b) => ({
            id: b.id,
            source: b.source,
            label: b.label,
            token_name: b.tokenName,
            created_at: b.createdAt,
            status: b.status,
            stats: JSON.parse(b.stats) as Record<
              string,
              { created: number; updated: number; unchanged: number; errors: number }
            >,
          })),
        200,
      ),
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/import-batches/{id}',
      tags: ['Ingestion'],
      summary: 'Annuler un lot (rollback complet)',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: json(z.object({ cancelled: z.boolean(), reverted: z.number() }), 'Lot annulé'),
        409: json(ApiError, 'Lot déjà annulé ou référencé'),
        ...errors,
      },
    }),
    (c) => c.json(cancelBatch(deps, c.req.valid('param').id), 200),
  );

  // ——— Boîte de dépôt et fraîcheur (D82–D85) ———
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/connectors',
      tags: ['Ingestion'],
      summary: 'Connecteurs : où obtenir chaque fichier, dépôts en attente ou refusés',
      responses: { 200: json(z.array(ConnectorItem), 'Connecteurs') },
    }),
    async (c) => c.json(await listConnectors(deps), 200),
  );

  const inboxQuery = z.object({
    name: z.string().min(1).openapi({ description: 'Nom du fichier déposé (ex. releve.csv).' }),
  });
  app.openAPIRegistry.registerPath({
    method: 'post',
    path: '/v1/inbox/{connector}',
    tags: ['Ingestion'],
    summary: 'Déposer un fichier exporté : le connecteur l’interprète et l’ingère aussitôt',
    description:
      'Corps : le fichier brut (application/octet-stream). Tout ou rien : ingéré → done/, sinon failed/ avec rapport. Même effet que copier le fichier dans inbox/<connecteur>/.',
    request: {
      params: z.object({ connector: z.string() }),
      query: inboxQuery,
      body: { content: { 'application/octet-stream': { schema: z.string() } } },
    },
    responses: { 200: json(InboxResult, 'Résultat du dépôt'), ...errors },
  });
  app.post('/v1/inbox/:connector', async (c) => {
    const q = inboxQuery.safeParse(c.req.query());
    if (!q.success)
      throw new ApiFailure(
        400,
        'validation_error',
        'Paramètre name manquant.',
        'Ex. /v1/inbox/mon-connecteur?name=releve.csv',
        'name',
      );
    const principal = c.get('principal');
    return c.json(
      await deposit(
        deps,
        c.req.param('connector'),
        q.data.name,
        new Uint8Array(await c.req.arrayBuffer()),
        principal.kind === 'token' ? principal.name : 'interface',
      ),
    );
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/freshness',
      tags: ['Ingestion'],
      summary: 'Fraîcheur de chaque compte : dernière donnée, dernier import, cadence attendue',
      responses: { 200: json(z.array(FreshnessItem), 'Comptes visibles') },
    }),
    async (c) => c.json(await getFreshness(deps), 200),
  );

  // ——— Jetons (session uniquement) ———
  const sessionOnly = (c: { get: (k: 'principal') => { kind: string } }) => {
    if (c.get('principal').kind !== 'session')
      throw new ApiFailure(
        403,
        'forbidden',
        'La gestion des jetons exige une session.',
        'Gérez les jetons depuis Réglages › Accès API.',
      );
  };
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/tokens',
      tags: ['Réglages'],
      summary: 'Jetons API actifs',
      responses: { 200: json(z.array(TokenItem), 'Jetons') },
    }),
    (c) => {
      sessionOnly(c);
      return c.json(
        deps.handle.db
          .select()
          .from(apiTokens)
          .where(isNull(apiTokens.revokedAt))
          .orderBy(desc(apiTokens.createdAt))
          .all()
          .map((t) => ({
            id: t.id,
            name: t.name,
            scopes: t.scopes.split(',') as ('read' | 'write')[],
            created_at: t.createdAt,
            last_used_at: t.lastUsedAt,
            prefix: t.prefix,
          })),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/tokens',
      tags: ['Réglages'],
      summary: 'Créer un jeton à scopes (affiché une seule fois)',
      request: {
        body: { content: { 'application/json': { schema: TokenCreate } }, required: true },
      },
      responses: { 200: json(TokenCreated, 'Jeton créé'), ...errors },
    }),
    (c) => {
      sessionOnly(c);
      const b = c.req.valid('json');
      const t = createToken(deps, b.name, b.scopes);
      return c.json(
        {
          id: t.id,
          name: t.name,
          scopes: b.scopes,
          created_at: t.createdAt,
          last_used_at: null,
          prefix: t.prefix,
          token: t.token,
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/tokens/{id}',
      tags: ['Réglages'],
      summary: 'Révoquer un jeton',
      request: { params: z.object({ id: z.string() }) },
      responses: { 200: json(z.object({ revoked: z.boolean() }), 'Révoqué'), ...errors },
    }),
    (c) => {
      sessionOnly(c);
      const { id } = c.req.valid('param');
      const r = deps.handle.db
        .update(apiTokens)
        .set({ revokedAt: deps.clock.now().toISOString() })
        .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)))
        .run();
      if (r.changes === 0) throw new ApiFailure(404, 'not_found', `Jeton ${id} introuvable.`);
      return c.json({ revoked: true }, 200);
    },
  );

  // ——— Export ———
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/v1/export',
    tags: ['Lecture'],
    summary: 'Export complet JSON (source de vérité + taxonomies)',
    description: 'Sauvegarde et portabilité : tout ce qui n’est pas recalculable.',
    responses: { 200: json(z.object({}).passthrough(), 'Export') },
  });
  app.get('/v1/export', (c) => {
    const { db } = deps.handle;
    c.header('Content-Disposition', `attachment; filename="popoche-export-${todayParis()}.json"`);
    return c.json({
      format: 'popoche-export',
      version: 1,
      exported_at: deps.clock.now().toISOString(),
      asset_classes: db.select().from(assetClasses).all(),
      categories: db.select().from(categories).all(),
      institutions: db.select().from(institutions).all(),
      accounts: db.select().from(accounts).all(),
      liabilities: db.select().from(liabilities).all(),
      assets: db.select().from(assets).all(),
      transactions: db.select().from(transactions).all(),
      prices: db.select().from(prices).all(),
      fx_rates: db.select().from(fxRates).all(),
      valuations: db.select().from(valuations).all(),
      subscriptions: db.select().from(subscriptions).all(),
    });
  });

  return app;
}

export type { Range };
