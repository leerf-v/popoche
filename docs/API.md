# API — vue d'ensemble

Base `/v1`. Spécification OpenAPI 3.1 générée depuis les schémas Zod : `GET /v1/openapi.json` ; documentation lisible : `/docs` ; résumé pour agents : `/llms.txt`.

- **Auth** : session (mot de passe unique, cookie) pour l'interface ; `Authorization: Bearer <jeton>` pour les agents. Scope `read` pour `GET`, `write` pour le reste. Les jetons se gèrent depuis une session uniquement.
- **Formats** : montants `{ "amount": "12345.67", "currency": "EUR" }` (chaîne au centime) ; pourcentages en unités de pourcent, 2 décimales (`"3.42"`), `null` si non défini ; dates ISO 8601 ; fuseau Europe/Paris.
- **Erreurs** : `{ "error": { "code", "message", "path", "hint" } }`.
- **Déterminisme** : les mêmes données donnent les mêmes réponses ; l'interface n'affiche que ces valeurs, formatées.

## Lecture

| Endpoint | Réponse |
|---|---|
| `GET /v1/summary?range=1A` | `net`, `gross`, `debts`, `start_net`, `net_flows`, `variation`, `variation_pct` (TWR), `start_date` |
| `GET /v1/history?range=1A&metric=net\|brut` | `points[{ t, value }]`, `granularity` (`heure` pour 1J, `jour`, `semaine` au-delà d'un an), `start_value` |
| `GET /v1/history/breakdown?range=1A&class=` | Actifs hors dettes ventilés : `series[{ key, name, kind }]` (une par classe, ou avec `class` une par ligne + `reste`), `points[{ t, total, class_total, values[], pcts[] }]` dans l'ordre des séries |
| `GET /v1/allocation?level=class` · `?level=asset&class=crypto` | `items` (toutes les parts, % du parent), `donut` (parts < 2 % regroupées au-delà de 10 lignes), `total` |
| `GET /v1/positions?range=1A` | `total`, `classes[]` → `lines[]`, chacun avec `value`, `gain`, `gain_pct`, `variation`, `variation_pct`, `allocation_pct` ; lignes : `unit_cost` (PRU), `quantity`, `total_value`, `share_pct` |
| `GET /v1/cashflow?month=2026-11` | `income`, `expenses`, `saved`, `savings_rate_pct`, `invested`, `investment_rate_pct`, `for_others`, `income_by_category`, `expenses_by_category`, `sankey{ nodes, links }` |
| `GET /v1/cashflow/trend?months=12&end=2026-11` | `months[{ month, income, expenses, saved, savings_rate_pct }]` |
| `GET /v1/transactions?q=&category=&account=&type=&from=&to=&cursor=&limit=` | `items[]`, `next_cursor` (pagination par curseur, date décroissante) |
| `GET /v1/subscriptions` | `totals{ monthly, annual, active_count }`, `items[]` (triés par coût annualisé), `upcoming[]` (30 jours) |
| `GET /v1/accounts` · `/v1/asset-classes` · `/v1/categories` | Référentiels |
| `GET /v1/export` | Export complet JSON (source de vérité et taxonomies) |

Périodes : `1J` `7J` `1M` `3M` `6M` `YTD` `1A` `TOUT`. La valeur de départ est la clôture du jour de référence (`start_date`) ; `TOUT` part de zéro, ou de la date de début d'analyse si elle est réglée (`analysis_start`).

## Écriture

| Endpoint | Effet |
|---|---|
| `POST /v1/inbox/{connecteur}?name=` | Dépôt d'un fichier exporté (corps brut) : interprété et ingéré aussitôt |
| `GET /v1/connectors` | Connecteurs, README, dépôts en attente ou refusés |
| `GET /v1/freshness` | Fraîcheur par compte (dernière donnée, dernier import, cadence, statut) |
| `POST /v1/ingest?dry_run=&atomic=` | Ingestion d'un lot (voir `docs/INGESTION.md`) |
| `POST /v1/ingest/csv?entity=&source=` | Ingestion CSV |
| `GET /v1/ingest/schema` | JSON Schema du lot |
| `GET /v1/import-batches` · `DELETE /v1/import-batches/{id}` | Journal, annulation |
| `PATCH /v1/transactions/{id}` `{ category }` | Recatégorisation (protégée des ré-ingestions) |
| `PATCH /v1/subscriptions/{id}` `{ status }` | `detecte` · `actif` · `a_arreter` · `arrete` · `ignore` |
| `PATCH /v1/asset-classes/{key}` · `/v1/categories/{key}` `{ name, color, order }` | Taxonomies |
| `GET` · `PATCH /v1/settings` `{ analysis_start }` | Date de début d'analyse : borne la période `TOUT` (`null` = depuis le premier mouvement) ; aucune donnée n'est modifiée |
| `PATCH /v1/accounts/{id}` `{ role, hidden, ownership }` | Rôle, visibilité (un compte masqué sort de tous les agrégats) et quote-part datée (`[]` = 100 %) |
| `GET/POST /v1/tokens` · `DELETE /v1/tokens/{id}` | Jetons (session uniquement) |
| `POST /v1/auth/login` `{ password }` · `POST /v1/auth/logout` · `GET /v1/auth/session` | Session de l'interface |

## Moteur

- Toute écriture recalcule les **snapshots quotidiens** (cache par jour × compte × actif) des comptes concernés, puis la détection d'abonnements.
- `pnpm recompute` reconstruit tout le cache depuis la source de vérité.
- Planificateur interne (verrou persistant anti-chevauchement) : rafraîchissement des prix chaque minute (le fournisseur ne produit que les heures manquantes), compactage quotidien des points horaires de plus de 48 h en une clôture, recalcul au changement de jour.
- V1 : fournisseur de prix et de taux **simulé** (marche aléatoire à graine fixe, aucun appel réseau), derrière les interfaces `PriceProvider` / `FxProvider` (`apps/api/src/engine/provider.ts`). **Hors production uniquement** (`NODE_ENV=production` le coupe) : en production, cours et taux viennent seulement de l'ingestion.
