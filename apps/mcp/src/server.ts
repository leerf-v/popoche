import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { RANGES, TRANSACTION_TYPES } from '@popoche/core';

/** Accès HTTP à l'API Popoche (seule source : le MCP n'a aucune logique métier). */
export interface PopocheClient {
  get(path: string): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
  /** Envoi d'octets bruts (dépôt de fichier). */
  upload(path: string, bytes: Uint8Array): Promise<unknown>;
}

export function httpClient(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): PopocheClient {
  const call = async (method: string, path: string, body?: unknown) => {
    const raw = body instanceof Uint8Array;
    const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined
          ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' }
          : {}),
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string; hint?: string } } | null)
        ?.error;
      throw new Error(
        `${err?.code ?? res.status} : ${err?.message ?? 'erreur'}${err?.hint ? ` — ${err.hint}` : ''}`,
      );
    }
    return json;
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    upload: (p, b) => call('POST', p, b),
  };
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

const DEFINITIONS =
  'Montants : chaînes décimales en EUR ; pourcentages en unités de pourcent ("3.42" = 3,42 %). ' +
  'Net = brut − dettes. +/− value (« le joueur ») = valeur − quantité × PRU (PRU frais inclus), indépendante de la période. ' +
  'Variation (« le jeu ») = valeur fin − valeur début − flux nets ; en % = TWR chaîné jour par jour, r = V / (V_veille + F) − 1. ' +
  'Chiffres à ma quote-part de détention (total_value, share_pct : valeur réelle et part). Répartition = valeur / total des actifs du niveau parent, dettes exclues.';

const range = z
  .enum(RANGES)
  .optional()
  .describe('Période : 1J, 7J, 1M, 3M, 6M, YTD, 1A (défaut), TOUT.');

export function createMcpServer(api: PopocheClient): McpServer {
  const server = new McpServer({ name: 'popoche', version: '1.0.0' });
  const reply = (data: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  });

  server.registerTool(
    'get_summary',
    {
      title: 'Résumé du patrimoine',
      description: `Patrimoine net, brut, dettes et variation (€ et %) sur une période. ${DEFINITIONS}`,
      inputSchema: { range },
    },
    async ({ range: r }) => reply(await api.get(`/v1/summary${qs({ range: r })}`)),
  );

  server.registerTool(
    'get_history',
    {
      title: 'Évolution du patrimoine',
      description:
        'Série temporelle du patrimoine net ou brut : horaire pour 1J, quotidienne sinon, un point par semaine au-delà d’un an.',
      inputSchema: {
        range,
        metric: z.enum(['net', 'brut']).optional().describe('net (défaut) ou brut.'),
      },
    },
    async ({ range: r, metric }) => reply(await api.get(`/v1/history${qs({ range: r, metric })}`)),
  );

  server.registerTool(
    'get_history_breakdown',
    {
      title: 'Évolution ventilée du patrimoine',
      description:
        'Composition des actifs (hors dettes) dans le temps : une série par classe d’actifs, ou, avec `class`, une série par ligne de la classe plus « Reste du patrimoine ». Chaque point donne la valeur et la part du total.',
      inputSchema: {
        range,
        class: z
          .string()
          .optional()
          .describe('Clé de classe (ex. fonds, crypto) pour le détail par ligne.'),
      },
    },
    async ({ range: r, class: c }) =>
      reply(await api.get(`/v1/history/breakdown${qs({ range: r, class: c })}`)),
  );

  server.registerTool(
    'get_positions',
    {
      title: 'Positions',
      description: `Arbre global → classes d’actifs → lignes (une ligne = un actif dans un compte), avec valeur, PRU, +/− value, variation sur la période, répartition et quote-part. ${DEFINITIONS}`,
      inputSchema: { range },
    },
    async ({ range: r }) => reply(await api.get(`/v1/positions${qs({ range: r })}`)),
  );

  server.registerTool(
    'get_cashflow',
    {
      title: 'Flux du mois',
      description:
        'Revenus et dépenses (transactions de type revenu / dépense sur les comptes courants, virements internes exclus), épargné = revenus − dépenses, taux d’épargne = épargné / revenus, investi = virements nets vers épargne et investissement, Sankey (sources → revenus du mois → destinations).',
      inputSchema: {
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional()
          .describe('Mois AAAA-MM (défaut : mois en cours).'),
      },
    },
    async ({ month }) => reply(await api.get(`/v1/cashflow${qs({ month })}`)),
  );

  server.registerTool(
    'list_transactions',
    {
      title: 'Transactions',
      description:
        'Transactions filtrables, de la plus récente à la plus ancienne, paginées par curseur (next_cursor). Montants signés : négatif = sortie.',
      inputSchema: {
        q: z.string().optional().describe('Recherche dans libellé et marchand.'),
        category: z.string().optional().describe('Clé de catégorie (ex. alimentation).'),
        account: z.string().optional().describe('Identifiant de compte.'),
        type: z.enum(TRANSACTION_TYPES).optional(),
        from: z.string().optional().describe('Date de début AAAA-MM-JJ.'),
        to: z.string().optional().describe('Date de fin AAAA-MM-JJ.'),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async (args) => reply(await api.get(`/v1/transactions${qs(args)}`)),
  );

  server.registerTool(
    'list_subscriptions',
    {
      title: 'Abonnements',
      description:
        'Abonnements avec coût annualisé (montant × occurrences par an), historique des hausses, statut (detecte, actif, a_arreter, arrete) et prélèvements des 30 prochains jours.',
      inputSchema: {},
    },
    async () => reply(await api.get('/v1/subscriptions')),
  );

  server.registerTool(
    'get_freshness',
    {
      title: 'Fraîcheur des données',
      description:
        'Par compte : date de la dernière donnée, dernier import, cadence attendue et statut (a_jour, a_rafraichir, sans_connecteur). Sert à rappeler à l’humain quels exports déposer : pour chaque compte a_rafraichir, list_connectors donne le README (où obtenir le fichier).',
      inputSchema: {},
    },
    async () => reply(await api.get('/v1/freshness')),
  );

  server.registerTool(
    'list_connectors',
    {
      title: 'Connecteurs',
      description:
        'Connecteurs disponibles : source, cadence, README (où obtenir le fichier, ce qu’il contient), fichiers en attente ou refusés.',
      inputSchema: {},
    },
    async () => reply(await api.get('/v1/connectors')),
  );

  server.registerTool(
    'deposit_file',
    {
      title: 'Déposer un fichier exporté',
      description:
        'Pipeline d’import : dépose le fichier brut exporté par l’établissement dans la boîte du connecteur. Popoche l’interprète et l’ingère aussitôt (tout ou rien) ; ne pas transformer le fichier. Fournir content (texte, ex. CSV) ou content_base64 (binaire, ex. XLSX).',
      inputSchema: {
        connector: z.string().describe('Identifiant du connecteur (list_connectors).'),
        name: z.string().describe('Nom du fichier, extension comprise (ex. releve.csv).'),
        content: z.string().optional().describe('Contenu texte du fichier, tel quel.'),
        content_base64: z.string().optional().describe('Contenu binaire en base64.'),
      },
    },
    async ({ connector, name, content, content_base64 }) => {
      if ((content === undefined) === (content_base64 === undefined))
        throw new Error('Fournir exactement un des champs content ou content_base64.');
      const bytes =
        content_base64 !== undefined
          ? new Uint8Array(Buffer.from(content_base64, 'base64'))
          : new TextEncoder().encode(content);
      return reply(
        await api.upload(`/v1/inbox/${encodeURIComponent(connector)}${qs({ name })}`, bytes),
      );
    },
  );

  server.registerTool(
    'get_ingest_schema',
    {
      title: 'Schéma d’ingestion',
      description:
        'JSON Schema du lot d’ingestion (institutions, accounts, assets, transactions, prices, fx_rates, valuations, subscriptions). À lire avant tout appel à ingest.',
      inputSchema: {},
    },
    async () => reply(await api.get('/v1/ingest/schema')),
  );

  server.registerTool(
    'ingest',
    {
      title: 'Ingérer un lot',
      description:
        'Envoie un lot normé à POST /v1/ingest. Par défaut en dry_run (validation sans écriture) : passez dry_run=false explicitement pour écrire. Idempotent par (source, external_id). Décimaux en chaînes. Les erreurs par élément contiennent un hint pour se corriger.',
      inputSchema: {
        payload: z
          .record(z.unknown())
          .describe(
            'Lot conforme à get_ingest_schema : { source, label?, institutions?, accounts?, … }.',
          ),
        dry_run: z.boolean().optional().describe('true par défaut. false = écriture réelle.'),
        atomic: z.boolean().optional().describe('true = tout ou rien.'),
      },
    },
    async ({ payload, dry_run, atomic }) =>
      reply(
        await api.post(
          `/v1/ingest${qs({ dry_run: dry_run === false ? 'false' : 'true', atomic: atomic ? 'true' : undefined })}`,
          payload,
        ),
      ),
  );

  return server;
}
